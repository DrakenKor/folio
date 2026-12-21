// The pictures in the race lanes. A painter owns one canvas and draws a workload's picture at any
// moment t from 0, the untouched input in grey, to 1, everything the engine has done in its colour.

import type { Picture } from '@/lib/bench-workloads'

export type Rgb = [number, number, number]

type Of<K extends Picture['kind']> = Extract<Picture, { kind: K }>

export interface Painter {
  // Matches the backing store to the element, in device pixels
  resize(size: number): void
  paint(picture: Picture, t: number, tint: Rgb): void
}

const BONE: Rgb = [209, 209, 209]
const CELLS = 100
// World units from the centre of the N-body picture to its edge
const EXTENT = 10

export function parseColor(value: string, fallback: Rgb): Rgb {
  const hex = value.trim().match(/^#([0-9a-f]{6})$/i)
  if (!hex) return fallback
  const n = parseInt(hex[1], 16)
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255]
}

const css = ([r, g, b]: Rgb, alpha = 1) => `rgba(${Math.round(r)}, ${Math.round(g)}, ${Math.round(b)}, ${alpha})`
const toWhite = (c: Rgb, amount: number) => c.map(v => v + (255 - v) * amount) as Rgb
const clamp01 = (v: number) => Math.min(1, Math.max(0, v))

// Packs a colour for a Uint32 view of little-endian RGBA
const pack = ([r, g, b]: Rgb, level = 1) => (255 << 24) | ((b * level) << 16) | ((g * level) << 8) | (r * level)

function surface(width: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D; image: ImageData; pixels: Uint32Array } {
  const canvas = document.createElement('canvas')
  canvas.width = canvas.height = width
  const ctx = canvas.getContext('2d')!
  const image = ctx.createImageData(width, width)
  return { canvas, ctx, image, pixels: new Uint32Array(image.data.buffer) }
}

// Black outside, luminous escape contours, a white rim around the set.
function planePalette(tint: Rgb): Uint32Array {
  return Uint32Array.from({ length: 256 }, (_, v) => {
    if (v === 255) return pack([0, 0, 0])
    const level = clamp01((v - 3) / 9) * (0.7 + 0.3 * Math.cos(Math.log(v + 1) * 14))
    const white = clamp01((v - 13) / 36)
    return pack(tint.map(c => c * level * (1 - white) + 255 * white) as Rgb)
  })
}

// The cell of each number on a square spiral, with 1 near the centre.
let spiralCells: Uint16Array | null = null
function spiral(): Uint16Array {
  if (spiralCells) return spiralCells
  spiralCells = new Uint16Array(CELLS * CELLS + 1)
  let x = CELLS / 2 - 1
  let y = CELLS / 2
  let [dx, dy] = [1, 0]
  let length = 1
  let left = 1
  let turns = 0
  for (let n = 1; n <= CELLS * CELLS; n++) {
    spiralCells[n] = y * CELLS + x
    x += dx
    y += dy
    if (--left === 0) {
      ;[dx, dy] = [dy, -dx]
      if (++turns % 2 === 0) length++
      left = length
    }
  }
  return spiralCells
}

