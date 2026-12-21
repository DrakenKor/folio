import nodeCrypto from 'node:crypto'
import { describe, expect, it } from 'vitest'
import { mulberry32 } from '@/lib/bench'
import { getWorkload, sha256Js, workloads } from '@/lib/bench-workloads'
import { loadWasmFromDisk } from './helpers/wasm-from-disk'

const wasm = await loadWasmFromDisk()
const hasBinary = wasm !== null && typeof wasm.mandelbrot_rows === 'function' && typeof wasm.nbody === 'function'

const encoder = new TextEncoder()
const hex = (b: Uint8Array) => Buffer.from(b).toString('hex')

function bytes(n: number): Uint8Array {
  const rng = mulberry32(7)
  return Uint8Array.from({ length: n }, () => Math.floor(rng() * 256))
}

describe('sha256Js', () => {
  it('matches the known digest of "abc"', () => {
    expect(hex(sha256Js(encoder.encode('abc')))).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  })

  it('matches node:crypto across padding boundaries', () => {
    for (const n of [0, 55, 56, 64, 1000]) {
      const data = bytes(n)
      expect(hex(sha256Js(data))).toBe(nodeCrypto.createHash('sha256').update(data).digest('hex'))
    }
  })
})

describe.skipIf(!hasBinary)('JavaScript twins agree with the Rust binary', () => {
  const cases: [string, number][] = [
    ['mandelbrot', 64],
    ['nbody', 40],
    ['matrix', 24],
    ['sieve', 20_000],
    ['sort', 2_000],
    ['tiny-calls', 1_000],
    ['strings-reverse', 5_000],
    ['strings-count', 5_000],
  ]

  it.each(cases)('%s at size %i', async (id, size) => {
    const built = getWorkload(id)!.build(size, wasm)
    expect(built.sides.map(s => s.id)).toEqual(['rust', 'js'])
    const [rust, js] = await Promise.all(built.sides.map(s => s.run(s.prepare?.())))
    expect(built.agree(rust, js).ok).toBe(true)
  })

  it('sha256 matches at a few KB', () => {
    const data = bytes(3000)
    expect(hex(wasm!.sha256(data))).toBe(hex(sha256Js(data)))
  })
})

describe.skipIf(!hasBinary)('recordings', () => {
  const recorded = workloads.filter(w => w.record)

  it.each(recorded.map(w => [w.id, w] as const))('%s ends on the same picture for both engines', (_id, w) => {
    const size = w.minSize
    const [rust, js] = (['rust', 'js'] as const).map(side => w.record!(size, side, wasm))
    expect(rust.kind).toBe(js.kind)
    for (const [key, value] of Object.entries(rust)) {
      const other = (js as Record<string, unknown>)[key]
      if (value instanceof Float32Array) {
        const far = value.findIndex((v, i) => Math.abs(v - (other as Float32Array)[i]) > 1e-3)
        expect(far).toBe(-1)
      } else expect(other).toEqual(value)
    }
  })
})
