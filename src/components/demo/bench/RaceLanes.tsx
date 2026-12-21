'use client'

import { useEffect, useRef } from 'react'
import type { Picture, Workload } from '@/lib/bench-workloads'
import { createPainter, parseColor, type Painter, type Rgb } from './drawing'
import { SAMPLES, SIDES, median, ms, type Live, type Run } from './format'

const TINT: Record<string, { token: string; fallback: Rgb }> = {
  rust: { token: '--signal-compiled', fallback: [94, 234, 212] },
  js: { token: '--signal-interpreted', fallback: [250, 204, 21] },
}

interface LaneProps {
  side: string
  name: string
  picture: Picture
  // 0 for the untouched input, 1 for the finished picture
  rest: 0 | 1
  race?: { startedAt: number; duration: number; ms: number }
  value: string
  samples: number[]
  peak: number
  alt: string
}

function Lane({ side, name, picture, rest, race, value, samples, peak, alt }: LaneProps) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)
  const clockRef = useRef<HTMLSpanElement | null>(null)
  const painterRef = useRef<Painter | null>(null)
  const startedAt = race?.startedAt
  const duration = race?.duration ?? 0
  const total = race?.ms ?? 0

  useEffect(() => {
    const canvas = canvasRef.current!
    const painter = (painterRef.current ??= createPainter(canvas))
    const tint = parseColor(getComputedStyle(canvas).getPropertyValue(TINT[side].token), TINT[side].fallback)
    let frame = 0
    const draw = () => {
      const t = startedAt === undefined ? rest : Math.min(1, Math.max(0, (performance.now() - startedAt) / duration))
      painter.paint(picture, t, tint)
      if (barRef.current) barRef.current.style.transform = `scaleX(${t})`
      if (startedAt === undefined) return
      // A frame can land after the race ends and its clock unmounts, before this effect is cleaned up
      const clock = clockRef.current
      if (!clock) return
      clock.textContent = ms(total * t, total)
      if (t < 1) frame = requestAnimationFrame(draw)
    }
    const observer = new ResizeObserver(() => {
      painter.resize(Math.max(1, Math.round(canvas.clientWidth * Math.min(2, devicePixelRatio))))
      cancelAnimationFrame(frame)
      draw()
    })
    observer.observe(canvas)
    return () => {
      observer.disconnect()
      cancelAnimationFrame(frame)
    }
  }, [side, picture, rest, startedAt, duration, total])

  return (
    <div className="wasm-lane" data-side={side}>
      <div className="wasm-lane-head">
        <span>{name}</span>
        <span className="wasm-lane-value">{race ? <span ref={clockRef} key="clock" /> : value}</span>
      </div>
      <div className="wasm-lane-track" aria-hidden="true">
        <div ref={barRef} />
      </div>
      <canvas ref={canvasRef} role="img" aria-label={alt} />
      <div className="wasm-samples" aria-hidden="true">
        {samples.map((sample, i) => (
          <span key={i} title={`${name}, sample ${i + 1}: ${ms(sample)}`} style={{ height: `${(100 * sample) / peak}%` }} />
        ))}
      </div>
    </div>
  )
}

interface Props {
  workload: Workload
  // The workload's input, shown until an engine has run
  input: Picture
  run?: Run
  live?: Live
  wasm: boolean | null
  // What the picture shows, read out with each lane's name
  caption: string
}

export function RaceLanes({ workload: w, input, run, live, wasm, caption }: Props) {
  const sides = SIDES.filter(side => side.id === 'js' || (wasm !== false && (live || !run || run.result.stats.rust)))
  const lanes = live ? live.lanes : run?.lanes
  const samplesOf = (side: string) => (live ? live.samples[side] : run?.result.stats[side]?.samples) ?? []
  const peak = Math.max(...sides.flatMap(side => samplesOf(side.id)))
  const slowest = lanes ? Math.max(...Object.values(lanes).map(lane => lane.ms)) : 0

  return (
    <div className="wasm-lanes">
      {sides.map(({ id, name }) => {
        const lane = lanes?.[id]
        const samples = samplesOf(id)
        const value = live ? median(samples) ?? lane?.ms : run?.result.stats[id]?.median
        return (
          <Lane
            key={id}
            side={id}
            name={name}
            picture={lane?.picture ?? input}
            rest={lane ? 1 : 0}
            race={live?.race && lane && slowest > 0 ? { startedAt: live.race.startedAt, duration: lane.ms * live.race.slowdown, ms: lane.ms } : undefined}
            value={value ? ms(value) : ''}
            samples={samples}
            peak={peak}
            alt={`${name}, ${w.label}. ${lane ? caption : `Before the run. ${caption}`}`}
          />
        )
      })}
      <p className="wasm-caption">{caption}</p>
      {run && !live && <p className="wasm-caption wasm-caption-samples">Each bar is one of {SAMPLES} samples. Shorter is faster.</p>}
    </div>
  )
}
