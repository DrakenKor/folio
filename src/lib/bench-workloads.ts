// The benchmark registry and the JavaScript twins. Each twin copies the Rust
// export's loop order and semantics and is written the way a careful person
// would write it: typed arrays, no allocation in inner loops.

import { agree, measure, mulberry32, timeBatch, timerStep } from './bench'
import type { Agreement, Side } from './bench'
import { loadWasm, wasmInfo } from './wasm'
import type { WasmExports } from './wasm'

export type Engine = 'rust' | 'js'

// What a lane draws: the workload's input until an engine has run, then what that engine made of it.
export type Picture =
  // Escape counts of a square image
  | { kind: 'plane'; width: number; data: Uint8Array | null }
  // The left-hand matrix and the product, both square
  | { kind: 'heat'; width: number; input: Float32Array; output: Float32Array | null }
  // The numbers from 0 up: which strike first crossed each one out, 0 for never, and the strike each prime starts at
  | { kind: 'spiral'; order: Uint16Array | null; rounds: { prime: number; from: number }[]; strikes: number }
  // x, y pairs for every body, one frame per step with the start first
  | { kind: 'bodies'; count: number; frames: Float32Array }
  // The array after each sorted block, with the input first
  | { kind: 'bars'; count: number; frames: Float32Array; touched: Uint16Array }
  // One dot per ten-thousandth of the calls
  | { kind: 'dots' }
  // One character per cell, and the engine's word count up to each
  | { kind: 'text'; input: string[]; output: string[] | null; counts: number[] | null }

// One engine's run as the visible race plays it, and how long the engine takes over the whole job.
export interface Recording { picture: Picture; ms: number }

export interface Workload {
  id: string
  label: string
  defaultSize: number
  minSize: number
  maxSize: number
  sizeLabel: (size: number) => string
  group: 'main' | 'small' | 'crypto'
  build: (size: number, wasm: WasmExports | null) => {
    sides: Side<any, any>[]
    agree: (a: any, b: any) => Agreement
  }
  // The input, drawn before any run
  picture?: (size: number) => Picture
  // One untimed run by one engine, kept step by step where the job has steps
  record?: (size: number, side: Engine, wasm: WasmExports | null) => Picture
}

// Exports only this benchmark calls
type BenchExports = WasmExports & { sieve_strike(composite: Uint8Array, p: number): void }

const fmt = (n: number) => n.toLocaleString('en-US')

function need(wasm: WasmExports | null): BenchExports {
  if (!wasm) throw new Error('The WebAssembly module is not available')
  return wasm as BenchExports
}

function seededFloats(n: number, seed: number, lo: number, hi: number): Float64Array {
  const rng = mulberry32(seed)
  const out = new Float64Array(n)
  for (let i = 0; i < n; i++) out[i] = lo + (hi - lo) * rng()
  return out
}

// Nearest-neighbour sample of a square size x size grid, at most `max` per side.
function sampleGrid<T extends Uint8Array | Float32Array>(src: ArrayLike<number>, size: number, max: number, Grid: new (n: number) => T): { width: number; data: T } {
  const width = Math.min(size, max)
  const data = new Grid(width * width)
  for (let y = 0; y < width; y++) {
    const row = Math.floor((y * size) / width) * size
    for (let x = 0; x < width; x++) data[y * width + x] = src[row + Math.floor((x * size) / width)]
  }
  return { width, data }
}

// ---------------------------------------------------------------------------
// Mandelbrot

export function mandelbrotRowsJs(width: number, height: number, maxIter: number, y0: number, y1: number, out: Uint8Array): void {
  for (let y = y0; y < y1; y++) {
    const cy = -1.5 + (3.0 * y) / height
    for (let x = 0; x < width; x++) {
      const cx = -2.2 + (3.0 * x) / width
      let zx = 0
      let zy = 0
      let i = 0
      while (i < maxIter && zx * zx + zy * zy <= 4.0) {
        const t = zx * zx - zy * zy + cx
        zy = 2.0 * zx * zy + cy
        zx = t
        i++
      }
      out[y * width + x] = i < 255 ? i : 255
    }
  }
}

const MANDEL_ITER = 255
const PLANE_MAX = 768

