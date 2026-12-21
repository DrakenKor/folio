import type { WasmExports } from '@/lib/wasm'

// JavaScript twins of the Rust primitives in wasm/src/image.rs: the same passes
// over the same rows with the same arithmetic, so the two outputs are identical.
// Rust takes four pixels per step with SIMD, JavaScript takes one. Edges repeat
// the nearest pixel, sums round with floor(x + 0.5), alpha is never modified, and
// each call works in place with a few rows of scratch.

type Pixels = Uint8ClampedArray | Uint8Array

// Blur weights are integers that add up to exactly UNIT, so a flat area stays flat
const SHIFT = 15
const UNIT = 1 << SHIFT
const HALF = UNIT / 2
const MAX_REACH = 96

// One 32-bit read per pixel instead of four: red is the low byte, alpha the high one
const words = (data: Pixels) => new Uint32Array(data.buffer, data.byteOffset, data.length / 4)

const validImage = (data: Pixels, w: number, h: number) => w > 0 && h > 0 && data.length === w * h * 4

// Rounds three sums that already include the 0.5, clamps them and keeps the pixel's alpha
const pack = (r: number, g: number, b: number, pixel: number) =>
  Math.max(0, Math.min(255, r)) | (Math.max(0, Math.min(255, g)) << 8) | (Math.max(0, Math.min(255, b)) << 16) | (pixel & 0xff000000)

// Finds a source row in a buffer of the last `count` rows; rows past an edge repeat the edge
const ringSlot = (h: number, count: number, stride: number) => (y: number) => (Math.min(Math.max(y, 0), h - 1) % count) * stride

// Copies row y to `to`, with its end pixels repeated `pad` times on either side
function loadRow(px: Uint32Array, y: number, w: number, pad: number, rows: Uint32Array, to: number): void {
  const start = to + pad
  rows.set(px.subarray(y * w, (y + 1) * w), start)
  rows.fill(rows[start], to, start)
  rows.fill(rows[start + w - 1], start + w, start + w + pad)
}

// One output row: each pixel is the weighted sum of the pixels at the tap offsets
function convolveRow(rows: Uint32Array, centre: number, taps: Int32Array, weights: Float64Array, half: number, out: Uint32Array, to: number, w: number): void {
  for (let x = 0; x < w; x++) {
    let r = half
    let g = half
    let b = half
    for (let t = 0; t < taps.length; t++) {
      const p = rows[taps[t] + x]
      const k = weights[t]
      r += k * (p & 255)
      g += k * ((p >>> 8) & 255)
      b += k * ((p >>> 16) & 255)
    }
    out[to + x] = pack(r, g, b, rows[centre + x])
  }
}

export function convolve(data: Pixels, w: number, h: number, kernel: ArrayLike<number>, ksize: number, divisor: number, bias: number): void {
  if (!validImage(data, w, h) || ksize % 2 === 0 || kernel.length !== ksize * ksize) return
  const px = words(data)
  const pad = (ksize - 1) / 2
  const stride = w + 2 * pad
  // Zero cells are left out on both sides
  const cells = Array.from(kernel, (value, i) => ({ value, i })).filter(cell => cell.value !== 0)
  const weights = Float64Array.from(cells, cell => cell.value / (divisor === 0 ? 1 : divisor))
  const taps = new Int32Array(cells.length)
  // The last ksize source rows, so writing a row never disturbs one still to be read
  const rows = new Uint32Array(stride * ksize)
  const slot = ringSlot(h, ksize, stride)
  let loaded = 0
  for (let y = 0; y < h; y++) {
    for (; loaded <= Math.min(y + pad, h - 1); loaded++) loadRow(px, loaded, w, pad, rows, slot(loaded))
    cells.forEach(({ i }, t) => {
      taps[t] = slot(y + Math.floor(i / ksize) - pad) + (i % ksize)
    })
    convolveRow(rows, slot(y) + pad, taps, weights, bias + 0.5, px, y * w, w)
  }
}

export function colorMatrix(data: Pixels, m: ArrayLike<number>): void {
  if (m.length !== 20) return
  const px = words(data)
  const [rr, rg, rb, ra, r1, gr, gg, gb, ga, g1, br, bg, bb, ba, b1] = Array.from(m)
  for (let i = 0; i < px.length; i++) {
    const p = px[i]
    const r = p & 255
    const g = (p >>> 8) & 255
    const b = (p >>> 16) & 255
    const a = p >>> 24
    px[i] = pack(
      0.5 + rr * r + rg * g + rb * b + ra * a + r1,
      0.5 + gr * r + gg * g + gb * b + ga * a + g1,
      0.5 + br * r + bg * g + bb * b + ba * a + b1,
      p
    )
  }
}

