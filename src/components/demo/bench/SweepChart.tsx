'use client'

import { PointerEvent, useEffect, useRef, useState } from 'react'
import type { WorkloadResult } from '@/lib/bench'
import type { Workload } from '@/lib/bench-workloads'
import { SIDES, count, leader, ms, range, verdictText } from './format'

export const SWEEP_SIZES = 5

const short = (n: number) => (n >= 1e6 ? `${+(n / 1e6).toPrecision(2)}M` : n >= 1e4 ? `${+(n / 1e3).toPrecision(2)}k` : count(n))

// Five sizes spread evenly on a log scale across the workload's range, rounded to two significant figures.
export function sweepSizes(w: Workload): number[] {
  return Array.from({ length: SWEEP_SIZES }, (_, i) => {
    if (i === 0) return w.minSize
    if (i === SWEEP_SIZES - 1) return w.maxSize
    const raw = w.minSize * (w.maxSize / w.minSize) ** (i / (SWEEP_SIZES - 1))
    const unit = 10 ** (Math.floor(Math.log10(raw)) - 1)
    return Math.round(raw / unit) * unit
  })
}

// Where the two lines cross: the sign of log(rust / js) changes between two sizes that each have a clear winner.
function crossing(points: WorkloadResult[]): { size: number; time: number } | null {
  const clear = points.filter(p => leader(p))
  for (let i = 1; i < clear.length; i++) {
    const [p, q] = [clear[i - 1], clear[i]]
    const a = Math.log(p.stats.rust.median / p.stats.js.median)
    const b = Math.log(q.stats.rust.median / q.stats.js.median)
    if (a * b >= 0) continue
    const t = a / (a - b)
    const between = (from: number, to: number) => Math.exp(Math.log(from) + (Math.log(to) - Math.log(from)) * t)
    return { size: between(p.size, q.size), time: between(p.stats.js.median, q.stats.js.median) }
  }
  return null
}

// One sentence on what the sweep found
export function sweepText(points: WorkloadResult[], running: boolean): string {
  if (running) return points.length ? `Measured ${points.length} of ${SWEEP_SIZES} sizes` : 'Measuring the smallest size'
  if (points.some(p => !p.valid)) return 'Outputs differ, no verdict'
  if (points.some(p => !p.stats.rust)) return 'JavaScript only, no verdict'
  const cross = crossing(points)
  if (cross) return `The lines cross near ${short(Math.round(cross.size))}`
  const wins = (side: string | null) => points.filter(p => leader(p) === side).length
  const most = [null, 'rust', 'js'].reduce((best, side) => (wins(side) > wins(best) ? side : best))
  const text = most === null ? 'Too close to call' : `${most === 'rust' ? 'Rust' : 'JavaScript'} faster`
  return `${text} at ${wins(most) === points.length ? `all ${points.length}` : `${wins(most)} of ${points.length}`} sizes`
}

const M = { left: 64, right: 92, top: 20, bottom: 64 }

