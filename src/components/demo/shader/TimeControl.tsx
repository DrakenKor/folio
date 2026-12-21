'use client'

import { RefObject, useEffect, useState } from 'react'
import { Slider } from '@/components/demo/controls'

const TICK_MS = 250
const MINUTE = 60

interface TimeControlProps {
  // Seconds the shader has run, written by the frame loop
  seconds: RefObject<number>
  running: boolean
  // Changes whenever the time was set by something other than the frame loop
  version: number
  // Absent for a simulation, which can only run forwards
  onScrub?: (seconds: number) => void
}

/**
 * The shader's time, read four times a second. It keeps its own state so that
 * a tick renders this row and nothing else.
 */
export function TimeControl({ seconds, running, version, onScrub }: TimeControlProps) {
  const [time, setTime] = useState(0)

  useEffect(() => {
    const sync = () => setTime(Math.round(seconds.current * 10) / 10)
    const once = setTimeout(sync)
    const timer = running ? setInterval(sync, TICK_MS) : undefined
    return () => {
      clearTimeout(once)
      clearInterval(timer)
    }
  }, [seconds, running, version])

  if (!onScrub) {
    return (
      <div className="demo-field shader-readout">
        <div className="demo-field-head">
          <span>Time</span>
          <output aria-live="off">{time.toFixed(1)} s</output>
        </div>
      </div>
    )
  }
  return (
    <Slider
      label="Time"
      value={time}
      min={0}
      // Whole minutes, so the scale does not creep as the time passes its end
      max={Math.max(1, Math.ceil(time / MINUTE)) * MINUTE}
      step={0.1}
      format={value => `${value.toFixed(1)} s`}
      onChange={value => {
        setTime(value)
        onScrub(value)
      }}
    />
  )
}
