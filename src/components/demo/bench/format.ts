import type { Stats, WorkloadResult } from '@/lib/bench'
import type { Recording, Workload } from '@/lib/bench-workloads'

export const SAMPLES = 30

export const SIDES = [
  { id: 'rust', name: 'Rust', signal: 'compiled' },
  { id: 'js', name: 'JavaScript', signal: 'interpreted' },
] as const

// The run in progress. Without lanes it is warming up; `race` is set while the recorded runs play.
export interface Live {
  id: string
  size: number
  samples: Record<string, number[]>
  lanes?: Record<string, Recording>
  race?: Race
  secondsLeft?: number
}

// Both lanes play from the same moment, slowed by the same factor.
export interface Race { startedAt: number; slowdown: number }

// A finished run: the numbers, and the picture each engine drew
export interface Run { result: WorkloadResult; lanes: Record<string, Recording> }

const places = (value: number) => (value >= 100 ? 0 : value >= 10 ? 1 : 2)

// Milliseconds, or microseconds below a hundredth of one. `like` fixes the precision while a clock runs.
export function ms(value: number | null | undefined, like = value): string {
  if (value === null || value === undefined || like === null || like === undefined || !Number.isFinite(value) || like <= 0) return 'not run'
  return like < 0.01 ? `${(value * 1000).toFixed(places(like * 1000))} µs` : `${value.toFixed(places(like))} ms`
}

export function count(value: number): string {
  return Math.round(value).toLocaleString('en-US')
}

export function range(stats: Stats): string {
  const [low] = ms(stats.p10, stats.p90).split(' ')
  return `${low} to ${ms(stats.p90)}`
}

export function median(values: number[]): number | null {
  if (values.length === 0) return null
  const sorted = [...values].sort((a, b) => a - b)
  const mid = sorted.length >> 1
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2
}

// The faster side, or null where the difference is smaller than the spread of the samples:
// each median inside the other side's 10th to 90th percentile range.
export function leader(result: WorkloadResult | undefined): 'rust' | 'js' | null {
  if (!result?.valid || !result.faster || !result.ratio) return null
  const { rust, js } = result.stats
  if (!rust || !js) return null
  const inside = (value: number, s: Stats) => value >= s.p10 && value <= s.p90
  if (result.ratio <= 1.005 || (inside(rust.median, js) && inside(js.median, rust))) return null
  return result.faster as 'rust' | 'js'
}

function speedup(faster: 'rust' | 'js', ratio: number) {
  return `${faster === 'rust' ? 'Rust' : 'JavaScript'} ${ratio.toFixed(ratio < 1.05 ? 2 : ratio < 10 ? 1 : 0)}x faster`
}

export function verdictText(result: WorkloadResult): string {
  if (!result.valid) return 'Outputs differ, no verdict'
  if (!result.ratio) return 'JavaScript only, no verdict'
  const faster = leader(result)
  return faster ? speedup(faster, result.ratio) : 'Too close to call'
}

export function verdictSignal(result: WorkloadResult): 'change' | 'compiled' | 'interpreted' | undefined {
  if (!result.valid) return 'change'
  const faster = leader(result)
  return faster ? (faster === 'rust' ? 'compiled' : 'interpreted') : undefined
}

// The cells of one results row, shared by the on-screen table and the copied Markdown.
export function cells(w: Workload, result: WorkloadResult): string[] {
  return [w.label, w.sizeLabel(result.size), ms(result.stats.rust?.median), ms(result.stats.js?.median), verdictText(result)]
}

export const TABLE_HEAD = ['Workload', 'Size', 'Rust median', 'JavaScript median', 'Verdict']

export function markdown(rows: string[][]): string {
  return [TABLE_HEAD, TABLE_HEAD.map(() => '---'), ...rows].map(row => `| ${row.join(' | ')} |`).join('\n')
}

// Geometric mean of JavaScript time over Rust time, over results where both ran and agreed.
export function geomean(results: (WorkloadResult | undefined)[]): { text: string; faster: 'rust' | 'js' | null; n: number } {
  const logs: number[] = []
  for (const r of results) {
    const rust = r?.stats.rust?.median
    const js = r?.stats.js?.median
    if (r?.valid && rust && js) logs.push(Math.log(js / rust))
  }
  const mean = Math.exp(logs.reduce((a, b) => a + b, 0) / Math.max(1, logs.length))
  const ratio = Math.max(mean, 1 / mean)
  const faster = ratio <= 1.005 ? null : mean > 1 ? 'rust' : 'js'
  return { text: faster ? speedup(faster, ratio) : 'Too close to call', faster, n: logs.length }
}
