'use client'

import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { StageInput, useStage } from '@/hooks/useStage'
import type { TimelinePositionCalculator } from '@/lib/timeline-position-calculator'
import type { TimelineRole } from './RoleArticle'
import { Helix, marksFor } from './helix'
import type { View } from './view'

const TURN_PER_PIXEL = 0.006
const DRAG_THRESHOLD = 5

interface SceneProps {
  roles: TimelineRole[]
  calc: TimelinePositionCalculator
  view: View
  active: number
  tech: string | null
  lookAround: boolean
  // A drag on the helix starts looking around
  onLookAround: () => void
  // A click on a station or its label
  onRole: (index: number) => void
  onError: (error: unknown) => void
}

/** The helix and its labels. Draws only while something moves. */
export default function Scene({ roles, calc, view, active, tech, lookAround, onLookAround, onRole, onError }: SceneProps) {
  const box = useRef<HTMLDivElement | null>(null)
  const layer = useRef<HTMLDivElement | null>(null)
  const helix = useRef<Helix | null>(null)
  const marks = useMemo(() => marksFor(roles, calc), [roles, calc])
  const [moving, setMoving] = useState(true)
  const [cursor, setCursor] = useState<'grab' | 'grabbing' | 'pointer'>('grab')
  const drag = useRef<{ yaw: number; pitch: number } | null>(null)

  const onInput = (input: StageInput) => {
    if (input.type !== 'down' && input.type !== 'move' && input.type !== 'up') return
    const { pointer, event } = input
    const over = helix.current?.roleAt(pointer.x, pointer.y) ?? -1
    const dx = pointer.x - pointer.startX
    const dy = pointer.y - pointer.startY
    if (input.type === 'move' && pointer.down) {
      if (!drag.current) {
        if (Math.hypot(dx, dy) < DRAG_THRESHOLD) return
        drag.current = { yaw: view.yaw, pitch: view.pitch }
        onLookAround()
        setCursor('grabbing')
      }
      view.set({
        yaw: drag.current.yaw - dx * TURN_PER_PIXEL,
        pitch: Math.max(-0.5, Math.min(1, drag.current.pitch + dy * TURN_PER_PIXEL))
      })
      return
    }
    if (input.type === 'up') {
      // A touch that became a scroll ends with pointercancel, which chooses nothing
      if (!drag.current && over !== -1 && event.type === 'pointerup' && event.button === 0) onRole(over)
      drag.current = null
    }
    setCursor(over === -1 ? 'grab' : 'pointer')
  }

  const { ref, redraw, ready, sizeRef, reducedMotion } = useStage({
    loop: moving,
    touchAction: lookAround ? 'none' : 'pan-y',
    onInput,
    onResize: size => {
      helix.current?.resize(size.cssWidth, size.cssHeight, size.ratio)
      helix.current?.measure()
    },
    onFrame: ({ dt }) => {
      if (!helix.current) return
      const more = helix.current.frame(view, dt, reducedMotion)
      setMoving(more)
      ready()
    }
  })

  useLayoutEffect(() => {
    if (!box.current || !layer.current) return
    let current: Helix
    try {
      current = new Helix(box.current, layer.current, marks, roles, calc, redraw)
    } catch (error) {
      onError(error)
      return
    }
    helix.current = current
    const { cssWidth, cssHeight, ratio } = sizeRef.current
    if (cssWidth) current.resize(cssWidth, cssHeight, ratio)
    return () => {
      helix.current = null
      current.dispose()
    }
  }, [marks, roles, calc, sizeRef, redraw, onError])

  // Anything new to show, or a new place to go, starts the loop. Under reduced motion it is one redraw.
  useLayoutEffect(() => {
    const wake = () => (reducedMotion ? redraw() : setMoving(true))
    helix.current?.show(active, tech, lookAround)
    helix.current?.measure()
    wake()
    return view.subscribe(wake)
  }, [marks, active, tech, lookAround, view, reducedMotion, redraw])

  return (
    <div
      ref={node => {
        box.current = node
        ref(node)
      }}
      className="timeline-canvas"
      aria-hidden="true"
      style={{ cursor }}>
      <div ref={layer} className="timeline-labels">
        {marks.map(({ key, role, name, text }) => (
          <div
            key={key}
            data-active={role === active ? 'true' : undefined}
            data-station={role < 0 ? undefined : 'true'}
            data-match={tech && role >= 0 ? String(roles[role].technologies.includes(tech)) : undefined}>
            {name && <span>{name}</span>}
            {text}
          </div>
        ))}
      </div>
    </div>
  )
}
