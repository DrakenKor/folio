'use client'

import { RefObject, useEffect, useState } from 'react'
import { Ledger, LedgerRow } from '@/components/demo/Ledger'
import type { StageSize } from '@/hooks/useStage'
import type { GpuTimer } from './gpuTimer'

export type Compiled = { state: 'ok'; ms: number } | { state: 'failed' } | { state: 'lost' } | null

interface ReadoutsProps {
  frameMs: number
  size: StageSize
  compiled: Compiled
  running: boolean
  timer: RefObject<GpuTimer | null>
}

const milliseconds = (ms: number | null, running: boolean) => (ms ? `${ms.toFixed(1)} ms` : running ? 'measuring' : 'paused')

export function Readouts({ frameMs, size, compiled, running, timer }: ReadoutsProps) {
  const [gpu, setGpu] = useState<{ offered: boolean; ms: number | null }>({ offered: false, ms: null })

  useEffect(() => {
    if (!running) return
    const sync = () => {
      const offered = timer.current?.offered ?? false
      const ms = timer.current?.read() ?? null
      setGpu(last => (last.offered === offered && last.ms === ms ? last : { offered, ms }))
    }
    const once = setTimeout(sync)
    const tick = setInterval(sync, 1000)
    return () => {
      clearTimeout(once)
      clearInterval(tick)
    }
  }, [running, timer])

  // A frame time from before a pause no longer describes anything
  const rows: LedgerRow[] = [{ key: 'Frame', value: milliseconds(running ? frameMs : 0, running) }]
  if (gpu.offered) rows.push({ key: 'GPU', value: milliseconds(gpu.ms, running) })
  rows.push({ key: 'Resolution', value: `${size.width} x ${size.height} at ${Number(size.ratio.toFixed(2))}x` })
  if (compiled?.state === 'ok') rows.push({ key: 'Compiled', value: `in ${compiled.ms.toFixed(1)} ms` })
  else if (compiled?.state === 'failed') rows.push({ key: 'Compiled', value: 'failed, last good one runs', signal: 'change' })
  else if (compiled) rows.push({ key: 'Graphics', value: 'lost, starting again', signal: 'change' })
  return <Ledger rows={rows} />
}
