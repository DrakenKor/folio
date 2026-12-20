import { Canvas, useFrame, useThree } from '@react-three/fiber'
import { OrbitControls } from '@react-three/drei'
import { Bloom, EffectComposer } from '@react-three/postprocessing'
import { RefObject, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { CatmullRomCurve3, Color, InstancedMesh, Matrix4, PerspectiveCamera, Quaternion, SRGBColorSpace, Vector3 } from 'three'
import { TimelinePositionCalculator, januaries } from '@/lib/timeline-position-calculator'
import type { TimelineRole } from './RoleArticle'

interface SceneProps {
  roles: TimelineRole[]
  calc: TimelinePositionCalculator
  // The date the camera should be looking at, in ms. Written by the page as it scrolls.
  dateRef: RefObject<number>
  active: number
  // One entry per role: false dims it while a technology is chosen
  matches: boolean[]
  lookAround: boolean
  reduced: boolean
  paused: boolean
  // The first frame is about to render
  onReady: () => void
}

type Tone = 'active' | 'lit' | 'dim'

// Bone at a fraction of its brightness. The active arc is brighter than white
// so bloom, which only keeps values above 1, catches it and nothing else.
const bone = (level: number) => new Color().setRGB(0.82 * level, 0.82 * level, 0.82 * level, SRGBColorSpace)
const TONES: Record<Tone, Color> = { active: new Color().setRGB(1.8, 1.8, 1.8), lit: bone(0.8), dim: bone(0.14) }
const BASE = bone(0.3)

// R3F 9.7 still builds a THREE.Clock, which three 0.186 warns about once, even in production.
// Hide that one line until the canvas exists, then put console.warn back.
const warn = console.warn
console.warn = (...args: unknown[]) => {
  if (!String(args[0]).includes('THREE.Clock')) warn(...args)
}
const restoreWarn = () => {
  console.warn = warn
}
const TICK = bone(0.5)

const CAMERA_DISTANCE = 36
const CAMERA_RISE = 14
const INTRO_SECONDS = 1.2
const DAMPING = 4

const subscribeVisibility = (onChange: () => void) => {
  document.addEventListener('visibilitychange', onChange)
  return () => document.removeEventListener('visibilitychange', onChange)
}

const tube = (calc: TimelinePositionCalculator, from: number, to: number) => {
  const count = Math.max(8, Math.ceil((to - from) * 480))
  const points = Array.from({ length: count + 1 }, (_, index) => calc.pointAtParam(from + ((to - from) * index) / count))
  return { curve: new CatmullRomCurve3(points), segments: count }
}

function Arc({ calc, from, to, radius, color }: { calc: TimelinePositionCalculator; from: number; to: number; radius: number; color: Color }) {
  const { curve, segments } = useMemo(() => tube(calc, from, to), [calc, from, to])
  return (
    <mesh>
      <tubeGeometry args={[curve, segments, radius, 6, false]} />
      <meshBasicMaterial color={color} toneMapped={false} />
    </mesh>
  )
}

function Helix({ roles, calc, tones }: { roles: TimelineRole[]; calc: TimelinePositionCalculator; tones: Tone[] }) {
  return (
    <>
      <Arc calc={calc} from={0} to={1} radius={0.05} color={BASE} />
      {roles.map((role, index) => (
        <Arc
          key={role.id}
          calc={calc}
          from={calc.paramAtDate(role.start)}
          to={calc.paramAtDate(role.end)}
          radius={0.1}
          color={TONES[tones[index]]}
        />
      ))}
    </>
  )
}

// Fine radial cuts across the ribbon, with longer marks on the first of each month.
function Calendar({ calc }: { calc: TimelinePositionCalculator }) {
  const { positions, colors } = useMemo(() => {
    const points: number[] = []
    const shades: number[] = []
    const date = new Date(calc.start)
    date.setUTCDate(1)
    while (date <= calc.end) {
      const start = date.getTime()
      date.setUTCMonth(date.getUTCMonth() + 1)
      for (let step = 0; step < 10; step++) {
        const time = start + ((date.getTime() - start) * step) / 10
        if (time < calc.start.getTime() || time > calc.end.getTime()) continue
        const point = calc.pointAtDate(time)
        const radial = new Vector3(point.x, 0, point.z).normalize()
        const january = step === 0 && new Date(start).getUTCMonth() === 0
        const outer = january ? 2.4 : step === 0 ? 1.2 : 0.8
        points.push(...point.clone().addScaledVector(radial, -0.8).toArray(), ...point.addScaledVector(radial, outer).toArray())
        shades.push(...bone(step ? 0.09 : 0.45).toArray(), ...bone(step ? 0.48 : 1).toArray())
      }
    }
    return { positions: new Float32Array(points), colors: new Float32Array(shades) }
  }, [calc])

  return (
    <lineSegments>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
        <bufferAttribute attach="attributes-color" args={[colors, 3]} />
      </bufferGeometry>
      <lineBasicMaterial vertexColors />
    </lineSegments>
  )
}

// A woven edge opens and closes once per year along the outer edge of the calendar.
function Filaments({ calc }: { calc: TimelinePositionCalculator }) {
  const positions = useMemo(() => {
    const points: number[] = []
    const radial = new Vector3()
    const steps = Math.ceil(calc.years * 72)
    for (let strand = 0; strand < 9; strand++) {
      const fraction = strand / 8
      for (let step = 0; step <= steps; step++) {
        const t = step / steps
        const angle = 2 * Math.PI * (calc.years * t + fraction * 0.18)
        const point = calc.pointAtParam(t)
        radial.set(point.x, 0, point.z).normalize()
        point.addScaledVector(radial, 1.05 + fraction * (0.8 + Math.cos(angle)))
        point.y += fraction * 1.8 * Math.sin(angle)
        if (step > 0) points.push(...point.toArray())
        if (step < steps) points.push(...point.toArray())
      }
    }
    return new Float32Array(points)
  }, [calc])
  return (
    <lineSegments>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <lineBasicMaterial color={bone(0.33)} transparent opacity={0.65} depthWrite={false} />
    </lineSegments>
  )
}

function Station({ position, tone, moved }: { position: Vector3; tone: Tone; moved: boolean }) {
  return (
    <group position={position}>
      <mesh scale={tone === 'active' ? 1.2 : 0.7} rotation={[0, 0.6, 0]}>
        <octahedronGeometry args={[0.9]} />
        <meshStandardMaterial color={tone === 'active' ? bone(1) : TONES[tone]} flatShading roughness={0.28} />
      </mesh>
      {moved && (
        <mesh rotation={[0.45, 0, -0.45]}>
          <torusGeometry args={[1.45, 0.035, 6, 80]} />
          <meshBasicMaterial color={tone === 'active' ? TONES.lit : TICK} />
        </mesh>
      )}
    </group>
  )
}

interface Mark {
  position: Vector3
  year: number
  role?: TimelineRole
  tone?: Tone
}

// Place the active station first. Suppress lower priority labels when the camera crowds them together.
function LabelLayout({ marks, layer }: { marks: Mark[]; layer: RefObject<HTMLDivElement | null> }) {
  const projected = useMemo(() => new Vector3(), [])
  const view = useMemo(() => new Matrix4(), [])
  const previous = useRef(new Matrix4())
  const lastMarks = useRef<Mark[]>([])
  useFrame(({ camera, size }) => {
    if (!layer.current) return
    camera.updateMatrixWorld()
    view.multiplyMatrices(camera.projectionMatrix, camera.matrixWorldInverse)
    if (lastMarks.current === marks && previous.current.equals(view)) return
    previous.current.copy(view)
    lastMarks.current = marks
    const placed: { x: number; y: number; w: number; h: number }[] = []
    marks.forEach(({ position, role }, index) => {
      const label = layer.current?.children[index] as HTMLElement
      projected.copy(position).applyMatrix4(view)
      const x = Math.round(((projected.x + 1) * size.width) / 2)
      const y = Math.round(((1 - projected.y) * size.height) / 2)
      const w = label.offsetWidth
      const h = label.offsetHeight
      const gap = role ? Math.min(40, size.height * 0.055) : 4
      const edge = window.innerWidth < 768 ? 30 : 6
      const right = x + gap + w < size.width - edge
      const beside = right || x - gap - w > 4
      const left = beside ? (right ? x + gap : x - gap - w) : x - w / 2
      const top = beside ? y - h / 2 : y + gap
      const behindControls =
        window.innerWidth >= 768 && ((top + h > size.height - 180 && left + w > size.width - 350) || (top + h > size.height - 125 && left < 175))
      const hidden =
        behindControls ||
        projected.z > 1 ||
        projected.z < -1 ||
        x < 0 ||
        x > size.width ||
        left < 4 ||
        left + w > size.width - edge ||
        top < 6 ||
        top + h > size.height - 6 ||
        placed.some(box => left < box.x + box.w + 5 && left + w + 5 > box.x && top < box.y + box.h + 5 && top + h + 5 > box.y)
      label.style.visibility = hidden ? 'hidden' : 'visible'
      if (!hidden) {
        label.style.transform = `translate(${left}px, ${top}px)`
        placed.push({ x: left, y: top, w, h })
      }
    })
  })
  return null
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

function buildStars(height: number) {
  const random = mulberry32(7)
  const points = Array.from({ length: 600 }, () => {
    const angle = random() * Math.PI * 2
    const radius = 22 + random() * 60
    return new Vector3(Math.cos(angle) * radius, -20 + random() * (height + 40), Math.sin(angle) * radius)
  })
  const segments: number[] = []
  points.forEach((a, i) => {
    points
      .slice(i + 1)
      .map(b => ({ b, d: a.distanceToSquared(b) }))
      .filter(({ d }) => d < 144)
      .sort((x, y) => x.d - y.d)
      .slice(0, 2)
      .forEach(({ b }) => segments.push(...a.toArray(), ...b.toArray()))
  })
  return { points, lines: new Float32Array(segments) }
}

// About 600 small octahedra with lines between near neighbours: the home page's constellation, given depth
function Stars({ height }: { height: number }) {
  const mesh = useRef<InstancedMesh>(null)
  const { points, lines } = useMemo(() => buildStars(height), [height])

  useEffect(() => {
    const matrix = new Matrix4()
    const rotation = new Quaternion()
    points.forEach((point, index) => {
      const size = 0.6 + (index % 7) / 7
      mesh.current?.setMatrixAt(index, matrix.compose(point, rotation, new Vector3(size, size, size)))
    })
    if (mesh.current) mesh.current.instanceMatrix.needsUpdate = true
  }, [points])

  return (
    <>
      <instancedMesh ref={mesh} args={[undefined, undefined, points.length]} frustumCulled={false}>
        <octahedronGeometry args={[0.16]} />
        <meshBasicMaterial color={bone(0.5)} toneMapped={false} />
      </instancedMesh>
      <lineSegments>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[lines, 3]} />
        </bufferGeometry>
        <lineBasicMaterial color={bone(0.14)} toneMapped={false} />
      </lineSegments>
    </>
  )
}

// A faint arc of points from an earlier role to the next one that shares a technology
function Trail({ from, to, lit }: { from: Vector3; to: Vector3; lit: boolean }) {
  const positions = useMemo(() => {
    const control = from.clone().add(to).multiplyScalar(0.5)
    control.x *= 0.45
    control.z *= 0.45
    control.y += 2
    const points = Array.from({ length: 40 }, (_, index) => {
      const t = index / 39
      return from
        .clone()
        .multiplyScalar((1 - t) ** 2)
        .addScaledVector(control, 2 * (1 - t) * t)
        .addScaledVector(to, t * t)
    })
    return new Float32Array(points.flatMap(point => point.toArray()))
  }, [from, to])
  return (
    <points>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[positions, 3]} />
      </bufferGeometry>
      <pointsMaterial size={0.16} sizeAttenuation color={lit ? TONES.lit : BASE} toneMapped={false} depthWrite={false} />
    </points>
  )
}

