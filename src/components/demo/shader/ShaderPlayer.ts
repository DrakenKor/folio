import type { StageFrame, StageInput, StageSize } from '@/hooks/useStage'
import { ShaderManager } from '@/lib/shader-management/ShaderManager'
import { ShaderError, VERTEX_SHADER, translateErrors, wrapSource } from '@/lib/shader-source'
import type { ShaderUniforms } from '@/types/shader'
import { FluidSim } from './FluidSim'
import type { ClearSpace } from './clearSpace'
import { GpuTimer } from './gpuTimer'

const PROGRAM = 'main'
// Seconds in which a dragged or re-centred picture covers most of the way
const SETTLE = 0.09
// Past this gap a pointer has been away, and its last position says nothing
const TRAIL_MS = 100
// Seconds without a pointer before the fluid stirs itself again
const IDLE = 4
// The jets circle this far out, as a fraction of the clear space
const JET_REACH = 0.6

export type Outcome = { state: 'ok'; ms: number } | { state: 'failed'; errors: ShaderError[] } | { state: 'overtaken' }

export interface Job {
  source: string
  fluid: boolean
  // The annotated uniforms, read when the new program takes over
  values: () => ShaderUniforms
  // Start the picture from this time, with nothing dragged
  from?: number
}

/**
 * Runs one shader at a time on a canvas: compiles it, feeds it time, pointer
 * and controls, and draws it. The page above it is free to render or not.
 */
export class ShaderPlayer {
  // How long the shader has run, in its own seconds
  seconds = 0
  speed = 1
  values: ShaderUniforms = {}
  timer: GpuTimer
  // Leave the last frame up and draw nothing
  held = false
  // No frames are coming, so a simulation has to run ahead for its picture
  still = false

  private gl: WebGL2RenderingContext
  private manager: ShaderManager
  private job = 0
  private fluid = false
  private sim: Promise<FluidSim> | null = null
  private solver: FluidSim | null = null
  private wantsDate = false
  private frames = 0
  private space: ClearSpace = { x: 0, y: 0, radius: 0 }
  private focus: ClearSpace = { x: 0, y: 0, radius: 0 }
  // Dragged so far, in CSS pixels with y up: where it is going, and where it is
  private pull = { x: 0, y: 0 }
  private drag = { x: 0, y: 0 }
  // The press, as fractions of the canvas with y up
  private press: { x: number; y: number; startX: number; startY: number; down: boolean; fresh: boolean } | null = null
  private mouse = { x: 0, y: 0 }
  private hand: number | null = null
  private trail = new Map<number, { x: number; y: number; at: number }>()
  private idle = IDLE

  constructor(gl: WebGL2RenderingContext) {
    this.gl = gl
    this.manager = new ShaderManager(gl)
    this.timer = new GpuTimer(gl)
  }

  /**
   * Compiles a source and switches to it between two frames. Until then, and
   * if it fails, the last one that compiled goes on running.
   */
  async load({ source, fluid, values, from }: Job): Promise<Outcome> {
    const job = ++this.job
    const { manager } = this
    const started = performance.now()
    let solver: FluidSim | null = null
    try {
      if (fluid) solver = await (this.sim ??= FluidSim.create(this.gl, manager))
      if (job !== this.job) return { state: 'overtaken' }
      if (!(await manager.prepareProgram(PROGRAM, VERTEX_SHADER, wrapSource(source)))) return { state: 'overtaken' }
    } catch (error) {
      if (job !== this.job) return { state: 'overtaken' }
      if (fluid) this.sim = null
      return { state: 'failed', errors: translateErrors(error instanceof Error ? error.message : String(error), source) }
    }
    const ms = performance.now() - started
    this.fluid = fluid
    this.solver = solver
    this.values = values()
    this.wantsDate = /\biDate\b/.test(source)
    this.timer.clear()
    if (from !== undefined) this.restart(from, true)
    return job === this.job ? { state: 'ok', ms } : { state: 'overtaken' }
  }

  // Back to a moment, and, if asked, with everything that was dragged put back
  restart(seconds: number, untouched = false): void {
    this.seconds = seconds
    this.frames = 0
    this.solver?.reset()
    if (!untouched) return
    this.press = null
    this.pull = { x: 0, y: 0 }
    this.drag = { x: 0, y: 0 }
    this.trail.clear()
    this.idle = IDLE
  }

  centre(space: ClearSpace): void {
    this.space = space
    if (!this.focus.radius) this.focus = { ...space }
  }

  // After a lost context, nothing on the graphics card survives
  revive(): void {
    this.job++
    this.manager = new ShaderManager(this.gl)
    this.timer = new GpuTimer(this.gl)
    this.sim = null
    this.solver = null
    this.fluid = false
  }

