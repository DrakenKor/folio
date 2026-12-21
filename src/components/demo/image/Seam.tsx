'use client'

import { CSSProperties, KeyboardEvent, PointerEvent, RefObject, useCallback, useEffect, useRef, useState } from 'react'
import type { Rect } from './pipeline'

interface SeamProps {
  // The picture's rectangle in the canvas's CSS pixels. The seam lives inside it.
  rect: Rect
  // False until the first filtered result is on screen
  active: boolean
  // Names the side right of the seam
  filter: string
  lens: RefObject<HTMLCanvasElement | null>
  reducedMotion: boolean
  // Changing this sends the seam back to the middle
  home: number
  onChange: (x: number, y: number) => void
}

const ENTRANCE_MS = 600
const GLIDE_MS = 180
const STEP = 0.02
// A touch moves the seam only once it is clearly sideways, so a swipe can scroll the page
const SLOP = 5
const LENS_GAP = 34

export function lensSize(rect: Rect) {
  const size = Math.min(200, rect.w * 0.36, rect.h * 0.4)
  return size >= 84 ? size : 0
}

const clamp = (v: number) => Math.min(1, Math.max(0, v))

/**
 * The line between the original (left) and the filtered picture (right). A
 * slider for assistive technology; dragged with mouse, touch or pen anywhere
 * over the picture. While it is held, a lens magnifies what lies under the
 * diamond. It enters from the right edge and settles at the middle, and glides
 * to wherever it is sent, unless motion is reduced.
 */