// Steps quality down when the median of 60 frames is over 22 ms, and never back up
function QualityMonitor({ onDecline }: { onDecline: () => void }) {
  const times = useRef<number[]>([])
  useFrame((_, delta) => {
    times.current.push(delta * 1000)
    if (times.current.length < 60) return
    const sorted = [...times.current].sort((a, b) => a - b)
    times.current = []
    if (sorted[30] > 22) onDecline()
  })
  return null
}

const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - (-2 * t + 2) ** 3 / 2)

function CameraRig({
  calc,
  roles,
  dateRef,
  lookRef,
  reduced,
  lookAround
}: {
  calc: TimelinePositionCalculator
  roles: TimelineRole[]
  dateRef: RefObject<number>
  lookRef: RefObject<Vector3>
  reduced: boolean
  lookAround: boolean
}) {
  const invalidate = useThree(state => state.invalidate)
  const overview = useMemo(() => ({ position: new Vector3(0, calc.height + 30, 70), look: new Vector3(0, calc.height * 0.4, 0) }), [calc])
  const position = useRef(new Vector3())
  const goalPosition = useRef(new Vector3())
  const goalLook = useRef(new Vector3())
  const intro = useRef(0)
  const started = useRef(false)

  useFrame(({ camera, size }, delta) => {
    const dt = Math.min(delta, 0.1)
    if (lookAround) {
      // OrbitControls owns the camera. Keep our state on it so locking again eases back.
      position.current.copy(camera.position)
      return
    }
    const focus = calc.pointAtDate(dateRef.current, goalLook.current)
    goalPosition.current
      .set(focus.x, 0, focus.z)
      .normalize()
      .multiplyScalar(Math.max(CAMERA_DISTANCE, (30 * size.height) / size.width))
      .add(focus)
      .setY(focus.y + CAMERA_RISE)

    if (!started.current) {
      started.current = true
      position.current.copy(reduced ? goalPosition.current : overview.position)
      lookRef.current.copy(reduced ? goalLook.current : overview.look)
    }
    if (reduced) {
      // A straight cut
      position.current.copy(goalPosition.current)
      lookRef.current.copy(goalLook.current)
    } else if (intro.current < 1) {
      intro.current = Math.min(1, intro.current + dt / INTRO_SECONDS)
      const k = easeInOut(intro.current)
      position.current.lerpVectors(overview.position, goalPosition.current, k)
      lookRef.current.lerpVectors(overview.look, goalLook.current, k)
    } else {
      const k = 1 - Math.exp(-dt * DAMPING)
      position.current.lerp(goalPosition.current, k)
      lookRef.current.lerp(goalLook.current, k)
    }
    camera.position.copy(position.current)
    camera.lookAt(lookRef.current)
    // Leave room above the first station and below the last for the rest of the spiral.
    if (camera instanceof PerspectiveCamera) {
      const progress = lookRef.current.y / calc.height
      const room = window.innerWidth < 768 ? 0.16 : Math.min(0.16, 0.5 - 215 / size.height)
      const lift = size.height * Math.min(0.19, progress - room)
      camera.setViewOffset(size.width, size.height, 0, lift, size.width, size.height)
    }
  })

  // Under reduced motion the loop only runs on demand: render when the page scrolls
  useEffect(() => {
    if (!reduced) return
    const render = () => invalidate()
    window.addEventListener('scroll', render, { passive: true })
    return () => window.removeEventListener('scroll', render)
  }, [reduced, invalidate])

  // Read-only state on the wrapper, for tests: the role the camera is on, and how far
  // (in world units) the damped target trails the date's point on the helix
  const gl = useThree(state => state.gl)
  const wrapper = useRef<HTMLElement | null>(null)
  useEffect(() => {
    wrapper.current = gl.domElement.closest<HTMLElement>('.timeline-canvas')
  }, [gl])
  const shown = useRef({ role: '', lag: '' })
  useFrame(() => {
    const target = wrapper.current
    if (!target) return
    const role = String(roles.findLastIndex(item => item.start.getTime() <= dateRef.current))
    const lag = calc.pointAtDate(dateRef.current).distanceTo(lookRef.current).toFixed(1)
    if (role !== shown.current.role) target.dataset.role = shown.current.role = role
    if (lag !== shown.current.lag) target.dataset.lag = shown.current.lag = lag
  })

  return null
}