export function SweepChart({ workload, points }: { workload: Workload; points: WorkloadResult[] }) {
  const figure = useRef<HTMLElement | null>(null)
  const [{ width, height }, setBox] = useState({ width: 0, height: 0 })
  const [hover, setHover] = useState<number | null>(null)

  useEffect(() => {
    const observer = new ResizeObserver(([entry]) => setBox({ width: Math.floor(entry.contentRect.width), height: Math.floor(entry.contentRect.height) }))
    observer.observe(figure.current!)
    return () => observer.disconnect()
  }, [])

  const sizes = sweepSizes(workload)
  const narrow = width < 560
  const left = narrow ? 52 : M.left
  const right = narrow ? 16 : M.right
  const bottom = narrow ? 40 : M.bottom
  const times = points.flatMap(p => SIDES.map(side => p.stats[side.id]).filter(Boolean).flatMap(s => [s.p10, s.p90]))
  const low = Math.log10(Math.min(...times)) - 0.08
  const high = Math.log10(Math.max(...times)) + 0.08
  const x = (size: number) => left + (Math.log(size / sizes[0]) / Math.log(sizes[SWEEP_SIZES - 1] / sizes[0])) * (width - left - right)
  const y = (time: number) => height - bottom - ((Math.log10(time) - low) / (high - low)) * (height - bottom - M.top)
  const decades = Array.from({ length: Math.ceil(high) - Math.floor(low) + 1 }, (_, i) => 10 ** (Math.floor(low) + i))
  const steps = high - low > 2 ? [1] : [1, 2, 5]
  const ticks = decades.flatMap(d => steps.map(s => d * s)).filter(t => Math.log10(t) >= low && Math.log10(t) <= high)

  const last = points[points.length - 1]
  const ends = SIDES.filter(side => last?.stats[side.id]).map(side => ({ ...side, y: y(last.stats[side.id].median) }))
  // Names at the line ends keep a line's height between them
  if (ends.length === 2 && Math.abs(ends[0].y - ends[1].y) < 16) {
    const middle = (ends[0].y + ends[1].y) / 2
    const rustFirst = ends[0].y <= ends[1].y
    ends[0].y = middle + (rustFirst ? -8 : 8)
    ends[1].y = middle + (rustFirst ? 8 : -8)
  }
  const cross = crossing(points)
  const near = hover !== null && points[hover] ? points[hover] : last

  const onMove = (event: PointerEvent<SVGSVGElement>) => {
    const at = event.clientX - event.currentTarget.getBoundingClientRect().left
    const distance = (i: number) => Math.abs(x(points[i].size) - at)
    if (points.length) setHover(points.reduce((best, _, i) => (distance(i) < distance(best) ? i : best), 0))
  }

  const describe = (p: WorkloadResult) =>
    `${workload.sizeLabel(p.size)}: ${SIDES.filter(side => p.stats[side.id]).map(side => `${side.name} ${ms(p.stats[side.id].median)}`).join(', ')}, ${verdictText(p).toLowerCase().replace('rust', 'Rust').replace('javascript', 'JavaScript')}`

  return (
    <div className="wasm-sweep">
      <figure ref={figure}>
        {width > 0 && (
          <svg width={width} height={height} role="img" aria-label={`Time against size for ${workload.label}, both on log scales. ${points.map(describe).join('. ')}`} onPointerMove={onMove} onPointerDown={onMove} onPointerLeave={() => setHover(null)}>
            {points.length > 0 && ticks.map(tick => (
              <g key={tick}>
                <line className="wasm-grid" x1={left} x2={width - right} y1={Math.round(y(tick)) + 0.5} y2={Math.round(y(tick)) + 0.5} />
                <text x={left - 10} y={y(tick)} dy="0.35em" textAnchor="end">{tick < 0.01 ? `${+(tick * 1000).toPrecision(1)} µs` : `${+tick.toPrecision(1)} ms`}</text>
              </g>
            ))}
            <line className="wasm-axis" x1={left} x2={width - right} y1={height - bottom + 0.5} y2={height - bottom + 0.5} />
            {sizes.map((size, i) => (
              <g key={size} data-measured={points[i] ? 'true' : undefined}>
                <line className="wasm-axis" x1={Math.round(x(size)) + 0.5} x2={Math.round(x(size)) + 0.5} y1={height - bottom} y2={height - bottom + 5} />
                <text x={x(size)} y={height - bottom + 20} textAnchor={narrow && i === SWEEP_SIZES - 1 ? 'end' : 'middle'}>{short(size)}</text>
                {!narrow && points[i]?.ratio && (
                  <text className="wasm-sweep-ratio" x={x(size)} y={height - bottom + 40} textAnchor="middle">
                    {leader(points[i]) ? `${leader(points[i]) === 'rust' ? 'Rust' : 'JS'} ${points[i].ratio!.toFixed(points[i].ratio! < 1.05 ? 2 : 1)}x` : 'Level'}
                  </text>
                )}
              </g>
            ))}
            {near && hover !== null && <line className="wasm-cursor" x1={Math.round(x(near.size)) + 0.5} x2={Math.round(x(near.size)) + 0.5} y1={M.top} y2={height - bottom} />}
            {SIDES.map(side => {
              const measured = points.filter(p => p.stats[side.id])
              // Each line sits a hair to its own side, so both show where the times are the same
              const nudge = side.id === 'rust' ? 1 : -1
              const radius = side.id === 'rust' ? 5.5 : 3.5
              return (
                <g key={side.id} data-side={side.id}>
                  <polyline className="wasm-line" points={measured.map(p => `${x(p.size)},${y(p.stats[side.id].median) + nudge}`).join(' ')} />
                  {measured.map(p => (
                    <g key={p.size}>
                      <line className="wasm-spread" x1={x(p.size)} x2={x(p.size)} y1={y(p.stats[side.id].p10)} y2={y(p.stats[side.id].p90)} />
                      <circle className="wasm-dot" cx={x(p.size)} cy={y(p.stats[side.id].median)} r={radius} />
                    </g>
                  ))}
                </g>
              )
            })}
            {!narrow && ends.map(end => (
              <text key={end.id} className="wasm-line-label" data-signal={end.signal} x={x(last.size) + 14} y={end.y} dy="0.35em">{end.name}</text>
            ))}
            {cross && <circle className="wasm-cross" cx={x(cross.size)} cy={y(cross.time)} r={11} />}
          </svg>
        )}
      </figure>
      <p className="wasm-caption">
        {near ? (
          <>
            {workload.sizeLabel(near.size)}:{' '}
            {SIDES.filter(side => near.stats[side.id]).map(side => (
              <span key={side.id} title={`10th to 90th percentile ${range(near.stats[side.id])}`}>
                <span data-signal={side.signal}>{side.name}</span> <span className="wasm-strong">{ms(near.stats[side.id].median)}</span>{' '}
              </span>
            ))}
          </>
        ) : (
          'Five sizes, smallest first.'
        )}
      </p>
      <p className="wasm-caption">Both axes are logarithmic.</p>
    </div>
  )
}
