// Where each point's home comes from. Every shape is a picture first: a home is
// a light pixel, and its tone is how light. Homes are in shape units: the
// picture is 2 tall with y up, so its proportions stay intact.

export type Shape = 'portrait' | 'name' | 'galaxy' | 'lattice' | 'none'
export type Drawn = Exclude<Shape, 'none'>

export interface Raster {
  width: number
  height: number
  data: ArrayLike<number> // RGBA, as ImageData
}

// A picture reduced to its light pixels, in an order that keeps neighbours together
export interface Source {
  width: number
  height: number
  cells: Uint32Array
  // Running total of lightness up to each cell, to pick from in proportion
  sums: Float64Array
  tones: Float32Array
  // Widest extents from the centre, to fit the shape to its frame
  halfWidth: number
  halfHeight: number
  // How much of the picture is light, in square units
  area: number
}

const PORTRAIT_SOURCE = '/profile.png'
const NAME = ['Manav', 'Da']
// Darker than this, after compositing on black, is background
const FLOOR = 0.16
const BLOCK = 16

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const smoothstep = (from: number, to: number, value: number) => {
  const t = clamp01((value - from) / (to - from))
  return t * t * (3 - 2 * t)
}

// Step `index` along a Hilbert curve over a `side` by `side` grid
const hilbert = (side: number, index: number): [number, number] => {
  let x = 0
  let y = 0
  let rest = index
  for (let s = 1; s < side; s *= 2) {
    const rx = 1 & (rest >> 1)
    const ry = 1 & (rest ^ rx)
    if (!ry) {
      if (rx) {
        x = s - 1 - x
        y = s - 1 - y
      }
      ;[x, y] = [y, x]
    }
    x += s * rx
    y += s * ry
    rest >>= 2
  }
  return [x, y]
}

/**
 * Reads a picture's light pixels along a Hilbert curve of small blocks. Points
 * that are neighbours in one shape are then neighbours in the next, so a change
 * of shape folds the field over instead of shaking it up.
 */
export function readSource({ width, height, data }: Raster): Source {
  const light = (i: number) =>
    ((0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2]) / 255) * (data[i * 4 + 3] / 255)
  let lit = 0
  for (let i = 0; i < width * height; i++) if (light(i) > FLOOR) lit++

  const cells = new Uint32Array(lit)
  const sums = new Float64Array(lit)
  const tones = new Float32Array(lit)
  let side = 1
  while (side * BLOCK < Math.max(width, height)) side *= 2
  let found = 0
  let total = 0
  let reachX = 0
  let reachY = 0
  for (let block = 0; block < side * side; block++) {
    const [bx, by] = hilbert(side, block)
    for (let dy = 0; dy < BLOCK; dy++) {
      const y = by * BLOCK + dy
      if (y >= height) break
      for (let dx = 0; dx < BLOCK; dx++) {
        const x = bx * BLOCK + (dy % 2 ? BLOCK - 1 - dx : dx)
        if (x >= width) continue
        const tone = light(y * width + x)
        if (tone <= FLOOR) continue
        total += tone
        cells[found] = y * width + x
        sums[found] = total
        tones[found++] = tone
        reachX = Math.max(reachX, Math.abs(x + 0.5 - width / 2))
        reachY = Math.max(reachY, Math.abs(y + 0.5 - height / 2))
      }
    }
  }
  const half = height / 2
  return {
    width,
    height,
    cells,
    sums,
    tones,
    halfWidth: reachX / half || 1,
    halfHeight: reachY / half || 1,
    area: total / (half * half) || 1
  }
}

/**
 * One home per point as x, y and tone, spread evenly along the picture's light
 * so more of them land where it is brighter. The nth of any count falls in the
 * same place, which lets the count change under a shape that holds still. A
 * source with no light pixels puts every home at the centre.
 */
export function sampleHomes(source: Source, count: number, random: () => number = Math.random): Float32Array {
  const { width, height, cells, sums, tones } = source
  const homes = new Float32Array(count * 3)
  if (!cells.length) return homes
  const half = height / 2
  const step = sums[sums.length - 1] / count
  let at = 0
  for (let n = 0; n < count; n++) {
    const target = (n + random()) * step
    while (at < cells.length - 1 && sums[at] <= target) at++
    homes[n * 3] = ((cells[at] % width) + random() - width / 2) / half
    homes[n * 3 + 1] = (half - Math.floor(cells[at] / width) - random()) / half
    homes[n * 3 + 2] = tones[at]
  }
  return homes
}

