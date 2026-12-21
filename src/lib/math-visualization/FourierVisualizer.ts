import { ExhibitEvent, Placard, Readout, VisualizationControl } from '@/types/math-visualization'
import { BaseMathVisualization, Rect } from './BaseMathVisualization'
import { PORTRAIT } from './portrait'
import { COLORS, clamp, easeInOut } from './tokens'

export interface Point {
  x: number
  y: number
}

// One circle: it turns `frequency` times per lap, with this radius and start angle
export interface Term {
  frequency: number
  amplitude: number
  phase: number
}

type FourierParameters = {
  shape: string
  circles: number
  speed: number
  showCircles: boolean
  showDrawing: boolean
}

export const SAMPLES = 512
// Frequencies -150 to 150 without zero: 300 circles at most
export const MAX_FREQUENCY = 150
const LAP_SECONDS = 12
// How long the circles take to gather when a new shape arrives
const GATHER_SECONDS = 2.4
// The spectrum's heights are logarithms, from the largest circle down to this share of it
const FLOOR = 1e-4
// A press has to travel this far, in CSS pixels, to count as a drawing
const SHORTEST = 40

const SHAPES = [
  { label: 'Portrait outline', value: 'portrait' },
  { label: 'Treble clef', value: 'clef' },
  { label: 'Square', value: 'square' },
  { label: 'Draw your own', value: 'own' }
]

/** A closed path as `count` points evenly spaced along its length. */
export function resample(path: Point[], count = SAMPLES): Point[] {
  const closed = [...path, path[0]]
  const lengths = [0]
  for (let i = 1; i < closed.length; i++) {
    lengths.push(lengths[i - 1] + Math.hypot(closed[i].x - closed[i - 1].x, closed[i].y - closed[i - 1].y))
  }
  const total = lengths[lengths.length - 1]
  if (total === 0) return Array.from({ length: count }, () => ({ ...path[0] }))
  const points: Point[] = []
  let segment = 1
  for (let i = 0; i < count; i++) {
    const target = (i / count) * total
    while (segment < closed.length - 1 && lengths[segment] < target) segment++
    const span = lengths[segment] - lengths[segment - 1] || 1
    const t = (target - lengths[segment - 1]) / span
    points.push({
      x: closed[segment - 1].x + (closed[segment].x - closed[segment - 1].x) * t,
      y: closed[segment - 1].y + (closed[segment].y - closed[segment - 1].y) * t
    })
  }
  return points
}

// cos and sin of n/count of a turn. Every angle in the transform is one of these.
const turns = (count: number) => {
  const cos = new Float64Array(count)
  const sin = new Float64Array(count)
  for (let n = 0; n < count; n++) {
    cos[n] = Math.cos((2 * Math.PI * n) / count)
    sin[n] = Math.sin((2 * Math.PI * n) / count)
  }
  return { cos, sin }
}
const TURNS = turns(SAMPLES)
const turnsFor = (count: number) => (count === SAMPLES ? TURNS : turns(count))
const wrap = (k: number, count: number) => ((k % count) + count) % count

/**
 * A plain discrete Fourier transform of the path read as complex numbers.
 * The zero-frequency term is the centroid and is returned apart, so it is
 * added once. The rest come back largest first.
 */
export function transform(points: Point[], maxFrequency = MAX_FREQUENCY): { centre: Point; terms: Term[] } {
  const count = points.length
  const { cos, sin } = turnsFor(count)
  const coefficient = (k: number) => {
    let re = 0
    let im = 0
    const step = wrap(-k, count)
    for (let n = 0, at = 0; n < count; n++) {
      re += points[n].x * cos[at] - points[n].y * sin[at]
      im += points[n].x * sin[at] + points[n].y * cos[at]
      at += step
      if (at >= count) at -= count
    }
    return { re: re / count, im: im / count }
  }
  const mean = coefficient(0)
  const terms: Term[] = []
  for (let k = -maxFrequency; k <= maxFrequency; k++) {
    if (k === 0) continue
    const { re, im } = coefficient(k)
    terms.push({ frequency: k, amplitude: Math.hypot(re, im), phase: Math.atan2(im, re) })
  }
  terms.sort((a, b) => b.amplitude - a.amplitude)
  return { centre: { x: mean.re, y: mean.im }, terms }
}

