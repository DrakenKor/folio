// A small retained canvas for faceted diamonds. A scene lists where every gem,
// line and label should be; the field eases them there, turns over the ones
// whose value changed, and stops drawing once nothing moves.

export type Tone = 'plain' | 'dim' | 'change'

export interface GemSpec {
  id: string
  x: number
  y: number
  // Half the diamond's diagonal
  r: number
  on: boolean
  tone?: 'plain' | 'change'
  alpha?: number
  // Milliseconds before this gem moves or turns
  delay?: number
  // A new number turns the gem over in pink, whatever else stays the same. Zero is no beat.
  beat?: number
  // Part of the scene's own furniture, so it never becomes a gem of the next scene
  fixed?: boolean
  // Length of a looping row: the gem leaves by one end and enters by the other
  loop?: number
}

export interface LineSpec {
  id: string
  // A cubic curve: start, two control points, end
  path: number[]
  tone?: Tone
  alpha?: number
  delay?: number
}

export interface TextSpec {
  id: string
  text: string
  x: number
  y: number
  size: number
  align?: CanvasTextAlign
  tone?: Tone
  alpha?: number
  delay?: number
  loop?: number
}

export interface Scene {
  // Gems keep their identity by id within one kind, and by order between kinds
  kind: string
  gems: GemSpec[]
  lines: LineSpec[]
  texts: TextSpec[]
}

export interface Pulse {
  path: number[]
  // Milliseconds from now
  delay: number
  ms: number
  tone?: 'plain' | 'change'
}

export interface ShowOptions {
  ms?: number
  // Constant speed, for a sweep made of many short moves
  linear?: boolean
  // Gems that turn over do it in pink
  flash?: boolean
  // No motion at all
  still?: boolean
}

interface Placed {
  x: number
  y: number
  r: number
  alpha: number
}

interface Track {
  from: Placed
  to: Placed
  start: number
  ms: number
  linear: boolean
}

interface Gem extends Track {
  spec: GemSpec
  turnStart: number
  wasOn: boolean
  flash: boolean
}

interface Label extends Track {
  spec: TextSpec
}

interface Line extends Track {
  spec: LineSpec
}

const MOVE_MS = 420
const TURN_MS = 340
const LONG_AGO = -1e9
const MAX_SPRITES = 600

const clamp01 = (value: number) => Math.min(1, Math.max(0, value))
const mix = (from: number, to: number, share: number) => from + (to - from) * share
// Close to the house easing, cubic-bezier(0.22, 1, 0.36, 1)
const easeOut = (share: number) => 1 - (1 - share) ** 4
const easeInOut = (share: number) => (share < 0.5 ? 2 * share * share : 1 - (2 - 2 * share) ** 2 / 2)

const placeOf = (track: Track, now: number): Placed => {
  const raw = track.ms > 0 ? clamp01((now - track.start) / track.ms) : now >= track.start ? 1 : 0
  if (raw === 1) return track.to
  const share = track.linear ? raw : easeOut(raw)
  return {
    x: mix(track.from.x, track.to.x, share),
    y: mix(track.from.y, track.to.y, share),
    r: mix(track.from.r, track.to.r, share),
    alpha: mix(track.from.alpha, track.to.alpha, share)
  }
}

const same = (a: Placed, b: Placed) => a.x === b.x && a.y === b.y && a.r === b.r && a.alpha === b.alpha

const pointOn = (path: number[], t: number) => {
  const u = 1 - t
  const a = u * u * u
  const b = 3 * u * u * t
  const c = 3 * u * t * t
  const d = t * t * t
  return [a * path[0] + b * path[2] + c * path[4] + d * path[6], a * path[1] + b * path[3] + c * path[5] + d * path[7]]
}

export class GemField {
  private kind = ''
  private gems = new Map<string, Gem>()
  private lines = new Map<string, Line>()
  private labels = new Map<string, Label>()
  // Gems, lines and labels on their way out
  private leaving: (Gem | Line | Label)[] = []
  private pulses: (Pulse & { start: number })[] = []
  private sprites = new Map<string, HTMLCanvasElement>()
  private ratio = 1
  private until = 0
  private colours: Record<string, string>
  private family: string

