import {
  CustomBlending,
  DoubleSide,
  LineSegments,
  MaxEquation,
  Mesh,
  OneFactor,
  PerspectiveCamera,
  Points,
  Scene,
  ShaderMaterial,
  Vector2,
  Vector3,
  WebGLRenderer
} from 'three'
import { TimelinePositionCalculator, januaries } from '@/lib/timeline-position-calculator'
import type { TimelineRole } from './RoleArticle'
import { glowGeometry, lineGeometry, linksBetween, pointGeometry, stationGeometry, threadGeometry } from './geometry'
import type { Link } from './geometry'
import {
  glowFragment,
  glowVertex,
  levelFragment,
  lineVertex,
  pointFragment,
  pointVertex,
  stationVertex,
  threadFragment,
  threadVertex
} from './shaders'
import type { View } from './view'

const FOV = 40
const HALF_VIEW = Math.tan((FOV / 2) * (Math.PI / 180))
// How far ahead of the date the camera stands, so the coming stretch has the middle of the view
const LEAD = 0.5
const RISE = 0.36
const OVERVIEW_RISE = 0.2

// A critically damped spring: eases in and out, and takes a new goal mid-move without a jolt
class Spring {
  private velocity = 0
  constructor(public value = 0) {}

  // Returns true while it is still moving. A seconds of 0 is a straight cut.
  step(goal: number, seconds: number, dt: number, rest: number) {
    if (seconds > 0) {
      const omega = 2 / seconds
      const offset = this.value - goal
      const push = (this.velocity + omega * offset) * dt
      const decay = Math.exp(-omega * dt)
      this.velocity = (this.velocity - omega * push) * decay
      this.value = goal + (offset + push) * decay
      if (Math.abs(this.value - goal) > rest || Math.abs(this.velocity) > rest * 4) return true
    }
    this.value = goal
    this.velocity = 0
    return false
  }
}

export interface Mark {
  key: string
  // Index into the roles, or -1 for a year
  role: number
  name?: string
  text: string
  t: number
}

// The labels: one for each role's station, one for each January between them, and today
export function marksFor(roles: TimelineRole[], calc: TimelinePositionCalculator): Mark[] {
  return [
    ...roles.map((role, index) => ({
      key: role.id,
      role: index,
      name: role.company,
      text: `${role.place}, ${role.start.getUTCFullYear()}`,
      t: calc.paramAtDate(role.start)
    })),
    { key: 'today', role: -1, text: 'Today', t: 1 },
    ...januaries(calc.start, calc.end)
      .filter(date => !roles.some(role => role.start.getTime() === date.getTime()))
      .map(date => ({ key: String(date.getUTCFullYear()), role: -1, text: String(date.getUTCFullYear()), t: calc.paramAtDate(date) }))
  ]
}

interface Box {
  x: number
  y: number
  w: number
  h: number
}

const overlap = (a: Box, b: Box, gap: number) =>
  a.x < b.x + b.w + gap && a.x + a.w + gap > b.x && a.y < b.y + b.h + gap / 2 && a.y + a.h + gap / 2 > b.y

/**
 * The helix in three.js. It owns the renderer, the camera and the labels'
 * positions, and draws one frame each time it is asked.
 */
export class Helix {
  private readonly renderer: WebGLRenderer
  private readonly scene = new Scene()
  private readonly camera = new PerspectiveCamera(FOV, 1, 1, 400)
  private readonly links: Link[]
  private readonly uniforms

  private readonly angle = new Spring()
  private readonly height = new Spring()
  private readonly cursor = new Spring()
  // 1 is the whole helix in view, 0 is the station
  private readonly pull = new Spring(1)
  private readonly yaw = new Spring()
  private readonly pitch = new Spring()
  private readonly tones: Spring[]
  private readonly strengths: Spring[]
  private toneGoals: number[]
  private linkGoals: number[]
  private started = false

  private active = 0
  private lookAround = false
  private width = 1
  private tall = 1
  private readonly anchors: { point: Vector3; axis: Vector3 }[]
  // Marks in the order they claim space
  private order: number[] = []
  private labelSizes: { w: number; h: number }[] = []
  private keepClear: Box[] = []
  private rightEdge = 8
  // What each label was last given, so that only a change reaches the page
  private written: { opacity: string; transform: string }[] = []
  private placed: (Box & { role: number })[] = []
  // Points along each role's stretch, a month apart, so that labels can keep off the lit one
  private readonly stretches: Vector3[][]
  private readonly spots: { x: number; y: number }[]
  private readonly point = new Vector3()
  private readonly axis = new Vector3()

