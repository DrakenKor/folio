'use client'

import { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import { Poster, Stage, useDemoShell, useShortcut } from '@/components/demo/DemoShell'
import { Rail, useIsPhone } from '@/components/demo/Rail'
import { Actions, Button, Segmented, Select, Slider, Toggle } from '@/components/demo/controls'
import { useStage } from '@/hooks/useStage'
import { sourceUrl } from '@/lib/demos'
import {
  SHARE_LIMIT,
  ShaderControl,
  ShaderError,
  bakeControls,
  decodeShare,
  encodeShare,
  parseControls
} from '@/lib/shader-source'
import { Editor, EditorHandle } from './Editor'
import { FLUID_CONTROL_SOURCE, FluidSim } from './FluidSim'
import { Compiled, Readouts } from './Readouts'
import { ShaderNotes } from './ShaderNotes'
import { ShaderPlayer } from './ShaderPlayer'
import { TimeControl } from './TimeControl'
import { ClearSpace, useClearSpace } from './clearSpace'
import type { GpuTimer } from './gpuTimer'
import { FLUID, PRESETS } from './presets'
import './shader.css'

// Two more places in the list: a source that came in a link, and the visitor's
const LINKED = 'linked'
const OWN = 'own'

const COMPILE_QUIET_MS = 150
const ENTRANCE_MS = 700
// The old picture fades out in this time, and the new one in over the shell's
const FADE_MS = 120
const COPIED_MS = 2000
// The frame a visitor who asked for less motion starts on, in seconds
const STILL_TIME = 2

type Value = number | boolean | number[]
type Values = Record<string, Value>

// A stored value survives an edit to its annotation only if it still fits
const resolve = (control: ShaderControl, stored: Value | undefined): Value => {
  if (control.kind === 'slider') {
    return typeof stored === 'number' ? Math.min(control.max, Math.max(control.min, stored)) : control.default
  }
  if (control.kind === 'toggle') return typeof stored === 'boolean' ? stored : control.default
  return Array.isArray(stored) ? stored : control.default
}

const controlsOf = (source: string, fluid: boolean) =>
  parseControls(fluid ? `${FLUID_CONTROL_SOURCE}\n${source}` : source)

const resolveAll = (controls: ShaderControl[], values: Values): Values =>
  Object.fromEntries(controls.map(control => [control.name, resolve(control, values[control.name])]))

// dyeFade → "Dye fade"
const labelFor = (name: string) => {
  const words = name.replace(/_/g, ' ').replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim().toLowerCase()
  return words.charAt(0).toUpperCase() + words.slice(1)
}

// About a hundred steps across the range, on a power of ten, and fine enough
// to land on the numbers the annotation gives
const stepFor = ({ min, max, default: start }: { min: number; max: number; default: number }) => {
  const places = [min, max, start].map(value => String(value).split('.')[1]?.length ?? 0)
  const exponent = Math.min(Math.round(Math.log10((max - min) / 100)), -Math.max(...places))
  return Number(`1e${Math.max(-4, exponent)}`)
}

const toHex = (rgb: number[]) =>
  `#${rgb.map(channel => Math.round(Math.min(1, Math.max(0, channel)) * 255).toString(16).padStart(2, '0')).join('')}`

const fromHex = (hex: string) => [1, 3, 5].map(at => parseInt(hex.slice(at, at + 2), 16) / 255)

const kilobytes = (length: number) => `${(length / 1024).toFixed(1)} KB`

const linkIn = (hash: string) => /^#s=(.+)/.exec(hash)?.[1]

const wait = (ms: number) => new Promise(done => setTimeout(done, ms))

export function ShaderPlayground() {
  const { isReady, paused, setPaused, setBoot, reducedMotion, chromeHidden } = useDemoShell()
  const phone = useIsPhone()
  const panelId = useId()
  const hintId = useId()

  // null until the context has been asked for
  const [support, setSupport] = useState<{ webgl2: boolean; fluid: boolean } | null>(null)
  const [choice, setChoice] = useState(PRESETS[0].id)
  const [source, setSource] = useState(PRESETS[0].source)
  const [linked, setLinked] = useState<string | null>(null)
  // The last edited source, and where it was edited from
  const [own, setOwn] = useState<{ source: string; from: string } | null>(null)
  // The last source that compiled: the one on the canvas
  const [playing, setPlaying] = useState({ source: PRESETS[0].source, fluid: false })
  const [compiled, setCompiled] = useState<Compiled>(null)
  const [errors, setErrors] = useState<ShaderError[]>([])
  const [values, setValues] = useState<Values>({})
  const [speed, setSpeed] = useState(1)
  const [timeSet, setTimeSet] = useState(0)
  const [switching, setSwitching] = useState(false)
  const [editorOpen, setEditorOpen] = useState(true)
  const [entered, setEntered] = useState(false)
  // Beside the list: something happened that the visitor did not ask for
  const [notice, setNotice] = useState('')
  // Beside Copy link
  const [note, setNote] = useState('')
  const [copied, setCopied] = useState(false)

  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const playerRef = useRef<ShaderPlayer | null>(null)
  const timerRef = useRef<GpuTimer | null>(null)
  const secondsRef = useRef(0)
  const editorRef = useRef<EditorHandle | null>(null)
  const shown = useRef(false)
  const turn = useRef(0)
  const restored = useRef(() => {})
  const spaceRef = useRef<ClearSpace | null>(null)
  const quiet = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
  const unmark = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)

  const preset = PRESETS.find(item => item.id === choice)
  const isFluid = choice === FLUID
  const base = choice === OWN ? (own?.from ?? PRESETS[0].id) : choice

  const controls = useMemo(() => controlsOf(playing.source, playing.fluid), [playing])
  const params = useMemo(() => resolveAll(controls, values), [controls, values])
  const valuesRef = useRef(values)

  const stage = useStage({
    onFrame: frame => {
      const player = playerRef.current
      if (!player) return
      const drawn = player.draw(frame)
      secondsRef.current = player.seconds
      if (!drawn || shown.current) return
      shown.current = true
      stage.ready()
    },
    onInput: input => {
      playerRef.current?.input(input, stage.sizeRef.current)
      if (!stage.running) stage.redraw()
    },
    onContextRestored: () => restored.current()
  })
  const { redraw, setScale, running } = stage

  useClearSpace(canvasRef, { phone, chromeHidden }, space => {
    playerRef.current?.centre(space)
    spaceRef.current = space
    if (!running) redraw()
  })

  // A control that moves while paused still changes the picture
  useEffect(() => {
    valuesRef.current = values
    const player = playerRef.current
    if (!player) return
    player.values = params
    player.speed = speed
    player.still = !running
    if (!running) redraw()
  }, [values, params, speed, running, redraw])

  // Compiles a source and reports on it. The last good one runs until it is done.
  const play = useCallback(
    async (player: ShaderPlayer, text: string, fluid: boolean, from?: number): Promise<Compiled> => {
      const fresh = from !== undefined
      const outcome = await player.load({
        source: text,
        fluid,
        from,
        values: () => resolveAll(controlsOf(text, fluid), fresh ? {} : valuesRef.current)
      })
      if (outcome.state === 'overtaken') return null
      setErrors(outcome.state === 'failed' ? outcome.errors : [])
      setCompiled(outcome)
      if (outcome.state === 'ok') {
        setPlaying({ source: text, fluid })
        if (fresh) setValues({})
      }
      redraw()
      return outcome
    },
    [redraw]
  )

  // Puts a shader from the list in the editor and on the canvas, from its start
  const open = useCallback(
    async (id: string, text: string) => {
      const player = playerRef.current
      if (!player) return
      const current = ++turn.current
      const still = player.still
      clearTimeout(quiet.current)
      setChoice(id)
      setSource(text)
      setNotice('')
      setNote('')
      setCopied(false)
      // The last frame stays up while it fades, so the change is not a cut
      const fade = shown.current && !window.matchMedia('(prefers-reduced-motion: reduce)').matches
      player.held = fade
      setSwitching(fade)
      const [result] = await Promise.all([
        play(player, text, id === FLUID, still ? STILL_TIME : 0),
        fade ? wait(FADE_MS) : null
      ])
      if (current !== turn.current) return
      player.held = false
      setSwitching(false)
      setTimeSet(count => count + 1)
      redraw()
      if (id === FLUID && result?.state === 'failed') setSupport({ webgl2: true, fluid: false })
    },
    [play, redraw]
  )

  const choose = (id: string) => {
    const text =
      id === OWN ? own?.source : id === LINKED ? linked : PRESETS.find(item => item.id === id)?.source
    if (text === undefined || text === null) return
    // The address would otherwise go on naming a shader that is not shown
    if (linkIn(window.location.hash)) {
      window.history.replaceState(null, '', window.location.pathname + window.location.search)
    }
    open(id, text)
  }

  useEffect(() => {
    restored.current = () => {
      const player = playerRef.current
      if (!player) return
      player.revive()
      timerRef.current = player.timer
      if (preset) {
        play(player, playing.source, playing.fluid)
        return
      }
      // It may have been that shader that was too much: a loop that never ends
      // would take the context away again
      choose(PRESETS[0].id)
      setNotice(
        `The graphics card gave up on that shader, so this is ${PRESETS[0].name}. The other is still in the list.`
      )
    }
  })

  // The one context, and the first program: a shared link's, if there is one
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    let cancelled = false

    const openLink = async (encoded: string, first: boolean) => {
      const player = playerRef.current
      const text = await decodeShare(encoded).catch(() => null)
      if (cancelled || !player) return
      if (text === null) {
        if (first) await play(player, PRESETS[0].source, false)
        setNotice(`That link could not be read${first ? ', so this is Constellation' : ''}.`)
        return
      }
      const match = PRESETS.find(item => item.id !== FLUID && item.source === text)
      if (!match) setLinked(text)
      if (!first) return open(match?.id ?? LINKED, text)
      setChoice(match?.id ?? LINKED)
      setSource(text)
      const result = await play(player, text, false)
      // A shared shader that does not compile still needs something to run
      if (!cancelled && result?.state === 'failed') {
        await player.load({
          source: PRESETS[0].source,
          fluid: false,
          values: () => resolveAll(controlsOf(PRESETS[0].source, false), {})
        })
        redraw()
      }
    }

    const boot = async () => {
      setBoot('Compiling the shader')
      const gl = canvas.getContext('webgl2', { alpha: false, antialias: false })
      if (!gl) {
        setSupport({ webgl2: false, fluid: false })
        return
      }
      const player = new ShaderPlayer(gl)
      playerRef.current = player
      timerRef.current = player.timer
      if (spaceRef.current) player.centre(spaceRef.current)
      // Read from the browser: the shell's own flag is not settled this early
      player.still = window.matchMedia('(prefers-reduced-motion: reduce)').matches
      player.seconds = player.still ? STILL_TIME : 0
      const encoded = linkIn(window.location.hash)
      if (encoded) await openLink(encoded, true)
      else await play(player, PRESETS[0].source, false)
      if (!cancelled) setSupport({ webgl2: true, fluid: FluidSim.supported(gl) })
    }
    boot()

    const onHash = () => {
      const encoded = linkIn(window.location.hash)
      if (encoded) openLink(encoded, false)
    }
    window.addEventListener('hashchange', onHash)
    return () => {
      cancelled = true
      window.removeEventListener('hashchange', onHash)
      clearTimeout(quiet.current)
      clearTimeout(unmark.current)
      playerRef.current?.dispose()
      playerRef.current = null
    }
  }, [open, play, redraw, setBoot])

  // The entrance: once the canvas is up, the source writes itself in
  useEffect(() => {
    if (!isReady) return
    const timer = setTimeout(() => setEntered(true), ENTRANCE_MS)
    return () => clearTimeout(timer)
  }, [isReady])

  const compile = useCallback(
    (text: string) => {
      clearTimeout(quiet.current)
      if (playerRef.current) play(playerRef.current, text, false)
    },
    [play]
  )

  const edit = (text: string) => {
    const original = base === LINKED ? linked : PRESETS.find(item => item.id === base)?.source
    setSource(text)
    setNotice('')
    setNote('')
    setCopied(false)
    // Edited back to what it was, it is that shader again
    setChoice(text === original ? base : OWN)
    if (text !== original) setOwn({ source: text, from: base })
    clearTimeout(quiet.current)
    quiet.current = setTimeout(() => compile(text), COMPILE_QUIET_MS)
  }

  const available = useMemo(() => PRESETS.filter(item => item.id !== FLUID || support?.fluid), [support?.fluid])

  const reset = () => {
    setSpeed(1)
    setScale(null)
    choose(base)
  }

  const next = () => {
    const at = available.findIndex(item => item.id === base)
    choose(available[(at + 1) % available.length].id)
  }

  const seek = (seconds: number, restart: boolean) => {
    const player = playerRef.current
    if (!player) return
    if (restart) player.restart(seconds)
    else player.seconds = seconds
    secondsRef.current = seconds
    redraw()
  }

  useShortcut('E', 'Hide or show the editor', () => setEditorOpen(shown => !shown))
  useShortcut('N', 'Next shader', next)
  useShortcut('R', 'Reset', reset)

  const copyLink = async () => {
    // The link opens on the picture as it is, so it takes the controls too
    const encoded = await encodeShare(bakeControls(source, values))
    if (encoded.length > SHARE_LIMIT) {
      setNote(
        `Too long to share. A link holds ${kilobytes(SHARE_LIMIT)} of compressed source and this shader needs ${kilobytes(encoded.length)}.`
      )
      return
    }
    window.history.replaceState(null, '', `#s=${encoded}`)
    try {
      await navigator.clipboard.writeText(window.location.href)
      setNote('')
      setCopied(true)
      clearTimeout(unmark.current)
      unmark.current = setTimeout(() => setCopied(false), COPIED_MS)
    } catch {
      setNote('The link is in the address bar. Copy it from there.')
    }
  }

  if (support && !support.webgl2) {
    return (
      <>
        <Stage pausable={false}>
          <Poster
            action={
              <div className="shader-poster-source">
                <Editor value={PRESETS[0].source} label="Source of the Constellation shader" readOnly />
              </div>
            }>
            This browser has no WebGL2, so the shaders cannot run here. This is the source of the first one.
          </Poster>
        </Stage>
        <ShaderNotes presets={available} runnable={false} />
      </>
    )
  }

  const editor = (
    <>
      <Editor
        ref={editorRef}
        value={source}
        label="Shader source"
        describedBy={hintId}
        readOnly={isFluid}
        entering={isReady && !entered}
        errorLines={errors.flatMap(error => (error.line ? [error.line] : [])).join()}
        onChange={edit}
        onCompile={() => compile(source)}
      />
      <div className="shader-status">
        <div aria-live="polite">
          {errors.slice(0, 3).map((error, index) => (
            <p key={index} data-signal="change">
              {error.line ? (
                <button type="button" onClick={() => editorRef.current?.reveal(error.line ?? 1)}>
                  Line {error.line}
                </button>
              ) : (
                'Error'
              )}
              : {error.message}
            </p>
          ))}
          {errors.length > 3 && <p>And {errors.length - 3} more.</p>}
        </div>
        {isFluid ? (
          <p id={hintId}>
            The last of the solver&rsquo;s seven passes, to read but not to change.{' '}
            <a href={sourceUrl('src/components/demo/shader/FluidSim.ts')} target="_blank" rel="noreferrer">
              Read the solver
            </a>
          </p>
        ) : (
          <p id={hintId} className="shader-hint" hidden={errors.length > 0}>
            Compiles as you type. Escape, then Tab, leaves the editor.
          </p>
        )}
      </div>
    </>
  )

  const rail = (
    <>
      <Select
        label="Shader"
        value={choice}
        onChange={choose}
        options={[
          ...available.map(item => ({ value: item.id, label: item.name })),
          ...(linked === null ? [] : [{ value: LINKED, label: 'From a link' }]),
          ...(own === null ? [] : [{ value: OWN, label: 'Yours' }])
        ]}
      />
      <p className="shader-note" role="status">
        {notice}
      </p>
      {controls.map(control => {
        const label = labelFor(control.name)
        const value = params[control.name]
        const set = (next: Value) => {
          setCopied(false)
          setValues(current => ({ ...current, [control.name]: next }))
        }
        if (control.kind === 'slider') {
          return (
            <Slider
              key={control.name}
              label={label}
              value={value as number}
              min={control.min}
              max={control.max}
              step={stepFor(control)}
              defaultValue={control.default}
              onChange={set}
            />
          )
        }
        if (control.kind === 'toggle') {
          return <Toggle key={control.name} label={label} checked={value as boolean} onChange={set} />
        }
        const hex = toHex(value as number[])
        return (
          <label key={control.name} className="shader-color">
            <span>{label}</span>
            <output>{hex}</output>
            <input type="color" value={hex} onChange={event => set(fromHex(event.target.value))} />
          </label>
        )
      })}
      <div className="shader-transport">
        <Slider
          label="Playback"
          value={speed}
          min={0.1}
          max={2}
          step={0.1}
          defaultValue={1}
          format={value => `${Number(value.toFixed(1))}x`}
          onChange={setSpeed}
        />
        <TimeControl
          seconds={secondsRef}
          running={running}
          version={timeSet}
          onScrub={isFluid ? undefined : seconds => seek(seconds, false)}
        />
        <Actions>
          <Button className="shader-pause" onClick={() => setPaused(!paused)}>
            {paused ? 'Play' : 'Pause'}
          </Button>
          <Button
            onClick={() => {
              seek(0, true)
              setTimeSet(count => count + 1)
            }}>
            Restart
          </Button>
        </Actions>
        <Segmented
          label="Resolution"
          value={stage.autoScale ? 'auto' : stage.scale === 1 ? 'full' : 'half'}
          onChange={choice => setScale(choice === 'auto' ? null : choice === 'full' ? 1 : 0.5)}
          options={[
            { value: 'auto', label: 'Auto' },
            { value: 'full', label: 'Full' },
            { value: 'half', label: 'Half' }
          ]}
        />
        <Actions>
          {!isFluid && (
            <Button className="shader-copy" onClick={copyLink}>
              {copied ? 'Link copied' : 'Copy link'}
            </Button>
          )}
          <Button onClick={reset}>Reset</Button>
        </Actions>
        <p className="shader-note" role="status">
          {note}
        </p>
      </div>
    </>
  )

  return (
    <>
      <Stage className="shader-stage">
        <canvas
          ref={node => {
            canvasRef.current = node
            stage.ref(node)
          }}
          className="demo-canvas shader-canvas"
          data-switching={switching ? 'true' : undefined}
          role="img"
          aria-label={
            preset ? `${preset.name}. ${preset.description}` : 'A shader drawn from the source in the editor.'
          }
        />
        {!phone && (
          <aside
            className="shader-panel demo-chrome"
            aria-label="Source"
            data-open={editorOpen ? 'true' : 'false'}
            data-ready={isReady ? 'true' : 'false'}>
            <button
              type="button"
              className="demo-rail-toggle"
              aria-expanded={editorOpen}
              aria-controls={panelId}
              onClick={() => setEditorOpen(open => !open)}>
              <span>Source</span>
              <span className="demo-rail-toggle-state">{editorOpen ? 'Hide' : 'Show'}</span>
            </button>
            <div className="shader-panel-body" id={panelId} hidden={!editorOpen}>
              {editor}
            </div>
          </aside>
        )}
        <Rail
          tabs={
            phone
              ? [
                  { id: 'controls', label: 'Controls', content: rail },
                  { id: 'source', label: 'Source', content: <div className="shader-sheet-source">{editor}</div> }
                ]
              : undefined
          }>
          {rail}
        </Rail>
        <Readouts
          frameMs={stage.frameMs}
          size={stage.size}
          compiled={stage.contextLost ? { state: 'lost' } : compiled}
          running={running}
          timer={timerRef}
        />
      </Stage>
      <ShaderNotes presets={available} runnable />
    </>
  )
}