const context = (width: number, height: number) => {
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.fillStyle = '#000'
  ctx.fillRect(0, 0, width, height)
  return ctx
}

// Softens a field with three passes of a box in each direction, close to a Gaussian
const soften = (field: Float32Array, width: number, height: number, radius: number) => {
  const scratch = new Float32Array(field.length)
  const pass = (from: Float32Array, to: Float32Array, lines: number, length: number, line: number, step: number) => {
    for (let l = 0; l < lines; l++) {
      const start = l * line
      const read = (i: number) => from[start + Math.min(length - 1, Math.max(0, i)) * step]
      let sum = 0
      for (let i = -radius; i <= radius; i++) sum += read(i)
      for (let i = 0; i < length; i++) {
        to[start + i * step] = sum / (2 * radius + 1)
        sum += read(i + radius + 1) - read(i - radius)
      }
    }
  }
  for (let n = 0; n < 3; n++) {
    pass(field, scratch, height, width, width, 1)
    pass(scratch, field, width, height, 1, width)
  }
  return field
}

/**
 * Lights a flat picture from the upper left, as if its light areas were raised:
 * edges that face the light brighten, edges that face away fall into shade.
 */
const relief = (raster: ImageData, radius: number, depth: number, level: number) => {
  const { width, height, data } = raster
  const raised = soften(Float32Array.from({ length: width * height }, (_, i) => data[i * 4] / 255), width, height, radius)
  for (let y = 1; y < height - 1; y++) {
    for (let x = 1; x < width - 1; x++) {
      const i = y * width + x
      const slope = (raised[i + 1] - raised[i - 1]) * 0.6 + (raised[i + width] - raised[i - width]) * 0.8
      const lit = clamp01(level + slope * radius * depth)
      for (let c = 0; c < 3; c++) data[i * 4 + c] *= lit
    }
  }
  return raster
}

async function portrait(): Promise<Raster> {
  const response = await fetch(PORTRAIT_SOURCE)
  if (!response.ok) throw new Error(`${PORTRAIT_SOURCE}: ${response.status}`)
  // Decoded and resized off the main thread
  const side = 800
  const image = await createImageBitmap(await response.blob(), {
    resizeWidth: side,
    resizeHeight: side,
    resizeQuality: 'high'
  })
  const ctx = context(side, side)
  ctx.drawImage(image, 0, 0)
  image.close()
  const raster = relief(ctx.getImageData(0, 0, side, side), 6, 0.7, 0.72)
  // The ornament runs off all four edges: let it fall away around the face
  for (let i = 0; i < side * side; i++) {
    const x = Math.abs(((i % side) / side) * 2 - 1)
    const y = Math.abs((Math.floor(i / side) / side) * 2 - 1)
    const fade = 1 - smoothstep(0.58, 1, (x ** 2.5 + y ** 2.5) ** 0.4)
    for (let c = 0; c < 3; c++) raster.data[i * 4 + c] *= fade
  }
  return raster
}

async function name(family: string, tall: boolean): Promise<Raster> {
  const size = 300
  const font = `800 ${size}px ${family}`
  await document.fonts.load(font)
  const lines = tall ? NAME : [NAME.join(' ')]
  const measure = context(1, 1)
  measure.font = font
  measure.fontVariantCaps = 'small-caps'
  const width = Math.ceil(Math.max(...lines.map(line => measure.measureText(line).width))) + 40
  const height = Math.round(size * (0.86 * lines.length + 0.1))
  const ctx = context(width, height)
  ctx.font = font
  ctx.fontVariantCaps = 'small-caps'
  ctx.textAlign = 'center'
  ctx.fillStyle = '#fff'
  lines.forEach((line, i) => ctx.fillText(line, width / 2, size * (0.82 + 0.86 * i)))
  return relief(ctx.getImageData(0, 0, width, height), 8, 0.6, 0.82)
}

