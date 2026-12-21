import { ExhibitEvent, ExhibitSize, Placard, Readout, VisualizationControl } from '@/types/math-visualization'
import { BaseMathVisualization, roomier } from './BaseMathVisualization'
import { COLORS, PHONE_GUTTER, TOP, clamp, insetSlot, mix, mulberry32, rgb } from './tokens'

export type Activation = 'tanh' | 'relu' | 'sigmoid' | 'leaky_relu'

export interface Sample {
  x: number
  y: number
  label: 0 | 1
}

const sigmoid = (z: number) => 1 / (1 + Math.exp(-z))

const activate = (kind: Activation, z: number) => {
  if (kind === 'tanh') return Math.tanh(z)
  if (kind === 'relu') return Math.max(0, z)
  if (kind === 'leaky_relu') return z > 0 ? z : 0.01 * z
  return sigmoid(z)
}

// The slope of the activation, from its input z and its output a
const slope = (kind: Activation, z: number, a: number) => {
  if (kind === 'tanh') return 1 - a * a
  if (kind === 'relu') return z > 0 ? 1 : 0
  if (kind === 'leaky_relu') return z > 0 ? 1 : 0.01
  return a * (1 - a)
}

/**
 * A small fully connected network with two inputs and one output. Hidden
 * layers use the chosen activation; the output is a sigmoid, read as the
 * probability of class 1.
 */
export class Network {
  // weights[l][j * fanIn + i] joins neuron i of layer l to neuron j of layer l + 1
  readonly weights: Float32Array[] = []
  readonly biases: Float32Array[] = []
  private inputs: Float32Array[] = []
  private outputs: Float32Array[]
  private deltas: Float32Array[] = []
  private weightSteps: Float32Array[] = []
  private biasSteps: Float32Array[] = []

  constructor(
    readonly layers: number[],
    readonly activation: Activation,
    random: () => number
  ) {
    this.outputs = [new Float32Array(layers[0])]
    for (let l = 1; l < layers.length; l++) {
      const size = layers[l]
      this.weights.push(Float32Array.from({ length: size * layers[l - 1] }, () => random() * 2 - 1))
      this.biases.push(Float32Array.from({ length: size }, () => random() * 2 - 1))
      this.weightSteps.push(new Float32Array(size * layers[l - 1]))
      this.biasSteps.push(new Float32Array(size))
      this.inputs.push(new Float32Array(size))
      this.outputs.push(new Float32Array(size))
      this.deltas.push(new Float32Array(size))
    }
  }

  get parameterCount(): number {
    return this.weights.reduce((sum, layer) => sum + layer.length, 0) + this.biases.reduce((sum, layer) => sum + layer.length, 0)
  }

  private kind(layer: number): Activation {
    return layer === this.layers.length - 1 ? 'sigmoid' : this.activation
  }

  forward(x: number, y: number): number {
    this.outputs[0][0] = x
    this.outputs[0][1] = y
    for (let l = 1; l < this.layers.length; l++) {
      const from = this.outputs[l - 1]
      const weights = this.weights[l - 1]
      const kind = this.kind(l)
      for (let j = 0; j < this.layers[l]; j++) {
        let sum = this.biases[l - 1][j]
        for (let i = 0; i < from.length; i++) sum += from[i] * weights[j * from.length + i]
        this.inputs[l - 1][j] = sum
        this.outputs[l][j] = activate(kind, sum)
      }
    }
    return this.outputs[this.layers.length - 1][0]
  }

  // One neuron's output from the last forward pass. Layer 0 is the input.
  neuron(layer: number, index: number): number {
    return this.outputs[layer][index]
  }

  // The same neuron's sum before its activation
  sum(layer: number, index: number): number {
    return layer === 0 ? this.outputs[0][index] : this.inputs[layer - 1][index]
  }