  constructor(
    // Holds the canvas
    stage: HTMLElement,
    private readonly layer: HTMLElement,
    private readonly marks: Mark[],
    private readonly roles: TimelineRole[],
    private readonly calc: TimelinePositionCalculator,
    onRestored: () => void
  ) {
    this.renderer = new WebGLRenderer({ antialias: true, powerPreference: 'high-performance' })
    stage.prepend(this.renderer.domElement)
    this.renderer.domElement.addEventListener('webglcontextrestored', onRestored)
    this.links = linksBetween(roles)
    this.tones = roles.map(() => new Spring())
    this.strengths = this.links.map(() => new Spring())
    this.toneGoals = roles.map(() => 1)
    this.linkGoals = this.links.map(() => 0)
    this.spots = roles.map(() => ({ x: -1e3, y: -1e3 }))
    this.stretches = roles.map(role => {
      const from = calc.paramAtDate(role.start)
      const span = calc.paramAtDate(role.end) - from
      const months = Math.ceil(span * calc.years * 12)
      return Array.from({ length: months }, (_, month) => calc.pointAtParam(from + (span * (month + 1)) / months, new Vector3()))
    })
    this.anchors = marks.map(mark => {
      const point = calc.pointAtParam(mark.t, new Vector3())
      const axis = new Vector3(0, point.y, 0)
      // A year is written at the end of its tick, a role at its station
      if (mark.role < 0) point.addScaledVector(new Vector3(point.x, 0, point.z).normalize(), 2.4)
      return { point, axis }
    })

    this.uniforms = {
      uView: { value: new Vector2(1, 1) },
      uFocal: { value: 1 },
      uReach: { value: 1 },
      uRatio: { value: 1 },
      uCursor: { value: 0 },
      uTone: { value: this.toneGoals.slice() },
      uLink: { value: this.linkGoals.slice() },
      uSpan: { value: roles.map(role => new Vector2(calc.paramAtDate(role.start), calc.paramAtDate(role.end))) }
    }
    const solid = (vertexShader: string, fragmentShader: string) =>
      new ShaderMaterial({
        uniforms: this.uniforms,
        defines: { ROLES: roles.length, LINKS: Math.max(1, this.links.length) },
        vertexShader,
        fragmentShader,
        transparent: true,
        side: DoubleSide
      })
    const light = (vertexShader: string, fragmentShader: string) => {
      const material = solid(vertexShader, fragmentShader)
      material.depthWrite = false
      material.blending = CustomBlending
      material.blendEquation = MaxEquation
      material.blendSrc = OneFactor
      material.blendDst = OneFactor
      return material
    }
    const glow = light(glowVertex, glowFragment)
    glow.depthTest = false
    const parts = [
      new Mesh(stationGeometry(calc, roles, LEAD), solid(stationVertex, levelFragment)),
      new Mesh(threadGeometry(calc, roles), solid(threadVertex, threadFragment)),
      new Points(pointGeometry(calc, roles, this.links), light(pointVertex, pointFragment)),
      new LineSegments(lineGeometry(calc, roles), light(lineVertex, levelFragment)),
      new Mesh(glowGeometry(calc), glow)
    ]
    parts.forEach((part, index) => {
      part.frustumCulled = false
      part.renderOrder = index
      this.scene.add(part)
    })
  }

  /** What the page is showing. With a technology chosen, the roles that used it light up and the rest go dark. */
  show(active: number, tech: string | null, lookAround: boolean) {
    const used = this.roles.map(role => !tech || role.technologies.includes(tech))
    // With a technology, an arc runs from each role that used it to the next one that did.
    // Without, each role is joined to the last one that shares any technology.
    const follows = ({ from, to }: Link) =>
      tech
        ? used[from] && used[to] && !used.slice(from + 1, to).includes(true)
        : !this.links.some(other => other.to === to && other.from > from)
    this.active = active
    this.lookAround = lookAround
    this.toneGoals = this.roles.map((_, index) => (!used[index] ? 0 : index === active ? 2 : tech ? 1.6 : 1))
    this.linkGoals = this.links.map(link =>
      !follows(link) ? 0 : tech ? 0.8 : link.from === active || link.to === active ? 0.75 : 0.28
    )
    // The role in view claims its label's space first, then the roles nearest to it in time, then the years
    const here = this.marks[active].t
    const rank = (mark: Mark) => (mark.role < 0 ? 1 : 0) + Math.abs(mark.t - here)
    this.order = this.marks.map((_, index) => index).sort((a, b) => rank(this.marks[a]) - rank(this.marks[b]))
  }

