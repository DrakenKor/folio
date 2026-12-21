import { ExhibitEvent, Placard, Readout, VisualizationControl } from '@/types/math-visualization'
import { BaseMathVisualization, GAP, Rect } from './BaseMathVisualization'
import { COLORS, PILL, clamp, mix, mulberry32 } from './tokens'

export type SortId = 'bubble' | 'selection' | 'insertion' | 'merge' | 'quick' | 'heap'

// What an algorithm did, in order. A swap is two writes, a set is one.
export type SortStep =
  | { type: 'compare'; i: number; j: number }
  | { type: 'swap'; i: number; j: number }
  | { type: 'set'; i: number; value: number; previous: number }

export const ALGORITHMS: { id: SortId; name: string }[] = [
  { id: 'bubble', name: 'Bubble' },
  { id: 'selection', name: 'Selection' },
  { id: 'insertion', name: 'Insertion' },
  { id: 'merge', name: 'Merge' },
  { id: 'quick', name: 'Quick' },
  { id: 'heap', name: 'Heap' }
]

const INPUTS = [
  { label: 'Random', value: 'random' },
  { label: 'Nearly sorted', value: 'nearly' },
  { label: 'Reversed', value: 'reversed' },
  { label: 'Few unique', value: 'few' }
]

/** Every comparison and write `id` makes while sorting `input`, which is left untouched. */
export function sortSteps(id: SortId, input: number[]): SortStep[] {
  const a = [...input]
  const n = a.length
  const steps: SortStep[] = []
  // Is a[i] smaller than a[j]?
  const less = (i: number, j: number) => {
    steps.push({ type: 'compare', i, j })
    return a[i] < a[j]
  }
  const swap = (i: number, j: number) => {
    if (i === j) return
    steps.push({ type: 'swap', i, j })
    ;[a[i], a[j]] = [a[j], a[i]]
  }
  const set = (i: number, value: number) => {
    steps.push({ type: 'set', i, value, previous: a[i] })
    a[i] = value
  }

  if (id === 'bubble') {
    for (let end = n - 1; end > 0; end--) {
      let swapped = false
      for (let j = 0; j < end; j++) {
        if (less(j + 1, j)) {
          swap(j, j + 1)
          swapped = true
        }
      }
      if (!swapped) break
    }
  } else if (id === 'selection') {
    for (let i = 0; i < n - 1; i++) {
      let min = i
      for (let j = i + 1; j < n; j++) if (less(j, min)) min = j
      swap(i, min)
    }
  } else if (id === 'insertion') {
    for (let i = 1; i < n; i++) {
      for (let j = i; j > 0 && less(j, j - 1); j--) swap(j, j - 1)
    }
  } else if (id === 'merge') {
    const merge = (low: number, high: number) => {
      if (low >= high) return
      const mid = (low + high) >> 1
      merge(low, mid)
      merge(mid + 1, high)
      const left = a.slice(low, mid + 1)
      const right = a.slice(mid + 1, high + 1)
      let i = 0
      let j = 0
      for (let k = low; k <= high; k++) {
        let takeLeft = j >= right.length
        if (!takeLeft && i < left.length) {
          steps.push({ type: 'compare', i: low + i, j: mid + 1 + j })
          takeLeft = left[i] <= right[j]
        }
        set(k, takeLeft ? left[i++] : right[j++])
      }
    }
    merge(0, n - 1)
  } else if (id === 'quick') {
    // The last element is the pivot, so sorted and reversed input hurt
    const quick = (low: number, high: number) => {
      if (low >= high) return
      let boundary = low
      for (let j = low; j < high; j++) {
        if (less(j, high)) swap(boundary++, j)
      }
      swap(boundary, high)
      quick(low, boundary - 1)
      quick(boundary + 1, high)
    }
    quick(0, n - 1)
  } else {
    const sift = (root: number, size: number) => {
      for (;;) {
        let largest = root
        const left = 2 * root + 1
        const right = left + 1
        if (left < size && less(largest, left)) largest = left
        if (right < size && less(largest, right)) largest = right
        if (largest === root) return
        swap(root, largest)
        root = largest
      }
    }
    for (let i = (n >> 1) - 1; i >= 0; i--) sift(i, n)
    for (let end = n - 1; end > 0; end--) {
      swap(0, end)
      sift(0, end)
    }
  }
  return steps
}