export function createPainter(canvas: HTMLCanvasElement): Painter {
  const ctx = canvas.getContext('2d')!
  // Images built once per picture and colour, and kept while the race plays
  let rasters: { picture: Picture; tint: string; input: HTMLCanvasElement | null; output: HTMLCanvasElement | null } | null = null
  let trail: { picture: Picture; tint: string; size: number; canvas: HTMLCanvasElement; drawn: number } | null = null
  let cells: ReturnType<typeof surface> | null = null

  // The finished rows over the untouched ones, with a bright line where the engine is working
  function rows(size: number, t: number, tint: Rgb, width: number, output: HTMLCanvasElement | null, input: HTMLCanvasElement | null) {
    const edge = Math.round(t * size)
    if (input && edge < size) ctx.drawImage(input, 0, (edge / size) * width, width, width - (edge / size) * width, 0, edge, size, size - edge)
    if (output && edge > 0) ctx.drawImage(output, 0, 0, width, (edge / size) * width, 0, 0, size, edge)
    if (t > 0 && t < 1) {
      ctx.fillStyle = css(toWhite(tint, 0.4))
      ctx.fillRect(0, edge, size, Math.max(1, Math.round(size / 400)))
    }
  }

  function paintPlane(p: Of<'plane'>, t: number, tint: Rgb, size: number) {
    if (p.data && (rasters?.picture !== p || rasters.tint !== css(tint))) {
      const { canvas, ctx, image, pixels } = surface(p.width)
      const palette = planePalette(tint)
      for (let i = 0; i < pixels.length; i++) pixels[i] = palette[p.data[i]]
      ctx.putImageData(image, 0, 0)
      rasters = { picture: p, tint: css(tint), input: null, output: canvas }
    }
    // The points still to compute, thinned to a lattice
    const pitch = size / 32
    const dot = Math.max(1, Math.round(size / 400))
    ctx.fillStyle = css(BONE, 0.3)
    for (let y = Math.floor((t * size) / pitch); y < 32; y++) {
      for (let x = 0; x < 32; x++) ctx.fillRect(Math.round((x + 0.5) * pitch), Math.round((y + 0.5) * pitch), dot, dot)
    }
    rows(size, t, tint, p.width, p.data && rasters ? rasters.output : null, null)
  }

  function paintHeat(p: Of<'heat'>, t: number, tint: Rgb, size: number) {
    if (rasters?.picture !== p || rasters.tint !== css(tint)) {
      const raster = (data: Float32Array, colour: Rgb, brightness: number) => {
        let sum = 0
        let squares = 0
        for (const v of data) {
          sum += v
          squares += v * v
        }
        const mean = sum / data.length
        const spread = 4.5 * Math.sqrt(Math.max(1e-12, squares / data.length - mean * mean))
        const { canvas, ctx, image, pixels } = surface(p.width)
        for (let i = 0; i < data.length; i++) {
          const level = clamp01((data[i] - mean) / spread + 0.5)
          const white = clamp01((level - 0.72) / 0.28) * brightness
          pixels[i] = pack(toWhite(colour, white * 0.85), level * level * brightness * 1.1 > 1 ? 1 : level * level * brightness * 1.1)
        }
        ctx.putImageData(image, 0, 0)
        return canvas
      }
      rasters = { picture: p, tint: css(tint), input: raster(p.input, BONE, 0.45), output: p.output && raster(p.output, tint, 1) }
    }
    ctx.imageSmoothingEnabled = false
    rows(size, t, tint, p.width, rasters.output, rasters.input)
  }

  // A CELLS x CELLS grid of crisp dots: one pixel each, scaled by a whole number, with the gaps ruled in black
  function dots(size: number, fill: (pixels: Uint32Array) => void) {
    cells ??= surface(CELLS)
    fill(cells.pixels)
    cells.ctx.putImageData(cells.image, 0, 0)
    const pitch = Math.max(1, Math.floor(size / CELLS))
    const gap = pitch > 1 ? Math.max(1, Math.round(pitch * 0.3)) : 0
    const at = Math.floor((size - pitch * CELLS + gap) / 2)
    ctx.imageSmoothingEnabled = false
    ctx.drawImage(cells.canvas, at, at, pitch * CELLS, pitch * CELLS)
    ctx.fillStyle = '#000000'
    for (let i = 1; gap && i <= CELLS; i++) {
      ctx.fillRect(at + i * pitch - gap, at, gap, pitch * CELLS)
      ctx.fillRect(at, at + i * pitch - gap, pitch * CELLS, gap)
    }
  }

  function paintSpiral(p: Of<'spiral'>, t: number, tint: Rgb, size: number) {
    const strike = Math.round(t * p.strikes)
    let round = p.rounds.length - 1
    while (round > 0 && p.rounds[round].from > strike) round--
    const prime = p.rounds[round]?.prime ?? 0
    // Below the square of the number being struck, whatever is still standing is prime
    const known = t === 1 ? Infinity : prime * prime
    const colours = { waiting: pack(BONE, 0.5), struck: pack(BONE, 0.09), prime: pack(tint) }
    const at = spiral()
    dots(size, pixels => {
      pixels[at[1]] = t > 0 ? colours.struck : colours.waiting
      for (let n = 2; n < at.length; n++) {
        const order = p.order ? p.order[n] : 0
        pixels[at[n]] = order && order <= strike ? colours.struck : t > 0 && n < known ? colours.prime : colours.waiting
      }
      if (t === 0 || t === 1) return
      for (let i = 0, n = prime * prime + (strike - p.rounds[round].from - 1) * prime; i < 90 && n >= prime * prime; i++, n -= prime) {
        if (n < at.length) pixels[at[n]] = pack(toWhite(tint, 0.5), 1 - i / 90)
      }
    })
  }

  function paintDots(t: number, tint: Rgb, size: number) {
    const done = Math.round(t * CELLS * CELLS)
    const colours = { waiting: pack(BONE, 0.3), done: pack(tint, 0.62) }
    dots(size, pixels => {
      for (let i = 0; i < pixels.length; i++) {
        const age = done - i
        pixels[i] = age <= 0 ? colours.waiting : t < 1 && age < 100 ? pack(toWhite(tint, 0.5 * (1 - age / 100))) : colours.done
      }
    })
  }

  function paintBodies(p: Of<'bodies'>, t: number, tint: Rgb, size: number) {
    const { count, frames } = p
    const steps = frames.length / (2 * count) - 1
    const at = (v: number) => (v / EXTENT + 1) * (size / 2)
    const moment = t * steps
    const whole = Math.floor(moment)
    if (trail?.picture !== p || trail.tint !== css(tint) || trail.size !== size || trail.drawn > whole) {
      const layer = trail?.canvas ?? document.createElement('canvas')
      layer.width = layer.height = size
      trail = { picture: p, tint: css(tint), size, canvas: layer, drawn: 0 }
    }
    if (trail.drawn < whole) {
      const layer = trail.canvas.getContext('2d')!
      layer.globalCompositeOperation = 'lighter'
      layer.strokeStyle = css(tint, count > 2000 ? 0.16 : 0.3)
      layer.lineWidth = Math.max(1, size / 500)
      for (; trail.drawn < whole; trail.drawn++) {
        const from = trail.drawn * 2 * count
        const to = from + 2 * count
        layer.beginPath()
        for (let i = 0; i < 2 * count; i += 2) {
          layer.moveTo(at(frames[from + i]), at(frames[from + i + 1]))
          layer.lineTo(at(frames[to + i]), at(frames[to + i + 1]))
        }
        layer.stroke()
      }
    }
    if (whole > 0) ctx.drawImage(trail.canvas, 0, 0)
    // Heads, between the two nearest steps
    const a = whole * 2 * count
    const b = Math.min(whole + 1, steps) * 2 * count
    const mix = moment - whole
    const dot = Math.max(1.5, (size / 411) * (count > 2000 ? 1.5 : 2.2))
    ctx.fillStyle = t === 0 ? css(BONE, 0.75) : css(toWhite(tint, 0.35))
    for (let i = 0; i < 2 * count; i += 2) {
      const x = frames[a + i] + (frames[b + i] - frames[a + i]) * mix
      const y = frames[a + i + 1] + (frames[b + i + 1] - frames[a + i + 1]) * mix
      ctx.fillRect(at(x) - dot / 2, at(y) - dot / 2, dot, dot)
    }
  }

  function paintBars(p: Of<'bars'>, t: number, tint: Rgb, size: number) {
    const { count, frames, touched } = p
    const frame = Math.round(t * (frames.length / count - 1))
    const gap = size / count >= 5 ? Math.round(size / count / 4) : 0
    for (let i = 0; i < count; i++) {
      const level = frames[frame * count + i] / 1e6
      const from = Math.round((i * size) / count)
      const to = Math.round(((i + 1) * size) / count)
      const height = Math.max(1, Math.round(level * size))
      ctx.fillStyle = i < touched[frame] ? css(toWhite(tint, clamp01(level - 0.75)), 0.18 + 0.82 * level) : css(BONE, 0.1 + 0.4 * level)
      ctx.fillRect(from, size - height, to - from - gap, height)
    }
  }

  function paintText(p: Of<'text'>, t: number, tint: Rgb, size: number) {
    const columns = 24
    const lines = Math.ceil(p.input.length / columns)
    const done = p.output ? Math.round(t * p.input.length) : 0
    const cell = size / columns
    const line = size / lines
    ctx.font = `${Math.min(cell * 1.45, line * 0.8)}px ${getComputedStyle(canvas).fontFamily}`
    ctx.textAlign = 'center'
    ctx.textBaseline = 'middle'
    p.input.forEach((character, i) => {
      const finished = i < done
      const odd = p.counts ? p.counts[i] % 2 === 1 : true
      ctx.fillStyle = finished ? (odd ? css(tint) : css(toWhite(tint, 0.1), 0.5)) : css(BONE, 0.45)
      ctx.fillText(finished ? p.output![i] : character, ((i % columns) + 0.5) * cell, (Math.floor(i / columns) + 0.5) * line, cell * 1.1)
    })
  }

  return {
    resize(size) {
      if (canvas.width !== size) canvas.width = canvas.height = size
    },
    paint(picture, t, tint) {
      const size = canvas.width
      ctx.clearRect(0, 0, size, size)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      if (picture.kind === 'plane') paintPlane(picture, t, tint, size)
      else if (picture.kind === 'heat') paintHeat(picture, t, tint, size)
      else if (picture.kind === 'spiral') paintSpiral(picture, t, tint, size)
      else if (picture.kind === 'dots') paintDots(t, tint, size)
      else if (picture.kind === 'bodies') paintBodies(picture, t, tint, size)
      else if (picture.kind === 'bars') paintBars(picture, t, tint, size)
      else paintText(picture, t, tint, size)
    },
  }
}