  /** Reads label sizes and the panels they keep clear of, so that a frame never has to */
  measure() {
    const origin = this.layer.getBoundingClientRect()
    this.labelSizes = Array.from(this.layer.children as HTMLCollectionOf<HTMLElement>, child => ({ w: child.offsetWidth, h: child.offsetHeight }))
    const panels = this.layer.closest('.timeline-stage')?.querySelectorAll('.demo-chrome') ?? []
    this.keepClear = Array.from(panels, panel => {
      const { x, y, width, height } = panel.getBoundingClientRect()
      return { x: x - origin.x, y: y - origin.y, w: width, h: height }
    })
    // On a phone the year rail runs over the edge of the canvas
    this.rightEdge = window.innerWidth < 768 ? 32 : 8
  }

  resize(width: number, height: number, ratio: number) {
    this.width = width
    this.tall = height
    this.renderer.setPixelRatio(ratio)
    this.renderer.setSize(width, height, false)
    this.camera.aspect = width / height
    this.camera.updateProjectionMatrix()
    this.uniforms.uView.value.set(width * ratio, height * ratio)
    this.uniforms.uFocal.value = (height * ratio) / 2 / HALF_VIEW
    this.uniforms.uRatio.value = ratio
  }

  /** Moves everything dt seconds toward the view and draws. Returns true while anything is still moving. */
  frame(view: View, dt: number, reduced: boolean): boolean {
    const { calc, uniforms } = this
    const middle = calc.height / 2
    const near = Math.max(46, (42 * this.tall) / this.width)
    const far = Math.max(near * 1.15, middle / HALF_VIEW + 22)
    // The view climbs at a steady rate and stops short of looking at nothing above or below
    const room = Math.max(0, middle + 9 - near * HALF_VIEW)
    const heightGoal = this.lookAround ? middle : middle + room * (2 * view.t - 1)
    const angleGoal = Math.min(calc.angleAtParam(view.t) + LEAD, calc.angleAtParam(1) - LEAD * 0.8)

    if (!this.started) {
      // The entrance: from the whole helix, down to the station
      this.started = true
      this.angle.value = angleGoal + 0.9
      this.height.value = middle
      this.cursor.value = view.t
      this.tones.forEach((tone, index) => (tone.value = this.toneGoals[index]))
      this.strengths.forEach((link, index) => (link.value = this.linkGoals[index]))
    }
    // Turn the short way round, so a jump of several years does not spin
    this.angle.value += Math.round((angleGoal - this.angle.value) / (2 * Math.PI)) * 2 * Math.PI

    const pace = reduced ? 0 : 1
    const moving = [
      this.angle.step(angleGoal, 0.32 * pace, dt, 3e-4),
      this.height.step(heightGoal, 0.42 * pace, dt, 5e-3),
      this.cursor.step(view.t, 0.25 * pace, dt, 1e-5),
      this.pull.step(this.lookAround ? 1 : 0, 0.5 * pace, dt, 3e-4),
      this.yaw.step(view.yaw, 0.14 * pace, dt, 1e-4),
      this.pitch.step(view.pitch, 0.14 * pace, dt, 1e-4),
      ...this.tones.map((tone, index) => tone.step(this.toneGoals[index], 0.2 * pace, dt, 1e-3)),
      ...this.strengths.map((link, index) => link.step(this.linkGoals[index], 0.2 * pace, dt, 1e-3))
    ].includes(true)

    const pull = this.pull.value
    const distance = near + (far - near) * pull
    const angle = this.angle.value + this.yaw.value
    const rise = Math.max(-0.15, Math.min(1.35, RISE + (OVERVIEW_RISE - RISE) * pull + this.pitch.value))
    this.camera.position.set(
      Math.cos(angle) * Math.cos(rise) * distance,
      this.height.value + Math.sin(rise) * distance,
      -Math.sin(angle) * Math.cos(rise) * distance
    )
    this.camera.lookAt(0, this.height.value, 0)
    this.camera.updateMatrixWorld()

    uniforms.uReach.value = distance
    uniforms.uCursor.value = this.cursor.value
    this.tones.forEach((tone, index) => (uniforms.uTone.value[index] = tone.value))
    this.strengths.forEach((link, index) => (uniforms.uLink.value[index] = link.value))
    this.renderer.render(this.scene, this.camera)
    this.placeLabels(distance)
    return moving
  }

