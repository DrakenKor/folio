'use client'

import { memo, useCallback, useEffect, useRef, useState } from 'react'
import { useDemoShell } from '@/components/demo/DemoShell'
import { Ledger, LedgerRow } from '@/components/demo/Ledger'
import { StageInput, useStage } from '@/hooks/useStage'
import { GemField, ShowOptions } from './gemField'
import { Frame, PatternState, Placement, VaultState, WallState, patternScene, vaultScene, wallScene } from './scenes'

export interface PatternView extends PatternState {
  // How the next move is made, for a search played back step by step
  pace: Pick<ShowOptions, 'ms' | 'linear'> | null
  draggable: boolean
}

interface CryptoVisualProps {
  // The chapter in view: the digest, the sealed message or the cipher
  step: number
  wall: WallState | null
  // Counts the edits, so only an edit flashes
  edit: number
  vault: VaultState
  pattern: PatternView
  rows: LedgerRow[]
  // Says what the canvas shows
  label: string
  // The line announced to assistive technology when it changes
  status: string
  // The byte, or the column of the chart, being pointed at
  onHover: (hit: number | null) => void
  // A digest byte, a bit of the block or a column of the chart was pressed
  onPress: (hit: number) => void
  // A column of the chart was dragged from one place to another
  onDrag: (from: number, to: number) => void
}

const TAP_DISTANCE = 8
const FONT_WAIT_MS = 400

/** One canvas for all three chapters, so the diamonds of one become the next. */
export const CryptoVisual = memo(function CryptoVisual({ step, wall, edit, vault, pattern, rows, label, status, onHover, onPress, onDrag }: CryptoVisualProps) {
  const { reducedMotion } = useDemoShell()
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const field = useRef<GemField | null>(null)
  const placement = useRef<Placement | null>(null)
  const shown = useRef({ step: -1, edit: 0, beat: 0 })
  const raf = useRef(0)
  const press = useRef<{ at: number | null; dragged: boolean } | null>(null)
  // A pressed byte is not picked out until the pointer leaves it, so its whole effect can be seen
  const quiet = useRef<number | null>(null)
  const [fontReady, setFontReady] = useState(false)

  const paint = useCallback((now: number) => {
    raf.current = 0
    const canvas = canvasRef.current
    const context = canvas?.getContext('2d')
    if (!canvas || !context || !field.current) return
    field.current.draw(context, canvas.width, canvas.height, now)
    if (field.current.moving(now)) raf.current = requestAnimationFrame(next => paintRef.current(next))
  }, [])
  const paintRef = useRef(paint)

  const place = (frame: Frame, play: boolean): Placement | null => {
    if (step === 0) return wall && wallScene(frame, wall)
    return step === 1 ? vaultScene(frame, vault, play) : patternScene(frame, pattern)
  }

  const frameOf = (size: { cssWidth: number; cssHeight: number; ratio: number }): Frame => ({
    width: size.cssWidth,
    height: size.cssHeight,
    ratio: size.ratio,
    ledger: window.matchMedia('(min-width: 768px) and (min-height: 480px)').matches
  })

  const onInput = (input: StageInput) => {
    if (input.type !== 'down' && input.type !== 'move' && input.type !== 'up') return
    const { pointer, event } = input
    const hit = placement.current?.hit(pointer.x, pointer.y) ?? null
    const canvas = canvasRef.current
    const start = press.current
    if (input.type === 'down') {
      press.current = { at: hit, dragged: false }
      return
    }
    if (input.type === 'move' && pointer.down) {
      if (!start || start.at === null || hit === null || hit === start.at || step !== 2 || !pattern.draggable) return
      onDrag(start.at, hit)
      start.at = hit
      start.dragged = true
      return
    }
    if (input.type === 'up') {
      press.current = null
      const still = Math.hypot(pointer.x - pointer.startX, pointer.y - pointer.startY) < TAP_DISTANCE
      if (event.type !== 'pointerup' || !start || start.dragged || !still || hit === null) return
      quiet.current = step === 2 ? null : hit
      onPress(hit)
      return
    }
    if (canvas) canvas.style.cursor = hit === null ? '' : step === 2 ? (pattern.draggable ? 'ew-resize' : '') : 'pointer'
    if (pointer.type !== 'mouse' || hit === quiet.current) return
    quiet.current = null
    onHover(hit)
  }
  const stage = useStage({
    loop: false,
    touchAction: 'pan-y',
    onInput,
    onResize: size => {
      const canvas = canvasRef.current
      if (!canvas) return
      field.current ??= new GemField(canvas)
      field.current.setRatio(size.ratio)
      const next = shown.current.step < 0 ? null : place(frameOf(size), false)
      if (!next) return
      placement.current = next
      field.current.show(next.scene, performance.now(), { still: true })
      paint(performance.now())
    }
  })
  const { sizeRef, ready } = stage

  // Labels are drawn, so the typeface has to be here before the first of them
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas) return
    const timer = window.setTimeout(() => setFontReady(true), FONT_WAIT_MS)
    document.fonts.load(`13px ${getComputedStyle(canvas).fontFamily}`).finally(() => setFontReady(true))
    return () => window.clearTimeout(timer)
  }, [])

  useEffect(() => {
    if (!fontReady || !field.current || !sizeRef.current.cssWidth) return
    const last = shown.current
    const play = !reducedMotion && step === 1 && vault.beat !== last.beat
    const next = place(frameOf(sizeRef.current), play)
    if (!next) return
    const now = performance.now()
    const first = last.step < 0
    if (last.step !== step) {
      // The first wall is dealt from its corner; later scenes form from left to right
      next.scene.gems.forEach((gem, index) => {
        if (!gem.fixed) gem.delay = first ? ((index % 16) + (index >> 4)) * 16 : (gem.x / sizeRef.current.cssWidth) * 180
      })
    }
    placement.current = next
    const pace = last.step !== step ? {} : step === 2 ? (pattern.pace ?? { ms: 260 }) : step === 0 ? { ms: 260 } : {}
    field.current.show(next.scene, now, { ...pace, flash: step === 0 && edit !== last.edit && !first, still: reducedMotion })
    if (play && next.pulses) field.current.pulse(next.pulses, now)
    shown.current = { step, edit, beat: vault.beat }
    if (!raf.current) raf.current = requestAnimationFrame(next => paintRef.current(next))
    if (first) ready()
  })

  useEffect(
    () => () => {
      cancelAnimationFrame(raf.current)
      raf.current = 0
    },
    []
  )

  return (
    <div className="crypto-visual">
      <canvas
        ref={node => {
          canvasRef.current = node
          stage.ref(node)
        }}
        className="demo-canvas"
        role="img"
        aria-label={label}
        onPointerLeave={() => onHover(null)}
      />
      <p className="demo-visually-hidden" role="status">
        {status}
      </p>
      <Ledger rows={rows} />
    </div>
  )
})