const mandelbrot: Workload = {
  id: 'mandelbrot',
  label: 'Mandelbrot',
  defaultSize: 512,
  minSize: 256,
  maxSize: 2048,
  sizeLabel: n => `${n} x ${n}`,
  group: 'main',
  build(size, wasm) {
    const alloc = () => new Uint8Array(size * size)
    const sides: Side<Uint8Array, Uint8Array>[] = []
    if (wasm) sides.push({ id: 'rust', label: 'Rust', prepare: alloc, run: out => { wasm.mandelbrot(size, size, MANDEL_ITER, out); return out } })
    sides.push({ id: 'js', label: 'JavaScript', prepare: alloc, run: out => { mandelbrotRowsJs(size, size, MANDEL_ITER, 0, size, out); return out } })
    return { sides, agree: agree.exact }
  },
  picture: size => ({ kind: 'plane', width: Math.min(size, PLANE_MAX), data: null }),
  record(size, side, wasm) {
    const out = new Uint8Array(size * size)
    if (side === 'rust') need(wasm).mandelbrot(size, size, MANDEL_ITER, out)
    else mandelbrotRowsJs(size, size, MANDEL_ITER, 0, size, out)
    return { kind: 'plane', ...sampleGrid(out, size, PLANE_MAX, Uint8Array) }
  },
}

// ---------------------------------------------------------------------------
// N-body

export function nbodyJs(positions: Float64Array, velocities: Float64Array, masses: Float64Array, steps: number, dt: number): void {
  const n = masses.length
  const acc = new Float64Array(2 * n)
  for (let s = 0; s < steps; s++) {
    for (let i = 0; i < n; i++) {
      const xi = positions[2 * i]
      const yi = positions[2 * i + 1]
      let ax = 0
      let ay = 0
      for (let j = 0; j < n; j++) {
        if (j === i) continue
        const dx = positions[2 * j] - xi
        const dy = positions[2 * j + 1] - yi
        const d2 = dx * dx + dy * dy + 0.01
        const inv = masses[j] / (d2 * Math.sqrt(d2))
        ax += dx * inv
        ay += dy * inv
      }
      acc[2 * i] = ax
      acc[2 * i + 1] = ay
    }
    for (let i = 0; i < n; i++) {
      velocities[2 * i] += acc[2 * i] * dt
      velocities[2 * i + 1] += acc[2 * i + 1] * dt
      positions[2 * i] += velocities[2 * i] * dt
      positions[2 * i + 1] += velocities[2 * i + 1] * dt
    }
  }
}

const NBODY_STEPS = 50
const NBODY_DT = 0.01

const DISC = 9

// A seeded disc of bodies, each started at the speed that would hold it in orbit.
function nbodyInputs(n: number) {
  const rng = mulberry32(0xb0d1e5)
  const positions = new Float64Array(2 * n)
  const velocities = new Float64Array(2 * n)
  const masses = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const r = DISC * Math.sqrt(rng())
    const angle = 2 * Math.PI * rng()
    const speed = Math.sqrt(n * r) / DISC
    positions[2 * i] = r * Math.cos(angle)
    positions[2 * i + 1] = r * Math.sin(angle)
    velocities[2 * i] = -speed * Math.sin(angle)
    velocities[2 * i + 1] = speed * Math.cos(angle)
    masses[i] = 0.5 + rng()
  }
  return { positions, velocities, masses }
}