/** Apply one step to `values`, or take it back. */
export function applyStep(values: number[], step: SortStep, undo = false): void {
  if (step.type === 'swap') [values[step.i], values[step.j]] = [values[step.j], values[step.i]]
  else if (step.type === 'set') values[step.i] = undo ? step.previous : step.value
}

export function makeInput(shape: string, size: number, random: () => number): number[] {
  const values = Array.from({ length: size }, (_, i) => i + 1)
  const swap = (i: number, j: number) => {
    ;[values[i], values[j]] = [values[j], values[i]]
  }
  if (shape === 'reversed') return values.reverse()
  if (shape === 'few') return values.map(() => Math.ceil((1 + Math.floor(random() * 5)) * (size / 5)))
  if (shape === 'nearly') {
    // Sorted, then one neighbouring pair in eight changes places
    for (let k = 0; k < size / 8; k++) {
      const i = Math.floor(random() * (size - 1))
      swap(i, i + 1)
    }
    return values
  }
  for (let i = size - 1; i > 0; i--) swap(i, Math.floor(random() * (i + 1)))
  return values
}

const fingerprint = (values: number[]) => {
  let hash = 2166136261
  for (const value of values) hash = Math.imul(hash ^ value, 16777619) >>> 0
  return hash.toString(16)
}

type SortingParameters = {
  mode: string
  algorithm: string
  input: string
  size: number
  // The slider runs on a logarithm: 0 to 3 is 1 to 1000 steps a second
  speed: number
  sound: boolean
} & Record<SortId, boolean>

interface Panel {
  id: SortId
  name: string
  steps: SortStep[]
  values: number[]
  inputFingerprint: string
  position: number
  comparisons: number
  writes: number
  // Finishing order, from 1
  rank: number
  // How far the array is from sorted, from the first step to the last
  profile: Float32Array
}

export interface PanelView {
  id: SortId
  name: string
  x: number
  y: number
  width: number
  height: number
  // Too short for the counts: the name alone
  compact: boolean
  comparisons: number
  writes: number
  state: 'Ready' | 'Running' | 'Paused' | 'Finished'
  place: number
  inputFingerprint: string
}

export interface TimelineView extends Rect {
  rows: { id: SortId; name: string; y: number; total: number; finished: boolean; hovered: boolean }[]
  step: number
}

const PANEL_GAP = 12
const PROFILE = 240
// The timeline's margins: names on the left, totals on the right, its title above
const NAMES = 76
const TOTALS = 100
const TITLE = 24
const ROW = 25
const stepsPerSecond = (speed: number) => Math.round(Math.pow(10, speed))

// Distance from sorted after each step: how far every bar is from the height
// its place will end up with, added together
const profileOf = (input: number[], sorted: number[], steps: SortStep[]): Float32Array => {
  const values = [...input]
  const profile = new Float32Array(PROFILE + 1)
  const gap = (i: number) => Math.abs(values[i] - sorted[i])
  let distance = values.reduce((sum, _, i) => sum + gap(i), 0)
  let column = 0
  for (let k = 0; k <= steps.length; k++) {
    while (column <= PROFILE && (column / PROFILE) * steps.length <= k) profile[column++] = distance
    const step = steps[k]
    if (!step || step.type === 'compare') continue
    distance -= gap(step.i) + (step.type === 'swap' ? gap(step.j) : 0)
    applyStep(values, step)
    distance += gap(step.i) + (step.type === 'swap' ? gap(step.j) : 0)
  }
  return profile
}

export class AlgorithmVisualizer extends BaseMathVisualization<SortingParameters> {
  readonly id = 'sorting'
  readonly name = 'Sorting'
  readonly description = 'Sorting algorithms working on the same array, drawn as bars.'

  private input: number[] = []
  private sorted: number[] = []
  // A bar's grey, by its value
  private greys: string[] = []
  private panels: Panel[] = []
  private running = false
  // Every panel takes its steps on one clock, so time can be dragged both ways
  private clock = 0
  private longest = 0
  private budget = 0
  private seed = 1
  private opened = false
  private hovered: SortId | null = null
  private drag: { x: number; clock: number; moved: boolean; on: SortId | 'timeline' | null } | null = null
  private audio: { context: AudioContext; oscillator: OscillatorNode; gain: GainNode } | null = null
  private ridges: { key: string; panels: Panel[]; paths: Path2D[] } = { key: '', panels: [], paths: [] }