/**
 * The whole lap drawn by the first `count` circles, sampled at the same
 * instants as the input path. A fraction of a circle counts as that much of
 * its size, so the lap changes smoothly as circles join.
 */
export function reconstruct(centre: Point, terms: Term[], count: number, samples = SAMPLES): Point[] {
  const { cos, sin } = turnsFor(samples)
  const lap = Array.from({ length: samples }, () => ({ ...centre }))
  for (let i = 0; i < Math.min(Math.ceil(count), terms.length); i++) {
    const share = Math.min(1, count - i) * terms[i].amplitude
    const re = share * Math.cos(terms[i].phase)
    const im = share * Math.sin(terms[i].phase)
    const step = wrap(terms[i].frequency, samples)
    for (let n = 0, at = 0; n < samples; n++) {
      lap[n].x += re * cos[at] - im * sin[at]
      lap[n].y += re * sin[at] + im * cos[at]
      at += step
      if (at >= samples) at -= samples
    }
  }
  return lap
}

// Centre a path on the origin and scale it so its longer side spans -1 to 1
const fit = (path: Point[]): Point[] => {
  const xs = path.map(point => point.x)
  const ys = path.map(point => point.y)
  const minX = Math.min(...xs)
  const minY = Math.min(...ys)
  const width = Math.max(...xs) - minX
  const height = Math.max(...ys) - minY
  const scale = 2 / Math.max(width, height, 1e-9)
  return path.map(point => ({ x: (point.x - minX - width / 2) * scale, y: (point.y - minY - height / 2) * scale }))
}

// The portrait's pairs as points
const portrait = (): Point[] =>
  Array.from({ length: PORTRAIT.length / 2 }, (_, i) => ({ x: PORTRAIT[2 * i], y: PORTRAIT[2 * i + 1] }))

const SQUARE: Point[] = [
  { x: -0.8, y: -0.8 },
  { x: 0.8, y: -0.8 },
  { x: 0.8, y: 0.8 },
  { x: -0.8, y: 0.8 }
]

// A treble clef as the points a pen passes through, from the middle of the
// spiral to the hook at the foot. Smoothed below, then walked there and back
// so the path closes without a line across the drawing.
const CLEF: [number, number][] = [
  [0, 0.3],
  [-0.14, 0.2],
  [-0.12, 0.02],
  [0.05, -0.1],
  [0.27, -0.02],
  [0.36, 0.23],
  [0.2, 0.5],
  [-0.12, 0.56],
  [-0.38, 0.34],
  [-0.4, 0.02],
  [-0.22, -0.27],
  [0.02, -0.5],
  [0.17, -0.72],
  [0.18, -0.93],
  [0.09, -1.04],
  [-0.03, -0.93],
  [-0.06, -0.66],
  [0.01, -0.2],
  [0.09, 0.4],
  [0.14, 0.8],
  [0.08, 0.98],
  [-0.1, 1.03],
  [-0.23, 0.92],
  [-0.15, 0.8]
]

// Catmull-Rom through the points, eight pieces per span
const smooth = (points: [number, number][]): Point[] => {
  const at = (i: number) => points[Math.min(points.length - 1, Math.max(0, i))]
  const out: Point[] = []
  for (let i = 0; i < points.length - 1; i++) {
    const [p0, p1, p2, p3] = [at(i - 1), at(i), at(i + 1), at(i + 2)]
    for (let step = 0; step < 8; step++) {
      const t = step / 8
      const blend = (axis: 0 | 1) =>
        0.5 *
        (2 * p1[axis] +
          (p2[axis] - p0[axis]) * t +
          (2 * p0[axis] - 5 * p1[axis] + 4 * p2[axis] - p3[axis]) * t * t +
          (3 * p1[axis] - 3 * p2[axis] + p3[axis] - p0[axis]) * t * t * t)
      out.push({ x: blend(0), y: blend(1) })
    }
  }
  return out
}

