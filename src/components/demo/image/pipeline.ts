import type { FilterCall } from '@/lib/image-filters'
import type { Engine, ImageReply, ImageRequest } from '@/lib/image.worker'

export const MAX_EDGE = 4096
const PREVIEW_EDGE = 1024
// A drag previews at a smaller size once a full run takes longer than this
const LIVE_MS = 50

export interface Rect {
  x: number
  y: number
  w: number
  h: number
}

// Contain logic: the largest rectangle of the picture's aspect inside the box, as near to the point (cx, cy) as fits
function fit(box: Rect, w: number, h: number, cx = box.x + box.w / 2, cy = box.y + box.h / 2): Rect {
  if (!w || !h || box.w <= 0 || box.h <= 0) return { x: box.x, y: box.y, w: 0, h: 0 }
  const scale = Math.min(box.w / w, box.h / h)
  const width = w * scale
  const height = h * scale
  return {
    x: Math.min(Math.max(cx - width / 2, box.x), box.x + box.w - width),
    y: Math.min(Math.max(cy - height / 2, box.y), box.y + box.h - height),
    w: width,
    h: height
  }
}

const BAR = 56
const GUTTER = 24
// The seam's labels sit in this band above the picture
const LABELS = 28
const STRIP = 64
const LEDGER = { width: 300, height: 108 }
const RAIL = 320 + 2 * GUTTER

/**
 * Where the picture goes, in the canvas's CSS pixels, so that it never sits
 * under the ledger, the strip or the rail. On a desktop the ledger can go
 * beside the picture or below it: whichever leaves the picture larger. With
 * the chrome hidden the picture takes the whole stage.
 */
export function place(width: number, height: number, w: number, h: number, phone: boolean, bare: boolean): Rect {
  if (bare) return fit({ x: 0, y: 0, w: width, h: height }, w, h)
  const top = BAR + LABELS
  if (phone) {
    // On its side, or zoomed, a narrow screen has more room beside the ledger than above it
    const above = fit({ x: 0, y: top, w: width, h: height - top - STRIP - LEDGER.height }, w, h)
    const beside = fit({ x: LEDGER.width, y: top, w: width - LEDGER.width - GUTTER / 2, h: height - top - STRIP }, w, h)
    return above.w >= beside.w ? above : beside
  }
  const right = width - RAIL
  const bottom = height - STRIP
  const beside = fit({ x: LEDGER.width + GUTTER, y: top, w: right - LEDGER.width - GUTTER, h: bottom - top }, w, h, width / 2)
  const above = fit({ x: GUTTER, y: top, w: right - GUTTER, h: bottom - LEDGER.height - top }, w, h, width / 2)
  return above.w > beside.w ? above : beside
}

export const edgeSize = (w: number, h: number, edge: number): [number, number] => {
  const scale = Math.min(1, edge / Math.max(w, h))
  return [Math.max(1, Math.round(w * scale)), Math.max(1, Math.round(h * scale))]
}

function canvasOf(w: number, h: number) {
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')!
  ctx.imageSmoothingQuality = 'high'
  return { canvas, ctx }
}

// Filters leave alpha alone, which would hide their work wherever a picture is
// transparent. Such a picture is laid on black or white, whichever shows it better.
function backing(bitmap: ImageBitmap): string | null {
  const { ctx } = canvasOf(64, 64)
  ctx.drawImage(bitmap, 0, 0, 64, 64)
  const { data } = ctx.getImageData(0, 0, 64, 64)
  let alpha = 0
  let light = 0
  for (let i = 0; i < data.length; i += 4) {
    alpha += data[i + 3]
    light += ((data[i] + data[i + 1] + data[i + 2]) / 3) * (data[i + 3] / 255)
  }
  if (alpha >= 255 * 64 * 64) return null
  return light > alpha / 2 ? '#000000' : '#ffffff'
}

// An opaque picture with its long edge capped at 4096 px
export async function decode(blob: Blob): Promise<ImageBitmap> {
  const bitmap = await createImageBitmap(blob)
  const [w, h] = edgeSize(bitmap.width, bitmap.height, MAX_EDGE)
  const fill = backing(bitmap)
  if (w === bitmap.width && h === bitmap.height && !fill) return bitmap
  const { canvas, ctx } = canvasOf(w, h)
  ctx.fillStyle = fill ?? '#000000'
  ctx.fillRect(0, 0, w, h)
  ctx.drawImage(bitmap, 0, 0, w, h)
  bitmap.close()
  return createImageBitmap(canvas)
}