  /**
   * One step of backpropagation over a mini-batch. Each sample's error is
   * carried back through the layers as before; the nudges are summed over
   * the batch and applied together.
   */
  train(batch: Sample[], rate: number): void {
    const last = this.layers.length - 1
    this.weightSteps.forEach(layer => layer.fill(0))
    this.biasSteps.forEach(layer => layer.fill(0))

    for (const sample of batch) {
      const output = this.forward(sample.x, sample.y)
      this.deltas[last - 1][0] = (sample.label - output) * slope('sigmoid', this.inputs[last - 1][0], output)
      for (let l = last - 1; l >= 1; l--) {
        const next = this.deltas[l]
        const weights = this.weights[l]
        const width = this.layers[l]
        for (let i = 0; i < width; i++) {
          let error = 0
          for (let j = 0; j < next.length; j++) error += next[j] * weights[j * width + i]
          this.deltas[l - 1][i] = error * slope(this.kind(l), this.inputs[l - 1][i], this.outputs[l][i])
        }
      }
      for (let l = 1; l <= last; l++) {
        const from = this.outputs[l - 1]
        for (let j = 0; j < this.layers[l]; j++) {
          const delta = this.deltas[l - 1][j]
          this.biasSteps[l - 1][j] += delta
          for (let i = 0; i < from.length; i++) this.weightSteps[l - 1][j * from.length + i] += delta * from[i]
        }
      }
    }

    this.weights.forEach((layer, l) => {
      for (let k = 0; k < layer.length; k++) layer[k] += rate * this.weightSteps[l][k]
    })
    this.biases.forEach((layer, l) => {
      for (let k = 0; k < layer.length; k++) layer[k] += rate * this.biasSteps[l][k]
    })
  }
}

export const BATCH = 16

/** `steps` mini-batches of 16, drawn from `data` with `random`. */
export function trainSteps(network: Network, data: Sample[], rate: number, steps: number, random: () => number): void {
  if (!data.length) return
  const batch: Sample[] = new Array(BATCH)
  for (let step = 0; step < steps; step++) {
    for (let k = 0; k < BATCH; k++) batch[k] = data[Math.floor(random() * data.length)]
    network.train(batch, rate)
  }
}

/** Mean squared error and the share classified correctly, over all of `data`. */
export function score(network: Network, data: Sample[]): { loss: number; accuracy: number } {
  if (!data.length) return { loss: 0, accuracy: 0 }
  let loss = 0
  let correct = 0
  for (const sample of data) {
    const output = network.forward(sample.x, sample.y)
    loss += (output - sample.label) ** 2
    if (output > 0.5 === (sample.label === 1)) correct += 1
  }
  return { loss: loss / data.length, accuracy: correct / data.length }
}

/** The network read at the centre of every cell of a size-by-size grid over a rectangle of the plane. */
export function sampleGrid(
  network: Network,
  size: number,
  bounds: { left: number; top: number; right: number; bottom: number },
  read: (network: Network, output: number) => number = (_, output) => output,
  grid = new Float32Array(size * size)
): Float32Array {
  for (let row = 0; row < size; row++) {
    const y = bounds.top + ((row + 0.5) / size) * (bounds.bottom - bounds.top)
    for (let column = 0; column < size; column++) {
      const x = bounds.left + ((column + 0.5) / size) * (bounds.right - bounds.left)
      grid[row * size + column] = read(network, network.forward(x, y))
    }
  }
  return grid
}

/** The preset datasets, inside the square from -1 to 1. */
export function makeData(kind: string, random: () => number): Sample[] {
  const jitter = (scale: number) => (random() * 2 - 1) * scale
  const data: Sample[] = []
  if (kind === 'xor') {
    for (let i = 0; i < 120; i++) {
      const x = (0.12 + random() * 0.78) * (random() < 0.5 ? -1 : 1)
      const y = (0.12 + random() * 0.78) * (random() < 0.5 ? -1 : 1)
      data.push({ x, y, label: x * y > 0 ? 1 : 0 })
    }
  } else if (kind === 'circle') {
    for (let i = 0; i < 160; i++) {
      const inside = i % 2 === 0
      const radius = inside ? 0.4 * Math.sqrt(random()) : 0.65 + 0.3 * random()
      const angle = random() * 2 * Math.PI
      data.push({ x: radius * Math.cos(angle), y: radius * Math.sin(angle), label: inside ? 1 : 0 })
    }
  } else if (kind === 'moons') {
    for (let i = 0; i < 70; i++) {
      const t = (Math.PI * i) / 69
      data.push({ x: (Math.cos(t) - 0.5) / 1.6 + jitter(0.05), y: -(Math.sin(t) - 0.25) / 1.6 + jitter(0.05), label: 1 })
      data.push({ x: (0.5 - Math.cos(t)) / 1.6 + jitter(0.05), y: -(0.25 - Math.sin(t)) / 1.6 + jitter(0.05), label: 0 })
    }
  } else if (kind === 'spirals') {
    for (let i = 0; i < 80; i++) {
      const radius = 0.1 + (0.85 * i) / 79
      const angle = (1.75 * 2 * Math.PI * i) / 79
      const x = radius * Math.cos(angle)
      const y = radius * Math.sin(angle)
      data.push({ x: x + jitter(0.02), y: y + jitter(0.02), label: 1 })
      data.push({ x: -x + jitter(0.02), y: -y + jitter(0.02), label: 0 })
    }
  }
  return data
}

