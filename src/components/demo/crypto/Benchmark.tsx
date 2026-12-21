'use client'

import { useEffect, useRef, useState } from 'react'
import { Actions, Button } from '@/components/demo/controls'
import type { WorkloadResult } from '@/lib/bench'
import { BenchClient, createBenchClient } from '@/lib/bench-client'

const SIZES = [1, 16, 64]
const SAMPLES = 30

const LANES: { id: string; name: string; signal?: 'compiled' | 'interpreted' }[] = [
  { id: 'rust', name: 'Rust', signal: 'compiled' },
  { id: 'js', name: 'JavaScript', signal: 'interpreted' },
  { id: 'subtle', name: 'crypto.subtle' }
]
const nameOf = (id: string) => LANES.find(lane => lane.id === id)?.name ?? id

const formatMs = (ms: number) => `${ms >= 100 ? ms.toFixed(0) : ms.toFixed(1)} ms`

function verdictOf({ valid, faster, ratio, stats }: WorkloadResult): string {
  if (!valid) return 'The digests differ, so there is no result.'
  if (!faster || !ratio) return 'There is only one lane to time here.'
  const next = Object.keys(stats)
    .filter(id => id !== faster)
    .sort((a, b) => stats[a].median - stats[b].median)[0]
  return `${nameOf(faster)} ${ratio.toFixed(1)}x faster than ${nameOf(next)}`
}

/** SHA-256 over the same seeded buffer in three lanes, run only when asked. */
export function Benchmark() {
  const client = useRef<BenchClient | null>(null)
  const [results, setResults] = useState<Record<number, WorkloadResult>>({})
  // The size being timed, with the latest sample from each lane
  const [live, setLive] = useState<{ size: number; sample: number; ms: Record<string, number> } | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const created = createBenchClient()
    client.current = created
    return () => created.dispose()
  }, [])

  const run = async () => {
    const active = client.current
    if (!active) return
    setResults({})
    setError(null)
    try {
      for (const size of SIZES) {
        setLive({ size, sample: 0, ms: {} })
        const result = await active.run('sha256', size, {
          onSample: (side, ms, index) => setLive(current => current && { size, sample: index + 1, ms: { ...current.ms, [side]: ms } })
        })
        setResults(current => ({ ...current, [size]: result }))
      }
    } catch (failure) {
      const message = failure instanceof Error ? failure.message : ''
      if (message !== 'cancelled' && message !== 'disposed') setError(`The benchmark stopped: ${message || 'unknown error'}. Run it again.`)
    }
    setLive(null)
  }

  const rows = SIZES.filter(size => results[size] || live?.size === size)

  return (
    <>
      <Actions>
        {live ? <Button onClick={() => client.current?.cancel()}>Stop</Button> : <Button onClick={run}>Run the benchmark</Button>}
        {live && <span>{live.sample ? `${live.size} MB, sample ${live.sample} of ${SAMPLES}` : `${live.size} MB, warming up`}</span>}
        {error && (
          <span role="alert" data-signal="change">
            {error}
          </span>
        )}
      </Actions>
      {rows.length > 0 && (
        <dl className="crypto-bench">
          {rows.map(size => {
            const result = results[size]
            const times = LANES.map(lane => ({ ...lane, ms: result ? result.stats[lane.id]?.median : live?.ms[lane.id] })).filter(lane => lane.ms !== undefined || !result)
            const slowest = Math.max(...times.map(lane => lane.ms ?? 0))
            return (
              <div key={size}>
                <dt>{size} MB</dt>
                <dd>
                  {times.map(({ id, name, signal, ms }) => (
                    <div className="crypto-lane" key={id} data-lane={id} data-live={!result}>
                      <span data-signal={signal}>{name}</span>
                      <span className="crypto-lane-bar" style={{ transform: `scaleX(${ms && slowest ? ms / slowest : 0})` }} />
                      <span className="crypto-lane-ms">{ms === undefined ? '' : formatMs(ms)}</span>
                    </div>
                  ))}
                  {result && (
                    <p role="status" data-signal={result.valid ? undefined : 'change'}>
                      {verdictOf(result)}
                    </p>
                  )}
                </dd>
              </div>
            )
          })}
        </dl>
      )}
    </>
  )
}
