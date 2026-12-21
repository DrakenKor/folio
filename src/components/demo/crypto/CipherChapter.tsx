'use client'

import { Dispatch, FormEvent, SetStateAction, memo, useEffect, useRef } from 'react'
import { useDemoShell, useShortcut } from '@/components/demo/DemoShell'
import { LedgerRow } from '@/components/demo/Ledger'
import { Actions, Button, Segmented, Slider } from '@/components/demo/controls'
import {
  ENGLISH_FREQUENCIES,
  breakCaesar,
  breakSubstitution,
  breakXor,
  caesarEncrypt,
  isSubstitutionKey,
  letterFrequencies,
  matchesAtOffset,
  substitutionEncrypt,
  toHex,
  xorEncrypt
} from '@/lib/classic-ciphers'
import type { PatternView } from './CryptoVisual'
import type { Column } from './scenes'
import { TextField } from './TextField'

export type Cipher = 'caesar' | 'substitution' | 'xor'

// The ciphertext as it is being read, by the key or by a search for it
interface Reading {
  by: 'key' | 'break'
  running: boolean
  // Caesar and substitution: the plain letter read for each cipher letter
  map?: ArrayLike<number>
  // XOR: the key found, how many of its bytes are in place, and the offset being counted
  key?: Uint8Array
  known?: number
  probe?: number
  // What the search itself took, without its playback
  tried?: number
  ms?: number
}

export interface CipherState {
  cipher: Cipher
  message: string
  shift: number
  subKey: string
  xorKey: string
  reading: Reading | null
  error: string | null
}

const MESSAGE =
  'Meet me by the old stone bridge at first light, and bring the map, the lantern and a little bread. If the river is high, wait on the near side and I will come to you.'
const CIPHERS: { value: Cipher; label: string }[] = [
  { value: 'caesar', label: 'Caesar' },
  { value: 'substitution', label: 'Substitution' },
  { value: 'xor', label: 'XOR' }
]
const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ'
const PLACES = 26
const OFFSETS = Array.from({ length: PLACES }, (_, index) => String(index + 1))
// How often two characters picked from English are the same, with a space at 18 in 100
const ENGLISH_MATCH = 0.18 ** 2 + 0.82 ** 2 * ENGLISH_FREQUENCIES.reduce((sum, share) => sum + (share / 100) ** 2, 0)
// The playback of a search, slowed so it can be followed
const CAESAR_STEP_MS = 36
const SWAP_STEP_MS = 52
const PROBE_STEP_MS = 34
const KEY_STEP_MS = 130
const REST_MS = 260
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const initialCipher: CipherState = { cipher: 'caesar', message: MESSAGE, shift: 3, subKey: 'QWERTYUIOPASDFGHJKLZXCVBNM', xorKey: 'folio', reading: null, error: null }

const letterOf = (char: string) => char.toLowerCase().charCodeAt(0) - 97

// The cipher letter that stands for each plain letter, or null while the key is not one
function forward({ cipher, shift, subKey }: CipherState): number[] | null {
  if (cipher === 'caesar') return Array.from({ length: PLACES }, (_, letter) => (letter + shift) % PLACES)
  return isSubstitutionKey(subKey) ? Array.from(subKey, letterOf) : null
}

const keyProblem = ({ cipher, subKey, xorKey }: CipherState) => {
  if (cipher === 'substitution' && !isSubstitutionKey(subKey)) return 'The key needs each of the 26 letters exactly once.'
  return cipher === 'xor' && !xorKey ? 'Type a key to encrypt with.' : null
}

interface Derived {
  ciphertext: string
  // XOR works on bytes; the letter ciphers leave this empty
  data: Uint8Array
  // The text as the reading has it so far
  plain: string | null
  letters: number
  // Characters of the message the reading has right, 0 to 1
  right: number | null
}