type NeuralParameters = {
  data: string
  layers: string
  activation: string
  // The slider runs on a logarithm: -3 to 0 is 0.001 to 1
  learningRate: number
  // At most this many: a frame stops training after TRAIN_MS
  stepsPerFrame: number
}

const DATASETS = [
  { label: 'XOR', value: 'xor' },
  { label: 'Circle', value: 'circle' },
  { label: 'Two moons', value: 'moons' },
  { label: 'Two spirals', value: 'spirals' },
  { label: 'Your own', value: 'own' }
]
const LAYERS = ['2-4-1', '2-4-3-1', '2-8-8-1', '2-8-8-8-1'].map(value => ({ label: value, value }))
const ACTIVATIONS = [
  { label: 'tanh', value: 'tanh' },
  { label: 'ReLU', value: 'relu' },
  { label: 'sigmoid', value: 'sigmoid' },
  { label: 'leaky ReLU', value: 'leaky_relu' }
]

export const GRID = 96
const DIAGRAM = { width: 280, height: 190 }
const CAPTION = 26
const HISTORY = 240
const TEAL = rgb(COLORS.teal)
const AMBER = rgb(COLORS.amber)
const TRAIN_MS = 9
// Training stops by itself once the loss is under this and every point is right
const SETTLED_LOSS = 0.0005
// Contours are drawn at every whole number of the network's raw output, up to this
const CONTOURS = 9
// How near a press has to land to take hold of a point, in CSS pixels
const REACH = { mouse: 11, touch: 18 }

interface Place {
  x: number
  y: number
}

type Probe = { layer: number; index: number }

// The sides of a grid cell each marching-squares case joins: top, right,
// bottom, left. A bit is set for a corner above the level: top left, top right,
// bottom right, bottom left.
const CASES: number[][] = [
  [],
  [3, 0],
  [0, 1],
  [3, 1],
  [1, 2],
  [3, 0, 1, 2],
  [0, 2],
  [3, 2],
  [2, 3],
  [0, 2],
  [0, 1, 2, 3],
  [1, 2],
  [1, 3],
  [0, 1],
  [3, 0],
  []
]

export class NeuralNetworkPlayground extends BaseMathVisualization<NeuralParameters> {
  readonly id = 'neural'
  readonly name = 'Neural net'
  readonly description =
    'The input plane, coloured by what a small neural network predicts at each point, with the data it is learning on top.'

  private random: () => number
  private network!: Network
  private data: Sample[] = []
  private training = false
  private opened = false
  private resting = false
  // The visitor asked for more after it settled
  private onward = false
  private steps = 0
  private loss = 0
  private accuracy = 0
  private history: { step: number; loss: number }[] = []
  private diverged = false
  private probe: Probe | null = null
  private press: { x: number; y: number; fingers: number; moved: boolean; time: number; held: Sample | null } | null = null
  // The point of the plane being read out, and whether the arrow keys put it there
  private at: Place | null = null
  private keyed = false

  // The boundary: a 96x96 picture stretched over the stage, and its contours
  private picture: HTMLCanvasElement | null = null
  private image: ImageData | null = null
  private readonly grid = new Float32Array(GRID * GRID)
  private contours: { teal: Path2D; amber: Path2D; edge: Path2D } | null = null
  private stale = true
  private frame = 0
  private boundaryMs = 0
  private diagram: HTMLCanvasElement | null = null