  constructor() {
    super({
      mode: 'race',
      algorithm: 'quick',
      input: 'random',
      size: 64,
      speed: Math.log10(120),
      sound: false,
      bubble: true,
      selection: true,
      insertion: true,
      merge: true,
      quick: true,
      heap: true
    })
    this.shuffle()
  }

  protected async initializeVisualization(): Promise<void> {
    // The race is under way when the exhibit first opens. Under reduced
    // motion the stage is paused, so it waits at the first step.
    if (!this.opened) this.running = true
    this.opened = true
  }

  cleanup(): void {
    this.setSound(false)
    this.drag = null
    this.hovered = null
    super.cleanup()
  }

  private get single(): boolean {
    return this.parameters.mode === 'single'
  }

  private get finished(): number {
    return this.panels.filter(panel => panel.position === panel.steps.length).length
  }

  private get status(): 'ready' | 'running' | 'finished' {
    if (this.clock >= this.longest) return 'finished'
    return this.running || this.clock > 0 ? 'running' : 'ready'
  }

  private shuffle(): void {
    const { input, size } = this.parameters
    this.input = makeInput(input, size, mulberry32(this.seed++))
    this.sorted = [...this.input].sort((a, b) => a - b)
    // Darker for shorter, so order reads as a smooth ramp
    this.greys = Array.from({ length: size + 1 }, (_, value) => mix('#4a4a4a', COLORS.bone, value / size))
    this.clock = 0
    this.deal()
  }

  // Every panel is handed its own copy of the same array, and is brought up
  // to the step the others have reached
  private deal(): void {
    const chosen = ALGORITHMS.filter(entry => (this.single ? entry.id === this.parameters.algorithm : this.parameters[entry.id]))
    this.panels = chosen.map(entry => {
      const values = [...this.input]
      const steps = sortSteps(entry.id, values)
      return {
        ...entry,
        values,
        steps,
        inputFingerprint: fingerprint(values),
        position: 0,
        comparisons: 0,
        writes: 0,
        rank: 0,
        profile: profileOf(this.input, this.sorted, steps)
      }
    })
    const order = [...this.panels].sort((a, b) => a.steps.length - b.steps.length)
    order.forEach((panel, i) => (panel.rank = i + 1))
    this.longest = Math.max(...this.panels.map(panel => panel.steps.length))
    this.budget = 0
    this.seek(this.clock)
  }

  // Bring every panel to this step, forwards or backwards
  private seek(clock: number): void {
    this.clock = clamp(Math.round(clock), 0, this.longest)
    this.dirty = true
    // One voice: the first panel still sorting is the one heard
    const voice = this.panels.find(panel => panel.position < panel.steps.length)
    for (const panel of this.panels) {
      const target = Math.min(this.clock, panel.steps.length)
      let heard: number | null = null
      while (panel.position < target) {
        const step = panel.steps[panel.position++]
        applyStep(panel.values, step)
        if (step.type !== 'compare') panel.writes += step.type === 'swap' ? 2 : 1
        else {
          panel.comparisons += 1
          heard = panel.values[step.i]
        }
      }
      while (panel.position > target) {
        const step = panel.steps[--panel.position]
        applyStep(panel.values, step, true)
        if (step.type === 'compare') panel.comparisons -= 1
        else panel.writes -= step.type === 'swap' ? 2 : 1
      }
      if (panel === voice && heard !== null) this.tone(heard)
    }
  }