// The weight i pixels from the centre, for i from 0 to the blur's reach, in units of 1 / UNIT
export function gaussianWeights(sigma: number): Int32Array {
  const reach = Math.min(Math.ceil(3 * sigma), MAX_REACH)
  const curve = Array.from({ length: reach + 1 }, (_, i) => Math.exp(-(i * i) / (2 * sigma * sigma)))
  const total = curve.reduce((sum, v) => sum + 2 * v, -1)
  const weights = Int32Array.from(curve, v => Math.floor((v / total) * UNIT + 0.5))
  // Rounding can leave the total a little off; the centre takes up the difference
  weights[0] += UNIT + weights[0] - 2 * weights.reduce((sum, v) => sum + v, 0)
  return weights
}

// One output row of either pass. Tap i reads the pixels at before[i] and after[i],
// which share a weight, so each pair is added before it is multiplied.
function blurRow(rows: Uint32Array, before: Int32Array, after: Int32Array, weights: Int32Array, out: Uint32Array, to: number, w: number): void {
  const centre = before[0]
  const k0 = weights[0]
  for (let x = 0; x < w; x++) {
    const c = rows[centre + x]
    let r = HALF + Math.imul(k0, c & 255)
    let g = HALF + Math.imul(k0, (c >>> 8) & 255)
    let b = HALF + Math.imul(k0, (c >>> 16) & 255)
    for (let i = 1; i < weights.length; i++) {
      const p = rows[before[i] + x]
      const q = rows[after[i] + x]
      const k = weights[i]
      // Red and blue of both pixels in one addition; the sums stay inside 16 bits
      const rb = (p & 0xff00ff) + (q & 0xff00ff)
      r = (r + Math.imul(k, rb & 0xffff)) | 0
      g = (g + Math.imul(k, ((p >>> 8) & 255) + ((q >>> 8) & 255))) | 0
      b = (b + Math.imul(k, rb >>> 16)) | 0
    }
    out[to + x] = (r >> SHIFT) | ((g >> SHIFT) << 8) | ((b >> SHIFT) << 16) | (c & 0xff000000)
  }
}

export function gaussianBlur(data: Pixels, w: number, h: number, sigma: number): void {
  if (!validImage(data, w, h) || !Number.isFinite(sigma) || sigma <= 0) return
  const px = words(data)
  const weights = gaussianWeights(sigma)
  const reach = weights.length - 1
  const span = 2 * reach + 1
  const line = new Uint32Array(w + 2 * reach)
  const left = Int32Array.from(weights, (_, i) => reach - i)
  const right = Int32Array.from(weights, (_, i) => reach + i)
  // The last `span` rows after the horizontal pass: all that the vertical pass reads
  const rows = new Uint32Array(w * span)
  const slot = ringSlot(h, span, w)
  const above = new Int32Array(weights.length)
  const below = new Int32Array(weights.length)
  let loaded = 0
  for (let y = 0; y < h; y++) {
    for (; loaded <= Math.min(y + reach, h - 1); loaded++) {
      loadRow(px, loaded, w, reach, line, 0)
      blurRow(line, left, right, weights, rows, slot(loaded), w)
    }
    for (let i = 0; i <= reach; i++) {
      above[i] = slot(y - i)
      below[i] = slot(y + i)
    }
    blurRow(rows, above, below, weights, px, y * w, w)
  }
}

// Brightness of one row in thousandths, with one repeated pixel at either end
function lumaRow(px: Uint32Array, y: number, w: number, luma: Int32Array, to: number): void {
  for (let x = 0; x < w; x++) {
    const p = px[y * w + x]
    luma[to + x + 1] = 299 * (p & 255) + 587 * ((p >>> 8) & 255) + 114 * ((p >>> 16) & 255)
  }
  luma[to] = luma[to + 1]
  luma[to + w + 1] = luma[to + w]
}

function sobelRow(luma: Int32Array, over: number, row: number, under: number, px: Uint32Array, to: number, w: number): void {
  for (let x = 0; x < w; x++) {
    const a = over + x
    const b = row + x
    const c = under + x
    const gx = luma[a + 2] + 2 * luma[b + 2] + luma[c + 2] - luma[a] - 2 * luma[b] - luma[c]
    const gy = luma[c] + 2 * luma[c + 1] + luma[c + 2] - luma[a] - 2 * luma[a + 1] - luma[a + 2]
    const v = Math.sqrt(gx * gx + gy * gy) / 1000 + 0.5
    px[to + x] = pack(v, v, v, px[to + x])
  }
}

