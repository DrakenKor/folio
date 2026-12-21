import updateSource from '@/shaders/particles-update.glsl'
import resampleSource from '@/shaders/particles-resample.glsl'
import emptyFragment from '@/shaders/particles-update-fragment.glsl'
import drawSource from '@/shaders/particles-draw.glsl'
import drawFragment from '@/shaders/particles-draw-fragment.glsl'

export type Palette = 'bone' | 'velocity' | 'spectrum'
export type Rgb = [number, number, number]

// Where the frame sits on the stage, in stage units: the stage is 2 tall, y up
export interface View {
  x: number
  y: number
  scale: number
}

export interface Forces {
  dt: number
  time: number
  // 0 leaves the points to the flow
  spring: number
  flow: number
  drag: number
  // Seconds since the homes last changed
  since: number
  // Maps homes into the frame: fit, tilt and turn, column major
  shape: [number, number, number, number]
  view: View
  aspect: number
  // Frame units
  reach: number
  pointerCount: number
  // x, y and last frame's x, y for each, in frame units
  pointers: Float32Array
  // +1 pushes, -1 pulls
  force: Float32Array
  scatter: number
  scatterCenter: [number, number]
}

export interface Look {
  view: View
  aspect: number
  // Backing pixels
  size: number
  alpha: number
  // Seconds since the homes last changed
  since: number
  palette: Palette
  bone: Rgb
  teal: Rgb
  amber: Rgb
  pink: Rgb
}

export const MAX_POINTERS = 5
const PALETTES: Palette[] = ['bone', 'velocity', 'spectrum']
const STATE_BYTES = 16 // position and velocity
const HOME_BYTES = 12 // position and tone
// A vertex attribute's stride tops out at 255 bytes
const MAX_SKIP = 8
// Seeds are dealt for this many points; a smaller count takes every nth
const SEEDS = 2 ** 20
const CLOUD_TONE = 0.6

