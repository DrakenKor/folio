'use client'

import { PointerEvent } from 'react'
import { FourierVisualizer } from '@/lib/math-visualization/FourierVisualizer'

const HEIGHT = 48

/**
 * One bar per frequency, lowest on the left, as tall as the logarithm of its
 * circle's size. Hovering a bar lights its circle on the stage, and hovering a
 * circle lights its bar here.
 */
export function FourierSpectrum({ exhibit }: { exhibit: FourierVisualizer }) {
  const bars = exhibit.getSpectrum()
  if (!bars.length) return null
  const used = bars.filter(bar => bar.used).length
  const lit = bars.findIndex(bar => bar.lit)
  const turns = lit < 0 ? 0 : bars[lit].frequency

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const index = Math.min(bars.length - 1, Math.max(0, Math.floor(((event.clientX - box.left) / box.width) * bars.length)))
    exhibit.setHighlight(bars[index].used ? bars[index].frequency : null)
  }

  // Each kind of bar is one path, so the whole strip is three elements
  const columns = (wanted: (bar: (typeof bars)[number]) => boolean) =>
    bars.map((bar, i) => (wanted(bar) && bar.height > 0 ? `M${i} ${HEIGHT}v${(-bar.height * HEIGHT).toFixed(1)}h1v${(bar.height * HEIGHT).toFixed(1)}z` : '')).join('')

  return (
    <div className="math-spectrum">
      <svg
        viewBox={`0 0 ${bars.length} ${HEIGHT}`}
        preserveAspectRatio="none"
        role="img"
        aria-label={`Spectrum: the size of each circle by frequency, ${used} of ${bars.length} in use`}
        onPointerMove={onMove}
        onPointerDown={onMove}
        onPointerLeave={() => exhibit.setHighlight(null)}>
        <path d={columns(bar => !bar.used)} className="math-spectrum-rest" />
        <path d={columns(bar => bar.used)} className="math-spectrum-used" />
        {lit >= 0 && <rect x={lit - 0.5} y={0} width={2} height={HEIGHT} className="math-spectrum-lit" />}
      </svg>
      <p>
        <span className="demo-key">Spectrum</span>{' '}
        {lit >= 0
          ? `${Math.abs(turns)} ${Math.abs(turns) === 1 ? 'turn' : 'turns'} a lap, ${turns > 0 ? 'clockwise' : 'anticlockwise'}, ${exhibit.litRadius.toFixed(1)} px`
          : `${used} largest of ${bars.length} circles in use`}
      </p>
    </div>
  )
}
