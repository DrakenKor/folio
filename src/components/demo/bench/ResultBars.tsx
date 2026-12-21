'use client'

import { memo } from 'react'
import { Button } from '@/components/demo/controls'
import type { WorkloadResult } from '@/lib/bench'
import type { Workload } from '@/lib/bench-workloads'
import { SIDES, median, ms, range, verdictSignal, verdictText, type Live } from './format'

// Where a row stands in the run in progress
export type RowBusy = 'running' | 'waiting' | 'sweeping' | 'locked' | null

const BUSY_TEXT = { running: 'Running', waiting: 'Waiting', sweeping: 'Sweeping' }

interface RowProps {
  workload: Workload
  about: string
  // The size Run would use
  size: number
  result?: WorkloadResult
  live?: Live
  busy: RowBusy
  selected: boolean
  wasm: boolean | null
  onSelect: (id: string) => void
  onRun: (id: string) => void
}

// One workload: its name, what it was measured at, the verdict, and a bar per engine from a shared zero.
export const ResultRow = memo(function ResultRow({ workload: w, about, size, result, live, busy, selected, wasm, onSelect, onRun }: RowProps) {
  const bars = SIDES.filter(side => side.id === 'js' || wasm !== false).map(side => {
    const stats = live ? undefined : result?.stats[side.id]
    return { ...side, stats, value: live ? median(live.samples[side.id] ?? []) : stats?.median ?? null }
  })
  const scale = Math.max(...bars.map(bar => bar.stats?.p90 ?? bar.value ?? 0))
  const percent = (value: number) => `${(100 * value) / scale}%`
  const shownSize = live?.size ?? result?.size ?? size
  const status = busy && busy !== 'locked' ? BUSY_TEXT[busy] : result ? verdictText(result) : ''
  const action = !result ? 'Run' : result.size === size ? 'Run again' : `Run at ${w.sizeLabel(size)}`

  return (
    <li className="wasm-row" data-selected={selected ? 'true' : undefined} data-run={result || live ? 'true' : undefined}>
      <button type="button" className="wasm-row-select" aria-pressed={selected} onClick={() => onSelect(w.id)}>
        <span className="wasm-row-name">{w.label}</span>
        <span className="wasm-row-verdict" data-signal={result && !busy ? verdictSignal(result) : undefined} data-waiting={busy === 'waiting' ? 'true' : undefined}>
          {status}
        </span>
        <span className="wasm-row-size">
          {w.sizeLabel(shownSize)}
          {!result && !live && `. ${about}`}
        </span>
      </button>
      {!busy && (
        <span className="wasm-row-run">
          <Button aria-label={`${action}: ${w.label}`} onClick={() => onRun(w.id)}>
            {action}
          </Button>
        </span>
      )}
      {(result || live) && (
        <div className="wasm-bars">
          {bars.map(({ id, name, stats, value }) => (
            <div key={id} className="wasm-bar" data-side={id} title={stats ? `${name}: median ${ms(stats.median)}, 10th to 90th percentile ${range(stats)}` : undefined}>
              <span className="wasm-bar-name">{name}</span>
              <span className="wasm-bar-track">
                {value !== null && <span className="wasm-bar-fill" style={{ width: percent(stats?.p10 ?? value) }} />}
                {stats && <span className="wasm-bar-range" style={{ left: percent(stats.p10), right: `calc(100% - ${percent(stats.p90)})` }} />}
                {value !== null && <span className="wasm-bar-median" style={{ left: percent(value) }} />}
              </span>
              <span className="wasm-bar-ms">{value === null ? '' : ms(value)}</span>
            </div>
          ))}
        </div>
      )}
    </li>
  )
})