  // Where the panels and the timeline go, in stage pixels
  private layout(): { panels: (Rect & { label: number; compact: boolean })[]; timeline: Rect | null } {
    const { above, beside } = this.clearRects()
    const { width, height, safe, corner, phone } = this.size
    const base = height - safe.bottom
    let area = beside.width * beside.height > above.width * above.height ? beside : above
    let timeline: Rect | null = null
    // Beside the placard where it fits, clear of the Play pill
    const left = safe.left + corner.width + GAP
    const rows = this.panels.length
    const tall = TITLE + (this.single ? 110 : rows * ROW)
    const room = width - safe.right - left
    if (!phone && room >= 320 && base - safe.top > 460) {
      const top = base - PILL - tall
      timeline = { x: left, y: top, width: room, height: tall }
      area = { ...above, height: Math.max(1, Math.min(above.y + above.height, top - GAP) - above.y) }
    } else if (this.single && area === above && area.height > 240) {
      // On its own there is room for it over the placard
      const strip = TITLE + 56
      area = { ...above, height: above.height - strip - 8 }
      timeline = { x: above.x, y: area.y + area.height + 8, width: above.width, height: strip }
    }
    const columns = Math.min(rows, area.width < 600 ? 2 : 3)
    const lines = Math.ceil(rows / columns)
    const panelWidth = (area.width - PANEL_GAP * (columns - 1)) / columns
    const panelHeight = (area.height - PANEL_GAP * (lines - 1)) / lines
    const compact = panelHeight < (panelWidth < 240 ? 130 : 96)
    return {
      timeline,
      panels: this.panels.map((_, index) => ({
        x: area.x + (index % columns) * (panelWidth + PANEL_GAP),
        y: area.y + Math.floor(index / columns) * (panelHeight + PANEL_GAP),
        width: panelWidth,
        height: panelHeight,
        compact,
        // Room at the top of each panel for its name and counts
        label: compact ? 28 : panelWidth < 240 ? 60 : 44
      }))
    }
  }

  getPanels(): PanelView[] {
    const { panels } = this.layout()
    return this.panels.map((panel, index) => {
      const { x, y, width, height, compact } = panels[index]
      const finished = panel.position === panel.steps.length
      return {
        id: panel.id,
        name: panel.name,
        x,
        y,
        width,
        height,
        compact,
        comparisons: panel.comparisons,
        writes: panel.writes,
        place: finished ? panel.rank : 0,
        inputFingerprint: panel.inputFingerprint,
        state: finished ? 'Finished' : this.status === 'ready' ? 'Ready' : this.paused ? 'Paused' : 'Running'
      }
    })
  }

  // The plot's rectangle inside the timeline, between the names and the totals
  private plot(timeline: Rect): Rect {
    return {
      x: timeline.x + NAMES,
      y: timeline.y + TITLE,
      width: Math.max(1, timeline.width - NAMES - TOTALS),
      height: timeline.height - TITLE
    }
  }

  getTimeline(): TimelineView | null {
    const { timeline } = this.layout()
    if (!timeline) return null
    const row = (timeline.height - TITLE) / this.panels.length
    return {
      ...timeline,
      step: this.clock,
      rows: this.panels.map((panel, index) => ({
        id: panel.id,
        name: panel.name,
        y: TITLE + (index + 1) * row,
        total: panel.steps.length,
        finished: panel.position === panel.steps.length,
        hovered: panel.id === this.hovered
      }))
    }
  }

  update(deltaTime: number): void {
    if (this.status === 'running' && this.running && !this.drag && deltaTime > 0) {
      this.budget += deltaTime * stepsPerSecond(this.parameters.speed)
      const count = Math.floor(this.budget)
      this.budget -= count
      if (count > 0) {
        this.seek(this.clock + count)
        if (this.clock >= this.longest) this.emit()
        else this.emitSoon()
      }
    }

    if (!this.dirty) return
    const ctx = this.begin()
    if (!ctx) return
    this.dirty = false
    const { panels, timeline } = this.layout()
    this.panels.forEach((panel, index) => this.drawPanel(ctx, panel, panels[index]))
    ctx.globalAlpha = 1
    if (timeline) this.drawTimeline(ctx, this.plot(timeline))
  }