// Colour bars, greyscale ramps, line pairs, a zone plate, a hue sweep and a soft
// checkerboard: something for every filter to act on. Drawn here, so no file ships.
export function testChart(): Promise<ImageBitmap> {
  const w = 1536
  const h = 1024
  const { canvas, ctx } = canvasOf(w, h)
  const box = (fill: string | CanvasGradient, x: number, y: number, width: number, height: number) => {
    ctx.fillStyle = fill
    ctx.fillRect(x, y, width, height)
  }
  const ramp = (colours: string[], x0: number, y0: number, x1: number, y1: number) => {
    const gradient = ctx.createLinearGradient(x0, y0, x1, y1)
    colours.forEach((colour, i) => gradient.addColorStop(i / (colours.length - 1), colour))
    return gradient
  }
  // Three quarters of full strength, which leaves room to brighten
  const bars = ['#bfbfbf', '#bfbf00', '#00bfbf', '#00bf00', '#bf00bf', '#bf0000', '#0000bf', '#000000']
  bars.forEach((colour, i) => box(colour, (i * w) / 8, 0, w / 8, 256))
  box(ramp(['#000000', '#ffffff'], 0, 0, w, 0), 0, 256, w, 64)
  for (let i = 0; i < 16; i++) box(`rgb(${i * 17} ${i * 17} ${i * 17})`, i * 96, 320, 96, 64)
  // Upright lines over level ones, at 2, 4, 6, 8, 12 and 16 px a pair
  box('#ffffff', 0, 384, w, 192)
  ;[2, 4, 6, 8, 12, 16].forEach((pair, i) => {
    for (let at = 0; at < 96; at += pair) box('#000000', i * 256, 480 + at, 256, pair / 2)
    for (let at = 0; at < 256; at += pair) box('#000000', i * 256 + at, 384, pair / 2, 96)
  })
  const half = w / 2
  const plate = ctx.createImageData(half, 448)
  for (let i = 0; i < plate.data.length; i += 4) {
    const dx = ((i / 4) % half) - half / 2
    const dy = Math.floor(i / 4 / half) - 224
    plate.data.fill(Math.round(127.5 + 127.5 * Math.cos(0.0009 * (dx * dx + dy * dy))), i, i + 3)
    plate.data[i + 3] = 255
  }
  ctx.putImageData(plate, 0, 576)
  box(ramp(['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ff0000'], half, 0, w, 0), half, 576, half, 256)
  box(ramp(['#ffffff', '#ffffff00', '#00000000', '#000000'], 0, 576, 0, 832), half, 576, half, 256)
  for (let i = 0; i < 24 * 6; i++) box((i + Math.floor(i / 24)) % 2 ? '#a0a0a0' : '#606060', half + (i % 24) * 32, 832 + Math.floor(i / 24) * 32, 32, 32)
  return createImageBitmap(canvas)
}

export interface Job {
  id: number
  call: FilterCall
  engine: Engine | 'both'
  // The untouched picture, and the size the filter runs at
  original: ImageBitmap
  w: number
  h: number
  // Smaller than the visitor's chosen size, because a slider is moving
  preview: boolean
}

export interface Times {
  job: Job
  rustMs: number | null
  jsMs: number | null
  // Both engines ran and their pictures are the same
  same: boolean
}

interface Outcome {
  bitmap: ImageBitmap | null
  ms: number
  digest: number | null
}

/**
 * One engine's worker, one job in flight. A newer job replaces the one that is
 * waiting, so a moving slider never queues work, and a finished job is always
 * reported, so a moving slider always has a fresh picture.
 */
class EngineQueue {
  busy = false
  lastMs = 0
  private worker: Worker
  private waiting: Job | null = null
  private current: Job | null = null
  private loaded: { original: ImageBitmap; w: number; h: number } | null = null

  constructor(
    readonly engine: Engine,
    private onDone: (job: Job, outcome: Outcome) => void,
    private onError: (message: string) => void,
    onStatus?: (status: WorkerStatus) => void
  ) {
    this.worker = createEngine(engine)
    this.worker.onmessage = (event: MessageEvent<ImageReply>) => {
      const reply = event.data
      if (reply.type === 'status') return onStatus?.({ wasm: reply.wasm, rawBytes: reply.rawBytes })
      const job = this.current
      this.current = null
      this.busy = false
      if (reply.type === 'error') this.onError(reply.message)
      else if (job) {
        if (!job.preview) this.lastMs = reply.ms
        this.onDone(job, reply)
      }
      void this.flush()
    }
  }