  // Each label sits outward of its mark. Where that is taken, off the canvas or over the lit thread,
  // a role's label tries the places around its station, and a year's gives way.
  private placeLabels(distance: number) {
    const { point, axis, width, tall } = this
    this.placed = []
    const lit = this.stretches[this.active].map<Box>(spot => {
      point.copy(spot).project(this.camera)
      return { x: ((point.x + 1) * width) / 2 - 8, y: ((1 - point.y) * tall) / 2 - 8, w: 16, h: 16 }
    })
    for (const index of this.order) {
      const label = this.layer.children[index] as HTMLElement | undefined
      const size = this.labelSizes[index]
      if (!label || !size) continue
      const { role } = this.marks[index]
      const anchor = this.anchors[index]
      const depth = anchor.point.distanceTo(this.camera.position)
      point.copy(anchor.point).project(this.camera)
      axis.copy(anchor.axis).project(this.camera)
      const x = ((point.x + 1) * width) / 2
      const y = ((1 - point.y) * tall) / 2
      if (role >= 0) Object.assign(this.spots[role], { x, y })

      const dx = (point.x - axis.x) * width
      // Below the thread on the near side and above it on the far side, even where a turn is seen edge on
      const dy = (axis.y - point.y) * tall + ((distance - depth) / distance) * tall * 0.6
      const reach = Math.max(Math.abs(dx), Math.abs(dy)) || 1
      const side = dx < 0 ? -1 : 1
      const gap = role < 0 ? 5 : role === this.active ? 24 : 16
      const box = { x: 0, y: 0, ...size }
      const fits = (toX: number, toY: number, offThread = true) => {
        box.x = Math.max(8, Math.min(width - size.w - this.rightEdge, x + toX * (size.w / 2 + gap) - size.w / 2))
        box.y = y + toY * (size.h / 2 + gap * (role < 0 ? 1 : 1.3)) - size.h / 2
        return (
          box.y > 4 &&
          box.y + box.h < tall - 4 &&
          !this.keepClear.some(panel => overlap(box, panel, 4)) &&
          !this.placed.some(other => overlap(box, other, 4)) &&
          (!offThread || !lit.some(spot => overlap(box, spot, 0)))
        )
      }
      const onCanvas = x > 0 && x < width && y > 0 && y < tall
      const hidden =
        !onCanvas ||
        !(
          fits(dx / reach, dy / reach) ||
          (role >= 0 && (fits(side, 0) || fits(side, -1) || fits(side, 1) || fits(0, -1) || fits(0, 1) || fits(-side, 0))) ||
          (role === this.active && fits(side, 0, false))
        )
      // Labels on the far side dim with the thread they belong to
      const near = Math.max(0, Math.min(1, (distance + 11 - depth) / 16))
      const written = (this.written[index] ??= { opacity: '', transform: '' })
      const opacity = hidden ? '0' : role === this.active ? '1' : (0.85 + 0.15 * near).toFixed(2)
      if (opacity !== written.opacity) label.style.opacity = written.opacity = opacity
      if (hidden) continue
      // On whole buffer pixels, where the letters stay sharp
      const snap = (value: number) => Math.round(value * this.uniforms.uRatio.value) / this.uniforms.uRatio.value
      const transform = `translate(${snap(box.x)}px, ${snap(box.y)}px)`
      if (transform !== written.transform) label.style.transform = written.transform = transform
      this.placed.push({ ...box, role })
    }
  }

  /** The role whose station or label is at this point, in CSS pixels, or -1 */
  roleAt(x: number, y: number): number {
    const label = this.placed.find(box => box.role >= 0 && x >= box.x && x <= box.x + box.w && y >= box.y && y <= box.y + box.h)
    return label ? label.role : this.spots.findIndex(spot => Math.hypot(spot.x - x, spot.y - y) < 22)
  }

  dispose() {
    for (const part of this.scene.children as Mesh<ReturnType<typeof glowGeometry>, ShaderMaterial>[]) {
      part.geometry.dispose()
      part.material.dispose()
    }
    this.renderer.dispose()
    this.renderer.forceContextLoss()
    this.renderer.domElement.remove()
  }
}