/** Encrypts the message and applies the reading, if there is one. */
export function deriveCipher(state: CipherState): Derived {
  const { cipher, message, shift, subKey, xorKey, reading } = state
  const counts = message.match(/[a-z]/gi)?.length ?? 0
  if (cipher === 'xor') {
    const data = xorKey ? xorEncrypt(message, xorKey) : new Uint8Array()
    let plain: string | null = null
    let right: number | null = null
    if (reading?.key) {
      const { key, known = key.length } = reading
      plain =
        known === key.length
          ? decoder.decode(data.map((byte, index) => byte ^ key[index % key.length]))
          : Array.from(data, (byte, index) => (index % key.length < known ? String.fromCharCode(byte ^ key[index % key.length]) : '_')).join('')
      const own = encoder.encode(message)
      right = data.reduce((sum, byte, index) => sum + ((byte ^ key[index % key.length]) === own[index] ? 1 : 0), 0) / Math.max(1, data.length)
    }
    return { ciphertext: toHex(data), data, plain, letters: data.length, right }
  }
  const ciphertext = cipher === 'caesar' ? caesarEncrypt(message, shift) : isSubstitutionKey(subKey) ? substitutionEncrypt(message, subKey) : ''
  let plain: string | null = null
  let right: number | null = null
  if (reading?.map && ciphertext) {
    const { map } = reading
    let hits = 0
    plain = ciphertext.replace(/[a-z]/gi, (char, at: number) => {
      const read = ALPHABET[map[letterOf(char)]]
      if (read === message[at].toUpperCase()) hits += 1
      return char < 'a' ? read : read.toLowerCase()
    })
    right = hits / Math.max(1, counts)
  }
  return { ciphertext, data: new Uint8Array(), plain, letters: counts, right }
}

export function patternOf(state: CipherState, derived: Derived, hot: number | null): PatternView {
  const { cipher, message, reading } = state
  if (cipher === 'xor') {
    const { data } = derived
    const counts = OFFSETS.map((_, index) => matchesAtOffset(data, index + 1))
    const expected = OFFSETS.map((_, index) => Math.max(0, data.length - index - 1) * ENGLISH_MATCH)
    const length = reading?.by === 'break' ? reading.key?.length : undefined
    return {
      kind: 'offsets',
      columns: counts.map((count, index) => ({
        id: `o${index}`,
        at: index,
        count,
        muted: reading?.probe !== undefined ? index > reading.probe : !!length && (index + 1) % length !== 0
      })),
      expected,
      level: true,
      axis: OFFSETS,
      filled: 'bytes that match',
      hollow: 'as many as English has',
      hot,
      detail: at => `Slid along by ${at + 1}: ${counts[at]} of ${Math.max(0, data.length - at - 1)} bytes match`,
      caption: !data.length ? 'no ciphertext yet' : length && reading?.probe === undefined ? `the key is ${length} ${length === 1 ? 'byte' : 'bytes'} long` : null,
      pace: reading?.running ? { ms: 120 } : null,
      draggable: false
    }
  }
  const shares = letterFrequencies(message)
  const total = derived.letters
  const there = forward(state)
  const columns: Column[] = []
  if (there) {
    shares.forEach((share, letter) => {
      if (!share) return
      const written = there[letter]
      columns.push({ id: ALPHABET[letter], at: reading?.map ? reading.map[written] : written, count: Math.round(share * total), foot: reading ? ALPHABET[written] : undefined })
    })
  }
  const expected = ENGLISH_FREQUENCIES.map(share => (share / 100) * (total || 100))
  return {
    kind: 'letters',
    columns,
    expected,
    level: false,
    axis: ALPHABET.split(''),
    filled: 'ciphertext',
    hollow: 'ordinary English',
    hot,
    detail: at => {
      const column = columns.find(item => item.at === at)
      const count = `${column?.count ?? 0} of ${total}, English has about ${Math.round(expected[at])}`
      return column?.foot ? `${column.foot} read as ${ALPHABET[at]}: ${count}` : `${ALPHABET[at]}: ${count}`
    },
    caption: !there || !total ? 'no ciphertext yet' : reading?.map && cipher === 'caesar' ? `shift ${(PLACES - reading.map[0]) % PLACES}` : null,
    pace: reading?.running ? (cipher === 'caesar' ? { ms: CAESAR_STEP_MS, linear: true } : { ms: 240 }) : null,
    draggable: !reading?.running && !!there
  }
}

const POSSIBLE: Record<Exclude<Cipher, 'xor'>, string> = { caesar: '26', substitution: '4.0 × 10²⁶' }
const SUPERSCRIPT = '⁰¹²³⁴⁵⁶⁷⁸⁹'

const powerOfTen = (log: number) => {
  const whole = Math.floor(log)
  return `${(10 ** (log - whole)).toFixed(1)} × 10${Array.from(String(whole), digit => SUPERSCRIPT[Number(digit)]).join('')}`
}

const formatMs = (ms: number) => (ms < 0.01 ? 'under 0.01 ms' : `${ms < 1 ? ms.toFixed(2) : ms.toFixed(1)} ms`)

