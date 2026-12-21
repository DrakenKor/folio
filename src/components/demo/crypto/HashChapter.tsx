'use client'

import { FormEvent, memo, useCallback, useEffect, useRef, useState } from 'react'
import { useShortcut } from '@/components/demo/DemoShell'
import { Actions, Button, Segmented } from '@/components/demo/controls'
import { LedgerRow } from '@/components/demo/Ledger'
import { bitDifference, shannonEntropy } from '@/lib/classic-ciphers'
import { loadWasm, WasmExports } from '@/lib/wasm'
import { TextField } from './TextField'

export type Algo = 'sha256' | 'crc32' | 'fnv1a' | 'djb2'
type Match = 'match' | 'differ' | 'pending' | 'browser-only' | 'rust-only'

export interface HashState {
  message: string
  algo: Algo
  // Null until the first one is worked out
  digest: Uint8Array | null
  // The message the digest is of, which lags the field while the browser works
  of: string
  // Bits changed by the last edit; null until there is one
  count: number | null
  history: number[]
  // Rises with every edit
  edit: number
  // SHA-256 only: Rust against the browser's own digest
  match: Match
  error: string | null
}

const MESSAGE = 'the quick brown fox'
const ALGOS: { value: Algo; label: string }[] = [
  { value: 'sha256', label: 'SHA-256' },
  { value: 'crc32', label: 'CRC32' },
  { value: 'fnv1a', label: 'FNV-1a' },
  { value: 'djb2', label: 'djb2' }
]
const encoder = new TextEncoder()

const initial: HashState = { message: MESSAGE, algo: 'sha256', digest: null, of: MESSAGE, count: null, history: [], edit: 0, match: 'pending', error: null }

export const algoLabel = (algo: Algo) => ALGOS.find(option => option.value === algo)?.label ?? ''
export const hasSubtle = () => typeof crypto !== 'undefined' && !!crypto.subtle

const bigEndian = (value: number) => new Uint8Array([value >>> 24, (value >>> 16) & 255, (value >>> 8) & 255, value & 255])
const browserDigest = async (text: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)))

function rustDigest(wasm: WasmExports, text: string, algo: Algo): Uint8Array {
  if (algo === 'sha256') return wasm.sha256(encoder.encode(text))
  if (algo === 'crc32') return bigEndian(wasm.crc32(encoder.encode(text)))
  return bigEndian(algo === 'fnv1a' ? wasm.fnv1a_hash(text) : wasm.simple_hash(text))
}

/** Hashes in Rust as soon as it has loaded, in the browser until then, and counts the bits each edit changes. */
export function useHash() {
  const wasm = useRef<WasmExports | null>(null)
  const sequence = useRef(0)
  const [state, setState] = useState(initial)
  const [rust, setRust] = useState<'loading' | 'ready' | 'missing'>('loading')

  const run = useCallback((message: string, algo: Algo) => {
    const id = ++sequence.current
    const commit = (digest: Uint8Array) => {
      if (id !== sequence.current) return
      setState(old => {
        const same = old.digest !== null && old.algo === algo && old.digest.length === digest.length
        // Only an edit is counted: the same message hashed again keeps what the last edit changed
        const edited = same && old.of !== message
        const count = edited ? bitDifference(old.digest!, digest) : same ? old.count : null
        return {
          ...old,
          message,
          algo,
          digest,
          of: message,
          count,
          history: edited ? [...old.history, count!] : old.algo === algo ? old.history : [],
          edit: old.edit + (edited ? 1 : 0),
          error: null
        }
      })
    }
    const fail = () => id === sequence.current && setState(old => ({ ...old, message, error: 'Hashing failed. Edit the message to try again.' }))
    if (wasm.current) {
      const digest = rustDigest(wasm.current, message, algo)
      commit(digest)
      if (algo !== 'sha256') return
      if (!hasSubtle()) return setState(old => ({ ...old, match: 'rust-only' }))
      browserDigest(message).then(own => {
        const match = bitDifference(own, digest) === 0 ? 'match' : 'differ'
        if (id === sequence.current) setState(old => (old.match === match ? old : { ...old, match }))
      }, fail)
    } else if (algo === 'sha256' && hasSubtle()) {
      setState(old => ({ ...old, message }))
      browserDigest(message).then(commit, fail)
    } else {
      setState(old => ({ ...old, message }))
    }
  }, [])

  // Takes the Rust build up when it arrives, for whatever the message is by then
  const latest = useRef(state)
  useEffect(() => {
    latest.current = state
  }, [state])
  const load = useCallback(() => {
    loadWasm().then(
      loaded => {
        wasm.current = loaded
        setRust('ready')
        const { message, algo, digest } = latest.current
        if (digest === null) return run(message, algo)
        const own = rustDigest(loaded, message, 'sha256')
        setState(old => ({ ...old, match: !hasSubtle() ? 'rust-only' : old.message === message && bitDifference(own, digest) === 0 ? 'match' : old.match }))
      },
      () => {
        setRust('missing')
        setState(old => ({ ...old, match: 'browser-only', error: hasSubtle() ? null : 'SHA-256 is not available here. Open this page over HTTPS and try again.' }))
      }
    )
  }, [run])
  // The first digest comes from the browser, which is ready before Rust is
  useEffect(() => {
    if (hasSubtle()) browserDigest(MESSAGE).then(digest => setState(old => (old.digest || old.message !== MESSAGE ? old : { ...old, digest })))
    load()
  }, [load])

  const reset = useCallback(() => {
    sequence.current += 1
    setState(old => ({ ...initial, edit: old.edit, match: old.match }))
    run(MESSAGE, 'sha256')
  }, [run])

  return { state, run, rust, reset, retry: () => { setRust('loading'); load() } }
}