const nbody: Workload = {
  id: 'nbody',
  label: 'N-body gravity',
  defaultSize: 1000,
  minSize: 250,
  maxSize: 4000,
  sizeLabel: n => `${fmt(n)} bodies`,
  group: 'main',
  build(size, wasm) {
    const { positions, velocities, masses } = nbodyInputs(size)
    const fresh = () => ({ p: positions.slice(), v: velocities.slice() })
    const sides: Side<{ p: Float64Array; v: Float64Array }, Float64Array>[] = []
    if (wasm) sides.push({ id: 'rust', label: 'Rust', prepare: fresh, run: ({ p, v }) => { wasm.nbody(p, v, masses, NBODY_STEPS, NBODY_DT); return p } })
    sides.push({ id: 'js', label: 'JavaScript', prepare: fresh, run: ({ p, v }) => { nbodyJs(p, v, masses, NBODY_STEPS, NBODY_DT); return p } })
    return { sides, agree: agree.relative(1e-9) }
  },
  picture: size => ({ kind: 'bodies', count: size, frames: Float32Array.from(nbodyInputs(size).positions) }),
  record(size, side, wasm) {
    const { positions, velocities, masses } = nbodyInputs(size)
    const rust = side === 'rust' ? need(wasm) : null
    const frames = new Float32Array((NBODY_STEPS + 1) * 2 * size)
    frames.set(positions)
    for (let step = 1; step <= NBODY_STEPS; step++) {
      if (rust) rust.nbody(positions, velocities, masses, 1, NBODY_DT)
      else nbodyJs(positions, velocities, masses, 1, NBODY_DT)
      frames.set(positions, step * 2 * size)
    }
    return { kind: 'bodies', count: size, frames }
  },
}

// ---------------------------------------------------------------------------
// Matrix multiply

export function matrixMultiplyJs(a: Float64Array, b: Float64Array, rowsA: number, colsA: number, colsB: number): Float64Array {
  const result = new Float64Array(rowsA * colsB)
  for (let i = 0; i < rowsA; i++) {
    for (let j = 0; j < colsB; j++) {
      let sum = 0
      for (let k = 0; k < colsA; k++) sum += a[i * colsA + k] * b[k * colsB + j]
      result[i * colsB + j] = sum
    }
  }
  return result
}

const HEAT_MAX = 384

const leftMatrix = (n: number) => seededFloats(n * n, 0xa11, 0, 1)
const rightMatrix = (n: number) => seededFloats(n * n, 0xb22, 0, 1)

const matrix: Workload = {
  id: 'matrix',
  label: 'Matrix multiply',
  defaultSize: 384,
  minSize: 64,
  maxSize: 768,
  sizeLabel: n => `${n} x ${n}`,
  group: 'main',
  build(n, wasm) {
    const a = leftMatrix(n)
    const b = rightMatrix(n)
    const sides: Side<undefined, Float64Array>[] = []
    if (wasm) sides.push({ id: 'rust', label: 'Rust', run: () => wasm.matrix_multiply(a, b, n, n, n) })
    sides.push({ id: 'js', label: 'JavaScript', run: () => matrixMultiplyJs(a, b, n, n, n) })
    return { sides, agree: agree.relative(1e-9) }
  },
  picture(n) {
    const { width, data } = sampleGrid(leftMatrix(n), n, HEAT_MAX, Float32Array)
    return { kind: 'heat', width, input: data, output: null }
  },
  record(n, side, wasm) {
    const a = leftMatrix(n)
    const b = rightMatrix(n)
    const product = side === 'rust' ? need(wasm).matrix_multiply(a, b, n, n, n) : matrixMultiplyJs(a, b, n, n, n)
    const { width, data } = sampleGrid(product, n, HEAT_MAX, Float32Array)
    return { kind: 'heat', width, input: sampleGrid(a, n, HEAT_MAX, Float32Array).data, output: data }
  },
}

// ---------------------------------------------------------------------------
// Prime sieve

export function sieveJs(limit: number): Uint32Array {
  if (limit < 2) return new Uint32Array(0)
  const composite = new Uint8Array(limit + 1)
  for (let p = 2; p * p <= limit; p++) {
    if (composite[p]) continue
    for (let i = p * p; i <= limit; i += p) composite[i] = 1
  }
  let count = 0
  for (let i = 2; i <= limit; i++) if (!composite[i]) count++
  const primes = new Uint32Array(count)
  let k = 0
  for (let i = 2; i <= limit; i++) if (!composite[i]) primes[k++] = i
  return primes
}

// One round of the sieve: crosses out the multiples of p, from p squared up.
export function sieveStrikeJs(composite: Uint8Array, p: number): void {
  for (let i = p * p; i < composite.length; i += p) composite[i] = 1
}

export const SPIRAL = 10_000