export function cipherRows(state: CipherState, { letters, right }: Derived): LedgerRow[] {
  const { cipher, xorKey, reading } = state
  const keyBytes = encoder.encode(xorKey).length
  const rows: LedgerRow[] = [
    { key: cipher === 'xor' ? 'Bytes' : 'Letters', value: letters.toLocaleString('en-GB') },
    { key: 'Possible keys', value: cipher !== 'xor' ? POSSIBLE[cipher] : keyBytes ? (keyBytes === 1 ? '256' : powerOfTen(keyBytes * Math.log10(256))) : 'none yet' }
  ]
  if (reading?.by === 'break' && !reading.running) {
    rows.push({ key: 'Search', value: `${reading.tried?.toLocaleString('en-GB')} ${cipher === 'xor' ? 'key bytes' : 'keys'} in ${formatMs(reading.ms ?? 0)}` })
    rows.push({ key: 'Recovered', value: `${Math.round((right ?? 0) * 100)}% of the message` })
  }
  return rows
}

// Runs a search until there is something to time, so a fast one is not read as zero
function timed<T>(search: () => T): { result: T; ms: number } {
  const started = performance.now()
  let result = search()
  let runs = 1
  while (performance.now() - started < 4) {
    result = search()
    runs += 1
  }
  return { result, ms: (performance.now() - started) / runs }
}

const ABOUT: Record<Cipher, string> = {
  caesar: 'Caesar slides every letter the same distance along the alphabet. The stacks of diamonds slide with it, but their outline survives. Find the slide that fits English and the message is open.',
  substitution:
    'Substitution gives every letter a stand-in. There are more keys than anyone could try, but common letters stay common and common pairs stay common, so a search can start from a guess and improve it two letters at a time.',
  xor: 'XOR combines each byte of the message with a byte of the key, and starts the key again when it runs out. Slide the ciphertext along by the length of the key and the key cancels itself, so the matches jump.'
}

interface CipherChapterProps {
  state: CipherState
  derived: Derived
  onChange: Dispatch<SetStateAction<CipherState>>
  onReset: () => void
  // Brings the chapter into view when a key starts its action
  onShow: () => void
}

