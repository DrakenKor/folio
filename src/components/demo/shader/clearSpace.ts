import { RefObject, useEffect, useRef } from 'react'

// A circle on the canvas in CSS pixels, with y pointing up
export interface ClearSpace {
  x: number
  y: number
  radius: number
}

const MARGIN = 16

// The largest circle the panels leave clear, as near the middle as it fits
function measure(canvas: HTMLElement, stage: HTMLElement, chromeHidden: boolean): ClearSpace {
  const [width, height] = [canvas.offsetWidth, canvas.offsetHeight]
  const find = (selector: string) => (chromeHidden ? null : stage.querySelector<HTMLElement>(selector))
  const least = 0.2 * Math.min(width, height)

  const sheet = find('.demo-sheet')
  const panel = sheet ? null : find('.shader-panel[data-open="true"]')
  const rail = sheet ? null : find('.demo-rail[data-collapsed="false"]')
  // Raised all the way the sheet covers everything, so nothing needs to fit
  const bottom = sheet ? Math.max(0.4 * height, Math.min(height, sheet.offsetTop)) : height
  // Offsets rather than rectangles: the panels slide in with a transform
  const left = panel ? panel.offsetLeft + panel.offsetWidth : 0
  const right = rail ? rail.offsetLeft : width

  const room = (right - left) / 2 - MARGIN
  const radius = Math.max(least, Math.min(room, 0.44 * bottom))
  const x = radius > room ? (left + right) / 2 : Math.min(Math.max(width / 2, left + MARGIN + radius), right - MARGIN - radius)
  return { x, y: height - bottom / 2, radius }
}

/**
 * Calls back with the clear space whenever a panel opens, closes or moves, and
 * when the stage changes size.
 */
export function useClearSpace(
  canvas: RefObject<HTMLElement | null>,
  { phone, chromeHidden }: { phone: boolean; chromeHidden: boolean },
  onChange: (space: ClearSpace) => void
) {
  const changed = useRef(onChange)
  useEffect(() => {
    changed.current = onChange
  })
  useEffect(() => {
    const element = canvas.current
    const stage = element?.parentElement
    if (!element || !stage) return
    const observer = new ResizeObserver(() => changed.current(measure(element, stage, chromeHidden)))
    observer.observe(element)
    stage.querySelectorAll('.shader-panel, .demo-rail').forEach(panel => observer.observe(panel))
    return () => observer.disconnect()
  }, [canvas, phone, chromeHidden])
}