const sieve: Workload = {
  id: 'sieve',
  label: 'Prime sieve',
  defaultSize: 10_000_000,
  minSize: 100_000,
  maxSize: 50_000_000,
  sizeLabel: n => `up to ${fmt(n)}`,
  group: 'main',
  build(limit, wasm) {
    const sides: Side<undefined, Uint32Array>[] = []
    if (wasm) sides.push({ id: 'rust', label: 'Rust', run: () => wasm.prime_sieve(limit) })
    sides.push({ id: 'js', label: 'JavaScript', run: () => sieveJs(limit) })
    return { sides, agree: agree.exact }
  },
  picture: () => ({ kind: 'spiral', order: null, rounds: [], strikes: 1 }),
  // The same sieve over the first 10,000 numbers, one round at a time.
  record(_limit, side, wasm) {
    const rust = side === 'rust' ? need(wasm) : null
    const composite = new Uint8Array(SPIRAL + 1)
    const order = new Uint16Array(SPIRAL + 1)
    const rounds: { prime: number; from: number }[] = []
    let strikes = 0
    for (let p = 2; p * p <= SPIRAL; p++) {
      if (composite[p]) continue
      if (rust) rust.sieve_strike(composite, p)
      else sieveStrikeJs(composite, p)
      rounds.push({ prime: p, from: strikes })
      for (let i = p * p; i <= SPIRAL; i += p) {
        strikes++
        if (composite[i] && !order[i]) order[i] = strikes
      }
    }
    return { kind: 'spiral', order, rounds, strikes }
  },
}

// ---------------------------------------------------------------------------
// Sort

const unsorted = (n: number) => seededFloats(n, 0x5027, 0, 1e6)
const BARS_MAX = 512

function buildSort(size: number, wasm: WasmExports | null) {
  const base = unsorted(size)
  const sides: Side<Float64Array, Float64Array>[] = []
  if (wasm) sides.push({ id: 'rust', label: 'Rust', prepare: () => base.slice(), run: arr => { wasm.sort_array(arr); return arr } })
  sides.push({ id: 'js', label: 'JavaScript', prepare: () => base.slice(), run: arr => arr.sort() })
  return { sides, agree: agree.exact }
}

function sortPicture(size: number): Picture {
  const frames = Float32Array.from(unsorted(Math.min(size, BARS_MAX)))
  return { kind: 'bars', count: frames.length, frames, touched: new Uint16Array(1) }
}

// The first elements, sorted by the engine in blocks that double: each step merges a little more of
// the next block into the sorted run before it.
function recordSort(size: number, side: Engine, wasm: WasmExports | null): Picture {
  const rust = side === 'rust' ? need(wasm) : null
  const values = unsorted(Math.min(size, BARS_MAX))
  const n = values.length
  const step = n > 128 ? 32 : 4
  const frames: Float64Array[] = [values.slice()]
  const touched = [0]
  for (let block = 8; block < 2 * n; block *= 2) {
    for (let at = 0; at < n; at += step) {
      const start = at - (at % block)
      const spans = block <= step
        ? Array.from({ length: step / block }, (_, i) => [at + i * block, at + (i + 1) * block])
        : [[start, start + block / 2 + (at - start + step) / 2]]
      for (const [from, to] of spans) {
        const run = values.subarray(Math.min(from, n), Math.min(to, n))
        if (rust) rust.sort_array(run)
        else run.sort()
      }
      frames.push(values.slice())
      touched.push(Math.max(touched[touched.length - 1], Math.min(n, at + step)))
    }
  }
  const all = new Float32Array(frames.length * n)
  frames.forEach((frame, i) => all.set(frame, i * n))
  return { kind: 'bars', count: n, frames: all, touched: Uint16Array.from(touched) }
}

const sort: Workload = {
  id: 'sort',
  label: 'Sort',
  defaultSize: 1_000_000,
  minSize: 10_000,
  maxSize: 4_000_000,
  sizeLabel: n => `${fmt(n)} numbers`,
  group: 'main',
  build: buildSort,
  picture: sortPicture,
  record: recordSort,
}

// ---------------------------------------------------------------------------
// Small work and strings

function fibJs(n: number): number {
  if (n <= 1) return n
  let a = 0
  let b = 1
  for (let i = 2; i <= n; i++) {
    const t = a + b
    a = b
    b = t
  }
  return b
}

