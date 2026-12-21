import { ExhibitEvent, ExhibitSize, Placard, Readout, VisualizationControl } from '@/types/math-visualization'
import { BaseMathVisualization, Rect } from './BaseMathVisualization'
import { CpuPicture, Family, Plane, ROOT, follow } from './fractal-cpu'
import fragmentSource from '@/shaders/fractal.glsl'
import { clamp, easeInOut, easeOut, insetSlot, rgb } from './tokens'

type FractalParameters = {
  family: string
  autoIterations: boolean
  iterations: number
  palette: string
  smooth: boolean
  juliaReal: number
  juliaImaginary: number
  relaxation: number
}

interface View {
  x: number
  y: number
  zoom: number
}

interface Place extends View {
  name: string
  family: Family
  julia?: [number, number]
}

// A triangle that covers the viewport, built from the vertex index alone
const VERTEX_SOURCE = `#version 300 es
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`

const FAMILIES: { label: string; value: Family; formula: string }[] = [
  { label: 'Mandelbrot', value: 'mandelbrot', formula: 'z → z² + c' },
  { label: 'Julia', value: 'julia', formula: 'z → z² + c, with c held still' },
  { label: 'Burning Ship', value: 'burning-ship', formula: 'z → (|Re z| + i|Im z|)² + c' },
  { label: 'Newton', value: 'newton', formula: 'z → z − a(z³ − 1) / 3z²' }
]

// Bone runs black through the folio's bone to white. The other four are the
// gallery's original palettes.
const PALETTES: Record<string, string[]> = {
  Bone: ['#000000', '#d1d1d1', '#ffffff'],
  Classic: ['#000033', '#000055', '#0000ff', '#0055ff', '#00ffff', '#55ff00', '#ffff00', '#ff5500', '#ff0000', '#ffffff'],
  Fire: ['#000000', '#330000', '#660000', '#990000', '#cc0000', '#ff0000', '#ff3300', '#ff6600', '#ff9900', '#ffcc00', '#ffff00'],
  Ocean: ['#000033', '#003366', '#006699', '#0099cc', '#00ccff', '#33ddff', '#66eeff', '#99ffff', '#ccffff', '#ffffff'],
  Sunset: ['#1a0033', '#330066', '#660099', '#9900cc', '#cc00ff', '#ff00cc', '#ff3399', '#ff6666', '#ff9933', '#ffcc00']
}
const PALETTE_SLOTS = 11

const HOME: Record<Family, View> = {
  mandelbrot: { x: -0.7, y: 0, zoom: 1 },
  julia: { x: 0, y: 0, zoom: 1 },
  'burning-ship': { x: -0.45, y: 0.5, zoom: 0.85 },
  newton: { x: 0, y: 0, zoom: 1 }
}

const PLACES: Place[] = [
  { name: 'Seahorse Valley', family: 'mandelbrot', x: -0.7445, y: 0.118, zoom: 55 },
  { name: 'Elephant Valley', family: 'mandelbrot', x: 0.2815, y: 0.0115, zoom: 45 },
  { name: 'The period-3 bulb', family: 'mandelbrot', x: -0.1225, y: 0.7849, zoom: 6 },
  { name: 'A spiral', family: 'mandelbrot', x: -0.743644, y: 0.131826, zoom: 2500 },
  { name: 'A minibrot on the needle', family: 'mandelbrot', x: -1.7549, y: 0, zoom: 40 },
  { name: 'A Julia dendrite', family: 'julia', x: 0, y: 0, zoom: 1, julia: [0, 1] },
  { name: 'A smaller ship, on the first one’s bow wave', family: 'burning-ship', x: -1.762, y: 0.03, zoom: 28 },
  { name: 'Three basins meeting in a chain', family: 'newton', x: -0.794, y: 0, zoom: 7 }
]

// Complex units across the shorter side of the stage at 1x
const SPAN = 3.2
const INSET = 240
const ENTRANCE_SECONDS = 0.6
const HOLD_MS = 400
const DOUBLE_MS = 350
const MIN_ZOOM = 0.2
// Complex units per CSS pixel where neighbouring pixels stop being different
// numbers: in the 32-bit floats of the shader, and the 64-bit ones of JavaScript
const FINEST = { webgl2: 1.2e-7, '2d': 1e-14 }
// Where each pixel is sampled, from its centre. A still picture is the average of them all.
const JITTER = [
  [0, 0],
  [-0.25, 0.17],
  [0.25, -0.17],
  [-0.38, -0.28],
  [0.12, 0.39],
  [-0.12, -0.39],
  [0.38, 0.28],
  [0.03, 0.06]
]
const ORBIT_STEPS = 48
// Beyond this the orbit's other steps are too far off screen to mean anything
const ORBIT_ZOOM = 40
const CPU_MS = 10