  constructor(private seed = 1) {
    super({ data: 'circle', layers: '2-8-8-1', activation: 'tanh', learningRate: Math.log10(0.03), stepsPerFrame: 5 })
    this.random = mulberry32(seed)
    this.data = makeData(this.parameters.data, this.random)
    this.build()
  }

  protected async initializeVisualization(): Promise<void> {
    this.stale = true
    // Training is under way when the exhibit first opens. Under reduced motion
    // the stage is paused, so it waits at the first step.
    if (!this.opened) this.training = true
    this.opened = true
  }

  cleanup(): void {
    this.press = null
    this.picture = null
    this.image = null
    this.contours = null
    super.cleanup()
  }

  private build(): void {
    this.network = new Network(this.parameters.layers.split('-').map(Number), this.parameters.activation as Activation, this.random)
    this.steps = 0
    this.history = []
    this.diverged = false
    this.onward = false
    this.probe = null
    this.wake()
  }

  // The data or the weights changed: score them again, and carry on training
  // if it had stopped only because there was nothing left to learn
  private wake(): void {
    if (this.resting) this.training = true
    this.resting = false
    this.measure()
  }

  private measure(): void {
    const { loss, accuracy } = score(this.network, this.data)
    this.loss = loss
    this.accuracy = accuracy
    this.stale = true
    this.dirty = true
    if (!this.data.length) return
    const last = this.history[this.history.length - 1]
    if (last?.step === this.steps) last.loss = loss
    else this.history.push({ step: this.steps, loss })
    // Keep the chart light: past 240 points, drop every other one
    if (this.history.length > HISTORY) this.history = this.history.filter((_, i) => i % 2 === 0)
  }

  // Pixels per plane unit, and where the plane's origin sits on the stage
  private get plane(): { unit: number; x: number; y: number } {
    const { above, beside } = this.clearRects()
    // Keep the data clear of the network diagram, which sits at the bottom
    // beside the rail on a wide stage and under the tabs on a narrow one
    const diagram = this.getInsetSlot()
    if (diagram.y > this.size.height / 2) beside.height = diagram.y - 12 - beside.y
    else {
      above.height -= diagram.height + 12
      above.y += diagram.height + 12
    }
    const rect = roomier(above, beside)
    return { unit: Math.max(1, Math.min(rect.width, rect.height)) * 0.48, x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }
  }

  private toPlane(x: number, y: number): Place {
    const { unit, x: ox, y: oy } = this.plane
    return { x: (x - ox) / unit, y: (y - oy) / unit }
  }

  private train(): void {
    const { learningRate, stepsPerFrame } = this.parameters
    const until = performance.now() + TRAIN_MS
    for (let left = stepsPerFrame; left > 0 && performance.now() < until; left -= 10) {
      const steps = Math.min(left, 10)
      trainSteps(this.network, this.data, Math.pow(10, learningRate), steps, this.random)
      this.steps += steps
    }
    this.measure()
    if (!Number.isFinite(this.loss)) {
      this.training = false
      this.diverged = true
      this.emit()
    } else if (!this.onward && this.loss < SETTLED_LOSS && this.accuracy === 1) {
      this.training = false
      this.resting = true
      this.emit()
    } else {
      this.emitSoon()
    }
  }

  update(deltaTime: number): void {
    const training = this.training && deltaTime > 0 && this.data.length > 0
    if (training) this.train()
    this.frame += 1
    // While training, a slow machine redraws the boundary less often than it trains
    const every = training && this.training ? clamp(Math.ceil(this.boundaryMs / 5), 1, 4) : 1
    if (!this.dirty || this.frame % every) return
    const ctx = this.begin()
    if (!ctx) return
    this.dirty = false
    if (this.stale) this.paint()
    const { width, height } = this.size
    // With no data there is nothing learned to show
    if (this.picture && this.contours && this.data.length) {
      // The outermost samples sit on the stage's edges, so the picture overhangs by half a sample
      const overX = width / (GRID - 1)
      const overY = height / (GRID - 1)
      ctx.imageSmoothingEnabled = true
      ctx.imageSmoothingQuality = 'high'
      ctx.drawImage(this.picture, -overX / 2, -overY / 2, width + overX, height + overY)
      ctx.lineWidth = 1
      ctx.globalAlpha = 0.45
      ctx.strokeStyle = COLORS.teal
      ctx.stroke(this.contours.teal)
      ctx.strokeStyle = COLORS.amber
      ctx.stroke(this.contours.amber)
      ctx.globalAlpha = 1
      ctx.strokeStyle = COLORS.white
      ctx.lineWidth = 1.5
      ctx.stroke(this.contours.edge)
    }
    this.drawPoints(ctx)
    this.drawDiagram()
  }