const CHECKS: Record<Match, string> = {
  match: 'Rust and the browser agree',
  differ: 'Rust and the browser differ',
  pending: 'checking',
  'browser-only': 'the browser only',
  'rust-only': 'Rust only'
}

export function hashRows({ message, algo, digest, history, match }: HashState): LedgerRow[] {
  const average = history.reduce((sum, count) => sum + count, 0) / history.length / ((digest?.length ?? 32) * 8)
  return [
    { key: 'Message', value: `${encoder.encode(message).length} bytes` },
    { key: 'Edits', value: history.length ? `${history.length}, changing ${(average * 100).toFixed(1)}% on average` : 'none yet' },
    { key: 'Hashed by', value: algo === 'sha256' ? CHECKS[match] : 'Rust', signal: match === 'differ' && algo === 'sha256' ? 'change' : undefined }
  ]
}

const quoted = (char: string) => (char === ' ' ? 'a space' : `“${char}”`)
const printable = /^[\p{L}\p{N}\p{P}\p{S} ]$/u

/** Flips one bit of one character, keeping the result something that can be read. */
export function flipOneBit(message: string): { message: string; note: string } | null {
  const chars = Array.from(message)
  const options: [number, number, string][] = []
  chars.forEach((char, index) => {
    const code = char.codePointAt(0)!
    // The low six bits of a code point sit in one byte of its UTF-8 form
    for (let bit = 0; bit < (code < 128 ? 7 : 6); bit += 1) {
      const next = String.fromCodePoint(code ^ (1 << bit))
      if (printable.test(char) && printable.test(next) && next.trim()) options.push([index, bit, next])
    }
  })
  if (!options.length) return null
  const [index, bit, next] = options[Math.floor(Math.random() * options.length)]
  const note = `Bit ${bit + 1} of character ${index + 1}: ${quoted(chars[index])} became ${quoted(next)}.`
  chars[index] = next
  return { message: chars.join(''), note }
}

interface HashChapterProps {
  state: HashState
  rust: 'loading' | 'ready' | 'missing'
  run: (message: string, algo: Algo) => void
  retry: () => void
  note: string | null
  onNote: (note: string | null) => void
  onFlip: () => void
  onReset: () => void
  // The byte picked out on the wall
  hot: number | null
  onHot: (byte: number | null) => void
}

export const HashChapter = memo(function HashChapter({ state, rust, run, retry, note, onNote, onFlip, onReset, hot, onHot }: HashChapterProps) {
  const { message, algo, digest, error } = state
  useShortcut('f', 'Flip one bit of the message', onFlip)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    run(message, algo)
  }

  return (
    <>
      <p>A hash turns a message of any length into a digest of fixed length. SHA-256 gives 256 bits, and each diamond is one of them: filled for 1, hollow for 0.</p>
      <form className="crypto-form" onSubmit={submit}>
        <TextField
          label="Message"
          value={message}
          onChange={text => {
            onNote(null)
            run(text, algo)
          }}>
          <p>Entropy {shannonEntropy(message).toFixed(1)} bits per character</p>
        </TextField>
        <Segmented
          label="Hash"
          value={algo}
          options={rust === 'missing' ? ALGOS.slice(0, 1) : ALGOS.map(option => ({ ...option, disabled: rust === 'loading' && option.value !== 'sha256' }))}
          onChange={next => {
            onNote(null)
            run(message, next)
          }}
        />
        {rust === 'missing' && (
          <Actions>
            <span>The Rust build did not load, so the three checksums are missing.</span>
            <Button onClick={retry}>Try again</Button>
          </Actions>
        )}
        <Actions>
          <Button onClick={onFlip}>Flip one bit</Button>
          <Button onClick={onReset}>Reset</Button>
          {note && <span role="status">{note}</span>}
        </Actions>
      </form>
      {error && (
        <p role="alert" data-signal="change">
          {error}
        </p>
      )}
      <div className="demo-field crypto-output">
        <p>{algo === 'sha256' ? 'Digest' : 'Checksum'}, in hex</p>
        <code className="crypto-hex" onPointerLeave={() => onHot(null)}>
          {digest &&
            Array.from(digest, (byte, index) => (
              <span key={index} data-hot={hot === index || undefined} onPointerEnter={event => event.pointerType === 'mouse' && onHot(index)}>
                {byte.toString(16).padStart(2, '0')}
              </span>
            ))}
        </code>
      </div>
      <p>Change a single letter and about half the bits flip. Nothing in the new digest says how small the edit was, or which letter it touched. The line under the wall marks every edit you make, and for SHA-256 the marks gather round the middle: 128 bits on average, and seldom outside 104 to 152.</p>
      <p>CRC32, FNV-1a and djb2 are checksums. They catch accidents and were never meant to resist anyone. Pick djb2 and change the last letter, and only a few of its 32 bits move.</p>
    </>
  )
})