  constructor(canvas: HTMLCanvasElement) {
    const style = getComputedStyle(canvas)
    const token = (name: string) => style.getPropertyValue(name).trim()
    this.family = style.fontFamily
    this.colours = { plain: token('--demo-white'), dim: token('--demo-dim'), change: token('--signal-change'), black: token('--demo-black') }
  }

  get font() {
    return this.family
  }

  setRatio(ratio: number) {
    if (ratio === this.ratio) return
    this.ratio = ratio
    this.sprites.clear()
  }

  // True while something still has to move
  moving(now: number) {
    return now < this.until
  }

  show(scene: Scene, now: number, { ms = MOVE_MS, linear = false, flash = false, still = false }: ShowOptions = {}) {
    const sameKind = scene.kind === this.kind
    this.kind = scene.kind
    // Gems that outlive the last scene, handed to the next one in order
    const spare = sameKind ? [] : [...this.gems.values()].filter(gem => !gem.spec.fixed)
    const taken = new Set<Gem>()

    const track = (old: Track | undefined, to: Placed, birth: Placed, delay: number, loop?: number): Track => {
      if (still) return { from: to, to, start: LONG_AGO, ms: 0, linear }
      if (old && same(old.to, to)) return old
      const from = old ? { ...placeOf(old, now) } : birth
      if (loop) {
        if (to.x - from.x > loop / 2) from.x += loop
        else if (from.x - to.x > loop / 2) from.x -= loop
      }
      const start = now + delay
      this.until = Math.max(this.until, start + ms)
      return { from, to, start, ms, linear }
    }

    const gems = new Map<string, Gem>()
    for (const spec of scene.gems) {
      const old = sameKind || spec.fixed ? this.gems.get(spec.id) : spare.shift()
      if (old) taken.add(old)
      const to = { x: spec.x, y: spec.y, r: spec.r, alpha: spec.alpha ?? 1 }
      const delay = spec.delay ?? 0
      const moved = track(old, to, { ...to, r: 0, alpha: 0 }, delay, spec.loop)
      const beaten = !!old && sameKind && !!spec.beat && spec.beat !== old.spec.beat
      const turned = !!old && (old.spec.on !== spec.on || beaten)
      const gem: Gem = {
        ...moved,
        spec,
        turnStart: old?.turnStart ?? LONG_AGO,
        wasOn: old?.wasOn ?? spec.on,
        flash: old?.flash ?? false
      }
      if (still) gem.turnStart = LONG_AGO
      else if (turned) {
        // A gem caught mid-turn carries on from the face it shows
        gem.wasOn = old.turnStart + TURN_MS / 2 > now ? old.wasOn : old.spec.on
        gem.turnStart = now + delay
        gem.flash = flash || beaten
        this.until = Math.max(this.until, gem.turnStart + TURN_MS)
      }
      gems.set(spec.id, gem)
    }

    const lines = new Map<string, Line>()
    for (const spec of scene.lines) {
      const old = this.lines.get(spec.id)
      const to = { x: 0, y: 0, r: 0, alpha: spec.alpha ?? 1 }
      lines.set(spec.id, { ...track(old, to, { ...to, alpha: 0 }, spec.delay ?? 0), spec })
    }

    const labels = new Map<string, Label>()
    for (const spec of scene.texts) {
      const old = this.labels.get(spec.id)
      const to = { x: spec.x, y: spec.y, r: spec.size, alpha: spec.alpha ?? 1 }
      labels.set(spec.id, { ...track(old, to, { ...to, alpha: 0 }, spec.delay ?? 0, spec.loop), spec })
    }

    this.leaving = still ? [] : this.leaving.filter(item => now < item.start + item.ms)
    if (!still) {
      const out = (item: Gem | Line | Label, shrink: boolean) => {
        const from = { ...placeOf(item, now) }
        if (from.alpha === 0) return
        this.leaving.push({ ...item, from, to: { ...from, r: shrink ? 0 : from.r, alpha: 0 }, start: now, ms: MOVE_MS / 2, linear: false })
        this.until = Math.max(this.until, now + MOVE_MS / 2)
      }
      for (const gem of this.gems.values()) if (!taken.has(gem)) out(gem, true)
      for (const [id, line] of this.lines) if (!lines.has(id)) out(line, false)
      for (const [id, label] of this.labels) if (!labels.has(id)) out(label, false)
    }
    if (!sameKind) this.pulses = []

    this.gems = gems
    this.lines = lines
    this.labels = labels
  }

