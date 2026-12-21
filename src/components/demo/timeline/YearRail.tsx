import { KeyboardEvent, PointerEvent, RefObject, useRef, useState } from 'react'
import { TimelinePositionCalculator } from '@/lib/timeline-position-calculator'
import type { TimelineRole } from './RoleArticle'

interface YearRailProps {
  roles: TimelineRole[]
  calc: TimelinePositionCalculator
  active: number
  // One entry per role while a technology is chosen, otherwise null
  matches: boolean[] | null
  // A position in time from 0 to 1. A drag follows the pointer, a click or a key travels there.
  onSeek: (t: number, travel: boolean) => void
  // The elapsed part of the line, which the page scales as it scrolls
  fillRef: RefObject<HTMLSpanElement | null>
}

/**
 * A vertical scrubber from the first year to today with a diamond per role.
 * Click or drag to jump; the arrow keys step between roles.
 */
export function YearRail({ roles, calc, active, matches, onSeek, fillRef }: YearRailProps) {
  const track = useRef<HTMLDivElement | null>(null)
  // The role under the pointer, which shows its name
  const [hovered, setHovered] = useState(-1)
  const role = roles[active]
  const stops = roles.map(item => calc.paramAtDate(item.start))

  const read = (event: PointerEvent) => {
    const box = track.current!.getBoundingClientRect()
    const t = Math.max(0, Math.min(1, (event.clientY - box.top) / box.height))
    // Land on the nearest diamond within 12 px, so a click chooses that role
    const gaps = stops.map(stop => Math.abs(stop - t) * box.height)
    const nearest = gaps.indexOf(Math.min(...gaps))
    return gaps[nearest] < 12 ? { t: stops[nearest], near: nearest } : { t, near: -1 }
  }

  const onKeyDown = (event: KeyboardEvent) => {
    const next = { ArrowDown: active + 1, ArrowRight: active + 1, ArrowUp: active - 1, ArrowLeft: active - 1, Home: 0, End: roles.length - 1 }[event.key]
    if (next === undefined) return
    event.preventDefault()
    onSeek(stops[Math.max(0, Math.min(roles.length - 1, next))], true)
  }

  return (
    <div className="timeline-rail-lane">
      <div
        className="timeline-rail demo-chrome"
        role="slider"
        tabIndex={0}
        aria-label="Year"
        aria-orientation="vertical"
        aria-valuemin={0}
        aria-valuemax={roles.length - 1}
        aria-valuenow={active}
        aria-valuetext={`${role.company}, ${role.start.getUTCFullYear()}`}
        onKeyDown={onKeyDown}
        onPointerDown={event => {
          event.currentTarget.setPointerCapture(event.pointerId)
          onSeek(read(event).t, true)
        }}
        onPointerMove={event => {
          const { t, near } = read(event)
          setHovered(near)
          if (event.buttons) onSeek(t, false)
        }}
        onPointerLeave={() => setHovered(-1)}>
        <span className="timeline-rail-year" data-end="start">
          {calc.start.getUTCFullYear()}
        </span>
        <div ref={track} className="timeline-rail-track">
          <span ref={fillRef} className="timeline-rail-fill" />
          {roles.map((item, index) => (
            <span
              key={item.id}
              className="timeline-rail-stop"
              data-active={index === active ? 'true' : 'false'}
              data-match={matches ? String(matches[index]) : undefined}
              data-named={index === hovered ? 'true' : undefined}
              style={{ top: `${stops[index] * 100}%` }}>
              <span className="timeline-rail-diamond" />
              <span className="timeline-rail-name">{item.company}</span>
            </span>
          ))}
        </div>
        <span className="timeline-rail-year" data-end="end">
          {calc.end.getUTCFullYear()}
        </span>
      </div>
    </div>
  )
}