export function Seam({ rect, active, filter, lens, reducedMotion, home, onChange }: SeamProps) {
  const [{ x, y }, setPoint] = useState({ x: 1, y: 0.5 })
  const [inspecting, setInspecting] = useState(false)
  const handle = useRef<HTMLDivElement>(null)
  const area = useRef<HTMLDivElement>(null)
  const touch = useRef<{ x: number; y: number } | null>(null)
  // Where the seam is, where it is going, and how far behind it still lags
  const at = useRef({ x: 1, y: 0.5 })
  const goal = useRef({ x: 1, y: 0.5 })
  const glide = useRef({ raf: 0, start: 0, ms: 0, dx: 0, dy: 0 })
  const onChangeRef = useRef(onChange)
  useEffect(() => {
    onChangeRef.current = onChange
  })

  const draw = useCallback(() => {
    const g = glide.current
    const t = g.ms ? Math.min(1, (performance.now() - g.start) / g.ms) : 1
    const left = Math.pow(1 - t, 4)
    at.current = { x: clamp(goal.current.x + g.dx * left), y: clamp(goal.current.y + g.dy * left) }
    setPoint(at.current)
    onChangeRef.current(at.current.x, at.current.y)
    return t < 1
  }, [])

  // With a duration the seam eases there. Without one it follows at once, and
  // any glide still running keeps closing the gap.
  const moveTo = useCallback(
    (nextX: number, nextY: number, ms?: number) => {
      const g = glide.current
      goal.current = { x: clamp(nextX), y: clamp(nextY) }
      if (ms !== undefined) {
        Object.assign(g, {
          start: performance.now(),
          ms: reducedMotion ? 0 : ms,
          dx: at.current.x - goal.current.x,
          dy: at.current.y - goal.current.y
        })
      }
      if (g.raf) return
      const tick = () => {
        g.raf = draw() ? requestAnimationFrame(tick) : 0
      }
      tick()
    },
    [draw, reducedMotion]
  )

  useEffect(() => {
    if (!active) return
    const g = glide.current
    moveTo(0.5, 0.5, ENTRANCE_MS)
    return () => {
      cancelAnimationFrame(g.raf)
      g.raf = 0
    }
  }, [active, home, moveTo])

  const follow = (event: PointerEvent, ms?: number) => {
    const box = area.current!.getBoundingClientRect()
    moveTo((event.clientX - box.left) / box.width, Math.max(0.04, Math.min(0.96, (event.clientY - box.top) / box.height)), ms)
  }
  const grab = (event: PointerEvent<HTMLDivElement>) => {
    event.currentTarget.setPointerCapture(event.pointerId)
    // Focused so the arrow keys carry on from here, but without the keyboard's ring
    if (handle.current) {
      handle.current.dataset.pointer = 'true'
      handle.current.focus({ preventScroll: true })
    }
    setInspecting(true)
    follow(event, GLIDE_MS)
  }

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (!active || !event.isPrimary || event.button > 0) return
    const onHandle = handle.current?.contains(event.target as Node)
    if (event.pointerType === 'touch' && !onHandle) touch.current = { x: event.clientX, y: event.clientY }
    else grab(event)
  }
  const onPointerMove = (event: PointerEvent<HTMLDivElement>) => {
    if (inspecting && event.currentTarget.hasPointerCapture(event.pointerId)) return follow(event)
    const start = touch.current
    if (!start) return
    const dx = Math.abs(event.clientX - start.x)
    if (dx < SLOP || dx < Math.abs(event.clientY - start.y)) return
    touch.current = null
    grab(event)
  }
  const onPointerUp = (event: PointerEvent<HTMLDivElement>) => {
    // A tap sends the seam there without opening the lens
    if (touch.current) follow(event, GLIDE_MS)
    release()
  }
  const release = () => {
    touch.current = null
    setInspecting(false)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.shiftKey ? STEP * 5 : STEP
    const to = goal.current
    const next: Record<string, [number, number]> = {
      ArrowLeft: [to.x - step, to.y],
      ArrowRight: [to.x + step, to.y],
      ArrowUp: [to.x, to.y - step],
      ArrowDown: [to.x, to.y + step],
      Home: [0, to.y],
      End: [1, to.y]
    }
    const target = next[event.key]
    if (!target) return
    event.preventDefault()
    delete event.currentTarget.dataset.pointer
    setInspecting(true)
    moveTo(target[0], Math.max(0.04, Math.min(0.96, target[1])), GLIDE_MS)
  }

  const size = lensSize(rect)
  const seamX = x * rect.w
  const handleY = y * rect.h
  // Above the diamond, so a finger never covers it, unless there is no room
  const above = rect.y + handleY - LENS_GAP - size > 8
  const lensTop = above ? handleY - LENS_GAP - size : handleY + LENS_GAP
  const nearEdge = Math.min(seamX, rect.w - seamX)
  const percent = Math.round(x * 100)
  // A label leaves with the last of its side
  const fade = (side: number, text: string) => Math.min(1, side / Math.min(text.length * 8, rect.w / 4))
  return (
    <div
      ref={area}
      className="image-seam-area"
      data-active={active}
      style={{ left: rect.x, top: rect.y, width: rect.w, height: rect.h }}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={release}>
      {active && (
        <>
          <span className="image-side demo-chrome" aria-hidden="true" data-side="left" style={{ right: rect.w - seamX, opacity: fade(seamX, 'Original') }}>
            Original
          </span>
          <span className="image-side demo-chrome" aria-hidden="true" data-side="right" style={{ left: seamX, opacity: fade(rect.w - seamX, filter) }}>
            {filter}
          </span>
        </>
      )}
      <div
        className="image-lens"
        aria-hidden="true"
        data-open={active && inspecting && size > 0}
        style={{ left: seamX, top: lensTop, width: size, height: size, '--near': Math.min(1, (3 * nearEdge) / (size || 1)) } as CSSProperties}>
        <canvas ref={lens} width={400} height={400} />
        <span>3x</span>
      </div>
      {active && (
        <div className="image-seam" style={{ left: seamX }}>
          <div
            ref={handle}
            className="image-seam-handle"
            style={{ top: handleY }}
            role="slider"
            tabIndex={0}
            aria-label="Seam between the original and the filtered picture"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={`${percent}% original, ${100 - percent}% ${filter.toLowerCase()}`}
            onKeyDown={onKeyDown}
            onBlur={event => {
              delete event.currentTarget.dataset.pointer
              setInspecting(false)
            }}>
            <span aria-hidden="true" />
          </div>
        </div>
      )}
    </div>
  )
}