  pulse(pulses: Pulse[], now: number) {
    this.pulses = pulses.map(pulse => ({ ...pulse, start: now + pulse.delay }))
    for (const pulse of this.pulses) this.until = Math.max(this.until, pulse.start + pulse.ms)
  }

  draw(context: CanvasRenderingContext2D, width: number, height: number, now: number) {
    context.setTransform(1, 0, 0, 1, 0, 0)
    context.globalAlpha = 1
    context.clearRect(0, 0, width, height)
    this.leaving = this.leaving.filter(item => now < item.start + item.ms)
    for (const item of this.leaving) if ('path' in item.spec) this.drawLine(context, item as Line, now)
    for (const line of this.lines.values()) this.drawLine(context, line, now)
    this.pulses = this.pulses.filter(pulse => now < pulse.start + pulse.ms)
    for (const pulse of this.pulses) this.drawPulse(context, pulse, now)
    for (const item of this.leaving) if ('turnStart' in item) this.drawGem(context, item, now)
    for (const gem of this.gems.values()) this.drawGem(context, gem, now)
    for (const item of this.leaving) if ('text' in item.spec) this.drawLabel(context, item as Label, now)
    for (const label of this.labels.values()) this.drawLabel(context, label, now)
    context.globalAlpha = 1
  }

  private drawGem(context: CanvasRenderingContext2D, gem: Gem, now: number) {
    const place = placeOf(gem, now)
    if (place.alpha <= 0.003 || place.r < 0.2) return
    const turn = clamp01((now - gem.turnStart) / TURN_MS)
    const on = turn < 0.5 ? gem.wasOn : gem.spec.on
    // Half a turn about the upright axis, with the new value on the far side
    const wide = turn < 1 ? Math.abs(Math.cos(Math.PI * easeInOut(turn))) : 1
    const started = now >= gem.turnStart
    const pink = gem.spec.tone === 'change' ? 1 : gem.flash && started && turn < 1 ? 1 - clamp01((turn - 0.6) / 0.4) : 0
    const settled = place === gem.to && turn === 1
    const draw = !on && wide < 1 ? this.outline : this.stamp
    if (pink < 1) draw.call(this, context, on, false, place, wide, place.alpha * (1 - pink), settled)
    if (pink > 0) draw.call(this, context, on, true, place, wide, place.alpha * pink, settled)
  }

  // A hollow gem mid-turn is drawn afresh: squeezing its sprite would thin the line until it broke up
  private outline(context: CanvasRenderingContext2D, _on: boolean, pink: boolean, place: Placed, wide: number, alpha: number) {
    const r = place.r * this.ratio
    const line = this.lineFor(r)
    const high = r - line * 0.707
    const across = Math.max(0.5, high * wide)
    const x = place.x * this.ratio
    const y = place.y * this.ratio
    context.globalAlpha = alpha
    context.strokeStyle = pink ? this.colours.change : this.colours.dim
    context.lineWidth = line
    context.lineJoin = 'bevel'
    context.beginPath()
    context.moveTo(x, y - high)
    context.lineTo(x + across, y)
    context.lineTo(x, y + high)
    context.lineTo(x - across, y)
    context.closePath()
    context.stroke()
  }

  private lineFor(r: number) {
    return Math.min(1.4 * this.ratio, Math.max(1, r * 0.1))
  }

  private stamp(context: CanvasRenderingContext2D, on: boolean, pink: boolean, place: Placed, wide: number, alpha: number, settled: boolean) {
    const sprite = this.sprite(on, pink, place.r)
    const width = sprite.width * Math.max(0.06, wide)
    const left = place.x * this.ratio - width / 2
    const top = place.y * this.ratio - sprite.height / 2
    context.globalAlpha = alpha
    // At rest a sprite sits on whole pixels, so its edges stay sharp
    if (settled) context.drawImage(sprite, Math.round(left), Math.round(top))
    else context.drawImage(sprite, left, top, width, sprite.height)
  }