const clef = (): Point[] => {
  const forward = smooth(CLEF)
  return [...forward, ...[...forward].reverse()]
}

const PRESETS: Record<string, () => Point[]> = {
  portrait: () => fit(portrait()),
  clef: () => fit(clef()),
  square: () => SQUARE
}

const lengthOf = (path: Point[]) => {
  let length = 0
  for (let i = 1; i < path.length; i++) length += Math.hypot(path[i].x - path[i - 1].x, path[i].y - path[i - 1].y)
  return length
}

export class FourierVisualizer extends BaseMathVisualization<FourierParameters> {
  readonly id = 'fourier'
  readonly name = 'Fourier'
  readonly description = 'A drawing retraced by a chain of turning circles. Press and draw on the stage to make your own.'

  // The path in its own units, about -1 to 1, and its transform
  private path: Point[] = []
  private centre: Point = { x: 0, y: 0 }
  private terms: Term[] = []
  private lap: Point[] = []
  private error = 0
  private turn = 0
  // How many circles the lap on screen is made of. It follows the slider, and
  // climbs from one whenever a new shape arrives.
  private shown = 0
  private gather = 1
  private stroke: Point[] | null = null
  private strokeRead = 0
  // A press that never moved: the note says what to do instead
  private nudge = false
  private hover: Point | null = null
  private highlight: number | null = null
  private drawn = 0
  private extent = { x: 1, y: 1 }

  constructor() {
    super({ shape: 'portrait', circles: 60, speed: 1, showCircles: true, showDrawing: true })
  }

  protected async initializeVisualization(): Promise<void> {
    if (!this.path.length) this.loadShape()
  }

  cleanup(): void {
    this.stroke = null
    this.hover = null
    super.cleanup()
  }

