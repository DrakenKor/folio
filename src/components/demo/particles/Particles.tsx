'use client'

import { KeyboardEvent, useEffect, useRef, useState } from 'react'
import { Poster, Stage, useDemoShell, useShortcut } from '@/components/demo/DemoShell'
import { Ledger } from '@/components/demo/Ledger'
import { Notes, NotesSection, NotesSource } from '@/components/demo/Notes'
import { Rail, useIsPhone } from '@/components/demo/Rail'
import { Actions, Button, Segmented, Select, Slider } from '@/components/demo/controls'
import { useStage } from '@/hooks/useStage'
import { Look, MAX_POINTERS, Palette, Rgb, Simulation, View, createSimulation } from './simulation'
import { Drawn, Shape, Source, loadSource, sampleHomes } from './shapes'
import './particles.css'

const TIERS = [16384, 65536, 262144, 1048576]
const PHONE_TIER = 1
const DESKTOP_TIER = 2
// Seconds the points drift before the springs take hold
const ENTRANCE = 1.5
const SCATTER = 1.8
const STEP_DOWN_MS = 22
// A pointer at rest lets go after this many seconds, unless it is pressed
const REST = 0.9
const PRESSED = 1.7
const BAR = 56
// Long enough after a change that every point has been released
const SETTLED = 10

const DEFAULTS = {
  shape: 'portrait' as Shape,
  flow: 0.4,
  spring: 1,
  drag: 1.5,
  pointer: 'push' as 'push' | 'pull' | 'off',
  reach: 0.18,
  size: 1.2,
  palette: 'bone' as Palette
}
type Settings = typeof DEFAULTS

const SHAPES: { value: Shape; label: string }[] = [
  { value: 'portrait', label: 'Portrait' },
  { value: 'name', label: 'Name' },
  { value: 'galaxy', label: 'Galaxy' },
  { value: 'lattice', label: 'Lattice' },
  { value: 'none', label: 'None' }
]