export const CipherChapter = memo(function CipherChapter({ state, derived, onChange, onReset, onShow }: CipherChapterProps) {
  const { reducedMotion } = useDemoShell()
  const timer = useRef(0)
  const { cipher, message, shift, subKey, xorKey, reading, error } = state
  const { ciphertext, data, plain, right } = derived
  const running = !!reading?.running

  useEffect(() => () => window.clearTimeout(timer.current), [])

  // Any edit ends a search and takes its reading down
  const edit = (partial: Partial<CipherState>) => {
    window.clearTimeout(timer.current)
    onChange(old => ({ ...old, reading: null, error: null, ...partial }))
  }

  // Plays a finished search back one step at a time, the answer last
  const play = (steps: Partial<Reading>[], gaps: (index: number) => number, done: Reading) => {
    window.clearTimeout(timer.current)
    if (reducedMotion) return onChange(old => ({ ...old, error: null, reading: done }))
    const next = (index: number) => {
      const last = index === steps.length
      onChange(old => ({ ...old, error: null, reading: last ? done : { by: 'break', running: true, ...steps[index] } }))
      if (!last) timer.current = window.setTimeout(() => next(index + 1), gaps(index))
    }
    next(0)
  }

  const breakIt = () => {
    const problem = keyProblem(state)
    if (problem) return edit({ error: 'There is no ciphertext to break. Fix the key first.' })
    if (cipher === 'xor' ? !data.length : !/[a-z]/i.test(ciphertext)) return edit({ error: 'There are no letters to count. Type some English first.' })
    if (cipher === 'caesar') {
      const { result, ms } = timed(() => breakCaesar(ciphertext))
      const slide = (by: number) => Array.from({ length: PLACES }, (_, letter) => (letter - by + PLACES) % PLACES)
      const steps = Array.from({ length: PLACES }, (_, by) => ({ map: slide(by) }))
      return play(steps, index => (index === PLACES - 1 ? REST_MS : CAESAR_STEP_MS), { by: 'break', running: false, map: slide(result.shift), tried: PLACES, ms })
    }
    if (cipher === 'substitution') {
      const { result, ms } = timed(() => breakSubstitution(ciphertext))
      const steps = result.steps.map(map => ({ map }))
      return play(steps, index => (index ? SWAP_STEP_MS : 2 * REST_MS), { by: 'break', running: false, map: steps[steps.length - 1].map, tried: result.tried, ms })
    }
    const { result, ms } = timed(() => breakXor(data))
    const steps: Partial<Reading>[] = [
      ...OFFSETS.map((_, probe) => ({ probe })),
      ...Array.from(result.key, (_, known) => ({ key: result.key, known }))
    ]
    play(steps, index => (index < PLACES ? PROBE_STEP_MS : index === PLACES ? 2 * REST_MS : KEY_STEP_MS), { by: 'break', running: false, key: result.key, tried: result.tried, ms })
  }

  const decrypt = () => {
    window.clearTimeout(timer.current)
    const there = cipher === 'xor' ? null : forward(state)
    if (keyProblem(state)) return edit({ error: 'There is no key to decrypt with. Fix it first.' })
    const map = new Uint8Array(PLACES)
    there?.forEach((written, letter) => (map[written] = letter))
    onChange(old => ({ ...old, error: null, reading: { by: 'key', running: false, ...(cipher === 'xor' ? { key: encoder.encode(xorKey) } : { map }) } }))
  }

  const shuffle = () => {
    const letters = ALPHABET.split('')
    const random = crypto.getRandomValues(new Uint32Array(PLACES))
    for (let index = PLACES - 1; index > 0; index -= 1) {
      const pick = random[index] % (index + 1)
      ;[letters[index], letters[pick]] = [letters[pick], letters[index]]
    }
    edit({ subKey: letters.join('') })
  }

  const submit = (event: FormEvent) => {
    event.preventDefault()
    breakIt()
  }

  useShortcut('b', 'Break the cipher without its key', () => {
    onShow()
    breakIt()
  })

  const found = () => {
    if (right === null || !reading) return ''
    if (right < 0.6) return `The best guess is wrong. There is too ${derived.letters < 80 ? 'little' : 'little ordinary'} English here to give the pattern away.`
    const key = cipher === 'caesar' ? `shift ${(PLACES - (reading.map?.[0] ?? 0)) % PLACES}` : cipher === 'xor' ? `the key “${decoder.decode(reading.key)}”` : 'most of the key'
    if (right < 1) return cipher === 'substitution' ? 'Enough to read. The letters still wrong are ones this text uses too little to tell apart.' : 'Close, but some of the key is wrong.'
    return cipher === 'substitution' ? 'Every letter is right.' : `Found ${key}.`
  }

  return (
    <>
      <p>Three old ciphers. Each one hides the message and keeps a pattern, and the pattern is enough to read it without the key.</p>
      <form className="crypto-form" onSubmit={submit}>
        <Segmented label="Cipher" value={cipher} options={CIPHERS} onChange={next => edit({ cipher: next })} />
        <TextField label="Message" rows={4} value={message} onChange={text => edit({ message: text })} />
        {cipher === 'caesar' && <Slider label="Shift" value={shift} min={0} max={25} defaultValue={initialCipher.shift} onChange={next => edit({ shift: next })} />}
        {cipher === 'substitution' && (
          <TextField label="Key, the alphabet in a new order" maxLength={PLACES} value={subKey} problem={keyProblem(state)} onChange={text => edit({ subKey: text })} />
        )}
        {cipher === 'xor' && <TextField label="Key, repeated along the message" maxLength={40} value={xorKey} problem={keyProblem(state)} onChange={text => edit({ xorKey: text })} />}
        <Actions>
          <Button type="submit" disabled={running}>
            Break it
          </Button>
          <Button onClick={decrypt} disabled={running}>
            Decrypt with the key
          </Button>
          {cipher === 'substitution' && <Button onClick={shuffle}>Shuffle the key</Button>}
          <Button onClick={onReset}>Reset</Button>
        </Actions>
        {error && (
          <p role="alert" data-signal="change">
            {error}
          </p>
        )}
      </form>
      <div className="demo-field crypto-output">
        <p>{!reading ? `Ciphertext${cipher === 'xor' ? ', in hex' : ''}` : reading.by === 'key' ? 'Read with the key' : 'Read without the key'}</p>
        {/* The reading takes the place of the ciphertext, which still holds the space open */}
        <div className="crypto-reading">
          <code data-hidden={reading ? true : undefined}>{ciphertext || 'nothing yet'}</code>
          {reading && <code>{plain}</code>}
        </div>
        <p role="status">{reading?.by === 'break' && !running ? found() : reading?.by === 'key' ? 'Press Break it to read it without one.' : ' '}</p>
      </div>
      <p>{ABOUT[cipher]}</p>
      {cipher === 'xor' && <p>Base64 is not on this list because it is not a cipher. It is an encoding, and it hides nothing.</p>}
    </>
  )
})