  // Pixels per path unit, and where the path's origin sits on the stage. A
  // preset is fitted to the clear space; a drawing stays where it was drawn.
  private frame(extent = this.extent): { unit: number; x: number; y: number } {
    const { above, beside } = this.clearRects()
    const fitted = (rect: Rect) => Math.min(rect.width / extent.x, rect.height / extent.y) * 0.46
    const rect = fitted(beside) > fitted(above) ? beside : above
    return { unit: fitted(rect), x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  }

  private loadShape(): void {
    const preset = PRESETS[this.parameters.shape]
    this.setPath(preset ? resample(preset()) : [])
  }

  private setPath(path: Point[]): void {
    this.path = path
    // Half the width and height of a preset, in path units
    const preset = this.parameters.shape !== 'own' && path.length > 0
    this.extent = {
      x: preset ? Math.max(...path.map(point => Math.abs(point.x)), 0.2) : 1,
      y: preset ? Math.max(...path.map(point => Math.abs(point.y)), 0.2) : 1
    }
    this.turn = 0
    this.highlight = null
    this.read(path)
    this.gather = this.still ? 1 : 0
    this.rebuild(this.still ? this.parameters.circles : 1)
  }

  private read(path: Point[]): void {
    const { centre, terms } = path.length ? transform(path) : { centre: { x: 0, y: 0 }, terms: [] }
    this.centre = centre
    this.terms = terms
  }

  // Nothing eases while the stage is paused or the visitor prefers it still
  private get still(): boolean {
    return this.paused || !!this.host?.reducedMotion
  }

  // The lap drawn by `count` circles, and how far it is from the drawing
  private rebuild(count: number): void {
    const { path } = this
    this.shown = count
    this.lap = path.length ? reconstruct(this.centre, this.terms, count, path.length) : []
    let sum = 0
    for (let i = 0; i < path.length; i++) sum += (this.lap[i].x - path[i].x) ** 2 + (this.lap[i].y - path[i].y) ** 2
    this.error = path.length ? Math.sqrt(sum / path.length) : 0
    this.dirty = true
  }

  // Move the circle count on screen towards the one asked for
  private follow(deltaTime: number): void {
    const { circles } = this.parameters
    if (this.shown === circles || !this.path.length) return
    if (this.still) this.rebuild(circles)
    else if (this.gather < 1) {
      this.gather = Math.min(1, this.gather + deltaTime / GATHER_SECONDS)
      // Even steps in the logarithm: the first few circles matter most
      this.rebuild(this.gather < 1 ? Math.pow(circles, easeInOut(this.gather)) : circles)
    } else {
      const next = this.shown + (circles - this.shown) * (1 - Math.exp(-deltaTime * 14))
      this.rebuild(Math.abs(next - circles) < 0.05 ? circles : next)
    }
    this.emitSoon()
  }

  update(deltaTime: number): void {
    this.follow(deltaTime)
    if (this.path.length && deltaTime > 0) {
      this.turn = (this.turn + (deltaTime * this.parameters.speed) / LAP_SECONDS) % 1
      this.dirty = true
    }
    if (!this.dirty) return
    const ctx = this.begin()
    if (!ctx) return
    this.dirty = false
    ctx.lineJoin = 'round'
    if (this.stroke && this.stroke.length > 2) this.drawStroke(ctx, this.stroke)
    else if (this.path.length) this.drawLap(ctx)
    else this.setDrawn(0)
  }

  // The stroke being drawn right now, with the line that will close it
  private drawStroke(ctx: CanvasRenderingContext2D, stroke: Point[]): void {
    ctx.lineCap = 'round'
    ctx.strokeStyle = COLORS.white
    ctx.lineWidth = 2
    ctx.beginPath()
    stroke.forEach((point, i) => (i ? ctx.lineTo(point.x, point.y) : ctx.moveTo(point.x, point.y)))
    ctx.stroke()
    ctx.strokeStyle = COLORS.dim
    ctx.lineWidth = 1
    ctx.setLineDash([2, 6])
    ctx.beginPath()
    ctx.moveTo(stroke[stroke.length - 1].x, stroke[stroke.length - 1].y)
    ctx.lineTo(stroke[0].x, stroke[0].y)
    ctx.stroke()
    ctx.setLineDash([])
    this.setDrawn(0)
    // The spectrum follows the pen
    if (stroke.length === this.strokeRead || stroke.length < 8 || lengthOf(stroke) < SHORTEST) return
    this.strokeRead = stroke.length
    this.read(resample(stroke))
    this.emitSoon()
  }

  private drawLap(ctx: CanvasRenderingContext2D): void {
    const { unit, x: ox, y: oy } = this.frame()
    const { lap, path, terms } = this
    const { showCircles, showDrawing } = this.parameters

    if (showDrawing) {
      ctx.strokeStyle = COLORS.dim
      ctx.globalAlpha = 0.7
      ctx.lineWidth = 1
      ctx.beginPath()
      path.forEach((point, i) => (i ? ctx.lineTo(ox + point.x * unit, oy + point.y * unit) : ctx.moveTo(ox + point.x * unit, oy + point.y * unit)))
      ctx.closePath()
      ctx.stroke()
    }

    // Where each circle's centre is now. Each sits on the rim of the one before,
    // and the rim of the last is the pen.
    const limit = Math.min(Math.ceil(this.shown), terms.length)
    const joints: { x: number; y: number; radius: number }[] = []
    let penX = ox + this.centre.x * unit
    let penY = oy + this.centre.y * unit
    for (let i = 0; i < limit; i++) {
      const radius = terms[i].amplitude * unit * Math.min(1, this.shown - i)
      const angle = 2 * Math.PI * terms[i].frequency * this.turn + terms[i].phase
      joints.push({ x: penX, y: penY, radius })
      penX += radius * Math.cos(angle)
      penY += radius * Math.sin(angle)
    }

    // The trace: the whole lap, brightest just behind the pen. It does not
    // depend on the circles being shown.
    const count = lap.length
    const at = Math.floor(this.turn * count)
    const bands = 32
    ctx.lineCap = 'butt'
    ctx.strokeStyle = COLORS.white
    ctx.lineWidth = 2
    for (let band = 0; band < bands; band++) {
      ctx.globalAlpha = 0.4 + 0.6 * Math.pow(1 - band / (bands - 1), 2)
      ctx.beginPath()
      if (band === 0) ctx.moveTo(penX, penY)
      const last = Math.floor(((band + 1) * count) / bands)
      for (let age = Math.floor((band * count) / bands); age <= last; age++) {
        const point = lap[wrap(at - age, count)]
        ctx.lineTo(ox + point.x * unit, oy + point.y * unit)
      }
      ctx.stroke()
    }

    if (showCircles) this.drawCircles(ctx, joints, penX, penY)
    ctx.globalAlpha = 1
    this.setDrawn(showCircles ? limit : 0)
    ctx.fillStyle = COLORS.white
    ctx.beginPath()
    ctx.arc(penX, penY, 3.5, 0, 2 * Math.PI)
    ctx.fill()
  }

  private drawCircles(ctx: CanvasRenderingContext2D, joints: { x: number; y: number; radius: number }[], penX: number, penY: number): void {
    // Hovering lights the circle whose rim is nearest
    if (this.hover) {
      const { x, y } = this.hover
      let nearest: number | null = null
      let gap = 8
      joints.forEach((joint, i) => {
        const away = Math.abs(Math.hypot(x - joint.x, y - joint.y) - joint.radius)
        if (away >= gap) return
        gap = away
        nearest = this.terms[i].frequency
      })
      if (nearest !== this.highlight) {
        this.highlight = nearest
        this.emit()
      }
    }

    ctx.strokeStyle = COLORS.bone
    ctx.lineWidth = 1
    // Every ring in one path, fainter than the arm that joins them
    ctx.globalAlpha = 0.3
    ctx.beginPath()
    for (const { x, y, radius } of joints) {
      if (radius < 1) continue
      ctx.moveTo(x + radius, y)
      ctx.arc(x, y, radius, 0, 2 * Math.PI)
    }
    ctx.stroke()
    ctx.globalAlpha = 0.75
    ctx.beginPath()
    joints.forEach(({ x, y }, i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)))
    ctx.lineTo(penX, penY)
    ctx.stroke()

    const lit = this.highlight === null ? -1 : this.terms.findIndex(term => term.frequency === this.highlight)
    if (lit < 0 || lit >= joints.length) return
    const { x, y, radius } = joints[lit]
    const rim = joints[lit + 1] ?? { x: penX, y: penY }
    ctx.globalAlpha = 1
    ctx.strokeStyle = COLORS.white
    ctx.lineWidth = 2
    ctx.beginPath()
    ctx.arc(x, y, Math.max(radius, 3), 0, 2 * Math.PI)
    ctx.moveTo(x, y)
    ctx.lineTo(rim.x, rim.y)
    ctx.stroke()
  }