  // One drawn diamond per face, colour and size, reused for every gem like it
  private sprite(on: boolean, pink: boolean, radius: number) {
    const r = Math.max(1, Math.round(radius * this.ratio * 2) / 2)
    const key = `${on ? 1 : 0}${pink ? 1 : 0}${r}`
    const known = this.sprites.get(key)
    if (known) return known
    if (this.sprites.size > MAX_SPRITES) this.sprites.clear()
    const canvas = document.createElement('canvas')
    const size = 2 * Math.ceil(r + 1)
    canvas.width = size
    canvas.height = size
    const context = canvas.getContext('2d')!
    context.translate(size / 2, size / 2)
    const face = (points: number[]) => {
      context.beginPath()
      for (let index = 0; index < points.length; index += 2) context.lineTo(points[index] * r, points[index + 1] * r)
      context.closePath()
    }
    const colour = pink ? this.colours.change : on ? this.colours.plain : this.colours.dim
    if (on) {
      context.fillStyle = colour
      face([0, -1, 1, 0, 0, 1, -1, 0])
      context.fill()
      // Three shaded facets that meet just off centre; the lit one stays bare
      if (r >= 4) {
        context.fillStyle = this.colours.black
        const shades: [number, number[]][] = [
          [0.18, [0, -1, 1, 0, -0.125, -0.125]],
          [0.55, [1, 0, 0, 1, -0.125, -0.125]],
          [0.32, [0, 1, -1, 0, -0.125, -0.125]]
        ]
        for (const [alpha, points] of shades) {
          context.globalAlpha = alpha
          face(points)
          context.fill()
        }
      }
    } else {
      const line = this.lineFor(r)
      context.scale(1 - (line * 0.707) / r, 1 - (line * 0.707) / r)
      context.strokeStyle = colour
      context.lineWidth = line
      face([0, -1, 1, 0, 0, 1, -1, 0])
      context.stroke()
    }
    this.sprites.set(key, canvas)
    return canvas
  }

  private drawLine(context: CanvasRenderingContext2D, line: Line, now: number) {
    const { alpha } = placeOf(line, now)
    if (alpha <= 0.003) return
    const p = line.spec.path
    const k = this.ratio
    context.globalAlpha = alpha
    context.strokeStyle = this.colours[line.spec.tone ?? 'plain']
    context.lineWidth = Math.max(1, k)
    context.beginPath()
    context.moveTo(p[0] * k, p[1] * k)
    context.bezierCurveTo(p[2] * k, p[3] * k, p[4] * k, p[5] * k, p[6] * k, p[7] * k)
    context.stroke()
  }

  private drawPulse(context: CanvasRenderingContext2D, pulse: Pulse & { start: number }, now: number) {
    const raw = (now - pulse.start) / pulse.ms
    if (raw < 0 || raw > 1) return
    for (let ghost = 5; ghost >= 0; ghost -= 1) {
      const t = easeInOut(clamp01(raw - ghost * 0.035))
      const [x, y] = pointOn(pulse.path, t)
      const r = 5.5 - ghost * 0.7
      const fade = Math.min(1, raw * 8, (1 - raw) * 8)
      this.stamp(context, true, pulse.tone === 'change', { x, y, r, alpha: 1 }, 1, fade * (1 - ghost / 6), false)
    }
  }

  private drawLabel(context: CanvasRenderingContext2D, label: Label, now: number) {
    const { x, y, alpha } = placeOf(label, now)
    if (alpha <= 0.003) return
    const { text, size, align = 'left', tone = 'dim' } = label.spec
    context.globalAlpha = alpha
    context.fillStyle = this.colours[tone]
    context.font = `${size * this.ratio}px ${this.family}`
    context.textAlign = align
    context.textBaseline = 'alphabetic'
    context.fillText(text, Math.round(x * this.ratio), Math.round(y * this.ratio))
  }
}