const tinyCalls: Workload = {
  id: 'tiny-calls',
  label: 'Tiny calls',
  defaultSize: 1_000_000,
  minSize: 100_000,
  maxSize: 1_000_000,
  sizeLabel: n => `${fmt(n)} calls`,
  group: 'small',
  build(calls, wasm) {
    const sides: Side<undefined, number>[] = []
    if (wasm) {
      sides.push({
        id: 'rust',
        label: 'Rust',
        run: () => {
          let sum = 0
          for (let i = 0; i < calls; i++) sum += Number(wasm.fibonacci(10))
          return sum
        },
      })
    }
    sides.push({
      id: 'js',
      label: 'JavaScript',
      run: () => {
        let sum = 0
        for (let i = 0; i < calls; i++) sum += fibJs(10)
        return sum
      },
    })
    return { sides, agree: agree.exact }
  },
  picture: () => ({ kind: 'dots' }),
  record: () => ({ kind: 'dots' }),
}

// With the spaces below, one character in seven is not ASCII: accented, CJK and astral.
const WORDS = [
  'array', 'byte', 'cache', 'café', 'copy', 'début', 'heap', 'loop', 'memory', 'naïve',
  'résumé', 'rust', 'sort', 'stack', '中文', '文字', '𝑥𝑦', 'pointer', 'élan', 'float',
]

// A seeded string of `chars` code points. One space in eight is not ASCII.
function seededText(chars: number): string {
  const rng = mulberry32(0x57a1)
  const units = new Uint16Array(chars * 2)
  let n = 0
  let points = 0
  while (points < chars) {
    const space = rng()
    const word = WORDS[Math.floor(rng() * WORDS.length)] + (space < 0.06 ? '\u3000' : space < 0.12 ? '\u00a0' : ' ')
    for (const character of word) {
      if (points++ === chars) break
      for (let i = 0; i < character.length; i++) units[n++] = character.charCodeAt(i)
    }
  }
  return unitsToString(units, n)
}

// The passage a lane shows: 14 lines of 24 characters.
const PASSAGE = 24 * 14
const firstPoints = (s: string) => Array.from(s.slice(0, 2 * PASSAGE)).slice(0, PASSAGE)
const lastPoints = (s: string) => Array.from(s.slice(-2 * PASSAGE)).slice(-PASSAGE)

function unitsToString(units: Uint16Array, length: number): string {
  const parts: string[] = []
  for (let i = 0; i < length; i += 8192) parts.push(String.fromCharCode(...units.subarray(i, Math.min(length, i + 8192))))
  return parts.join('')
}

export function reverseStringJs(s: string): string {
  const n = s.length
  const out = new Uint16Array(n)
  let w = n
  for (let i = 0; i < n; ) {
    const c = s.charCodeAt(i)
    if (c >= 0xd800 && c < 0xdc00 && i + 1 < n) {
      const d = s.charCodeAt(i + 1)
      if (d >= 0xdc00 && d < 0xe000) {
        w -= 2
        out[w] = c
        out[w + 1] = d
        i += 2
        continue
      }
    }
    out[--w] = c
    i++
  }
  return unitsToString(out, n)
}

// Unicode White_Space, which is what Rust's split_whitespace uses.
function isSpace(c: number): boolean {
  return (c >= 9 && c <= 13) || c === 32 || c === 0x85 || c === 0xa0 || c === 0x1680 ||
    (c >= 0x2000 && c <= 0x200a) || c === 0x2028 || c === 0x2029 || c === 0x202f || c === 0x205f || c === 0x3000
}

export function countWordsJs(s: string): number {
  let words = 0
  let inWord = false
  for (let i = 0; i < s.length; i++) {
    const space = isSpace(s.charCodeAt(i))
    if (!space && !inWord) words++
    inWord = !space
  }
  return words
}