function Orbit({ lookRef }: { lookRef: RefObject<Vector3> }) {
  const controls = useThree(state => state.controls) as { target: Vector3; update: () => void } | null
  useEffect(() => {
    controls?.target.copy(lookRef.current)
    controls?.update()
  }, [controls, lookRef])
  return <OrbitControls makeDefault enablePan={false} enableZoom={false} />
}

export default function Scene({ roles, calc, dateRef, active, matches, lookAround, reduced, paused, onReady }: SceneProps) {
  // 2 is full resolution with bloom, 1 is three quarters, 0 is half with no bloom
  const [quality, setQuality] = useState(2)
  const hidden = useSyncExternalStore(
    subscribeVisibility,
    () => document.hidden,
    () => false
  )
  const lookRef = useRef(new Vector3())

  const phone = window.matchMedia('(max-width: 767px)').matches
  const dpr = Math.min(window.devicePixelRatio, phone ? 1.5 : 2) * [0.5, 0.75, 1][quality]
  const frameloop = hidden || (paused && !reduced) ? 'never' : reduced ? 'demand' : 'always'

  const tones = roles.map<Tone>((_, index) => (!matches[index] ? 'dim' : index === active ? 'active' : 'lit'))
  const stations = useMemo(() => roles.map(role => calc.pointAtDate(role.start)), [roles, calc])
  const trails = useMemo(
    () =>
      roles.flatMap((role, index) => {
        const earlier = roles.slice(0, index).findLastIndex(other => other.technologies.some(name => role.technologies.includes(name)))
        return earlier === -1 ? [] : [{ from: earlier, to: index }]
      }),
    [roles]
  )

  const layer = useRef<HTMLDivElement>(null)
  const marks: Mark[] = roles.map((role, index) => ({
    role,
    position: stations[index],
    year: role.start.getUTCFullYear(),
    tone: tones[index]
  }))
  marks.unshift(...marks.splice(active, 1))
  for (const date of januaries(calc.start, calc.end)) {
    if (roles.some(role => role.start.getTime() === date.getTime())) continue
    const position = calc.pointAtDate(date)
    position.addScaledVector(new Vector3(position.x, 0, position.z).normalize(), 2.4)
    marks.push({ position, year: date.getUTCFullYear() })
  }

  return (
    <>
      <Canvas
        aria-hidden="true"
        flat
        dpr={dpr}
        frameloop={frameloop}
        gl={{ antialias: true, alpha: false, powerPreference: 'high-performance' }}
        camera={{ fov: 40, near: 0.1, far: 400 }}
        onCreated={() => {
          restoreWarn()
          onReady()
        }}>
        <color attach="background" args={['#000000']} />
        {!reduced && <QualityMonitor onDecline={() => setQuality(level => Math.max(0, level - 1))} />}
        <CameraRig calc={calc} roles={roles} dateRef={dateRef} lookRef={lookRef} reduced={reduced} lookAround={lookAround} />
        {lookAround && <Orbit lookRef={lookRef} />}
        <Helix roles={roles} calc={calc} tones={tones} />
        <Calendar calc={calc} />
        <Filaments calc={calc} />
        <LabelLayout marks={marks} layer={layer} />
        <ambientLight intensity={0.45} />
        <directionalLight position={[6, 9, 3]} intensity={4} />
        <Stars height={calc.height} />
        {roles.map((role, index) => (
          <Station key={role.id} position={stations[index]} tone={tones[index]} moved={role.place !== roles[index - 1]?.place} />
        ))}
        {trails.map(({ from, to }) => (
          <Trail key={`${from}-${to}`} from={stations[from]} to={stations[to]} lit={active === from || active === to} />
        ))}
        {quality > 0 && (
          <EffectComposer multisampling={quality === 2 ? 2 : 0}>
            <Bloom mipmapBlur intensity={0.45} luminanceThreshold={1} luminanceSmoothing={0.1} />
          </EffectComposer>
        )}
      </Canvas>
      <div ref={layer} className="timeline-labels">
        {marks.map(({ year, role, tone }) => (
          <div key={role?.id ?? year} data-tone={tone}>
            {role && <span>{role.company}</span>}
            {year}
            {role && ` · ${role.place}`}
          </div>
        ))}
      </div>
    </>
  )
}