export function sobel(data: Pixels, w: number, h: number): void {
  if (!validImage(data, w, h)) return
  const px = words(data)
  const stride = w + 2
  const luma = new Int32Array(stride * 3)
  const slot = ringSlot(h, 3, stride)
  let loaded = 0
  for (let y = 0; y < h; y++) {
    for (; loaded <= Math.min(y + 1, h - 1); loaded++) lumaRow(px, loaded, w, luma, slot(loaded))
    sobelRow(luma, slot(y - 1), slot(y), slot(y + 1), px, y * w, w)
  }
}

export type FilterId = 'blur' | 'sharpen' | 'edges' | 'emboss' | 'greyscale' | 'sepia' | 'invert' | 'brightness' | 'contrast' | 'custom'

export type FilterCall =
  | { primitive: 'convolve'; kernel: number[]; ksize: number; divisor: number; bias: number }
  | { primitive: 'colorMatrix'; m: number[] }
  | { primitive: 'gaussianBlur'; sigma: number }
  | { primitive: 'sobel' }

const ALPHA_ROW = [0, 0, 0, 1, 0]

function matrix(r: number[], g: number[], b: number[]): FilterCall {
  return { primitive: 'colorMatrix', m: [...r, ...g, ...b, ...ALPHA_ROW] }
}

export function filterCall(id: FilterId, amount: number, custom?: { kernel: number[]; ksize: number; divisor: number }): FilterCall {
  switch (id) {
    case 'blur':
      return { primitive: 'gaussianBlur', sigma: amount / 2 }
    case 'sharpen': {
      const s = amount
      return { primitive: 'convolve', kernel: [0, -s, 0, -s, 1 + 4 * s, -s, 0, -s, 0], ksize: 3, divisor: 1, bias: 0 }
    }
    case 'emboss': {
      const d = amount
      return { primitive: 'convolve', kernel: [-2 * d, -d, 0, -d, 1, d, 0, d, 2 * d], ksize: 3, divisor: 1, bias: 0 }
    }
    case 'edges':
      return { primitive: 'sobel' }
    case 'greyscale':
      return matrix([0.299, 0.587, 0.114, 0, 0], [0.299, 0.587, 0.114, 0, 0], [0.299, 0.587, 0.114, 0, 0])
    case 'sepia':
      return matrix([0.393, 0.769, 0.189, 0, 0], [0.349, 0.686, 0.168, 0, 0], [0.272, 0.534, 0.131, 0, 0])
    case 'invert':
      return matrix([-1, 0, 0, 0, 255], [0, -1, 0, 0, 255], [0, 0, -1, 0, 255])
    case 'brightness': {
      const off = 255 * amount
      return matrix([1, 0, 0, 0, off], [0, 1, 0, 0, off], [0, 0, 1, 0, off])
    }
    case 'contrast': {
      const k = 1 + amount
      const off = 127.5 * (1 - k)
      return matrix([k, 0, 0, 0, off], [0, k, 0, 0, off], [0, 0, k, 0, off])
    }
    case 'custom': {
      if (!custom) throw new Error('filterCall: the custom filter needs a kernel')
      return { primitive: 'convolve', kernel: custom.kernel, ksize: custom.ksize, divisor: custom.divisor, bias: 0 }
    }
  }
}

export function runJs(call: FilterCall, data: Pixels, w: number, h: number): void {
  switch (call.primitive) {
    case 'convolve':
      return convolve(data, w, h, call.kernel, call.ksize, call.divisor, call.bias)
    case 'colorMatrix':
      return colorMatrix(data, call.m)
    case 'gaussianBlur':
      return gaussianBlur(data, w, h, call.sigma)
    case 'sobel':
      return sobel(data, w, h)
  }
}

export function runRust(
  wasm: Pick<WasmExports, 'convolve' | 'color_matrix' | 'gaussian_blur' | 'sobel'>,
  call: FilterCall,
  data: Pixels,
  w: number,
  h: number,
): void {
  // wasm-bindgen copies the slice in and back out; a Uint8Array view over the
  // same buffer makes the result land in the caller's array
  const bytes = data instanceof Uint8ClampedArray ? new Uint8Array(data.buffer, data.byteOffset, data.length) : data
  switch (call.primitive) {
    case 'convolve':
      return wasm.convolve(bytes, w, h, call.kernel, call.ksize, call.divisor, call.bias)
    case 'colorMatrix':
      return wasm.color_matrix(bytes, call.m)
    case 'gaussianBlur':
      return wasm.gaussian_blur(bytes, w, h, call.sigma)
    case 'sobel':
      return wasm.sobel(bytes, w, h)
  }
}