  private drawPanel(ctx: CanvasRenderingContext2D, panel: Panel, rect: Rect & { label: number }): void {
    const { ratio } = this.size
    const top = this.input.length
    const pad = 10
    const x0 = rect.x + pad
    const base = rect.y + rect.height - pad - 5
    const ceiling = rect.y + rect.label
    const reach = Math.max(1, base - ceiling - 10)
    const slot = (rect.width - 2 * pad) / panel.values.length
    // Bars sit on whole device pixels, so thin ones stay crisp
    const snap = (value: number) => Math.round(value * ratio) / ratio
    const finished = panel.position === panel.steps.length
    const last = finished || !panel.position ? null : panel.steps[panel.position - 1]
    // Finished panels dim, unless the pointer is on them
    ctx.globalAlpha = finished && panel.id !== this.hovered && !this.single ? 0.5 : 1

    for (let i = 0; i < panel.values.length; i++) {
      const value = panel.values[i]
      const x = snap(x0 + i * slot)
      const bar = Math.max(1 / ratio, snap(x0 + (i + 1) * slot) - x - (slot > 3 ? 1 : 0))
      const height = snap(Math.max(1, (value / top) * reach))
      const touched = last && (last.i === i || (last.type !== 'set' && last.j === i))
      if (touched && last.type === 'compare') {
        // Being compared: amber, with a mark floating above the bar
        ctx.fillStyle = COLORS.amber
        ctx.fillRect(x, base - height - 7, Math.max(bar, 2), 3)
      } else if (touched) {
        // Just written: pink, with a line up to the top of the panel
        ctx.fillStyle = COLORS.pink
        ctx.fillRect(snap(x + bar / 2 - 0.5), ceiling, 1, reach + 10 - height)
      } else if (value === this.sorted[i]) {
        // In its final place: white, with a tick under the bar
        ctx.fillStyle = COLORS.white
        ctx.fillRect(x, base + 2, bar, 3)
      } else {
        ctx.fillStyle = this.greys[value]
      }
      ctx.fillRect(x, base - height, bar, height)
    }
  }

  // One ridge per algorithm, as high as its array is far from sorted. The part
  // already played is bright, and the line is now.
  private drawTimeline(ctx: CanvasRenderingContext2D, plot: Rect): void {
    const row = plot.height / this.panels.length
    const at = plot.x + (this.clock / this.longest) * plot.width
    this.ridgesFor(plot).forEach((ridge, index) => {
      const panel = this.panels[index]
      const base = Math.round(plot.y + (index + 1) * row) - 0.5
      const bright = panel.id === this.hovered || this.single
      ctx.fillStyle = COLORS.bone
      ctx.globalAlpha = 0.2
      ctx.fill(ridge)
      ctx.save()
      ctx.beginPath()
      ctx.rect(plot.x, plot.y, at - plot.x, plot.height)
      ctx.clip()
      ctx.globalAlpha = bright ? 1 : 0.72
      ctx.fill(ridge)
      ctx.restore()
      ctx.globalAlpha = 1
      ctx.fillStyle = COLORS.line
      ctx.fillRect(plot.x, base, plot.width, 1)
    })
    ctx.fillStyle = COLORS.white
    ctx.fillRect(Math.round(at) - 0.5, plot.y - 2, 1, plot.height + 4)
  }

  // The ridges change only with the race or the layout, so they are kept
  private ridgesFor(plot: Rect): Path2D[] {
    const key = `${plot.x},${plot.y},${plot.width},${plot.height}`
    if (this.ridges.key === key && this.ridges.panels === this.panels) return this.ridges.paths
    const row = plot.height / this.panels.length
    const peak = Math.max(...this.panels.map(panel => Math.max(...panel.profile)), 1)
    const paths = this.panels.map((panel, index) => {
      const base = Math.round(plot.y + (index + 1) * row) - 0.5
      const span = (panel.steps.length / this.longest) * plot.width
      const ridge = new Path2D()
      ridge.moveTo(plot.x, base)
      panel.profile.forEach((distance, i) => ridge.lineTo(plot.x + (i / PROFILE) * span, base - (distance / peak) * (row - 5)))
      ridge.closePath()
      return ridge
    })
    this.ridges = { key, panels: this.panels, paths }
    return paths
  }

  private panelAt(x: number, y: number): SortId | null {
    const index = this.layout().panels.findIndex(rect => x >= rect.x && x <= rect.x + rect.width && y >= rect.y && y <= rect.y + rect.height)
    return index < 0 ? null : this.panels[index].id
  }