  push(job: Job) {
    this.waiting = job
    void this.flush()
  }

  clear() {
    this.waiting = null
  }

  dispose() {
    this.worker.terminate()
  }

  private async flush(): Promise<void> {
    const job = this.waiting
    if (this.busy || !job) return
    this.waiting = null
    this.busy = true
    const { original, w, h } = job
    if (this.loaded?.original !== original || this.loaded.w !== w || this.loaded.h !== h) {
      try {
        const bitmap = await createImageBitmap(original)
        this.send({ type: 'source', bitmap, w, h }, [bitmap])
        this.loaded = { original, w, h }
      } catch {
        // The picture was replaced and closed while this job waited
        this.busy = false
        return this.flush()
      }
    }
    this.current = job
    const both = job.engine === 'both'
    this.send({ type: 'run', id: job.id, call: job.call, picture: !both || this.engine === 'rust', digest: both })
  }

  private send(message: ImageRequest, transfer: Transferable[] = []) {
    this.worker.postMessage(message, transfer)
  }
}

export const createEngine = (engine: Engine) =>
  new Worker(new URL('../../../lib/image.worker.ts', import.meta.url), { type: 'module', name: engine })

export interface WorkerStatus {
  wasm: boolean
  rawBytes: number | null
}

interface ClientEvents {
  onStatus: (status: WorkerStatus) => void
  onPicture: (job: Job, filtered: ImageBitmap) => void
  onTimes: (times: Times) => void
  onError: (message: string) => void
}

/**
 * Runs a job on one engine or both. With both, Rust's picture is shown as soon
 * as it is ready and the times follow once JavaScript has finished the same job.
 */
export class ImageClient {
  private rust: EngineQueue
  private js: EngineQueue
  private nextId = 0
  private shown = 0
  private engine: Job['engine'] = 'both'
  // Rust's results that JavaScript has not caught up with
  private ahead = new Map<number, Outcome>()

  constructor(private events: ClientEvents) {
    const done = (engine: Engine) => (job: Job, outcome: Outcome) => this.done(engine, job, outcome)
    this.rust = new EngineQueue('rust', done('rust'), events.onError, events.onStatus)
    this.js = new EngineQueue('js', done('js'), events.onError)
  }

  // The engine whose picture is on screen
  private lead(engine: Job['engine']) {
    return engine === 'js' ? this.js : this.rust
  }

  get busy() {
    return this.lead(this.engine).busy
  }

  // `dragging` lets a slow engine answer at a smaller size until the slider is let go
  run(call: FilterCall, engine: Job['engine'], original: ImageBitmap, edge: number, dragging = false) {
    this.engine = engine
    let [w, h] = edgeSize(original.width, original.height, edge)
    const preview = dragging && Math.max(w, h) > PREVIEW_EDGE && this.lead(engine).lastMs > LIVE_MS
    if (preview) {
      const full = w
      ;[w, h] = edgeSize(w, h, PREVIEW_EDGE)
      // The same blur on a smaller picture is a smaller blur in pixels
      if (call.primitive === 'gaussianBlur') call = { ...call, sigma: (call.sigma * w) / full }
    }
    const job: Job = { id: ++this.nextId, call, engine, original, w, h, preview }
    if (engine === 'js') this.rust.clear()
    else this.rust.push(job)
    if (engine === 'rust') this.js.clear()
    else this.js.push(job)
  }

  private done(engine: Engine, job: Job, outcome: Outcome) {
    if (outcome.bitmap) {
      if (job.id > this.shown) {
        this.shown = job.id
        this.events.onPicture(job, outcome.bitmap)
      } else outcome.bitmap.close()
    }
    if (job.engine !== this.engine) return
    if (job.engine !== 'both') {
      const ms = outcome.ms
      return this.events.onTimes({ job, rustMs: engine === 'rust' ? ms : null, jsMs: engine === 'js' ? ms : null, same: false })
    }
    const other = this.ahead.get(job.id)
    if (!other) return void this.ahead.set(job.id, outcome)
    for (const id of this.ahead.keys()) if (id <= job.id) this.ahead.delete(id)
    const [rust, js] = engine === 'rust' ? [outcome, other] : [other, outcome]
    this.events.onTimes({ job, rustMs: rust.ms, jsMs: js.ms, same: rust.digest === js.digest })
  }

  dispose() {
    this.rust.dispose()
    this.js.dispose()
  }
}