  // Class 1 is a filled diamond, class 0 a hollow one. A point on the wrong
  // side of the boundary has a pink edge.
  private drawPoints(ctx: CanvasRenderingContext2D): void {
    const { unit, x: ox, y: oy } = this.plane
    const held = this.press?.held
    for (const sample of this.data) {
      const x = ox + sample.x * unit
      const y = oy + sample.y * unit
      const wrong = this.network.forward(sample.x, sample.y) > 0.5 !== (sample.label === 1)
      const reach = sample === held ? 8 : 5
      ctx.beginPath()
      ctx.moveTo(x, y - reach)
      ctx.lineTo(x + reach, y)
      ctx.lineTo(x, y + reach)
      ctx.lineTo(x - reach, y)
      ctx.closePath()
      ctx.lineWidth = wrong ? 2 : 1.5
      ctx.fillStyle = sample.label ? COLORS.white : COLORS.black
      ctx.strokeStyle = wrong ? COLORS.pink : sample.label ? COLORS.black : COLORS.white
      ctx.fill()
      ctx.stroke()
    }
    if (!this.at || !this.keyed) return
    const x = ox + this.at.x * unit
    const y = oy + this.at.y * unit
    ctx.strokeStyle = COLORS.white
    ctx.lineWidth = 1.5
    ctx.beginPath()
    for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      ctx.moveTo(x + dx * 5, y + dy * 5)
      ctx.lineTo(x + dx * 14, y + dy * 14)
    }
    ctx.stroke()
  }

  // Read the network over the stage, colour it, and find its contours
  private paint(): void {
    const started = performance.now()
    const { width, height } = this.size
    const { unit, x, y } = this.plane
    const { network, probe, grid } = this
    const last = network.layers.length - 1
    const hidden = probe && probe.layer < last
    const rectified = hidden && probe.layer > 0 && this.parameters.activation.includes('relu')
    // The outermost samples land on the edges of the stage
    const overX = width / (GRID - 1) / 2
    const overY = height / (GRID - 1) / 2
    const bounds = {
      left: (-overX - x) / unit,
      top: (-overY - y) / unit,
      right: (width + overX - x) / unit,
      bottom: (height + overY - y) / unit
    }
    // The raw sum, which has no ceiling, so its contours reach the whole plane
    const read = !probe
      ? () => network.sum(last, 0)
      : rectified
        ? () => network.neuron(probe.layer, probe.index)
        : () => network.sum(probe.layer, probe.index)
    sampleGrid(network, GRID, bounds, read, grid)

    if (!this.picture) {
      this.picture = document.createElement('canvas')
      this.picture.width = GRID
      this.picture.height = GRID
    }
    const target = this.picture.getContext('2d')
    if (!target) return
    if (!this.image) this.image = target.createImageData(GRID, GRID)
    const { data } = this.image
    // Half the sum for the output and for a sigmoid: that is how far it is from one half
    const gain = hidden && (probe.layer === 0 || this.parameters.activation !== 'sigmoid') ? 1 : 0.5
    for (let i = 0; i < grid.length; i++) {
      const color = grid[i] > 0 ? TEAL : AMBER
      const strength = Math.abs(Math.tanh(grid[i] * gain)) * 0.27
      data[i * 4] = color[0] * strength
      data[i * 4 + 1] = color[1] * strength
      data[i * 4 + 2] = color[2] * strength
      data[i * 4 + 3] = 255
    }
    target.putImageData(this.image, 0, 0)
    this.trace(width / (GRID - 1), height / (GRID - 1))
    this.stale = false
    this.boundaryMs = performance.now() - started
  }

  // Marching squares over the grid, at every whole number. Zero is the boundary.
  private trace(stepX: number, stepY: number): void {
    const { grid } = this
    const paths = { teal: new Path2D(), amber: new Path2D(), edge: new Path2D() }
    for (let row = 0; row < GRID - 1; row++) {
      for (let column = 0; column < GRID - 1; column++) {
        const at = row * GRID + column
        const a = grid[at]
        const b = grid[at + 1]
        const c = grid[at + GRID + 1]
        const d = grid[at + GRID]
        const from = Math.max(-CONTOURS, Math.ceil(Math.min(a, b, c, d)))
        const to = Math.min(CONTOURS, Math.floor(Math.max(a, b, c, d)))
        for (let level = from; level <= to; level++) {
          const sides = CASES[(a > level ? 1 : 0) | (b > level ? 2 : 0) | (c > level ? 4 : 0) | (d > level ? 8 : 0)]
          if (!sides.length) continue
          const path = level === 0 ? paths.edge : level > 0 ? paths.teal : paths.amber
          for (let k = 0; k < sides.length; k++) {
            const side = sides[k]
            const x = side === 1 ? 1 : side === 3 ? 0 : side === 0 ? (level - a) / (b - a) : (level - d) / (c - d)
            const y = side === 0 ? 0 : side === 2 ? 1 : side === 1 ? (level - b) / (c - b) : (level - a) / (d - a)
            if (k % 2) path.lineTo((column + x) * stepX, (row + y) * stepY)
            else path.moveTo((column + x) * stepX, (row + y) * stepY)
          }
        }
      }
    }
    this.contours = paths
  }

  readonly attachDiagram = (node: HTMLCanvasElement | null) => {
    this.diagram = node
    this.dirty = true
  }

  // Where a neuron sits in the diagram, in CSS pixels from its corner
  nodeAt(layer: number, index: number): Place & { radius: number } {
    const { width, height } = this.getInsetSlot()
    const { layers } = this.network
    const room = height - CAPTION
    const gap = Math.min(20, (room - 10) / Math.max(...layers))
    return {
      x: 20 + (layer * (width - 40)) / (layers.length - 1),
      y: 4 + room / 2 + (index - (layers[layer] - 1) / 2) * gap,
      radius: Math.min(5, gap * 0.36)
    }
  }

  // A line is as heavy as its weight is large, teal where it adds and amber
  // where it takes away. A neuron is lit by its output at the point read out.
  private drawDiagram(): void {
    const canvas = this.diagram
    const ctx = canvas?.getContext('2d')
    if (!canvas || !ctx) return
    const { ratio } = this.size
    const slot = this.getInsetSlot()
    const width = Math.round(slot.width * ratio)
    const height = Math.round(slot.height * ratio)
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width
      canvas.height = height
    }
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0)
    ctx.clearRect(0, 0, slot.width, slot.height)

    const { network, probe, at } = this
    const { layers, weights } = network
    const nodes = layers.map((count, layer) => Array.from({ length: count }, (_, index) => this.nodeAt(layer, index)))
    weights.forEach((layer, l) => {
      for (let k = 0; k < layer.length; k++) {
        const from = nodes[l][k % layers[l]]
        const j = Math.floor(k / layers[l])
        const to = nodes[l + 1][j]
        const size = Math.abs(layer[k])
        const feeds = !probe || (probe.layer === l + 1 && probe.index === j)
        ctx.globalAlpha = (feeds ? 0.75 : 0.12) * clamp(0.25 + size / 2, 0, 1)
        ctx.strokeStyle = layer[k] > 0 ? COLORS.teal : COLORS.amber
        ctx.lineWidth = clamp(size, 0.4, 4)
        ctx.beginPath()
        ctx.moveTo(from.x, from.y)
        ctx.lineTo(to.x, to.y)
        ctx.stroke()
      }
    })
    ctx.globalAlpha = 1
    if (at) network.forward(at.x, at.y)
    nodes.forEach((layer, l) =>
      layer.forEach((node, index) => {
        const raw = at ? network.sum(l, index) : 0
        const level = Math.tanh(raw)
        const lit = probe?.layer === l && probe.index === index
        ctx.beginPath()
        ctx.arc(node.x, node.y, lit ? node.radius + 2 : node.radius, 0, 2 * Math.PI)
        ctx.fillStyle = at ? mix(COLORS.black, level > 0 ? COLORS.teal : COLORS.amber, Math.abs(level)) : COLORS.black
        ctx.strokeStyle = lit ? COLORS.white : COLORS.bone
        ctx.lineWidth = lit ? 2 : 1
        ctx.fill()
        ctx.stroke()
      })
    )
  }

  resize(size: ExhibitSize): void {
    super.resize(size)
    this.stale = true
  }

  private nearest(x: number, y: number, touch: boolean): Sample | null {
    const { unit, x: ox, y: oy } = this.plane
    let best: Sample | null = null
    let gap = touch ? REACH.touch : REACH.mouse
    for (const sample of this.data) {
      const away = Math.hypot(ox + sample.x * unit - x, oy + sample.y * unit - y)
      if (away >= gap) continue
      gap = away
      best = sample
    }
    return best
  }

  // The plane's value under the pointer, for the ledger and the diagram
  private readAt(place: Place, keyed = false): void {
    this.at = place
    this.keyed = keyed
    this.dirty = true
    this.emitSoon()
  }

  handleInteraction(event: ExhibitEvent): boolean {
    switch (event.type) {
      case 'down': {
        // A second finger makes it a two-finger tap, placed between the two
        if (this.press && event.touches >= 2) {
          this.press = { ...this.press, x: (this.press.x + event.x) / 2, y: (this.press.y + event.y) / 2, fingers: 2, held: null }
        } else {
          const held = this.nearest(event.x, event.y, event.pointerType !== 'mouse')
          this.press = { x: event.x, y: event.y, fingers: 1, moved: false, time: performance.now(), held }
        }
        this.cursor = this.press.held ? 'grabbing' : 'crosshair'
        this.readAt(this.toPlane(event.x, event.y))
        return true
      }
      case 'move': {
        const { press } = this
        const place = this.toPlane(event.x, event.y)
        this.readAt(place)
        if (!event.pressed) {
          this.cursor = this.nearest(event.x, event.y, false) ? 'grab' : 'crosshair'
          return false
        }
        if (!press || press.fingers > 1) return false
        if (Math.hypot(event.x - press.x, event.y - press.y) > (press.held ? 4 : 12)) press.moved = true
        if (!press.held || !press.moved) return false
        // A held point moves with the pointer, and the network learns it where it is
        Object.assign(press.held, place)
        this.wake()
        return true
      }
      case 'up': {
        const { press } = this
        if (!press || event.touches > 0) return false
        this.press = null
        this.cursor = press.held ? 'grab' : 'crosshair'
        this.dirty = true
        if (press.moved) return true
        if (press.held) {
          press.held.label = press.held.label ? 0 : 1
          this.wake()
          this.emit()
          return true
        }
        if (performance.now() - press.time > 600) return true
        // A click is class 1. Shift-click, or a tap with two fingers, is class 0.
        const { x, y } = this.toPlane(press.x, press.y)
        this.addPoint(x, y, event.shift || press.fingers > 1 ? 0 : 1)
        return true
      }
      case 'key': {
        const step = event.shift ? 0.2 : 0.05
        const moves: Record<string, [number, number]> = {
          ArrowLeft: [-step, 0],
          ArrowRight: [step, 0],
          ArrowUp: [0, -step],
          ArrowDown: [0, step]
        }
        const move = moves[event.key]
        const at = this.at ?? { x: 0, y: 0 }
        if (move) this.readAt({ x: clamp(at.x + move[0], -1.2, 1.2), y: clamp(at.y + move[1], -1.2, 1.2) }, true)
        else if (event.key === 'Enter') this.addPoint(at.x, at.y, event.shift ? 0 : 1)
        else return false
        return true
      }
      default:
        return false
    }
  }

  addPoint(x: number, y: number, label: 0 | 1): void {
    this.data.push({ x, y, label })
    this.wake()
    this.emit()
  }

  // Pointing at a neuron in the diagram puts its output on the stage
  setProbe(probe: Probe | null): void {
    if (this.probe?.layer === probe?.layer && this.probe?.index === probe?.index) return
    this.probe = probe
    this.stale = true
    this.dirty = true
    this.emit()
  }

  getDiagram(): { layers: number[]; probe: Probe | null; parameters: number } {
    return { layers: this.network.layers, probe: this.probe, parameters: this.network.parameterCount }
  }

  // Where the diagram sits over the stage. On a phone it is as wide as the stage.
  getInsetSlot() {
    if (this.size.phone) return { x: PHONE_GUTTER, y: TOP, width: Math.max(1, this.size.width - 2 * PHONE_GUTTER), height: this.size.height < 620 ? 88 : 116 }
    return insetSlot(this.size, DIAGRAM.width, DIAGRAM.height)
  }

  getHistory(): { step: number; loss: number }[] {
    return this.history
  }

  protected onParameterChange(key: keyof NeuralParameters): void {
    if (key === 'data') this.data = makeData(this.parameters.data, this.random)
    if (key === 'data' || key === 'layers' || key === 'activation') this.build()
  }

  protected onReset(): void {
    this.random = mulberry32(this.seed)
    this.data = makeData(this.parameters.data, this.random)
    this.resting = false
    this.training = true
    this.build()
  }

  getControls(): VisualizationControl[] {
    const running = this.training && !this.paused
    return [
      this.button(
        'train',
        running ? 'Pause' : 'Train',
        () => {
          this.training = !running
          this.onward = this.resting
          this.resting = false
          if (this.training) this.host?.setPaused(false)
          this.emit()
        },
        { primary: true }
      ),
      this.button('weights', 'New weights', () => {
        this.build()
        this.emit()
      }),
      this.choice('data', 'Data', DATASETS),
      this.choice('layers', 'Layers', LAYERS),
      this.choice('activation', 'Activation', ACTIVATIONS),
      this.slider('learningRate', 'Learning rate', -3, 0, 0.01, { format: value => Math.pow(10, value).toPrecision(2) }),
      this.slider('stepsPerFrame', 'Steps per frame', 1, 200, 1),
      ...(this.parameters.data === 'own'
        ? [
            this.button(
              'clear',
              'Clear points',
              () => {
                this.data = []
                this.build()
                this.emit()
              },
              { disabled: !this.data.length }
            )
          ]
        : []),
      this.resetButton()
    ]
  }

  getPlacard(): Placard {
    const { probe } = this
    const last = this.network.layers.length - 1
    const note = this.diverged
      ? 'The weights ran away. Lower the learning rate, then press New weights.'
      : probe
        ? probe.layer === 0
          ? `Input ${probe.index ? 'y' : 'x'} on its own.`
          : probe.layer === last
            ? 'The output: all of it together.'
            : `Layer ${probe.layer}, neuron ${probe.index + 1} on its own.`
        : this.resting
          ? 'Settled. Move a point and it learns again.'
          : undefined
    return {
      title: 'Neural net',
      formula: 'a′ = f(Wa + b)',
      text: 'Teal is where the network predicts a filled diamond, amber a hollow one, and the white line is where it cannot say. Click to add a point, drag one to move it, click one to change its class.',
      note,
      prompt: this.data.length ? undefined : 'Click to add a filled point. Shift-click, or tap with two fingers, for a hollow one.'
    }
  }

  getLedger(): Readout[] {
    const count = this.data.length
    const wrong = Math.round((1 - this.accuracy) * count)
    const here = this.at ? this.network.forward(this.at.x, this.at.y) : null
    return [
      { key: 'Steps', value: this.steps.toLocaleString('en-GB') },
      { key: 'Loss', value: count ? this.loss.toFixed(4) : 'no data' },
      { key: 'Accuracy', value: count ? `${Math.floor(this.accuracy * 100)}%, ${wrong} of ${count} wrong` : 'no data' },
      { key: 'At pointer', value: here === null ? 'none yet' : `${here.toFixed(2)}, ${here > 0.5 ? 'filled' : 'hollow'}` }
    ]
  }

  describe(): string {
    const data = DATASETS.find(entry => entry.value === this.parameters.data)?.label ?? ''
    return `${data} data, ${this.data.length} points, and a ${this.parameters.layers} network after ${this.steps} training steps: loss ${this.loss.toFixed(4)}, ${Math.floor(this.accuracy * 100)}% classified correctly.`
  }

  getData(): Record<string, string> {
    return {
      training: this.training ? 'on' : 'off',
      steps: String(this.steps),
      points: String(this.data.length),
      'boundary-ms': this.boundaryMs.toFixed(2)
    }
  }
}