  // True once there was something to draw
  draw({ dt, width, height, cssWidth, cssHeight, ratio }: StageFrame): boolean {
    const { gl, manager, focus, space, drag, pull, press, mouse } = this
    if (this.held || gl.isContextLost() || !manager.hasProgram(PROGRAM)) return false
    const step = dt * this.speed
    this.seconds += step

    // A redraw with the clock stopped goes straight to where things belong
    const ease = dt > 0 ? 1 - Math.exp(-dt / SETTLE) : 1
    focus.x += (space.x - focus.x) * ease
    focus.y += (space.y - focus.y) * ease
    focus.radius += (space.radius - focus.radius) * ease
    drag.x += (pull.x - drag.x) * ease
    drag.y += (pull.y - drag.y) * ease
    if (press) {
      mouse.x += (press.x - mouse.x) * ease
      mouse.y += (press.y - mouse.y) * ease
    } else {
      // The first press sets out from the middle of the picture
      mouse.x = focus.x / cssWidth
      mouse.y = focus.y / cssHeight
    }

    this.timer.begin()
    if (this.fluid && this.solver) this.flow(this.solver, dt, step, cssWidth, cssHeight)
    gl.bindFramebuffer(gl.FRAMEBUFFER, null)
    gl.viewport(0, 0, width, height)
    manager.useProgram(PROGRAM)
    manager.setUniforms(PROGRAM, this.values)
    manager.setUniforms(PROGRAM, {
      iResolution: [width, height, 1],
      iTime: this.seconds,
      iTimeDelta: step,
      iFrameRate: dt > 0 ? 1 / dt : 60,
      iFrame: this.frames,
      // Shadertoy's rules: xy is the last place pressed, z is positive while
      // pressed, and w only on the frame the press began
      iMouse: press
        ? [
            mouse.x * width,
            mouse.y * height,
            press.startX * width * (press.down ? 1 : -1),
            press.startY * height * (press.fresh ? 1 : -1)
          ]
        : [0, 0, 0, 0],
      iFocus: [focus.x * ratio, focus.y * ratio, focus.radius * ratio],
      iDrag: [drag.x * ratio, drag.y * ratio]
    })
    if (this.fluid) manager.setUniforms(PROGRAM, { dye: 0, velocity: 1 })
    if (this.wantsDate) {
      const now = new Date()
      const seconds = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds() + now.getMilliseconds() / 1000
      manager.setUniforms(PROGRAM, { iDate: [now.getFullYear(), now.getMonth(), now.getDate(), seconds] })
    }
    gl.drawArrays(gl.TRIANGLES, 0, 3)
    this.timer.end()

    if (dt > 0) this.frames += 1
    if (press) press.fresh = false
    return true
  }

  input(input: StageInput, { cssWidth, cssHeight }: StageSize): void {
    if (input.type === 'wheel' || input.type === 'pinch') return
    const { pointer } = input
    const [x, y] = [pointer.x / cssWidth, 1 - pointer.y / cssHeight]
    const last = this.trail.get(pointer.id)

    // The first finger down does the dragging; any others only stir
    if (input.type === 'down' && this.hand === null) {
      this.hand = pointer.id
      this.press = { x, y, startX: x, startY: y, down: true, fresh: true }
    } else if (this.hand === pointer.id && this.press) {
      if (input.type === 'up') {
        this.hand = null
        this.press.down = false
      } else if (last) {
        this.press.x = x
        this.press.y = y
        this.pull.x += pointer.x - last.x
        this.pull.y -= pointer.y - last.y
      }
    }

    // The fluid is stirred by any movement, pressed or not
    const at = input.event.timeStamp
    if (input.type === 'move' && last && this.fluid && this.solver && !this.still && at - last.at < TRAIL_MS) {
      this.solver.splat(last.x / cssWidth, 1 - last.y / cssHeight, x, y)
      this.idle = 0
    }
    if (input.type === 'up' && pointer.type !== 'mouse') this.trail.delete(pointer.id)
    else this.trail.set(pointer.id, { x: pointer.x, y: pointer.y, at })
  }

  dispose(): void {
    this.job++
    this.solver?.dispose()
    this.manager.dispose()
  }

  private flow(solver: FluidSim, dt: number, step: number, cssWidth: number, cssHeight: number): void {
    const { focus } = this
    const centre: [number, number] = [focus.x / cssWidth, focus.y / cssHeight]
    const reach: [number, number] = [(JET_REACH * focus.radius) / cssWidth, (JET_REACH * focus.radius) / cssHeight]
    solver.resize(cssWidth, cssHeight)
    if (step > 0) {
      this.idle += dt
      if (this.idle > IDLE) solver.stir(this.seconds, step, centre, reach)
      solver.step(step, this.values)
    } else if (this.still && solver.untouched) {
      solver.warm(this.values, centre, reach)
    }
    solver.bind()
  }
}