const stringsReverse: Workload = {
  id: 'strings-reverse',
  label: 'Reverse a string',
  defaultSize: 1_000_000,
  minSize: 100_000,
  maxSize: 2_000_000,
  sizeLabel: n => `${fmt(n)} characters`,
  group: 'small',
  build(chars, wasm) {
    const text = seededText(chars)
    const sides: Side<undefined, string>[] = []
    if (wasm) sides.push({ id: 'rust', label: 'Rust', run: () => wasm.reverse_string(text) })
    sides.push({ id: 'js', label: 'JavaScript', run: () => reverseStringJs(text) })
    return { sides, agree: agree.exact }
  },
  picture: size => ({ kind: 'text', input: lastPoints(seededText(size)), output: null, counts: null }),
  record(size, side, wasm) {
    const text = seededText(size)
    const reversed = side === 'rust' ? need(wasm).reverse_string(text) : reverseStringJs(text)
    return { kind: 'text', input: lastPoints(text), output: firstPoints(reversed), counts: null }
  },
}

const stringsCount: Workload = {
  id: 'strings-count',
  label: 'Count words',
  defaultSize: 1_000_000,
  minSize: 100_000,
  maxSize: 2_000_000,
  sizeLabel: n => `${fmt(n)} characters`,
  group: 'small',
  build(chars, wasm) {
    const text = seededText(chars)
    const sides: Side<undefined, number>[] = []
    if (wasm) sides.push({ id: 'rust', label: 'Rust', run: () => wasm.count_words(text) })
    sides.push({ id: 'js', label: 'JavaScript', run: () => countWordsJs(text) })
    return { sides, agree: agree.exact }
  },
  picture: () => ({ kind: 'text', input: firstPoints(seededText(PASSAGE)), output: null, counts: null }),
  record(_size, side, wasm) {
    const passage = firstPoints(seededText(PASSAGE))
    const count = side === 'rust' ? need(wasm).count_words : countWordsJs
    return { kind: 'text', input: passage, output: passage, counts: passage.map((_, i) => count(passage.slice(0, i + 1).join(''))) }
  },
}

const sortSmall: Workload = {
  id: 'sort-small',
  label: 'Small sort',
  defaultSize: 100,
  minSize: 100,
  maxSize: 100,
  sizeLabel: n => `${n} numbers`,
  group: 'small',
  build: buildSort,
  picture: sortPicture,
  record: recordSort,
}

// ---------------------------------------------------------------------------
// SHA-256

const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
])

function compress(h: Uint32Array, w: Uint32Array, buf: Uint8Array, end: number): void {
  for (let off = 0; off < end; off += 64) {
    for (let t = 0; t < 16; t++) {
      const j = off + t * 4
      w[t] = (buf[j] << 24) | (buf[j + 1] << 16) | (buf[j + 2] << 8) | buf[j + 3]
    }
    for (let t = 16; t < 64; t++) {
      const x = w[t - 15]
      const y = w[t - 2]
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3)
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10)
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0
    }
    let a = h[0] | 0
    let b = h[1] | 0
    let c = h[2] | 0
    let d = h[3] | 0
    let e = h[4] | 0
    let f = h[5] | 0
    let g = h[6] | 0
    let hh = h[7] | 0
    for (let t = 0; t < 64; t++) {
      const S1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7))
      const ch = (e & f) ^ (~e & g)
      const t1 = (hh + S1 + ch + K[t] + w[t]) | 0
      const S0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10))
      const maj = (a & b) ^ (a & c) ^ (b & c)
      const t2 = (S0 + maj) | 0
      hh = g
      g = f
      f = e
      e = (d + t1) | 0
      d = c
      c = b
      b = a
      a = (t1 + t2) | 0
    }
    h[0] = (h[0] + a) | 0
    h[1] = (h[1] + b) | 0
    h[2] = (h[2] + c) | 0
    h[3] = (h[3] + d) | 0
    h[4] = (h[4] + e) | 0
    h[5] = (h[5] + f) | 0
    h[6] = (h[6] + g) | 0
    h[7] = (h[7] + hh) | 0
  }
}

export function sha256Js(data: Uint8Array): Uint8Array {
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19])
  const w = new Uint32Array(64)
  const len = data.length
  const full = len - (len % 64)
  compress(h, w, data.subarray(0, full), full)

  const rest = len - full
  const tail = new Uint8Array(rest + 9 <= 64 ? 64 : 128)
  tail.set(data.subarray(full))
  tail[rest] = 0x80
  const view = new DataView(tail.buffer)
  view.setUint32(tail.length - 8, Math.floor(len / 0x20000000))
  view.setUint32(tail.length - 4, (len << 3) >>> 0)
  compress(h, w, tail, tail.length)

  const out = new Uint8Array(32)
  const outView = new DataView(out.buffer)
  for (let i = 0; i < 8; i++) outView.setUint32(i * 4, h[i])
  return out
}

