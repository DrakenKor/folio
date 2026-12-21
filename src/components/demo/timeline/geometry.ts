import { BufferAttribute, BufferGeometry, Matrix4, OctahedronGeometry, Vector3 } from 'three'
import { TimelinePositionCalculator, januaries } from '@/lib/timeline-position-calculator'
import type { TimelineRole } from './RoleArticle'

const STEPS_PER_YEAR = 64
const WEEK_MS = 7 * 86_400_000
const STARS = 360

const geometry = (attributes: Record<string, [number[], number]>, index?: number[]) => {
  const result = new BufferGeometry()
  for (const [name, [values, size]] of Object.entries(attributes))
    result.setAttribute(name, new BufferAttribute(new Float32Array(values), size))
  if (index) result.setIndex(index)
  return result
}

// The direction of time along the helix
const tangentAt = (calc: TimelinePositionCalculator, t: number) =>
  new Vector3()
    .subVectors(calc.pointAtParam(t + 1e-4, new Vector3()), calc.pointAtParam(t - 1e-4, new Vector3()))
    .normalize()

const outwardAt = (point: Vector3) => new Vector3(point.x, 0, point.z).normalize()

const roleAt = (calc: TimelinePositionCalculator, roles: TimelineRole[], t: number) =>
  Math.max(0, roles.findLastIndex(role => calc.paramAtDate(role.start) <= t))

// True where a role is in a different city from the one before it
const moved = (roles: TimelineRole[], index: number) => index > 0 && roles[index].place !== roles[index - 1].place

// Joins each pair of neighbouring points in a strip, two vertices per point
const strip = (index: number[], first: number, points: number) => {
  for (let i = 0; i < points - 1; i++) {
    const a = first + i * 2
    index.push(a, a + 1, a + 2, a + 2, a + 1, a + 3)
  }
}

/** The thread itself, one strip per role, with a ring around it where a role moves to a new city */
export function threadGeometry(calc: TimelinePositionCalculator, roles: TimelineRole[]) {
  const position: number[] = []
  const along: number[] = []
  // side, role, position in time (-1 on a ring), width
  const meta: number[] = []
  const index: number[] = []

  const add = (points: { point: Vector3; tangent: Vector3; t: number }[], role: number, width: number) => {
    strip(index, position.length / 3, points.length)
    for (const { point, tangent, t } of points)
      for (const side of [-1, 1]) {
        position.push(...point.toArray())
        along.push(...tangent.toArray())
        meta.push(side, role, t, width)
      }
  }

  roles.forEach((role, roleIndex) => {
    const from = calc.paramAtDate(role.start)
    const to = calc.paramAtDate(role.end)
    const steps = Math.max(8, Math.ceil((to - from) * calc.years * STEPS_PER_YEAR))
    add(
      Array.from({ length: steps + 1 }, (_, step) => {
        const t = from + ((to - from) * step) / steps
        return { point: calc.pointAtParam(t, new Vector3()), tangent: tangentAt(calc, t), t }
      }),
      roleIndex,
      1
    )
    if (!moved(roles, roleIndex)) return
    const centre = calc.pointAtParam(from, new Vector3())
    const normal = tangentAt(calc, from)
    const u = outwardAt(centre)
    const v = new Vector3().crossVectors(normal, u).normalize()
    u.crossVectors(v, normal)
    add(
      Array.from({ length: 73 }, (_, step) => {
        const angle = (step / 72) * Math.PI * 2
        return {
          point: centre.clone().addScaledVector(u, Math.cos(angle) * 1.7).addScaledVector(v, Math.sin(angle) * 1.7),
          tangent: new Vector3().addScaledVector(u, -Math.sin(angle)).addScaledVector(v, Math.cos(angle)),
          t: -1
        }
      }),
      roleIndex,
      0.4
    )
  })
  return geometry({ position: [position, 3], along: [along, 3], meta: [meta, 4] }, index)
}

/**
 * The light of the role in view: one quad for each month of helix, big enough to
 * hold the glow around that piece. Each vertex knows both ends of its piece, so
 * the shader can light every pixel by its true distance from the thread.
 */
export function glowGeometry(calc: TimelinePositionCalculator) {
  const position: number[] = []
  const end: number[] = []
  // which end and side of the piece, then the time at its start and its end
  const meta: number[] = []
  const index: number[] = []
  const pieces = Math.ceil(calc.years * 12)
  for (let piece = 0; piece < pieces; piece++) {
    const from = piece / pieces
    const to = (piece + 1) / pieces
    const a = calc.pointAtParam(from, new Vector3()).toArray()
    const b = calc.pointAtParam(to, new Vector3()).toArray()
    strip(index, piece * 4, 2)
    for (const along of [-1, 1])
      for (const side of [-1, 1]) {
        position.push(...a)
        end.push(...b)
        meta.push(along, side, from, to)
      }
  }
  return geometry({ position: [position, 3], end: [end, 3], meta: [meta, 4] }, index)
}

