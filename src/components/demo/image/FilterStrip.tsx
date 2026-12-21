'use client'

import { KeyboardEvent, useEffect, useRef } from 'react'
import type { FilterId } from '@/lib/image-filters'

export const FILTERS: { id: FilterId; label: string }[] = [
  { id: 'blur', label: 'Blur' },
  { id: 'sharpen', label: 'Sharpen' },
  { id: 'edges', label: 'Edges' },
  { id: 'emboss', label: 'Emboss' },
  { id: 'greyscale', label: 'Greyscale' },
  { id: 'sepia', label: 'Sepia' },
  { id: 'invert', label: 'Invert' },
  { id: 'brightness', label: 'Brightness' },
  { id: 'contrast', label: 'Contrast' },
  { id: 'custom', label: 'Custom kernel' }
]

interface FilterStripProps {
  value: FilterId
  onChange: (id: FilterId) => void
}

/**
 * The row of filters under the picture: one choice, so one tab stop, with the
 * arrow keys moving along it. Where it is wider than the screen it scrolls,
 * fades at the side that has more, and keeps the chosen filter in view.
 */
export function FilterStrip({ value, onChange }: FilterStripProps) {
  const scroller = useRef<HTMLDivElement>(null)

  const mark = () => {
    const el = scroller.current
    if (!el) return
    el.dataset.before = String(el.scrollLeft > 2)
    el.dataset.after = String(el.scrollLeft < el.scrollWidth - el.clientWidth - 2)
  }

  useEffect(() => {
    const observer = new ResizeObserver(mark)
    observer.observe(scroller.current!)
    return () => observer.disconnect()
  }, [])

  useEffect(() => {
    const el = scroller.current!
    const chosen = el.querySelector<HTMLElement>('[aria-checked="true"]')
    if (chosen) el.scrollTo({ left: chosen.offsetLeft - (el.clientWidth - chosen.offsetWidth) / 2, behavior: 'smooth' })
  }, [value])

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const index = FILTERS.findIndex(f => f.id === value)
    const last = FILTERS.length - 1
    const keys: Record<string, number> = {
      ArrowRight: index === last ? 0 : index + 1,
      ArrowLeft: index === 0 ? last : index - 1,
      Home: 0,
      End: last
    }
    const next = keys[event.key]
    if (next === undefined) return
    event.preventDefault()
    onChange(FILTERS[next].id)
    event.currentTarget.querySelectorAll('button')[next].focus({ preventScroll: true })
  }

  return (
    <div className="image-strip demo-chrome">
      <div ref={scroller} className="image-strip-scroll" role="radiogroup" aria-label="Filter" onScroll={mark} onKeyDown={onKeyDown}>
        {FILTERS.map(f => (
          <button key={f.id} type="button" role="radio" aria-checked={f.id === value} tabIndex={f.id === value ? 0 : -1} onClick={() => onChange(f.id)}>
            {f.label}
          </button>
        ))}
      </div>
    </div>
  )
}
