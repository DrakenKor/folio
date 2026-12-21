import { measure, mulberry32 } from './bench'
import { runJs, runRust } from './image-filters'
import type { FilterCall } from './image-filters'
import { loadWasm, wasmInfo } from './wasm'
import type { WasmExports } from './wasm'

// One engine per worker, named when the worker is created. They are kept apart
// because growing WebAssembly memory slows every typed-array loop in the same
// thread, which would count against JavaScript.
export type Engine = 'rust' | 'js'

export type ImageRequest =
  // The picture to filter. Drawn at w x h and read once; later runs reuse the pixels.
  | { type: 'source'; bitmap: ImageBitmap; w: number; h: number }
  | { type: 'run'; id: number; call: FilterCall; picture: boolean; digest: boolean }
  // The size sweep: bench.ts on a seeded square image
  | { type: 'measure'; id: number; call: FilterCall; size: number }

export type ImageReply =
  | { type: 'status'; wasm: boolean; rawBytes: number | null }
  | { type: 'result'; id: number; bitmap: ImageBitmap | null; ms: number; digest: number | null }
  | { type: 'error'; id: number; message: string }

const scope = self as unknown as {
  name: string
  postMessage(message: ImageReply, transfer?: Transferable[]): void
  onmessage: ((event: MessageEvent<ImageRequest>) => void) | null
}

const engine = scope.name as Engine
// The load starts once; a failure is remembered and reported in the status
const ready: Promise<WasmExports | null> = engine === 'rust' ? loadWasm().catch(() => null) : Promise.resolve(null)

let source = new Uint8ClampedArray(0)
let work = new Uint8ClampedArray(0)
let width = 0
let height = 0

function readSource(bitmap: ImageBitmap, w: number, h: number) {
  const ctx = new OffscreenCanvas(w, h).getContext('2d', { willReadFrequently: true })!
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  source = ctx.getImageData(0, 0, w, h).data
  if (work.length !== source.length) work = new Uint8ClampedArray(source.length)
  width = w
  height = h
}

// Equal digests mean equal pictures, so the two workers can compare without sending pixels
function digest(data: Uint8ClampedArray | Uint8Array): number {
  const pixels = new Uint32Array(data.buffer, data.byteOffset, data.length / 4)
  let hash = 0
  for (let i = 0; i < pixels.length; i++) hash = Math.imul(hash ^ pixels[i], 0x01000193)
  return hash
}

function apply(wasm: WasmExports | null, call: FilterCall, data: Uint8ClampedArray | Uint8Array, w: number, h: number) {
  if (wasm) runRust(wasm, call, data, w, h)
  else runJs(call, data, w, h)
}

// One timed call. For Rust the span includes the copy into and out of WebAssembly memory.
async function run(msg: Extract<ImageRequest, { type: 'run' }>, wasm: WasmExports | null) {
  work.set(source)
  const start = performance.now()
  apply(wasm, msg.call, work, width, height)
  const ms = performance.now() - start
  const bitmap = msg.picture ? await createImageBitmap(new ImageData(work, width, height)) : null
  scope.postMessage({ type: 'result', id: msg.id, bitmap, ms, digest: msg.digest ? digest(work) : null }, bitmap ? [bitmap] : [])
}

async function sample(msg: Extract<ImageRequest, { type: 'measure' }>, wasm: WasmExports | null) {
  const { call, size } = msg
  const next = mulberry32(size)
  const base = new Uint8Array(size * size * 4)
  for (let i = 0; i < base.length; i++) base[i] = i % 4 === 3 ? 255 : Math.floor(next() * 256)
  const side = {
    id: engine,
    label: engine,
    prepare: () => base.slice(),
    run: (data: Uint8Array) => {
      apply(wasm, call, data, size, size)
      return data
    }
  }
  const result = await measure([side], { samples: size >= 4096 ? 5 : size >= 2048 ? 7 : 15 })
  scope.postMessage({ type: 'result', id: msg.id, bitmap: null, ms: result.stats[engine].median, digest: digest(side.run(side.prepare())) })
}

scope.onmessage = async event => {
  const msg = event.data
  if (msg.type === 'source') return readSource(msg.bitmap, msg.w, msg.h)
  const wasm = await ready
  try {
    if (engine === 'rust' && !wasm) throw new Error('WebAssembly is unavailable')
    if (msg.type === 'run') await run(msg, wasm)
    else await sample(msg, wasm)
  } catch (e) {
    scope.postMessage({ type: 'error', id: msg.id, message: e instanceof Error ? e.message : String(e) })
  }
}

// Announce the load as soon as it settles, before any request arrives
if (engine === 'rust') {
  void ready.then(wasm => scope.postMessage({ type: 'status', wasm: wasm !== null, rawBytes: wasmInfo()?.rawBytes ?? null }))
}