const SCENES: Record<Shape, string> = {
  portrait: 'Particles forming the portrait from the home page',
  name: 'Particles forming the name Manav Da',
  galaxy: 'Particles forming a spiral galaxy',
  lattice: 'Particles forming a grid of diamonds',
  none: 'Particles drifting on a flow field'
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

// The part of the stage the chrome leaves clear, in CSS pixels
const clearBox = (canvas: HTMLCanvasElement, shape: Shape, chromeHidden: boolean): Box | null => {
  const { clientWidth, clientHeight, parentElement } = canvas
  // Unmounted canvases still report to the observer once
  if (!parentElement) return null
  const gap = clientWidth < 768 ? 12 : 24
  if (chromeHidden) return { left: gap, top: gap, width: clientWidth - 2 * gap, height: clientHeight - 2 * gap }
  const rail = parentElement!.querySelector<HTMLElement>('.demo-rail')
  const ledger = parentElement!.querySelector<HTMLElement>('.demo-ledger')
  const sheet = rail?.classList.contains('demo-sheet')
  // A raised sheet leaves nothing to compose in
  if (sheet && rail?.dataset.stop === 'full') return null
  // A collapsed rail is a tab in the corner and needs no column of its own
  const right = rail && !sheet && rail.offsetHeight > 60 ? rail.offsetLeft : clientWidth
  // The portrait and the galaxy fade before they reach the corner the ledger sits in
  const round = shape === 'portrait' || shape === 'galaxy'
  let bottom = clientHeight
  if (ledger && (sheet || !round)) bottom = ledger.offsetTop
  if (rail && sheet) bottom = Math.min(bottom, rail.offsetTop)
  return { left: gap, top: BAR, width: right - 2 * gap, height: bottom - BAR - (sheet ? 8 : 16) }
}

const token = (element: Element, name: string): Rgb => {
  const hex = getComputedStyle(element).getPropertyValue(name).trim().replace('#', '')
  return [0, 2, 4].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as Rgb
}

// The galaxy is a disc seen at an angle, leaning to suit the frame
const SQUASH = 0.62
const leanFor = (upright: boolean) => (upright ? 1.1 : 0.38)

// Half the width and height a shape takes up before it is fitted
const extents = (shape: Shape, source: Source, upright: boolean): [number, number] => {
  if (shape !== 'galaxy') return [source.halfWidth, source.halfHeight]
  const [c, s] = [Math.cos(leanFor(upright)), Math.sin(leanFor(upright))]
  return [Math.hypot(c, s * SQUASH), Math.hypot(s, c * SQUASH)]
}

// Homes into the frame: fitted, and for the galaxy turned within its tilted disc
const matrixFor = (shape: Shape, fit: number, turn: number, upright: boolean): [number, number, number, number] => {
  if (shape !== 'galaxy') return [fit, 0, 0, fit]
  const [c, s] = [Math.cos(turn), Math.sin(turn)]
  const [cl, sl] = [Math.cos(leanFor(upright)), Math.sin(leanFor(upright))]
  const place = (x: number, y: number): [number, number] => [
    fit * (cl * x - sl * SQUASH * y),
    fit * (sl * x + cl * SQUASH * y)
  ]
  return [...place(c, s), ...place(-s, c)]
}

export function Particles() {
  const { paused, reducedMotion, chromeHidden } = useDemoShell()
  const phone = useIsPhone()
  const [settings, setSettings] = useState(DEFAULTS)
  const [chosenTier, setChosenTier] = useState<number | null>(null)
  const [halved, setHalved] = useState(false)
  // The shape whose picture did not load
  const [failed, setFailed] = useState<Shape | null>(null)
  // Bumped to load a failed picture again
  const [attempt, setAttempt] = useState(0)
  const [unsupported, setUnsupported] = useState(false)
  // Bumped when the graphics context comes back, to build everything again
  const [generation, setGeneration] = useState(0)
  const { shape, flow, spring, drag, pointer, reach, size, palette } = settings
  const set = (change: Partial<Settings>) => setSettings(current => ({ ...current, ...change }))

  const tier = chosenTier ?? (phone ? PHONE_TIER : DESKTOP_TIER)
  const count = halved ? TIERS[tier] / 2 : TIERS[tier]

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const ringRef = useRef<HTMLDivElement | null>(null)
  const glRef = useRef<WebGL2RenderingContext | null>(null)
  const simRef = useRef<Simulation | null>(null)
  // The picture the current homes were sampled from, and how long they have been set
  const sourceRef = useRef<{ source: Source; homes: Float32Array; since: number } | null>(null)
  const colorsRef = useRef<Pick<Look, 'bone' | 'teal' | 'amber' | 'pink'> | null>(null)
  const boxRef = useRef<Box | null>(null)
  // What the camera eases between: where the frame sits, and how bright a point is
  const viewRef = useRef<(View & { alpha: number }) | null>(null)
  const turnRef = useRef(0)
  // Set to put the points straight on their homes, on a stage that is not running
  const cutRef = useRef(false)
  // Seconds nothing has stirred the points
  const stillRef = useRef(0)
  const sizeRef = useRef([0, 0])
  // The homes matrix the points were last put on, while they have not moved since
  const restRef = useRef<string | null>(null)
  const readyRef = useRef(false)
  const scatterRef = useRef(false)
  // The keyboard's stand-in for a pointer, in CSS pixels
  const virtual = useRef({ id: -1, x: 0, y: 0, down: false, on: false })
  // Each pointer's last place and how hard it acts
  const grips = useRef(new Map<number, { x: number; y: number; idle: number; force: number }>())
  const uniforms = useRef({ pointers: new Float32Array(MAX_POINTERS * 4), force: new Float32Array(MAX_POINTERS) })
  const params = useRef({ ...settings, paused })
  useEffect(() => {
    params.current = { ...settings, paused }
    stillRef.current = 0
  }, [settings, paused])

  const stage = useStage({
    onFrame: ({ time, dt, width, height, cssWidth, cssHeight, ratio }) => {
      const sim = simRef.current
      const gl = glRef.current
      const colors = colorsRef.current
      const box = boxRef.current
      if (!sim?.count() || !gl || !colors || !box || !width) return
      const p = params.current
      const held = sourceRef.current
      // Under reduced motion the first frame waits for the finished shape
      if (reducedMotion && !held) return
      if (cutRef.current && held) held.since = SETTLED
      const aspect = cssWidth / cssHeight

      // The frame's scale is the same for every shape, so only the homes move
      const scale = Math.min(box.height, box.width * 1.25) / cssHeight
      const upright = aspect < 1
      const [halfWidth, halfHeight] = held ? extents(p.shape, held.source, upright) : [1, 1]
      const fit = (0.96 * Math.min(box.width / halfWidth, box.height / halfHeight)) / cssHeight / scale
      const area = p.shape === 'none' || !held || held.since < 0 ? cssWidth * cssHeight : held.source.area * ((fit * scale * cssHeight) / 2) ** 2
      const target = {
        x: (box.left + box.width / 2 - cssWidth / 2) / (cssHeight / 2),
        y: (cssHeight / 2 - box.top - box.height / 2) / (cssHeight / 2),
        scale,
        // Dims as points crowd, so the picture keeps its exposure at any count, size or screen
        alpha: 2.2 * (area / (sim.count() * p.size * p.size)) ** 0.8
      }
      const view = (viewRef.current ??= target)
      const ease = (rate: number) => (dt > 0 ? 1 - Math.exp(-rate * dt) : 1)
      for (const key of ['x', 'y', 'scale'] as const) view[key] += (target[key] - view[key]) * ease(6)
      view.alpha += (target.alpha - view.alpha) * ease(2)

      turnRef.current += dt * p.flow * 0.12
      const shapeMatrix = matrixFor(p.shape, fit, turnRef.current, upright)

      const { pointers, force } = uniforms.current
      const step = (seconds: number, pointerCount: number) =>
        sim.step({
          dt: seconds,
          time,
          spring: p.shape === 'none' || !held || held.since < 0 ? 0 : p.spring,
          flow: p.flow,
          drag: p.drag,
          since: held?.since ?? 0,
          shape: shapeMatrix,
          view,
          aspect,
          reach: (p.reach * 2) / view.scale,
          pointerCount,
          pointers,
          force,
          scatter: scatterRef.current ? SCATTER : 0,
          scatterCenter: pointerCount ? [pointers[0], pointers[1]] : [0, 0]
        })

      // With no flow and nothing touching them, the points come to rest and the frame stops changing
      const stirred = p.flow > 0 || scatterRef.current || stage.pointers.current.length > 0 || virtual.current.on
      // A resize clears the canvas, so it needs a frame drawn
      const resized = width !== sizeRef.current[0] || height !== sizeRef.current[1]
      sizeRef.current = [width, height]
      if (stirred || resized || !held || p.shape === 'none') stillRef.current = 0
      else if (dt > 0) stillRef.current += dt
      const c = p.drag * 2
      const settle = c / 2 - Math.sqrt(Math.max(0, (c * c) / 4 - 4 * p.spring))
      if (dt > 0 && stillRef.current * settle > 8 && held && held.since > SETTLED) return

      gl.viewport(0, 0, width, height)
      if (dt > 0) {
        if (held) held.since += dt
        const toFrame = (x: number, y: number): [number, number] => [
          ((x - cssWidth / 2) / (cssHeight / 2) - view.x) / view.scale,
          ((cssHeight / 2 - y) / (cssHeight / 2) - view.y) / view.scale
        ]
        const active = virtual.current.on ? [...stage.pointers.current, virtual.current] : stage.pointers.current
        const pointerCount = Math.min(active.length, MAX_POINTERS)
        for (let i = 0; i < pointerCount; i++) {
          const { id, x, y, down } = active[i]
          const grip = grips.current.get(id) ?? { x, y, idle: 0, force: 0 }
          grips.current.set(id, grip)
          grip.idle = grip.x === x && grip.y === y ? grip.idle + dt : 0
          const want = down ? PRESSED : grip.idle < REST ? 1 : 0
          grip.force += (want - grip.force) * (1 - Math.exp(-dt * (want > grip.force ? 20 : 4)))
          pointers.set(toFrame(x, y), i * 4)
          pointers.set(toFrame(grip.x, grip.y), i * 4 + 2)
          force[i] = grip.force * (p.pointer === 'push' ? 1 : p.pointer === 'pull' ? -1 : 0)
          grip.x = x
          grip.y = y
        }
        for (const id of grips.current.keys()) if (!active.some(item => item.id === id)) grips.current.delete(id)

        step(dt, pointerCount)
        scatterRef.current = false
        restRef.current = null
      } else if (cutRef.current && p.shape === 'none') {
        // Nowhere to put the points: carry them along the flow for three seconds
        for (let n = 0; n < 90; n++) step(1 / 30, 0)
        restRef.current = null
      } else if (held && p.shape !== 'none' && (cutRef.current || (restRef.current && restRef.current !== String(shapeMatrix)))) {
        sim.cut(held.homes, shapeMatrix)
        restRef.current = String(shapeMatrix)
      }
      cutRef.current = false
      sim.render({
        view,
        aspect,
        // Too few to fill the picture at full brightness: draw them larger
        size: p.size * ratio * Math.min(1.7, Math.sqrt(Math.max(1, view.alpha))),
        alpha: Math.min(1, view.alpha),
        since: held?.since ?? 0,
        palette: p.palette,
        ...colors
      })

      if (!readyRef.current) {
        readyRef.current = true
        stage.ready()
      }
    },
    onContextRestored: () => setGeneration(current => current + 1)
  })

  // The context and the simulation. Rebuilt when the context is restored.
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let gl: WebGL2RenderingContext | null = null
    let sim: Simulation | null = null
    try {
      gl = canvas.getContext('webgl2', { alpha: false, antialias: false })
      if (!gl) throw new Error('no webgl2')
      sim = createSimulation(gl)
    } catch {
      const timer = setTimeout(() => setUnsupported(true))
      return () => clearTimeout(timer)
    }
    glRef.current = gl
    simRef.current = sim
    colorsRef.current = {
      bone: token(canvas, '--demo-bone'),
      teal: token(canvas, '--signal-compiled'),
      amber: token(canvas, '--signal-interpreted'),
      pink: token(canvas, '--signal-change')
    }
    return () => {
      sim.dispose()
      simRef.current = null
    }
  }, [generation])

  // Keeps the shape clear of the chrome as the rail, the sheet and the ledger change
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const measure = () => {
      const box = clearBox(canvas, shape, chromeHidden)
      if (!box || box.width < 80 || box.height < 160) return
      boxRef.current = box
      if (paused) stage.redraw()
    }
    measure()
    const observer = new ResizeObserver(measure)
    const around = canvas.parentElement!.querySelectorAll('.demo-rail, .demo-ledger')
    ;[canvas, ...around].forEach(element => observer.observe(element))
    return () => observer.disconnect()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape, chromeHidden, phone, paused])

  // Homes for the shape and count. Positions are left alone, so the springs
  // turn the change into a morph; a paused stage cuts to it instead. With no
  // shape the last homes stay, for their colours.
  const tall = stage.size.cssWidth < stage.size.cssHeight
  const [drawn, setDrawn] = useState<Drawn>('portrait')
  if (shape !== 'none' && shape !== drawn) setDrawn(shape)
  useEffect(() => {
    const canvas = canvasRef.current
    const sim = simRef.current
    if (!canvas || !sim) return
    let cancelled = false
    const apply = (source: Source) => {
      const changed = sourceRef.current?.source !== source
      const homes = sampleHomes(source, count)
      sim.setCount(count)
      sim.setHomes(homes)
      const first = !sourceRef.current
      const since = first ? -ENTRANCE : changed ? 0 : sourceRef.current!.since
      sourceRef.current = { source, homes, since }
    }
    if (!sourceRef.current) sim.setCount(count)
    loadSource(drawn, tall, getComputedStyle(canvas).getPropertyValue('--font-demo-title')).then(
      source => {
        if (cancelled) return
        setFailed(null)
        apply(source)
        if (params.current.paused) {
          cutRef.current = true
          stage.redraw()
        }
      },
      () => !cancelled && setFailed(drawn)
    )
    return () => {
      cancelled = true
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [drawn, tall, count, generation, attempt])

  // A paused stage still answers a change of shape
  useEffect(() => {
    if (!params.current.paused || !readyRef.current) return
    cutRef.current = true
    stage.redraw()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shape])

  // Past 22 ms a frame at half resolution, there is nothing left to give up but points
  if (!halved && stage.scale === 0.5 && stage.frameMs > STEP_DOWN_MS) setHalved(true)

  const scatter = () => {
    if (paused) return
    scatterRef.current = true
  }
  const reset = () => {
    setSettings(DEFAULTS)
    setChosenTier(null)
    setHalved(false)
  }
  useShortcut('s', 'Scatter the points', scatter)
  useShortcut('n', 'Next shape', () => {
    const next = SHAPES.findIndex(item => item.value === shape) + 1
    set({ shape: SHAPES[next % SHAPES.length].value })
  })
  useShortcut('r', 'Reset', reset)

  // A ring the size of Reach, where the keyboard's pointer is or while Reach changes
  const ringTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const showRing = (x: number, y: number, radius = reach) => {
    const ring = ringRef.current
    if (!ring) return
    const across = radius * 2 * stage.sizeRef.current.cssHeight
    ring.style.width = ring.style.height = `${across}px`
    ring.style.transform = `translate(${x - across / 2}px, ${y - across / 2}px)`
    ring.dataset.on = 'true'
    clearTimeout(ringTimer.current)
    ringTimer.current = setTimeout(() => (ring.dataset.on = 'false'), REST * 1000)
  }
  useEffect(() => () => clearTimeout(ringTimer.current), [])

  const moveVirtual = (event: KeyboardEvent<HTMLCanvasElement>) => {
    const { cssWidth, cssHeight } = stage.sizeRef.current
    const arrows: Record<string, [number, number]> = {
      ArrowLeft: [-1, 0],
      ArrowRight: [1, 0],
      ArrowUp: [0, -1],
      ArrowDown: [0, 1]
    }
    const step = cssHeight * (event.shiftKey ? 0.1 : 0.04)
    const move = arrows[event.key]
    if (move) {
      event.preventDefault()
      const v = virtual.current
      if (!v.on) {
        const box = boxRef.current
        Object.assign(v, box && { x: box.left + box.width / 2, y: box.top + box.height / 2 }, { on: true })
      }
      v.x = Math.min(cssWidth, Math.max(0, v.x + move[0] * step))
      v.y = Math.min(cssHeight, Math.max(0, v.y + move[1] * step))
      showRing(v.x, v.y)
    } else if (event.key === 'Enter') {
      event.preventDefault()
      scatter()
    }
  }
  const dropVirtual = () => {
    virtual.current.on = false
  }

  if (unsupported) {
    return (
      <Stage pausable={false}>
        <Poster>This demo needs WebGL 2, which this browser or device does not provide.</Poster>
      </Stage>
    )
  }

  const { width, height, ratio } = stage.size
  const live = count.toLocaleString()

  return (
    <>
      <Stage>
        <canvas
          ref={node => {
            canvasRef.current = node
            stage.ref(node)
          }}
          className="demo-canvas particles-canvas"
          tabIndex={0}
          aria-label={`${SCENES[shape]}. Arrow keys move a pointer through them, Enter scatters them.`}
          onKeyDown={moveVirtual}
          onBlur={dropVirtual}
          onPointerDown={dropVirtual}
        />
        <div ref={ringRef} className="particles-ring" aria-hidden="true" />
        {stage.contextLost && (
          <div className="particles-lost" role="alert">
            <p>The graphics context was lost</p>
            <Button
              variant="primary"
              onClick={() => {
                // The browser may refuse to hand the context back; a reload always gets one
                setTimeout(() => glRef.current?.isContextLost() && window.location.reload(), 500)
                glRef.current?.getExtension('WEBGL_lose_context')?.restoreContext()
              }}>
              Restart
            </Button>
          </div>
        )}
        <Rail>
          <div className="particles-shape">
            <Select label="Shape" value={shape} options={SHAPES} onChange={value => set({ shape: value })} />
            <Button variant="primary" onClick={scatter} disabled={paused}>
              Scatter
            </Button>
            {failed === shape && (
              <p role="alert">
                The portrait did not load. Check the connection, then{' '}
                <button type="button" className="demo-text-button" onClick={() => setAttempt(current => current + 1)}>
                  try again
                </button>
              </p>
            )}
          </div>
          <Slider
            label="Count"
            value={tier}
            min={0}
            max={TIERS.length - 1}
            defaultValue={phone ? PHONE_TIER : DESKTOP_TIER}
            format={value => `${TIERS[value].toLocaleString()}${value === 3 ? ', needs a strong GPU' : ''}`}
            onChange={value => {
              setChosenTier(value)
              setHalved(false)
            }}
          />
          <Slider
            label="Flow"
            value={flow}
            min={0}
            max={2}
            step={0.01}
            defaultValue={DEFAULTS.flow}
            onChange={value => set({ flow: value })}
          />
          <Slider
            label="Spring"
            value={spring}
            min={0}
            max={4}
            step={0.01}
            defaultValue={DEFAULTS.spring}
            disabled={shape === 'none'}
            onChange={value => set({ spring: value })}
          />
          <Slider
            label="Drag"
            value={drag}
            min={0}
            max={5}
            step={0.01}
            defaultValue={DEFAULTS.drag}
            onChange={value => set({ drag: value })}
          />
          <Segmented
            label="Pointer"
            value={pointer}
            onChange={value => set({ pointer: value })}
            options={[
              { value: 'push', label: 'Push' },
              { value: 'pull', label: 'Pull' },
              { value: 'off', label: 'Off' }
            ]}
          />
          <Slider
            label="Reach"
            value={reach}
            min={0.05}
            max={0.5}
            step={0.01}
            defaultValue={DEFAULTS.reach}
            disabled={pointer === 'off'}
            onChange={value => {
              set({ reach: value })
              const box = boxRef.current
              if (box) showRing(box.left + box.width / 2, box.top + box.height / 2, value)
            }}
          />
          <Slider
            label="Point size"
            value={size}
            min={0.5}
            max={4}
            step={0.1}
            defaultValue={DEFAULTS.size}
            onChange={value => set({ size: value })}
          />
          <Segmented
            label="Palette"
            value={palette}
            onChange={value => set({ palette: value })}
            options={[
              { value: 'bone', label: 'Bone' },
              { value: 'velocity', label: 'Velocity' },
              { value: 'spectrum', label: 'Spectrum' }
            ]}
          />
          <Actions>
            <Button onClick={reset}>Reset</Button>
          </Actions>
        </Rail>
        <Ledger
          rows={[
            halved
              ? { key: 'Particles', value: `${live}, halved to keep up`, signal: 'change' }
              : { key: 'Particles', value: live },
            { key: 'Frame', value: stage.frameMs ? `${stage.frameMs.toFixed(1)} ms` : 'measuring' },
            { key: 'Engine', value: 'GPU, transform feedback', signal: 'compiled' },
            { key: 'Resolution', value: `${width} x ${height} at ${Number(ratio.toFixed(2))}x` }
          ]}
        />
      </Stage>
      <Notes slug="particles">
        <NotesSection title="What you are looking at">
          <p>
            {live} points, each with a position and a velocity stored on your graphics card, and each pulled toward a
            home in the portrait from the home page. Move your pointer through them to push them aside, or press and
            hold to push harder. Pull turns the pointer into a whirlpool. Every finger counts, up to five.
          </p>
          <p>
            Change the shape and the points travel to new homes, carrying their tone with them. Change the count and
            each point splits or merges where it stands. From the keyboard, focus the canvas and use the arrow keys to
            move a pointer, Enter or S to scatter, N for the next shape and R to reset.
          </p>
        </NotesSection>
        <NotesSection title="How it works">
          <p>
            Four forces act on every point. A spring pulls it home. A flow field carries it along the curl of simplex
            noise whose gradients turn over time, so the field has no sources or sinks and points never clump. Your
            pointer pushes points away along the path it moved, or draws them into orbit. Drag slows whatever moves.
          </p>
          <p>
            The update is a vertex shader whose output is written straight back to a buffer by transform feedback, so
            JavaScript never sees a position. Two buffers swap each frame. A third shader splits or thins those
            buffers when the count changes, and the points are drawn with a blend that lets crowded areas approach
            white without clipping.
          </p>
          <p>
            Each shape starts as a picture: public/profile.png decoded off the main thread at 800 pixels square and
            lit from the upper left, the name set in Inter 800 small caps, and a galaxy and a lattice drawn from
            formulas. The light pixels are read along a Hilbert curve and the homes laid evenly along their running
            total, so brighter areas get more points and neighbours in one shape stay neighbours in the next.
          </p>
        </NotesSection>
        <NotesSource
          files={[
            'src/components/demo/particles/Particles.tsx',
            'src/components/demo/particles/simulation.ts',
            'src/components/demo/particles/shapes.ts',
            'src/shaders/particles-update.glsl',
            'src/shaders/particles-draw.glsl',
            'src/shaders/particles-resample.glsl'
          ]}
        />
      </Notes>
    </>
  )
}