/**
 * The path between two views that looks smoothest to the eye, from van Wijk
 * and Nuij, "Smooth and efficient zooming and panning": it pulls back, crosses
 * and goes in. `length` is how far it feels.
 */
const flightPath = (from: View, to: View) => {
  const bend = 1.4
  const w0 = 1 / from.zoom
  const w1 = 1 / to.zoom
  const dx = to.x - from.x
  const dy = to.y - from.y
  const d = Math.hypot(dx, dy) / SPAN
  if (d < 1e-4 * Math.max(w0, w1)) {
    const length = Math.abs(Math.log(w1 / w0)) / bend
    return { length, at: (t: number): View => ({ x: from.x + dx * t, y: from.y + dy * t, zoom: from.zoom * Math.pow(w0 / w1, t) }) }
  }
  const b2 = bend * bend
  const r0 = -Math.asinh((w1 * w1 - w0 * w0 + b2 * b2 * d * d) / (2 * w0 * b2 * d))
  const r1 = -Math.asinh((w1 * w1 - w0 * w0 - b2 * b2 * d * d) / (2 * w1 * b2 * d))
  const length = (r1 - r0) / bend
  return {
    length,
    at: (t: number): View => {
      const r = r0 + t * (r1 - r0)
      const along = ((w0 / (b2 * d)) * (Math.cosh(r0) * Math.tanh(r) - Math.sinh(r0)))
      return { x: from.x + dx * along, y: from.y + dy * along, zoom: Math.cosh(r) / (w0 * Math.cosh(r0)) }
    }
  }
}

export class FractalExplorer extends BaseMathVisualization<FractalParameters> {
  readonly id = 'fractal'
  readonly name = 'Fractal'
  readonly description = 'A fractal drawn in the complex plane. Drag to pan, scroll or pinch to zoom.'
  renderer: 'webgl2' | '2d' = 'webgl2'

  private view: View = { ...HOME.mandelbrot }
  private gl: WebGL2RenderingContext | null = null
  private program: WebGLProgram | null = null
  private uniforms = new Map<string, WebGLUniformLocation | null>()
  // Samples averaged into the picture and into the inset so far
  private samples = 0
  private insetSamples = 0
  // The inset's constant moved, and nothing else did
  private insetStale = false

  // The CPU fallback's two pictures
  private main: CpuPicture | null = null
  private small: CpuPicture | null = null

  private orbit: SVGGElement | null = null
  readonly attachOrbit = (node: SVGGElement | null) => {
    this.orbit = node
    this.drawOrbit()
  }

  // The complex number under the pointer, and the one shown as a Julia set in
  // the inset. Once pinned, the second stays where it is.
  private under: [number, number] | null = null
  private juliaAt: [number, number] | null = null
  private pinned = false
  // When the inset last appeared
  private insetSince = 0
  // How the point was pinned, so the note names the same way to let go
  private pinnedBy: 'mouse' | 'touch' | 'key' = 'mouse'
  private beforeClick: { juliaAt: [number, number] | null; pinned: boolean } = { juliaAt: null, pinned: false }

  private drag: { x: number; y: number; moved: boolean; inInset: boolean } | null = null
  private holdTimer: ReturnType<typeof setTimeout> | null = null
  private holding = false
  private lastClick = { x: 0, y: 0, time: 0 }
  private flight: { path: ReturnType<typeof flightPath>; to: View; seconds: number; t: number } | null = null
  // A wheel or key movement still to be made: pixels to pan, and the logarithm
  // of the zoom about a point of the stage
  private glide: { dx: number; dy: number; x: number; y: number; zoom: number } | null = null
  private placeIndex = 0
  private place: string | null = null
  private entrance = 0

  constructor() {
    super({
      family: 'mandelbrot',
      autoIterations: true,
      iterations: 300,
      palette: 'Bone',
      smooth: true,
      juliaReal: -0.7,
      juliaImaginary: 0.27015,
      relaxation: 1
    })
  }

  // Still moving, or still being refined
  get settled(): boolean {
    // A flight waits while the stage is paused, so it does not count
    if (this.glide || (!this.paused && (this.flight || this.entrance < 1))) return false
    if (this.renderer === '2d') return !this.main || (this.main.done && (!this.getInset() || !!this.small?.done))
    return this.samples >= JITTER.length && (!this.getInset() || this.insetSamples >= JITTER.length)
  }

