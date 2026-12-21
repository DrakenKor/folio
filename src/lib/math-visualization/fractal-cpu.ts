import { clamp } from './tokens'

export type Family = 'mandelbrot' | 'julia' | 'burning-ship' | 'newton'

export interface Plane {
  family: Family
  julia: [number, number]
  relaxation: number
  iterations: number
  smooth: boolean
}

// The same numbers as src/shaders/fractal.glsl
const BAILOUT = 65536
const NEAR = 1e-6
export const ROOTS: [number, number][] = [
  [1, 0],
  [-0.5, 0.8660254],
  [-0.5, -0.8660254]
]
// A Newton answer carries its root: root * ROOT + steps
export const ROOT = 4096

// Steps of Newton's method before the point is at a root, or -1
function newton(re: number, im: number, relaxation: number, iterations: number): number {
  let before = 1
  for (let n = 0; n < iterations; n++) {
    const ar = re * re - im * im
    const ai = 2 * re * im
    const fr = ar * re - ai * im - 1
    const fi = ar * im + ai * re
    const m = 3 * (ar * ar + ai * ai)
    if (m < 1e-12) return -1
    re -= (relaxation * (fr * ar + fi * ai)) / m
    im -= (relaxation * (fi * ar - fr * ai)) / m
    let gap = Infinity
    let root = 0
    for (let k = 0; k < 3; k++) {
      const away = (re - ROOTS[k][0]) ** 2 + (im - ROOTS[k][1]) ** 2
      if (away < gap) {
        gap = away
        root = k
      }
    }
    if (gap < NEAR) {
      const a = Math.log(Math.min(before, 1) + 1e-12)
      const b = Math.log(gap + 1e-14)
      return root * ROOT + n + clamp((Math.log(NEAR) - a) / Math.min(b - a, -1e-4), 0, 1)
    }
    before = gap
  }
  return -1
}

/** Steps before a point escapes, with a fraction when smooth, or -1 if it does not. */
export function follow({ family, julia, relaxation, iterations, smooth }: Plane, re: number, im: number): number {
  if (family === 'newton') return newton(re, im, relaxation, iterations)
  if (family === 'mandelbrot') {
    const x = re - 0.25
    const q = x * x + im * im
    if (q * (q + x) < 0.25 * im * im || (re + 1) ** 2 + im * im < 0.0625) return -1
  }
  let zr = family === 'julia' ? re : 0
  let zi = family === 'julia' ? im : 0
  const cr = family === 'julia' ? julia[0] : re
  const ci = family === 'julia' ? julia[1] : family === 'burning-ship' ? -im : im
  let seenR = zr
  let seenI = zi
  let check = 8
  for (let n = 0; n < iterations; n++) {
    const next = zr * zr - zi * zi + cr
    zi = (family === 'burning-ship' ? Math.abs(2 * zr * zi) : 2 * zr * zi) + ci
    zr = next
    const size = zr * zr + zi * zi
    if (size > BAILOUT) return smooth ? n + 2 - Math.log2(0.5 * Math.log2(size)) : n + 1
    if (zr === seenR && zi === seenI) return -1
    if (n === check) {
      seenR = zr
      seenI = zi
      check *= 2
    }
  }
  return -1
}

export interface Picture {
  plane: Plane
  // The complex number in the middle, and complex units per CSS pixel
  x: number
  y: number
  unit: number
  // CSS pixels
  width: number
  height: number
  // The step count that runs the palette end to end
  span: number
  colors: [number, number, number][]
}

// CSS pixels to a sample: a rough picture at once, then finer ones over it
const LEVELS = [8, 4, 2, 1]

const step = (from: number, to: number, x: number) => {
  const t = clamp((x - from) / (to - from), 0, 1)
  return t * t * (3 - 2 * t)
}

/** The shader's picture worked out in JavaScript, a few milliseconds at a time. */
export class CpuPicture {
  readonly canvas = document.createElement('canvas')
  private picture: Picture | null = null
  private level = 0
  private row = 0
  private counts = new Float32Array(0)

  get done(): boolean {
    return !this.picture || this.level >= LEVELS.length
  }

  start(picture: Picture): void {
    this.picture = picture
    this.level = 0
    this.row = 0
  }

  // Work until this time. True when a new picture is on the canvas.
  work(until: number): boolean {
    let fresh = false
    while (this.picture && !this.done && performance.now() < until) {
      const { plane, x, y, unit, width, height } = this.picture
      const size = LEVELS[this.level]
      const columns = Math.ceil(width / size)
      const rows = Math.ceil(height / size)
      // One more each way, so every sample has a neighbour to measure against
      const stride = columns + 1
      if (this.counts.length < stride * (rows + 1)) this.counts = new Float32Array(stride * (rows + 1))
      const im = y - ((this.row + 0.5) * size - height / 2) * unit
      for (let column = 0; column < stride; column++) {
        this.counts[this.row * stride + column] = follow(plane, x + ((column + 0.5) * size - width / 2) * unit, im)
      }
      this.row += 1
      if (this.row <= rows) continue
      this.shade(columns, rows, size)
      this.row = 0
      this.level += 1
      fresh = true
    }
    return fresh
  }

  private shade(columns: number, rows: number, size: number): void {
    const { plane, span, colors } = this.picture!
    const { canvas, counts } = this
    canvas.width = columns
    canvas.height = rows
    const context = canvas.getContext('2d')
    if (!context) return
    const image = context.createImageData(columns, rows)
    const { data } = image
    const roots = plane.family === 'newton'
    for (let row = 0; row < rows; row++) {
      for (let column = 0; column < columns; column++) {
        const at = row * (columns + 1) + column
        const to = (row * columns + column) * 4
        data[to + 3] = 255
        if (counts[at] < 0) continue
        const root = roots ? Math.floor(counts[at] / ROOT) : 0
        const count = counts[at] - root * ROOT
        const across = (counts[at + 1] % ROOT) - count
        const down = (counts[at + columns + 1] % ROOT) - count
        // Per CSS pixel, so contours keep their weight while the picture is rough
        const spacing = Math.max(Math.hypot(across, down) / size, 0.0001)
        const whole = Math.abs(count - Math.round(count)) / spacing
        const line = (1 - step(0.3, 1.4, whole)) * (1 - step(0.08, 0.35, spacing))
        const wave = Math.cos(2 * Math.PI * count) * (1 - step(0.05, 0.5, spacing))
        let tone: number
        let gain = 1
        if (roots) {
          tone = (root + 1) / 3
          gain = plane.smooth ? 0.62 * Math.exp(-0.11 * count) * (1 + 0.3 * wave) + 0.24 * line : 0.7 * Math.exp(-0.11 * Math.floor(count))
        } else {
          const x = Math.max(count, 0)
          tone = (Math.sqrt(x / span) * x) / (x + 4)
          if (plane.smooth) tone = tone * (1 + 0.3 * wave) + step(0.5, 4, x) * 0.2 * line
        }
        const place = clamp(tone, 0, 1) * (colors.length - 1)
        const i = Math.floor(place)
        const from = colors[i]
        const next = colors[Math.min(i + 1, colors.length - 1)]
        for (let channel = 0; channel < 3; channel++) {
          data[to + channel] = (from[channel] + (next[channel] - from[channel]) * (place - i)) * gain
        }
      }
    }
    context.putImageData(image, 0, 0)
  }
}