  // What is under the pointer: a panel, the timeline or nothing
  private under(x: number, y: number): SortId | 'timeline' | null {
    const { timeline } = this.layout()
    if (timeline && x >= timeline.x && x <= timeline.x + timeline.width && y >= timeline.y && y <= timeline.y + timeline.height) return 'timeline'
    return this.panelAt(x, y)
  }

  private hover(x: number, y: number): void {
    const on = this.under(x, y)
    this.cursor = on === 'timeline' ? 'ew-resize' : on ? 'pointer' : 'default'
    const next = on === 'timeline' ? null : on
    if (next === this.hovered) return
    this.hovered = next
    this.dirty = true
    this.emit()
  }

  handleInteraction(event: ExhibitEvent): boolean {
    switch (event.type) {
      case 'down': {
        if (event.touches > 1) return true
        const on = this.under(event.x, event.y)
        this.drag = { x: event.x, clock: this.clock, moved: false, on }
        if (on === 'timeline') this.scrubTo(event.x)
        return true
      }
      case 'move': {
        const { drag } = this
        if (!event.pressed) this.hover(event.x, event.y)
        if (!event.pressed || !drag?.on) return false
        if (Math.abs(event.x - drag.x) > 6) drag.moved = true
        if (drag.on === 'timeline') this.scrubTo(event.x)
        else if (drag.moved) {
          // Across a panel, its whole width is the whole sort
          this.cursor = 'ew-resize'
          this.seek(drag.clock + ((event.x - drag.x) / this.layout().panels[0].width) * this.longest)
          this.emitSoon()
        }
        return true
      }
      case 'up': {
        const { drag } = this
        if (!drag || event.touches > 0) return false
        this.drag = null
        // Let go part of the way through and the race carries on from there
        if (this.clock > 0) this.running = true
        if (drag.on && drag.on !== 'timeline' && !drag.moved) this.open(drag.on)
        if (event.pointerType === 'mouse') this.hover(event.x, event.y)
        this.emit()
        return true
      }
      case 'key': {
        const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
        if (!step) return false
        this.step(step * (event.shift ? 10 : 1))
        return true
      }
      default:
        return false
    }
  }

  private scrubTo(x: number): void {
    const { timeline } = this.layout()
    if (!timeline) return
    const plot = this.plot(timeline)
    this.seek(((x - plot.x) / plot.width) * this.longest)
    this.emitSoon()
  }

  // Pressing a panel puts that algorithm on its own at the step it had
  // reached. Pressing it again brings the others back.
  open(id: SortId): void {
    this.parameters = { ...this.parameters, mode: this.single ? 'race' : 'single', algorithm: id }
    this.hovered = null
    this.deal()
    this.emit()
  }

  private toggleRun(): void {
    if (this.running && this.status === 'running') {
      this.host?.setPaused(!this.paused)
      return
    }
    if (this.status === 'finished') this.seek(0)
    this.running = true
    this.host?.setPaused(false)
    this.emit()
  }

  // Steps forward or back. The stage pauses to wait for the next.
  private step(steps: number): void {
    this.host?.setPaused(true)
    this.running = true
    this.seek(this.clock + steps)
    this.emit()
  }

  private setSound(on: boolean): void {
    if (on && !this.audio && typeof AudioContext !== 'undefined') {
      const context = new AudioContext()
      const oscillator = context.createOscillator()
      const gain = context.createGain()
      oscillator.type = 'triangle'
      gain.gain.value = 0
      oscillator.connect(gain).connect(context.destination)
      oscillator.start()
      this.audio = { context, oscillator, gain }
    }
    if (!on && this.audio) {
      this.audio.context.close()
      this.audio = null
      if (this.parameters.sound) this.parameters = { ...this.parameters, sound: false }
    }
  }

  // A short tone, pitched by the value compared: two octaves from 220 Hz
  private tone(value: number): void {
    if (!this.audio) return
    const { context, oscillator, gain } = this.audio
    const now = context.currentTime
    oscillator.frequency.setValueAtTime(220 * Math.pow(4, value / this.input.length), now)
    gain.gain.cancelScheduledValues(now)
    gain.gain.setTargetAtTime(0.08, now, 0.004)
    gain.gain.setTargetAtTime(0, now + 0.03, 0.015)
  }