  protected async initializeVisualization(): Promise<void> {
    const host = this.host
    if (!this.canvas || !host) return
    if (this.renderer === 'webgl2' && !this.setupGL(this.canvas)) {
      // No WebGL2: the same picture on the CPU, on the 2D canvas
      this.renderer = '2d'
      this.canvas = host.canvases['2d']
      this.ctx = this.canvas.getContext('2d')
    }
    if (this.renderer === '2d') {
      this.main = new CpuPicture()
      this.small = new CpuPicture()
    }
    if (host.reducedMotion) this.entrance = 1
  }

  private setupGL(canvas: HTMLCanvasElement): boolean {
    // The buffer is kept: samples are averaged into it frame after frame
    const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, preserveDrawingBuffer: true })
    if (!gl) return false
    const compile = (type: number, source: string) => {
      const shader = gl.createShader(type)
      if (!shader) return null
      gl.shaderSource(shader, source)
      gl.compileShader(shader)
      return shader
    }
    const vertex = compile(gl.VERTEX_SHADER, VERTEX_SOURCE)
    const fragment = compile(gl.FRAGMENT_SHADER, fragmentSource)
    const program = gl.createProgram()
    if (!vertex || !fragment || !program) return false
    gl.attachShader(program, vertex)
    gl.attachShader(program, fragment)
    gl.linkProgram(program)
    gl.deleteShader(vertex)
    gl.deleteShader(fragment)
    if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
      gl.deleteProgram(program)
      return false
    }
    this.gl = gl
    this.program = program
    this.uniforms.clear()
    return true
  }

  resize(size: ExhibitSize): void {
    super.resize(size)
    // A larger stage reaches the end of the floats at a lower zoom
    this.view.zoom = Math.min(this.view.zoom, this.maxZoom)
  }

  cleanup(): void {
    if (this.holdTimer) clearTimeout(this.holdTimer)
    this.holdTimer = null
    this.drag = null
    this.flight = null
    this.glide = null
    // A program from before a lost context is already gone
    if (this.gl && this.program && this.gl.isProgram(this.program)) this.gl.deleteProgram(this.program)
    this.gl = null
    this.program = null
    this.main = null
    this.small = null
    super.cleanup()
  }

  private get family(): Family {
    return this.parameters.family as Family
  }

  // The zoom on screen: the entrance eases it from 0.8x up to the real value
  private get shownZoom(): number {
    return this.view.zoom * (0.8 + 0.2 * easeOut(Math.min(1, this.entrance)))
  }

  // The stage pixel the view is centred on: the middle of the part the rail
  // leaves clear, and on a phone the part above the placard too
  private get anchor(): { x: number; y: number; side: number } {
    const { height, phone } = this.size
    const { above } = this.clearRects()
    return {
      x: above.x + above.width / 2,
      y: phone ? above.y + above.height / 2 : height / 2,
      side: Math.max(1, Math.min(above.width, phone ? above.height : height))
    }
  }

  // Complex units per CSS pixel: one scale for both axes
  private get unit(): number {
    return SPAN / (this.anchor.side * this.shownZoom)
  }

  private get maxZoom(): number {
    return SPAN / (this.anchor.side * FINEST[this.renderer])
  }

  // The step count that suits this zoom. It also sets the tones, so moving the
  // iterations slider adds detail without changing the exposure.
  private get span(): number {
    return Math.min(2000, 200 + 90 * Math.log2(Math.max(1, this.view.zoom)))
  }

  get iterations(): number {
    if (!this.parameters.autoIterations) return this.parameters.iterations
    // The Burning Ship's masts are thin, and need longer to clear
    return Math.round(Math.min(2000, this.span * (this.family === 'burning-ship' ? 3 : 1)))
  }

  private get plane(): Plane {
    const { juliaReal, juliaImaginary, relaxation, smooth } = this.parameters
    return { family: this.family, julia: [juliaReal, juliaImaginary], relaxation, smooth, iterations: this.iterations }
  }

  // Stage pixel to complex number. The imaginary axis points up.
  toComplex(x: number, y: number): [number, number] {
    const unit = this.unit
    const anchor = this.anchor
    return [this.view.x + (x - anchor.x) * unit, this.view.y - (y - anchor.y) * unit]
  }

  // The inset's rectangle in stage pixels, while there is one to draw
  getInset(): Rect | null {
    if (this.family !== 'mandelbrot' || !this.juliaAt) return null
    return insetSlot(this.size, INSET, INSET)
  }

  private overInset(x: number, y: number): boolean {
    const inset = this.getInset()
    return !!inset && x >= inset.x && x <= inset.x + inset.width && y >= inset.y && y <= inset.y + inset.height
  }

  update(deltaTime: number): void {
    this.move(deltaTime)
    if (this.dirty) {
      this.samples = 0
      this.insetSamples = 0
      this.drawOrbit()
    } else if (this.insetStale) {
      this.insetSamples = 0
      this.drawOrbit()
    }
    if (this.renderer === 'webgl2') this.drawGL()
    else this.drawCPU()
    this.dirty = false
    this.insetStale = false
  }

  // Flights and the entrance keep the stage's time. A wheel or key movement
  // answers the hand even on a paused stage.
  private move(seconds: number): void {
    if (this.entrance < 1 && seconds > 0) {
      this.entrance += seconds / ENTRANCE_SECONDS
      this.dirty = true
    }
    const { flight, glide } = this
    if (flight && seconds > 0) {
      flight.t = Math.min(1, flight.t + seconds / flight.seconds)
      this.view = flight.t < 1 ? flight.path.at(easeInOut(flight.t)) : { ...flight.to }
      if (flight.t >= 1) this.flight = null
      this.dirty = true
      this.emitSoon()
    }
    if (glide) {
      const { unit } = this
      const part = Math.abs(glide.zoom) < 0.002 && Math.hypot(glide.dx, glide.dy) < 0.5 ? 1 : 1 - Math.exp(-(seconds || 1 / 60) * 16)
      this.view.x -= glide.dx * part * unit
      this.view.y += glide.dy * part * unit
      this.scale(glide.x, glide.y, Math.exp(glide.zoom * part))
      glide.dx *= 1 - part
      glide.dy *= 1 - part
      glide.zoom *= 1 - part
      if (part === 1) this.glide = null
      this.dirty = true
      this.emitSoon()
    }
  }

  // Zoom, keeping the point of the plane at this pixel where it is
  private scale(x: number, y: number, factor: number): void {
    const [re, im] = this.toComplex(x, y)
    const zoom = clamp(this.view.zoom * factor, MIN_ZOOM, this.maxZoom)
    const kept = this.view.zoom / zoom
    this.view = { x: re + (this.view.x - re) * kept, y: im + (this.view.y - im) * kept, zoom }
  }

  private uniform(name: string): WebGLUniformLocation | null {
    if (!this.uniforms.has(name)) this.uniforms.set(name, this.gl!.getUniformLocation(this.program!, name))
    return this.uniforms.get(name) ?? null
  }

  private drawGL(): void {
    const { gl, program, canvas } = this
    if (!gl || !program || !canvas || gl.isContextLost()) return
    const inset = this.getInset()
    const unfinished = inset && this.insetSamples < JITTER.length
    if (this.samples >= JITTER.length && !unfinished) return

    const { ratio } = this.size
    const colors = PALETTES[this.parameters.palette] ?? PALETTES.Bone
    const flat = new Float32Array(PALETTE_SLOTS * 3)
    colors.forEach((hex, index) => flat.set(rgb(hex).map(channel => channel / 255), index * 3))
    gl.useProgram(program)
    gl.uniform3fv(this.uniform('u_palette'), flat)
    gl.uniform1i(this.uniform('u_paletteSize'), colors.length)
    gl.uniform1i(this.uniform('u_iterations'), this.iterations)
    gl.uniform1f(this.uniform('u_span'), this.span)
    gl.uniform1i(this.uniform('u_smooth'), this.parameters.smooth ? 1 : 0)
    gl.uniform1f(this.uniform('u_relaxation'), this.parameters.relaxation)
    gl.enable(gl.SCISSOR_TEST)
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.CONSTANT_ALPHA, gl.ONE_MINUS_CONSTANT_ALPHA)

    // One more sample over a viewport, averaged with those already there
    const pass = (port: number[], cuts: number[][], sample: number, family: Family, x: number, y: number, scale: number, julia: number[]) => {
      const [jx, jy] = JITTER[sample]
      gl.blendColor(0, 0, 0, 1 / (sample + 1))
      gl.viewport(port[0], port[1], port[2], port[3])
      gl.uniform2f(this.uniform('u_origin'), port[0], port[1])
      gl.uniform2f(this.uniform('u_resolution'), port[2], port[3])
      gl.uniform2f(this.uniform('u_jitter'), jx, jy)
      gl.uniform2f(this.uniform('u_center'), x, y)
      gl.uniform1f(this.uniform('u_scale'), scale)
      gl.uniform1i(this.uniform('u_family'), FAMILIES.findIndex(entry => entry.value === family))
      gl.uniform2f(this.uniform('u_julia'), julia[0], julia[1])
      for (const cut of cuts) {
        if (cut[2] <= 0 || cut[3] <= 0) continue
        gl.scissor(cut[0], cut[1], cut[2], cut[3])
        gl.drawArrays(gl.TRIANGLES, 0, 3)
      }
    }

    const { width, height } = canvas
    const side = inset ? Math.round(inset.width * ratio) : 0
    const left = inset ? Math.round(inset.x * ratio) : 0
    const bottom = inset ? height - Math.round(inset.y * ratio) - side : 0
    if (this.samples < JITTER.length) {
      const [x, y] = this.toComplex(this.size.width / 2, this.size.height / 2)
      // The picture leaves a hole for the inset, which is averaged on its own
      const cuts = inset
        ? [
            [0, 0, width, bottom],
            [0, bottom + side, width, height - bottom - side],
            [0, bottom, left, side],
            [left + side, bottom, width - left - side, side]
          ]
        : [[0, 0, width, height]]
      const { juliaReal, juliaImaginary } = this.parameters
      pass([0, 0, width, height], cuts, this.samples, this.family, x, y, this.unit / ratio, [juliaReal, juliaImaginary])
      this.samples += 1
    }
    if (unfinished && this.juliaAt) {
      const port = [left, bottom, side, side]
      gl.uniform1i(this.uniform('u_iterations'), 300)
      gl.uniform1f(this.uniform('u_span'), 200)
      pass(port, [port], this.insetSamples, 'julia', 0, 0, SPAN / side, this.juliaAt)
      this.insetSamples += 1
    }
  }

  // The path of the chosen point: where zero goes when that point is c, and a
  // ring around the point itself
  private drawOrbit(): void {
    const line = this.orbit?.children[0]
    const ring = this.orbit?.children[1]
    if (!line || !ring) return
    const at = this.family === 'mandelbrot' && !this.flight ? this.juliaAt : null
    ring.setAttribute('visibility', at && (this.pinned || this.holding) ? 'visible' : 'hidden')
    let points = ''
    if (at) {
      const { x, y } = this.anchor
      const unit = this.unit
      const px = (re: number) => (x + (re - this.view.x) / unit).toFixed(1)
      const py = (im: number) => (y - (im - this.view.y) / unit).toFixed(1)
      ring.setAttribute('cx', px(at[0]))
      ring.setAttribute('cy', py(at[1]))
      let re = 0
      let im = 0
      for (let step = 0; step <= ORBIT_STEPS && this.view.zoom < ORBIT_ZOOM; step++) {
        points += ` ${px(re)},${py(im)}`
        if (re * re + im * im > 16) break
        const next = re * re - im * im + at[0]
        im = 2 * re * im + at[1]
        re = next
      }
    }
    line.setAttribute('points', points)
  }

  private drawCPU(): void {
    const { ctx, canvas, main, small } = this
    if (!ctx || !canvas || !main || !small) return
    const { width, height, ratio } = this.size
    const inset = this.getInset()
    const colors = (PALETTES[this.parameters.palette] ?? PALETTES.Bone).map(rgb)
    const restarted = this.dirty
    if (this.dirty) {
      const [x, y] = this.toComplex(width / 2, height / 2)
      main.start({ plane: this.plane, x, y, unit: this.unit, width, height, span: this.span, colors })
    }
    if (inset && this.juliaAt && (this.dirty || this.insetStale)) {
      const plane: Plane = { ...this.plane, family: 'julia', julia: this.juliaAt, iterations: 300 }
      small.start({ plane, x: 0, y: 0, unit: SPAN / inset.width, width: inset.width, height: inset.height, span: 200, colors })
    }
    const until = performance.now() + CPU_MS
    const fresh = [inset ? small.work(until) : false, main.work(until)]
    if (!fresh.includes(true) && !restarted) return
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.imageSmoothingEnabled = true
    if (main.canvas.width > 1) ctx.drawImage(main.canvas, 0, 0, width, height)
    if (inset) ctx.drawImage(small.canvas, inset.x, inset.y, inset.width, inset.height)
  }

  // The visitor has taken over: stop any flight and forget the named place
  private takeOver(): void {
    this.flight = null
    this.place = null
    this.entrance = 1
    this.dirty = true
  }

  private zoomBy(x: number, y: number, factor: number, eased: boolean): void {
    this.takeOver()
    if (eased && !this.host?.reducedMotion) {
      const left = this.glide?.zoom ?? 0
      // What is left to do stops at the end of the range, so it never winds up
      const least = Math.log(MIN_ZOOM / this.view.zoom)
      const most = Math.log(this.maxZoom / this.view.zoom)
      this.glide = { dx: 0, dy: 0, x, y, zoom: clamp(left + Math.log(factor), least, most) }
    } else {
      this.glide = null
      this.scale(x, y, factor)
    }
    this.emitSoon()
  }

  private panBy(dx: number, dy: number): void {
    this.takeOver()
    if (this.host?.reducedMotion) {
      this.view.x -= dx * this.unit
      this.view.y += dy * this.unit
    } else {
      this.glide = { x: 0, y: 0, zoom: 0, dx: (this.glide?.dx ?? 0) + dx, dy: (this.glide?.dy ?? 0) + dy }
    }
    this.emitSoon()
  }

  // Show this point's Julia set in the inset
  private look(at: [number, number] | null): void {
    // The inset appearing or going away changes the hole left for it
    if (!at !== !this.juliaAt) {
      if (at) this.insetSince = performance.now()
      this.dirty = true
      this.emit()
    }
    this.juliaAt = at
    this.insetStale = true
    this.emitSoon()
  }

  // Pin a point of the Mandelbrot set, or let go of the one that is pinned
  private pin(at: [number, number], follow: boolean): void {
    if (this.family !== 'mandelbrot') return
    this.pinned = !this.pinned
    this.look(this.pinned || follow ? at : null)
    this.emit()
  }

  handleInteraction(event: ExhibitEvent): boolean {
    switch (event.type) {
      case 'down': {
        this.pinnedBy = event.pointerType === 'mouse' ? 'mouse' : 'touch'
        this.takeOver()
        this.glide = null
        this.holding = false
        this.under = this.toComplex(event.x, event.y)
        this.drag = { x: event.x, y: event.y, moved: false, inInset: this.overInset(event.x, event.y) }
        if (this.holdTimer) clearTimeout(this.holdTimer)
        // Press and hold on touch, then slide, to try one point after another
        if (event.pointerType !== 'mouse' && this.family === 'mandelbrot' && !this.drag.inInset) {
          this.holdTimer = setTimeout(() => {
            if (!this.drag || this.drag.moved) return
            this.holding = true
            this.pinned = true
            this.look(this.toComplex(this.drag.x, this.drag.y))
          }, HOLD_MS)
        }
        return true
      }
      case 'move': {
        const drag = this.drag
        if (!event.pressed || !drag) {
          if (event.pressed) return false
          const inside = this.overInset(event.x, event.y)
          this.cursor = inside ? 'pointer' : 'crosshair'
          if (inside) return false
          this.under = this.toComplex(event.x, event.y)
          // A hovering mouse: the inset follows it, and nothing else happens
          if (this.family === 'mandelbrot' && !this.pinned) this.look(this.under)
          this.emitSoon()
          return false
        }
        const dx = event.x - drag.x
        const dy = event.y - drag.y
        if (this.holding) {
          this.look(this.toComplex(event.x, event.y))
        } else if (drag.moved || Math.hypot(dx, dy) > 4) {
          drag.moved = true
          this.cursor = 'grabbing'
          // Two fingers zoom through `pinch`; one pans
          if (event.touches < 2) {
            this.view.x -= dx * this.unit
            this.view.y += dy * this.unit
            this.dirty = true
          }
          drag.x = event.x
          drag.y = event.y
        }
        this.emitSoon()
        return true
      }
      case 'up': {
        const drag = this.drag
        // The finger left behind after a pinch carries on panning from where it is
        if (drag && event.touches > 0) {
          drag.moved = true
          return true
        }
        this.drag = null
        this.cursor = 'crosshair'
        if (this.holdTimer) clearTimeout(this.holdTimer)
        this.holdTimer = null
        if (!drag || drag.moved || this.holding) {
          this.holding = false
          this.dirty = true
          return true
        }
        if (drag.inInset) {
          this.openInset()
          return true
        }
        this.click(event.x, event.y, event.pointerType === 'mouse')
        return true
      }
      case 'wheel':
        // A trackpad pinch is already smooth. A wheel moves in notches.
        this.zoomBy(event.x, event.y, Math.exp(-event.deltaY * (event.pinch ? 0.01 : 0.0015)), !event.pinch)
        return true
      case 'pinch':
        this.zoomBy(event.x, event.y, event.scale, false)
        return true
      case 'key': {
        const step = this.anchor.side * (event.shift ? 0.02 : 0.1)
        const { x, y } = this.anchor
        if (event.key === 'ArrowLeft') this.panBy(step, 0)
        else if (event.key === 'ArrowRight') this.panBy(-step, 0)
        else if (event.key === 'ArrowUp') this.panBy(0, step)
        else if (event.key === 'ArrowDown') this.panBy(0, -step)
        else if (event.key === '+' || event.key === '=') this.zoomBy(x, y, 1.5, true)
        else if (event.key === '-' || event.key === '_') this.zoomBy(x, y, 1 / 1.5, true)
        else if (event.key === 'Enter') {
          this.pinnedBy = 'key'
          this.pin(this.toComplex(x, y), false)
        }
        else return false
        return true
      }
    }
  }

  // One click pins the point or lets it go. A second in the same place takes
  // the first back and zooms in.
  private click(x: number, y: number, mouse: boolean): void {
    const now = performance.now()
    const { lastClick } = this
    if (now - lastClick.time < DOUBLE_MS && Math.hypot(x - lastClick.x, y - lastClick.y) < 24) {
      this.lastClick = { x: 0, y: 0, time: 0 }
      this.pinned = this.beforeClick.pinned
      this.look(this.beforeClick.juliaAt)
      this.zoomBy(x, y, 2.5, true)
      return
    }
    this.lastClick = { x, y, time: now }
    this.beforeClick = { juliaAt: this.juliaAt, pinned: this.pinned }
    this.pin(this.toComplex(x, y), mouse)
  }

  // The Julia set in the inset becomes the exhibit. The tap that made the
  // inset appear can arrive again as a click on its caption, so wait a moment.
  openInset(): void {
    if (!this.juliaAt || performance.now() - this.insetSince < 400) return
    const [juliaReal, juliaImaginary] = this.juliaAt
    this.parameters = { ...this.parameters, family: 'julia', juliaReal, juliaImaginary }
    this.goHome()
    this.emit()
  }

  private goHome(): void {
    this.takeOver()
    this.glide = null
    this.view = { ...HOME[this.family] }
    this.letGo()
  }

  private letGo(): void {
    this.juliaAt = null
    this.under = null
    this.pinned = false
    this.dirty = true
  }

  private fly(to: View): void {
    this.takeOver()
    this.glide = null
    const target = { ...to, zoom: Math.min(to.zoom, this.maxZoom) }
    // Reduced motion cuts instead of flying
    if (this.host?.reducedMotion) this.view = target
    else {
      const path = flightPath(this.view, target)
      this.flight = { path, to: target, seconds: clamp(path.length * 0.55, 0.7, 5), t: 0 }
      this.host?.setPaused(false)
    }
    this.emit()
  }

  private takeMeSomewhere(): void {
    const place = PLACES[this.placeIndex % PLACES.length]
    this.placeIndex += 1
    if (place.family !== this.family || place.julia) {
      this.parameters = {
        ...this.parameters,
        family: place.family,
        juliaReal: place.julia?.[0] ?? this.parameters.juliaReal,
        juliaImaginary: place.julia?.[1] ?? this.parameters.juliaImaginary
      }
      const home = HOME[place.family]
      this.view = { ...home, zoom: home.zoom * 0.6 }
    }
    this.letGo()
    this.fly({ x: place.x, y: place.y, zoom: place.zoom })
    this.place = place.name
    this.emit()
  }

  protected onParameterChange(key: keyof FractalParameters): void {
    if (key === 'family') this.goHome()
  }

  protected onReset(): void {
    this.placeIndex = 0
    this.goHome()
  }

  getControls(): VisualizationControl[] {
    const { family } = this
    return [
      this.button('somewhere', 'Take me somewhere', () => this.takeMeSomewhere(), { primary: true }),
      this.button('home', 'Zoom out', () => this.fly(HOME[this.family])),
      this.choice('family', 'Family', FAMILIES),
      ...(family === 'julia'
        ? [this.slider('juliaReal', 'Constant, real', -2, 2, 0.001), this.slider('juliaImaginary', 'Constant, imaginary', -2, 2, 0.001)]
        : []),
      ...(family === 'newton' ? [this.slider('relaxation', 'Relaxation', 0.5, 2, 0.05)] : []),
      this.choice(
        'palette',
        'Palette',
        Object.keys(PALETTES).map(name => ({ label: name, value: name }))
      ),
      this.toggle('smooth', 'Smooth colouring'),
      this.toggle('autoIterations', 'Auto iterations'),
      this.slider('iterations', 'Iterations', 50, 2000, 10, {
        value: this.iterations,
        disabled: this.parameters.autoIterations,
        format: value => value.toLocaleString('en-GB')
      }),
      this.resetButton()
    ]
  }

  getPlacard(): Placard {
    const formula = FAMILIES.find(entry => entry.value === this.family)?.formula ?? ''
    const text = {
      mandelbrot:
        'Black points never escape, and the rest are lit by how long they took. Point at a place to trace its path and see its Julia set, and click to pin it there.',
      julia: 'The same rule with the constant held still and every pixel a starting point. Change the constant to bend the whole set.',
      'burning-ship': 'The Mandelbrot rule with both parts made positive before squaring. That one fold gives the set a hull, masts and a fleet.',
      newton: 'Each point is handed to Newton’s method and shaded by the root of z³ = 1 it lands on. Darker points took more steps to get there.'
    }[this.family]
    const end = this.view.zoom >= this.maxZoom * 0.999 && !this.flight
    const note = end
      ? `As deep as ${this.renderer === 'webgl2' ? '32' : '64'}-bit numbers go: the next pixel would be the same number.`
      : (this.place ?? (this.pinned ? `Pinned. ${{ mouse: 'Click', touch: 'Tap', key: 'Press Enter' }[this.pinnedBy]} again to let go.` : undefined))
    return { title: 'Fractal', formula, text, note }
  }

  private get centreText(): string {
    const digits = clamp(2 + Math.ceil(Math.log10(Math.max(1, this.view.zoom))), 4, 12)
    const { x, y } = this.view
    return `${x.toFixed(digits)} ${y < 0 ? '-' : '+'} ${Math.abs(y).toFixed(digits)}i`
  }

  private get zoomText(): string {
    const { zoom } = this.view
    return `${zoom < 100 ? Number(zoom.toPrecision(3)) : zoom < 1e7 ? Math.round(zoom).toLocaleString('en-GB') : zoom.toExponential(1).replace('e+', 'e')}x`
  }

  // What became of the point under the pointer, or the pinned one
  private get pointText(): string {
    const at = this.family === 'mandelbrot' ? this.juliaAt : this.under
    if (!at) return 'none yet'
    const count = follow(this.plane, at[0], at[1])
    if (count < 0) return this.family === 'newton' ? 'never settles' : 'never escapes'
    const steps = Math.max(1, Math.ceil(count % ROOT))
    const taken = `${steps.toLocaleString('en-GB')} ${steps === 1 ? 'step' : 'steps'}`
    if (this.family !== 'newton') return `escapes after ${taken}`
    return `reaches ${['1', '-0.5 + 0.87i', '-0.5 - 0.87i'][Math.floor(count / ROOT)]} in ${taken}`
  }

  getLedger(): Readout[] {
    return [
      { key: 'Centre', value: this.centreText },
      { key: 'Zoom', value: this.zoomText },
      { key: this.pinned ? 'Pinned' : 'At pointer', value: this.pointText },
      this.renderer === 'webgl2'
        ? { key: 'Precision', value: 'float32 (GPU)', signal: 'compiled' }
        : { key: 'Precision', value: 'float64 (CPU)', signal: 'interpreted' }
    ]
  }

  describe(): string {
    const label = FAMILIES.find(entry => entry.value === this.family)?.label ?? ''
    const where = this.place ? `, at ${this.place}` : ''
    return `${label} set${where}, centred on ${this.centreText} at ${this.zoomText} zoom, ${this.iterations} iterations, ${this.parameters.palette} palette.`
  }

  getData(): Record<string, string> {
    const julia = this.juliaAt ?? [this.parameters.juliaReal, this.parameters.juliaImaginary]
    return {
      family: this.family,
      centre: `${this.view.x},${this.view.y}`,
      zoom: String(this.view.zoom),
      // The inset's constant while it is up, the family's own otherwise
      julia: `${julia[0]},${julia[1]}`,
      inset: this.getInset() ? 'shown' : 'hidden',
      // Where `centre` sits on the stage, and complex units per pixel
      anchor: `${this.anchor.x},${this.anchor.y}`,
      unit: String(this.unit),
      renderer: this.renderer
    }
  }
}