  private setDrawn(count: number): void {
    if (count === this.drawn) return
    this.drawn = count
    this.emitSoon()
  }

  handleInteraction(event: ExhibitEvent): boolean {
    switch (event.type) {
      case 'down':
        // A second finger does not join the drawing
        if (event.touches > 1) return true
        this.stroke = [{ x: event.x, y: event.y }]
        this.strokeRead = 0
        this.hover = null
        this.nudge = false
        this.dirty = true
        return true
      case 'move':
        this.dirty = true
        if (event.pressed && this.stroke && event.touches === 1) {
          this.stroke.push({ x: event.x, y: event.y })
          return true
        }
        // Hovering lights the circle under the pointer and its bar. Nothing else.
        if (!event.pressed) this.hover = { x: event.x, y: event.y }
        return false
      case 'up':
        if (!this.stroke || event.touches > 0) return false
        this.finishStroke(this.stroke)
        this.stroke = null
        return true
      case 'key': {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
        if (!step) return false
        this.setParameter('circles', clamp(this.parameters.circles + step * (event.shift ? 10 : 1), 1, 2 * MAX_FREQUENCY))
        return true
      }
      default:
        return false
    }
  }

  private finishStroke(stroke: Point[]): void {
    // A click is not a drawing
    if (stroke.length < 8 || lengthOf(stroke) < SHORTEST) {
      this.nudge = true
      this.dirty = true
      this.emit()
      return
    }
    // Read against the frame a drawing is shown in, so it stays where it was drawn
    const { unit, x, y } = this.frame({ x: 1, y: 1 })
    this.parameters = { ...this.parameters, shape: 'own' }
    this.setPath(resample(stroke.map(point => ({ x: (point.x - x) / unit, y: (point.y - y) / unit }))))
    this.emit()
  }