  protected onParameterChange(key: keyof SortingParameters): void {
    if (key === 'sound') return this.setSound(this.parameters.sound)
    if (key === 'speed') return
    // At least one algorithm stays in the race
    if (ALGORITHMS.every(entry => !this.parameters[entry.id])) this.parameters = { ...this.parameters, [key]: true }
    if (key === 'input' || key === 'size') this.shuffle()
    else this.deal()
  }

  protected onReset(): void {
    this.setSound(false)
    this.seed = 1
    this.running = true
    this.shuffle()
  }

  getControls(): VisualizationControl[] {
    const { status } = this
    return [
      this.button(
        'shuffle',
        'Shuffle and start',
        () => {
          this.shuffle()
          this.running = true
          this.host?.setPaused(false)
          this.emit()
        },
        { primary: true }
      ),
      this.button('run', status === 'finished' ? 'Replay' : status === 'ready' ? 'Start' : this.paused ? 'Resume' : 'Pause', () => this.toggleRun()),
      this.choice(
        'mode',
        'Mode',
        [
          { label: 'Race', value: 'race' },
          { label: 'Single', value: 'single' }
        ],
        'segmented'
      ),
      ...(this.single
        ? [
            this.choice(
              'algorithm',
              'Algorithm',
              ALGORITHMS.map(entry => ({ label: entry.name, value: entry.id }))
            )
          ]
        : ALGORITHMS.map(entry => this.toggle(entry.id, entry.name, { group: 'Algorithms' }))),
      this.choice('input', 'Input', INPUTS),
      this.slider('size', 'Size', 16, 256, 1),
      this.slider('speed', 'Speed', 0, 3, 0.01, { format: value => `${stepsPerSecond(value).toLocaleString('en-GB')} steps a second` }),
      this.toggle('sound', 'Sound'),
      this.button('back', 'Step back', () => this.step(-1), { disabled: status === 'ready' }),
      this.button('forward', 'Step forward', () => this.step(1), { disabled: status === 'finished' }),
      this.resetButton()
    ]
  }

  getPlacard(): Placard {
    return {
      title: 'Sorting',
      formula: 'n²/2 against n log₂ n',
      text: this.single
        ? 'Amber compares, pink writes, and white is home. Drag sideways to move through time, or press the bars to bring the others back.'
        : 'One array, six ways, the same steps a second: amber compares, pink writes, white is home. Drag sideways to move through time, or press a panel to see it alone.'
    }
  }

  // The panel furthest along: the first to finish, or the one nearest its end
  private get leader(): Panel {
    return this.panels.reduce((best, panel) => (panel.rank < best.rank ? panel : best))
  }

  getLedger(): Readout[] {
    const { leader } = this
    const step = { key: 'Step', value: `${this.clock.toLocaleString('en-GB')} of ${this.longest.toLocaleString('en-GB')}` }
    if (this.single) {
      const home = leader.values.filter((value, i) => value === this.sorted[i]).length
      return [step, { key: 'In place', value: `${home} of ${leader.values.length}` }]
    }
    const done = leader.position / leader.steps.length
    return [
      step,
      { key: 'Nearest', value: done === 1 ? `${leader.name}, finished first` : `${leader.name}, ${Math.floor(done * 100)}% done` },
      { key: 'Finished', value: `${this.finished} of ${this.panels.length}` }
    ]
  }

  // For the table in the notes: finished panels in the order they finished
  getResults(): { name: string; comparisons: number; writes: number; place: number }[] {
    return this.panels
      .filter(panel => panel.position === panel.steps.length)
      .sort((a, b) => a.rank - b.rank)
      .map(({ name, comparisons, writes, rank }) => ({ name, comparisons, writes, place: rank }))
  }

  describe(): string {
    const names = this.panels.map(panel => panel.name).join(', ')
    const input = INPUTS.find(entry => entry.value === this.parameters.input)?.label.toLowerCase()
    return `${names} sort on ${this.input.length} values, ${input} to begin with. ${this.finished} of ${this.panels.length} finished.`
  }

  getData(): Record<string, string> {
    return {
      status: this.status,
      sound: this.parameters.sound ? 'on' : 'off',
      audio: this.audio ? 'open' : 'none',
      steps: this.panels.map(panel => panel.position).join(',')
    }
  }
}