function program(gl: WebGL2RenderingContext, vertex: string, fragment: string, varyings?: string[]) {
  const make = (type: number, source: string) => {
    const shader = gl.createShader(type)!
    gl.shaderSource(shader, source)
    gl.compileShader(shader)
    if (!gl.getShaderParameter(shader, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(shader) ?? 'shader')
    return shader
  }
  const result = gl.createProgram()!
  const shaders = [make(gl.VERTEX_SHADER, vertex), make(gl.FRAGMENT_SHADER, fragment)]
  shaders.forEach(shader => gl.attachShader(result, shader))
  if (varyings) gl.transformFeedbackVaryings(result, varyings, gl.INTERLEAVED_ATTRIBS)
  gl.linkProgram(result)
  shaders.forEach(shader => {
    gl.detachShader(result, shader)
    gl.deleteShader(shader)
  })
  if (!gl.getProgramParameter(result, gl.LINK_STATUS)) throw new Error(gl.getProgramInfoLog(result) ?? 'program')
  return result
}

/**
 * Position and velocity for every point live in two GPU buffers. A step reads
 * one and writes the other through transform feedback, then they swap; the CPU
 * never sees the positions. Homes sit in two static buffers, current and previous.
 */
export function createSimulation(gl: WebGL2RenderingContext) {
  const update = program(gl, updateSource, emptyFragment, ['v_state'])
  const resample = program(gl, resampleSource, emptyFragment, ['v_state'])
  const draw = program(gl, drawSource, drawFragment)
  const feedback = gl.createTransformFeedback()!
  const locations = new Map<WebGLProgram, Map<string, WebGLUniformLocation | null>>()
  const where = (shader: WebGLProgram, name: string) => {
    if (!locations.has(shader)) locations.set(shader, new Map())
    const cache = locations.get(shader)!
    if (!cache.has(name)) cache.set(name, gl.getUniformLocation(shader, name))
    return cache.get(name)!
  }

  let count = 0
  let read = 0
  let state: WebGLBuffer[] = []
  // The homes, then the ones before them
  let homeBuffers: WebGLBuffer[] = []
  // True until the first homes for this count arrive
  let fresh = true
  let vaos: WebGLVertexArrayObject[] = []

  const buffer = (data: Float32Array | number, usage: number) => {
    const made = gl.createBuffer()!
    gl.bindBuffer(gl.ARRAY_BUFFER, made)
    gl.bufferData(gl.ARRAY_BUFFER, data as Float32Array, usage)
    return made
  }
  const drop = (made: WebGLBuffer) => {
    gl.deleteBuffer(made)
  }
  const release = () => {
    vaos.forEach(vao => gl.deleteVertexArray(vao))
    ;[...state, ...homeBuffers].forEach(drop)
    vaos = []
    state = []
    homeBuffers = []
  }

  // Runs the bound program and vertex array into `target`, with nothing drawn
  const feed = (target: WebGLBuffer, run: () => void) => {
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, feedback)
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, target)
    gl.enable(gl.RASTERIZER_DISCARD)
    gl.beginTransformFeedback(gl.POINTS)
    run()
    gl.endTransformFeedback()
    gl.disable(gl.RASTERIZER_DISCARD)
    // A buffer cannot stay bound for writing while it is read for drawing
    gl.bindBufferBase(gl.TRANSFORM_FEEDBACK_BUFFER, 0, null)
    gl.bindTransformFeedback(gl.TRANSFORM_FEEDBACK, null)
  }

  // A tilted, rippled vortex with a diffuse halo. Points run around it in
  // index order, so neighbours leave for neighbouring homes.
  const cloud = () => {
    const initial = new Float32Array(count * 4)
    for (let n = 0; n < count; n++) {
      const angle = ((n + Math.random()) / count) * Math.PI * 2
      const band = Math.random()
      const radius = 0.5 + 0.9 * band + (Math.random() - 0.5) ** 3 * 4
      const x = radius * Math.cos(angle)
      const y = radius * (0.46 * Math.sin(angle) + 0.21 * Math.sin(3 * angle + 6 * band))
      initial[n * 4] = x
      initial[n * 4 + 1] = y + 0.28 * x
      initial[n * 4 + 2] = -y
      initial[n * 4 + 3] = 0.5 * x
    }
    return initial
  }

  // The live points split or thinned to another count, where they are
  const carry = (next: number) => {
    let from = state[read]
    let have = count
    const vao = gl.createVertexArray()
    gl.useProgram(resample)
    gl.bindVertexArray(vao)
    gl.enableVertexAttribArray(0)
    while (have !== next) {
      const split = next > have ? next / have : 1
      const skip = next < have ? Math.min(MAX_SKIP, have / next) : 1
      const to = buffer(((have * split) / skip) * STATE_BYTES, gl.DYNAMIC_COPY)
      gl.bindBuffer(gl.ARRAY_BUFFER, from)
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, STATE_BYTES * skip, 0)
      gl.vertexAttribDivisor(0, split > 1 ? 1 : 0)
      gl.bindBuffer(gl.ARRAY_BUFFER, null)
      gl.uniform1f(where(resample, 'u_spread'), split > 1 ? 0.002 : 0)
      feed(to, () => {
        if (split > 1) gl.drawArraysInstanced(gl.POINTS, 0, split, have)
        else gl.drawArrays(gl.POINTS, 0, have / skip)
      })
      if (from !== state[read]) drop(from)
      from = to
      have = (have * split) / skip
    }
    gl.deleteVertexArray(vao)
    return from
  }

  // Replaces the homes only: positions and velocities are left where they are
  const setHomes = (homes: Float32Array) => {
    const [current, before] = homeBuffers
    if (!fresh) {
      gl.bindBuffer(gl.COPY_READ_BUFFER, current)
      gl.bindBuffer(gl.COPY_WRITE_BUFFER, before)
      gl.copyBufferSubData(gl.COPY_READ_BUFFER, gl.COPY_WRITE_BUFFER, 0, 0, homes.byteLength)
    }
    for (const target of fresh ? homeBuffers : [current]) {
      gl.bindBuffer(gl.ARRAY_BUFFER, target)
      gl.bufferSubData(gl.ARRAY_BUFFER, 0, homes)
    }
    fresh = false
  }

  // One pair of state buffers per count. The first count starts the cloud;
  // after that the points on screen are carried over. Homes need setting again.
  const setCount = (next: number) => {
    if (next === count) return
    const carried = count ? carry(next) : null
    release()
    count = next
    read = 0
    fresh = true
    const start = carried ? null : cloud()
    state = [carried ?? buffer(start!, gl.DYNAMIC_COPY), buffer(count * STATE_BYTES, gl.DYNAMIC_COPY)]
    homeBuffers = [0, 1].map(() => buffer(count * HOME_BYTES, gl.STATIC_DRAW))
    if (start) {
      // Until there are homes, the cloud lends its own places and an even tone
      const lent = new Float32Array(count * 3)
      for (let n = 0; n < count; n++) lent.set([start[n * 4], start[n * 4 + 1], CLOUD_TONE], n * 3)
      setHomes(lent)
    }
    vaos = state.map(current => {
      const vao = gl.createVertexArray()!
      gl.bindVertexArray(vao)
      gl.bindBuffer(gl.ARRAY_BUFFER, current)
      gl.enableVertexAttribArray(0)
      gl.vertexAttribPointer(0, 4, gl.FLOAT, false, 0, 0)
      homeBuffers.forEach((homes, i) => {
        gl.bindBuffer(gl.ARRAY_BUFFER, homes)
        gl.enableVertexAttribArray(1 + i)
        gl.vertexAttribPointer(1 + i, 3, gl.FLOAT, false, 0, 0)
      })
      return vao
    })
    gl.bindVertexArray(null)
  }

  // Puts every point on its home, at rest
  const cut = (homes: Float32Array, [a, b, c, d]: Forces['shape']) => {
    const next = new Float32Array(count * 4)
    for (let n = 0; n < count; n++) {
      const x = homes[n * 3]
      const y = homes[n * 3 + 1]
      next[n * 4] = a * x + c * y
      next[n * 4 + 1] = b * x + d * y
    }
    gl.bindBuffer(gl.ARRAY_BUFFER, state[read])
    gl.bufferSubData(gl.ARRAY_BUFFER, 0, next)
    // Left bound, it could not be written to by the next step but one
    gl.bindBuffer(gl.ARRAY_BUFFER, null)
  }

  const step = (forces: Forces) => {
    gl.useProgram(update)
    const f = (name: string, value: number) => gl.uniform1f(where(update, name), value)
    const { view, aspect } = forces
    f('u_dt', forces.dt)
    f('u_time', forces.time)
    f('u_spring', forces.spring)
    f('u_flow', forces.flow)
    f('u_drag', forces.drag)
    f('u_free', forces.spring === 0 ? 1 : 0)
    f('u_since', forces.since)
    f('u_reach', forces.reach)
    f('u_scatter', forces.scatter)
    gl.uniform1i(where(update, 'u_stride'), SEEDS / count)
    gl.uniform1i(where(update, 'u_pointerCount'), forces.pointerCount)
    gl.uniformMatrix2fv(where(update, 'u_shape'), false, forces.shape)
    gl.uniform4f(where(update, 'u_view'), view.x, view.y, view.scale, view.scale)
    gl.uniform2f(where(update, 'u_bounds'), aspect + 0.05, 1.05)
    gl.uniform2fv(where(update, 'u_scatterCenter'), forces.scatterCenter)
    gl.uniform4fv(where(update, 'u_pointers'), forces.pointers)
    gl.uniform1fv(where(update, 'u_force'), forces.force)

    gl.bindVertexArray(vaos[read])
    feed(state[1 - read], () => gl.drawArrays(gl.POINTS, 0, count))
    read = 1 - read
  }

  const render = (look: Look) => {
    const { view } = look
    gl.clearColor(0, 0, 0, 1)
    gl.clear(gl.COLOR_BUFFER_BIT)
    gl.useProgram(draw)
    gl.uniform4f(where(draw, 'u_view'), view.x, view.y, view.scale, view.scale)
    gl.uniform1f(where(draw, 'u_aspect'), look.aspect)
    gl.uniform1f(where(draw, 'u_size'), look.size)
    gl.uniform1f(where(draw, 'u_alpha'), look.alpha)
    gl.uniform1f(where(draw, 'u_since'), look.since)
    gl.uniform1i(where(draw, 'u_palette'), PALETTES.indexOf(look.palette))
    gl.uniform3fv(where(draw, 'u_bone'), look.bone)
    gl.uniform3fv(where(draw, 'u_teal'), look.teal)
    gl.uniform3fv(where(draw, 'u_amber'), look.amber)
    gl.uniform3fv(where(draw, 'u_pink'), look.pink)
    // Additive with a soft shoulder: crowded points approach white, never clip to it
    gl.enable(gl.BLEND)
    gl.blendFunc(gl.ONE, gl.ONE_MINUS_SRC_COLOR)
    gl.bindVertexArray(vaos[read])
    gl.drawArrays(gl.POINTS, 0, count)
    gl.bindVertexArray(null)
  }

  const dispose = () => {
    release()
    gl.deleteTransformFeedback(feedback)
    ;[update, resample, draw].forEach(made => gl.deleteProgram(made))
  }

  return {
    setCount,
    setHomes,
    cut,
    step,
    render,
    dispose,
    // The state buffer holding the latest positions, then its twin, then homes
    buffers: () => [state[read], state[1 - read], ...homeBuffers],
    count: () => count
  }
}

export type Simulation = ReturnType<typeof createSimulation>
