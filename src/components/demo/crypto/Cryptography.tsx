'use client'

import { ReactNode, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { ScrollLayout, useDemoShell, useShortcut } from '@/components/demo/DemoShell'
import { Ledger } from '@/components/demo/Ledger'
import { Notes, NotesSection, NotesSource } from '@/components/demo/Notes'
import { Benchmark } from './Benchmark'
import { CipherChapter, cipherRows, deriveCipher, initialCipher, patternOf } from './CipherChapter'
import { CryptoVisual } from './CryptoVisual'
import { HashChapter, algoLabel, flipOneBit, hasSubtle, hashRows, useHash } from './HashChapter'
import { SealChapter, flipBit, initialSeal, sealRows, vaultOf } from './SealChapter'
import './crypto.css'

const CHAPTERS = ['A hash', 'A sealed message', 'Ciphers that do not work']
const PLACES = 26
// Height of the shell's bar, which stays over the top of the page
const BAR = 56

const noSubscribe = () => () => {}

const NOTES = (
  <Notes slug="crypto">
    <NotesSection title="What you are looking at">
      <p>Three short chapters on how the locked posts on this blog stay locked. The first hashes a message, the second seals one with the code the blog uses, and the third breaks three ciphers that history has retired.</p>
      <p>The same diamonds carry all three. In the first chapter each is one bit of a digest, in the second one bit of a message or its ciphertext, and in the third one letter, or one pair of bytes that match.</p>
      <p>You can touch the picture. Click the wall to flip one bit of the message, click a bit of the ciphertext to flip it, and drag the letter stacks sideways to change the key. From the keyboard, F flips a bit, S seals, U unseals, B breaks the cipher and R resets. Every byte of the ciphertext is also a button in the column.</p>
    </NotesSection>
    <NotesSection title="How it works">
      <p>The digest is SHA-256, worked out in Rust by the sha2 crate and again by the browser’s own crypto.subtle, and the two are compared on every edit. CRC32, FNV-1a and djb2 run in Rust. The entropy is Shannon entropy over the characters of the message.</p>
      <p>Sealing starts from a master secret. HKDF-SHA-256 derives one key from it for each tag and one for each post. The message is compressed, then encrypted with AES-GCM under a random content key of its own, and that content key is locked up once for each way in, so any one key recovers it without knowing the others. A reader’s key carries a tag key, encrypted to their email. AES-GCM also signs what it encrypts, which is why one flipped bit stops it from opening at all.</p>
      <p>Caesar is broken by trying all 26 shifts and keeping the one whose letter counts are closest to English. Substitution starts from the same counts, then swaps two letters at a time and keeps a swap if the pairs of letters look more like the public posts on this blog. XOR is broken one key byte at a time, for every key length up to 26. Each search runs in full first, and that is the time shown. The playback is slowed so you can follow it.</p>
      <p>The master secret here comes from crypto.getRandomValues in this tab and is never stored. The real one lives outside the repositories and never enters a build, so nothing made here can open a real post. None of this is a guide to building your own cryptography. For real work use crypto.subtle, as this blog does.</p>
    </NotesSection>
    <NotesSource files={['src/lib/folio-crypto.ts', 'src/lib/classic-ciphers.ts', 'src/components/demo/crypto/gemField.ts', 'wasm/src/crypto.rs']} />
  </Notes>
)

export function Cryptography() {
  const { reducedMotion } = useDemoShell()
  const subtle = useSyncExternalStore(noSubscribe, hasSubtle, () => true)
  const { state: hash, run, rust, reset: resetHash, retry } = useHash()
  const [note, setNote] = useState<string | null>(null)
  const [seal, setSeal] = useState(initialSeal)
  const [cipher, setCipher] = useState(initialCipher)
  const [step, setStep] = useState(0)
  const [hot, setHot] = useState<number | null>(null)
  const [hotStep, setHotStep] = useState(0)
  if (hotStep !== step) {
    setHotStep(step)
    setHot(null)
  }
  const [visit, setVisit] = useState(0)
  const column = useRef<HTMLDivElement | null>(null)

  // The chapter in view is the last heading above the middle of the space the column has:
  // the whole viewport, or what the pinned visual leaves below it on a phone
  useEffect(() => {
    const headings = Array.from(column.current?.querySelectorAll<HTMLElement>('h2') ?? [])
    let observer: IntersectionObserver | null = null
    const observe = () => {
      const pinned = column.current?.closest('.demo-scroll')?.firstElementChild?.getBoundingClientRect()
      const stacked = !!pinned && pinned.width >= window.innerWidth * 0.9
      const line = stacked ? (pinned.height + window.innerHeight) / 2 + BAR / 2 : window.innerHeight / 2
      observer?.disconnect()
      observer = new IntersectionObserver(
        () => {
          const above = headings.filter(heading => heading.getBoundingClientRect().top <= line)
          setStep(Math.max(0, above.length - 1))
        },
        { rootMargin: `0px 0px ${Math.round(line - window.innerHeight)}px 0px`, threshold: [0, 1] }
      )
      headings.forEach(heading => observer?.observe(heading))
    }
    observe()
    window.addEventListener('resize', observe)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', observe)
    }
  }, [])

  // A key can start a chapter's action from anywhere on the page
  const show = useCallback(
    (chapter: number) => {
      const section = column.current?.querySelectorAll('section')[chapter]
      const top = section?.getBoundingClientRect().top ?? 0
      const bottom = section?.getBoundingClientRect().bottom ?? 0
      if (!section || (top < window.innerHeight / 2 && bottom > window.innerHeight / 2)) return
      section.scrollIntoView({ behavior: reducedMotion ? 'auto' : 'smooth' })
    },
    [reducedMotion]
  )
  const showSeal = useCallback(() => show(1), [show])
  const showCipher = useCallback(() => show(2), [show])

  const { message, algo } = hash
  const flip = useCallback(() => {
    show(0)
    setHot(null)
    const next = flipOneBit(message)
    setNote(next ? next.note : 'There is nothing to flip. Type a message first.')
    if (next) run(next.message, algo)
  }, [message, algo, run, show])

  const reset = useCallback(() => {
    resetHash()
    setNote(null)
    setSeal(old => ({ ...initialSeal, beat: old.beat }))
    setCipher(initialCipher)
    setHot(null)
    setVisit(count => count + 1)
  }, [resetHash])
  useShortcut('r', 'Reset', reset)

  const press = useCallback(
    (hit: number) => {
      if (step === 0) flip()
      else if (step === 1) {
        setHot(null)
        setSeal(old => flipBit(old, hit))
      } else setHot(old => (old === hit ? null : hit))
    },
    [step, flip]
  )
  // The block of the second chapter reports bits, and its readout is by byte
  const hover = useCallback((hit: number | null) => setHot(hit === null ? null : step === 1 ? hit >> 3 : hit), [step])
  const drag = useCallback((from: number, to: number) => {
    setHot(null)
    setCipher(old => {
      if (old.cipher === 'caesar') return { ...old, shift: (old.shift + to - from + PLACES) % PLACES, reading: null, error: null }
      const key = old.subKey.split('')
      const letter = (place: number) => key.findIndex(char => char.toUpperCase().charCodeAt(0) - 65 === place)
      const [a, b] = [letter(from), letter(to)]
      if (a < 0 || b < 0) return old
      ;[key[a], key[b]] = [key[b], key[a]]
      return { ...old, subKey: key.join(''), reading: null, error: null }
    })
  }, [])

  const { digest, count, history } = hash
  const wall = useMemo(() => digest && { digest, count, history, hot: step === 0 ? hot : null }, [digest, count, history, hot, step])
  const vault = useMemo(() => vaultOf(seal, subtle, step === 1 ? hot : null), [seal, subtle, hot, step])
  const derived = useMemo(() => deriveCipher(cipher), [cipher])
  const pattern = useMemo(() => patternOf(cipher, derived, step === 2 ? hot : null), [cipher, derived, hot, step])
  const rows = useMemo(() => [hashRows(hash), sealRows(seal), cipherRows(cipher, derived)], [hash, seal, cipher, derived])

  const bits = (digest?.length ?? 32) * 8
  const labels = [
    `The ${algoLabel(algo)} of the message as a wall of ${bits} diamonds, filled for each 1 and hollow for each 0.`,
    'The keys that seal the message. A master secret derives a tag key and a post key. Each opens one of eight locks, and each of those two locks holds the content key that encrypts the message below.',
    pattern.kind === 'letters' ? 'How often each letter appears in the ciphertext, as stacks of diamonds over the counts of ordinary English.' : 'How many bytes of the ciphertext match when it is slid along by 1 to 26 places, as stacks of diamonds.'
  ]
  const statuses = [count === null ? '' : `${count} of ${bits} bits changed`, vault.caption, pattern.caption ?? '']

  const heading = (chapter: number): ReactNode => (
    <>
      <p className="crypto-part">Part {chapter + 1} of 3</p>
      <h2>{CHAPTERS[chapter]}</h2>
      <Ledger placement="inline" rows={rows[chapter]} label={`${CHAPTERS[chapter]}, readouts`} />
    </>
  )

  return (
    <>
      <ScrollLayout
        visual={
          <CryptoVisual
            step={step}
            wall={wall}
            edit={hash.edit}
            vault={vault}
            pattern={pattern}
            rows={rows[step]}
            label={labels[step]}
            status={statuses[step]}
            onHover={hover}
            onPress={press}
            onDrag={drag}
          />
        }>
        <div ref={column} className="crypto-column">
          <section>
            {heading(0)}
            <HashChapter state={hash} rust={rust} run={run} retry={retry} note={note} onNote={setNote} onFlip={flip} onReset={reset} hot={step === 0 ? hot : null} onHot={setHot} />
            <h3>How fast is SHA-256?</h3>
            <p>One buffer of random bytes goes through Rust, hand-written JavaScript and the browser’s own crypto.subtle. All three digests have to match, and the time in Rust includes copying the bytes in.</p>
            <Benchmark key={visit} />
          </section>
          <section>
            {heading(1)}
            <SealChapter state={seal} onChange={setSeal} available={subtle} onReset={reset} onShow={showSeal} hot={step === 1 ? hot : null} onHot={setHot} />
          </section>
          <section>
            {heading(2)}
            <CipherChapter state={cipher} derived={derived} onChange={setCipher} onReset={reset} onShow={showCipher} />
          </section>
        </div>
      </ScrollLayout>
      {NOTES}
    </>
  )
}