function galaxy(): Raster {
  const side = 720
  const field = new Float32Array(side * side)
  // Star clusters strung loosely along the arms
  for (let n = 0; n < 260; n++) {
    const theta = 1.5 + Math.random() * 11
    const r = 0.07 * Math.exp(0.2 * theta) * (0.86 + Math.random() * 0.26)
    const angle = theta + (n % 2) * Math.PI
    const [cx, cy] = [Math.cos(angle), Math.sin(angle)].map(along => Math.round((1 + r * along) * (side / 2)))
    const spread = 2 + Math.random() ** 2 * 9
    for (let y = Math.max(0, cy - 24); y < Math.min(side, cy + 24); y++) {
      for (let x = Math.max(0, cx - 24); x < Math.min(side, cx + 24); x++) {
        field[y * side + x] += 0.32 * Math.exp(-((x - cx) ** 2 + (y - cy) ** 2) / (spread * spread))
      }
    }
  }
  const data = new Uint8ClampedArray(side * side * 4)
  for (let i = 0; i < field.length; i++) {
    const x = ((i % side) + 0.5) / (side / 2) - 1
    const y = (Math.floor(i / side) + 0.5) / (side / 2) - 1
    const r = Math.hypot(x, y)
    // Two arms of a logarithmic spiral over a faint disc, around a Gaussian core
    const arm = Math.cos(2 * (Math.atan2(y, x) - Math.log(Math.max(r, 0.01) / 0.07) / 0.2)) * 0.5 + 0.5
    const rim = 1 - smoothstep(0.35, 0.98, r)
    const light = 0.95 * Math.exp(-r / 0.1) + rim * (0.07 + 0.36 * arm ** 2 + field[i] * (0.3 + arm))
    data.fill(255 * clamp01(light), i * 4, i * 4 + 3)
    data[i * 4 + 3] = 255
  }
  return { width: side, height: side, data }
}

// Diamonds joined by thin lines, the home page's motif, set in a regular grid.
// Largest in the middle, so the grid swells toward the eye.
function lattice(tall: boolean): Raster {
  const [cols, rows] = tall ? [7, 9] : [13, 9]
  const cell = 112
  const [width, height] = [cols * cell, rows * cell]
  const ctx = context(width, height)
  ctx.fillStyle = ctx.strokeStyle = '#fff'
  const diamond = (x: number, y: number, size: number) => {
    ctx.beginPath()
    for (const [dx, dy] of [[1, 0], [0, 1], [-1, 0], [0, -1]]) ctx.lineTo(x + dx * size, y + dy * size)
    ctx.closePath()
  }
  const off = (col: number, row: number) => Math.hypot((2 * col + 1) / cols - 1, (2 * row + 1) / rows - 1) / Math.SQRT2
  const sizeAt = (col: number, row: number) => cell * (0.42 - 0.28 * smoothstep(0, 1, off(col, row)))
  for (let row = 0; row < rows; row++) {
    for (let col = 0; col < cols; col++) {
      const x = (col + 0.5) * cell
      const y = (row + 0.5) * cell
      const size = sizeAt(col, row)
      const light = 1 - 0.35 * off(col, row)
      ctx.globalAlpha = light * 0.45
      ctx.lineWidth = 2
      ctx.beginPath()
      if (col < cols - 1) ctx.moveTo(x + size, y), ctx.lineTo(x + cell - sizeAt(col + 1, row), y)
      if (row < rows - 1) ctx.moveTo(x, y + size), ctx.lineTo(x, y + cell - sizeAt(col, row + 1))
      ctx.stroke()
      ctx.globalAlpha = light
      ctx.lineWidth = 5
      diamond(x, y, size)
      ctx.stroke()
      ctx.globalAlpha = light * 0.6
      diamond(x, y, size * 0.36)
      ctx.fill()
    }
  }
  return { width, height, data: ctx.getImageData(0, 0, width, height).data }
}

// Each picture is drawn once per page; sampling it for a new count is cheap
const sources = new Map<string, Promise<Source>>()

/**
 * The picture behind a shape. `tall` picks the composition for an upright
 * frame. `family` is the CSS font-family for the name.
 */
export function loadSource(shape: Drawn, tall: boolean, family: string): Promise<Source> {
  const key = shape === 'name' ? `name ${tall} ${family}` : shape === 'lattice' ? `lattice ${tall}` : shape
  const found = sources.get(key)
  if (found) return found
  const draw = async () => {
    if (shape === 'portrait') return portrait()
    if (shape === 'name') return name(family, tall)
    return shape === 'galaxy' ? galaxy() : lattice(tall)
  }
  const made = draw().then(readSource)
  // A failed load can be tried again
  made.catch(() => sources.delete(key))
  sources.set(key, made)
  return made
}