// A seeded generator, so the stars are the same on every visit
function mulberry32(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0
    let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// Every star is further from the axis than the camera, so none passes close to it
function starPoints(calc: TimelinePositionCalculator) {
  const random = mulberry32(7)
  return Array.from({ length: STARS }, () => {
    const angle = random() * Math.PI * 2
    const radius = 66 + random() * 50
    return new Vector3(Math.cos(angle) * radius, -50 + random() * (calc.height + 80), Math.sin(angle) * radius)
  })
}

/**
 * Everything drawn one pixel wide: a tick for each week, month and January, the
 * woven edge that opens and closes once a year, and the lines between stars.
 */
export function lineGeometry(calc: TimelinePositionCalculator, roles: TimelineRole[]) {
  const position: number[] = []
  // brightness, role (-1 for the constellation)
  const meta: number[] = []
  const add = (a: Vector3, b: Vector3, role: number, from: number, to: number) => {
    position.push(...a.toArray(), ...b.toArray())
    meta.push(from, role, to, role)
  }

  const tick = (ms: number, inner: number, outer: number, shade: number) => {
    const t = calc.paramAtDate(ms)
    const point = calc.pointAtParam(t, new Vector3())
    const outward = outwardAt(point)
    add(point.clone().addScaledVector(outward, inner), point.addScaledVector(outward, outer), roleAt(calc, roles, t), shade * 0.35, shade)
  }
  const start = calc.start.getTime()
  const end = calc.end.getTime()
  for (let ms = start; ms <= end; ms += WEEK_MS) tick(ms, -0.6, 0.8, 0.42)
  for (const month = new Date(start); month.getTime() <= end; month.setUTCMonth(month.getUTCMonth() + 1, 1))
    tick(month.getTime(), -0.8, 1.2, 0.75)
  for (const january of januaries(calc.start, calc.end)) tick(january.getTime(), -0.8, 2.4, 1)
  tick(end, -0.8, 2.4, 1)

  const steps = Math.ceil(calc.years * STEPS_PER_YEAR)
  for (let strand = 1; strand < 9; strand++) {
    const spread = strand / 8
    let previous: Vector3 | null = null
    for (let step = 0; step <= steps; step++) {
      const t = step / steps
      const angle = 2 * Math.PI * (calc.years * t + spread * 0.18)
      const point = calc.pointAtParam(t, new Vector3())
      point.addScaledVector(outwardAt(point), 1.05 + spread * (0.8 + Math.cos(angle)))
      point.y += spread * 1.8 * Math.sin(angle)
      if (previous) add(previous, point, roleAt(calc, roles, t), 0.28, 0.28)
      previous = point
    }
  }

  // Each star reaches for its two nearest neighbours further down the list
  const stars = starPoints(calc)
  stars.forEach((star, i) => {
    const near: { other: Vector3; distance: number }[] = []
    for (let j = i + 1; j < stars.length; j++) {
      const distance = star.distanceToSquared(stars[j])
      if (distance < 520) near.push({ other: stars[j], distance })
    }
    near.sort((a, b) => a.distance - b.distance)
    for (const { other } of near.slice(0, 2)) add(star, other, -1, 0.13, 0.13)
  })
  return geometry({ position: [position, 3], meta: [meta, 2] })
}

export interface Link {
  from: number
  to: number
}

// Every pair of roles that shares a technology
export const linksBetween = (roles: TimelineRole[]): Link[] =>
  roles.flatMap((role, to) =>
    roles
      .slice(0, to)
      .flatMap((other, from) => (other.technologies.some(name => role.technologies.includes(name)) ? [{ from, to }] : []))
  )

/** The stars, and a dotted arc for each pair of linked roles */
export function pointGeometry(calc: TimelinePositionCalculator, roles: TimelineRole[], links: Link[]) {
  const position: number[] = []
  // size in pixels, brightness, link (-1 for a star)
  const meta: number[] = []
  starPoints(calc).forEach((star, index) => {
    position.push(...star.toArray())
    meta.push(3 + (index % 7) * 0.55, 0.42, -1)
  })
  links.forEach((link, index) => {
    const a = calc.pointAtParam(calc.paramAtDate(roles[link.from].start), new Vector3())
    const b = calc.pointAtParam(calc.paramAtDate(roles[link.to].start), new Vector3())
    const control = new Vector3((a.x + b.x) * 0.22, (a.y + b.y) / 2 + 2, (a.z + b.z) * 0.22)
    const dots = Math.round(a.distanceTo(b) * 1.9)
    for (let dot = 1; dot < dots; dot++) {
      const t = dot / dots
      const point = new Vector3()
        .addScaledVector(a, (1 - t) ** 2)
        .addScaledVector(control, 2 * (1 - t) * t)
        .addScaledVector(b, t * t)
      position.push(...point.toArray())
      meta.push(3.4, 1, index)
    }
  })
  return geometry({ position: [position, 3], meta: [meta, 3] })
}

/** An octahedron at each role's start, turned so its corner faces the camera when the role begins */
export function stationGeometry(calc: TimelinePositionCalculator, roles: TimelineRole[], lead: number) {
  // Taller than it is wide, so that it still reads as a diamond from above
  const gem = new OctahedronGeometry(1).scale(0.92, 1.3, 0.92)
  const turn = new Matrix4()
  const position: number[] = []
  const corner: number[] = []
  const normal: number[] = []
  const role: number[] = []
  roles.forEach((item, index) => {
    const t = calc.paramAtDate(item.start)
    const centre = calc.pointAtParam(t, new Vector3()).toArray()
    const turned = gem.clone().applyMatrix4(turn.makeRotationY(calc.angleAtParam(t) + lead + 0.35))
    corner.push(...turned.getAttribute('position').array)
    normal.push(...turned.getAttribute('normal').array)
    for (let vertex = 0; vertex < turned.getAttribute('position').count; vertex++) {
      position.push(...centre)
      role.push(index)
    }
  })
  return geometry({ position: [position, 3], corner: [corner, 3], normal: [normal, 3], role: [role, 1] })
}