const sha256: Workload = {
  id: 'sha256',
  label: 'SHA-256',
  defaultSize: 1,
  minSize: 1,
  maxSize: 64,
  sizeLabel: n => `${n} MB`,
  group: 'crypto',
  build(megabytes, wasm) {
    const words = new Uint32Array((megabytes * 1024 * 1024) / 4)
    const rng = mulberry32(0x5ba256)
    for (let i = 0; i < words.length; i++) words[i] = rng() * 4294967296
    const data = new Uint8Array(words.buffer)
    const sides: Side<undefined, Uint8Array>[] = []
    if (wasm) sides.push({ id: 'rust', label: 'Rust', run: () => wasm.sha256(data) })
    sides.push({ id: 'js', label: 'JavaScript', run: () => sha256Js(data) })
    if (typeof crypto !== 'undefined' && crypto.subtle) {
      sides.push({
        id: 'subtle',
        label: "The browser's crypto.subtle",
        run: async () => new Uint8Array(await crypto.subtle.digest('SHA-256', data as BufferSource)),
      })
    }
    return { sides, agree: agree.exact }
  },
}

// ---------------------------------------------------------------------------
// Registry

export const workloads: Workload[] = [mandelbrot, nbody, matrix, sieve, sort, tinyCalls, stringsReverse, stringsCount, sortSmall, sha256]

export function getWorkload(id: string): Workload | undefined {
  return workloads.find(w => w.id === id)
}

// ---------------------------------------------------------------------------
// Message host shared by the worker and the main-thread fallback

export type HostMessage =
  | { type: 'status' }
  | { type: 'run'; id: number; workload: string; size: number; samples?: number; record?: boolean }

// Milliseconds one whole run takes, after a short warm-up. Sets the pace of the visible race.
async function paceOf(side: Side<unknown, unknown>): Promise<number> {
  const now = () => performance.now()
  let warm = false
  for (let n = 1; ; ) {
    const span = await timeBatch(side, n, now)
    if (span >= 100 || (span >= 25 && warm)) return span / n
    if (span >= 25) warm = true
    else n *= 2
  }
}

export function createBenchHost(post: (message: unknown, transfer?: Transferable[]) => void) {
  let cancelled = false
  const ready = loadWasm().then(
    wasm => ({ wasm, error: undefined as string | undefined }),
    (e: unknown) => ({ wasm: null, error: e instanceof Error ? e.message : String(e) }),
  )

  return {
    cancel() {
      cancelled = true
    },
    async handle(msg: HostMessage): Promise<void> {
      const { wasm, error } = await ready
      if (msg.type === 'status') {
        post({ type: 'status', wasm: wasm !== null, error, info: wasmInfo(), timerMs: timerStep() })
        return
      }
      cancelled = false
      try {
        const w = getWorkload(msg.workload)
        if (!w) throw new Error(`Unknown workload: ${msg.workload}`)
        const size = Math.min(w.maxSize, Math.max(w.minSize, Math.round(msg.size)))
        const built = w.build(size, wasm)

        if (msg.record && w.record) {
          const lanes: Record<string, Recording> = {}
          for (const side of built.sides) {
            lanes[side.id] = { picture: w.record(size, side.id as Engine, wasm), ms: await paceOf(side) }
          }
          const buffers = Object.values(lanes).flatMap(lane => Object.values(lane.picture).filter(v => ArrayBuffer.isView(v)).map(v => v.buffer))
          post({ type: 'recording', id: msg.id, lanes }, buffers as Transferable[])
        }

        const result = await measure(built.sides, {
          agree: built.agree,
          samples: msg.samples,
          onSample: (side, ms, index) => post({ type: 'sample', id: msg.id, side, ms, index }),
          shouldCancel: () => cancelled,
        })
        post({ type: 'result', id: msg.id, result: { ...result, workload: w.id, size } })
      } catch (e) {
        post({ type: 'error', id: msg.id, message: e instanceof Error ? e.message : String(e) })
      }
    },
  }
}