  // One bar per frequency, lowest on the left. Heights are logarithms, so the
  // small circles can be seen beside the largest, which is 10,000 times their size.
  getSpectrum(): { frequency: number; height: number; used: boolean; lit: boolean }[] {
    const peak = this.terms[0]?.amplitude || 1
    return this.terms
      .map((term, rank) => ({
        frequency: term.frequency,
        height: clamp(1 - Math.log10(term.amplitude / peak + 1e-12) / Math.log10(FLOOR), 0, 1),
        used: rank < this.shown,
        lit: term.frequency === this.highlight
      }))
      .sort((a, b) => a.frequency - b.frequency)
  }

  // Hovering a bar lights its circle
  setHighlight(frequency: number | null): void {
    this.hover = null
    if (this.highlight === frequency) return
    this.highlight = frequency
    this.dirty = true
    this.emit()
  }

  // The lit circle's radius on the stage, in CSS pixels
  get litRadius(): number {
    const term = this.terms.find(entry => entry.frequency === this.highlight)
    return term ? term.amplitude * this.frame().unit : 0
  }

  protected onParameterChange(key: keyof FourierParameters): void {
    if (key === 'shape') this.loadShape()
    // The slider takes over from a gathering that is still under way
    if (key === 'circles') this.gather = 1
  }

  protected onReset(): void {
    this.loadShape()
  }

  getControls(): VisualizationControl[] {
    const own = this.parameters.shape === 'own'
    return [
      this.slider('circles', 'Circles', 1, 2 * MAX_FREQUENCY, 1),
      this.choice('shape', 'Shape', SHAPES),
      this.slider('speed', 'Speed', 0.1, 3, 0.1, { format: value => `${value.toFixed(1)}x` }),
      this.toggle('showCircles', 'Show circles'),
      this.toggle('showDrawing', 'Show drawing'),
      ...(own
        ? [
            this.button('clear', 'Clear drawing', () => {
              this.setPath([])
              this.emit()
            }, { disabled: !this.path.length })
          ]
        : []),
      this.resetButton()
    ]
  }

  getPlacard(): Placard {
    return {
      title: 'Fourier',
      formula: 'z(t) = Σ cₖ e^(ikt)',
      text: 'Any closed drawing is a sum of circles turning at whole-number speeds. Drag Circles up from 1 and the trace finds the shape, or draw your own on the stage.',
      note: this.nudge && this.path.length ? 'Keep the button or your finger down to draw.' : undefined,
      prompt: this.path.length || this.stroke ? undefined : 'Press and draw a shape here. It closes itself when you let go.'
    }
  }

  private get errorText(): string {
    return `${(this.error * this.frame().unit).toFixed(1)} px`
  }

  getLedger(): Readout[] {
    const drawn = this.path.length > 0
    return [
      { key: 'Drawing', value: drawn ? `${this.path.length} points` : 'none yet' },
      { key: 'One lap', value: `${(LAP_SECONDS / this.parameters.speed).toFixed(1)} s` },
      { key: 'Error', value: drawn ? `${this.errorText} from the drawing, RMS` : 'none yet' }
    ]
  }

  describe(): string {
    if (!this.path.length) return 'An empty stage, waiting for a drawing.'
    const shape = SHAPES.find(entry => entry.value === this.parameters.shape)?.label ?? ''
    return `${shape}, retraced by ${this.parameters.circles} circles, ${this.errorText} from the drawing on average.`
  }

  getData(): Record<string, string> {
    return {
      shape: this.parameters.shape,
      points: String(this.path.length),
      // How many circles the last frame drew
      circles: String(this.drawn),
      highlight: this.highlight === null ? 'none' : String(this.highlight)
    }
  }
}
