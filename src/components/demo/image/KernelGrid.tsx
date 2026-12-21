'use client'

import { KeyboardEvent } from 'react'
import { Button, Segmented } from '@/components/demo/controls'

export interface KernelState {
  size: 3 | 5
  // Text, so a half-typed "-" or "1." is not rewritten under the cursor
  cells: string[]
  divisor: string
}

const isNumber = (text: string) => text.trim() !== '' && Number.isFinite(Number(text))
const toNumber = (text: string) => (isNumber(text) ? Number(text) : 0)
const tidy = (value: number) => String(Number(value.toFixed(4)))

export const kernelOf = (state: KernelState) => ({
  kernel: state.cells.map(toNumber),
  ksize: state.size,
  divisor: isNumber(state.divisor) ? Number(state.divisor) : 1
})

// A kernel of another size, centred, zero-padded or cropped
function resize(state: KernelState, size: 3 | 5): KernelState {
  if (size === state.size) return state
  const shift = (size - state.size) / 2
  const cells = Array.from({ length: size * size }, (_, i) => {
    const x = (i % size) - shift
    const y = Math.floor(i / size) - shift
    const inside = x >= 0 && y >= 0 && x < state.size && y < state.size
    return inside ? state.cells[y * state.size + x] : '0'
  })
  return { ...state, size, cells }
}

interface KernelGridProps {
  state: KernelState
  onChange: (state: KernelState) => void
  caption: string
}

/** The kernel a convolution runs. Every number can be typed, or stepped with the arrow keys. */
export function KernelGrid({ state, onChange, caption }: KernelGridProps) {
  const sum = state.cells.reduce((total, cell) => total + toNumber(cell), 0)
  // Up and down step by 1, with Shift by 0.1
  const step = (text: string, apply: (text: string) => void) => (event: KeyboardEvent<HTMLInputElement>) => {
    const way = event.key === 'ArrowUp' ? 1 : event.key === 'ArrowDown' ? -1 : 0
    if (!way) return
    event.preventDefault()
    apply(tidy(toNumber(text) + way * (event.shiftKey ? 0.1 : 1)))
  }
  const setCell = (index: number) => (text: string) => onChange({ ...state, cells: state.cells.map((c, i) => (i === index ? text : c)) })
  const setDivisor = (divisor: string) => onChange({ ...state, divisor })

  return (
    <div className="image-kernel">
      <Segmented
        label="Kernel"
        value={state.size}
        options={[
          { value: 3, label: '3x3' },
          { value: 5, label: '5x5' }
        ]}
        onChange={size => onChange(resize(state, size))}
      />
      <div className="image-kernel-grid" style={{ gridTemplateColumns: `repeat(${state.size}, 1fr)` }}>
        {state.cells.map((cell, i) => (
          <input
            key={i}
            type="text"
            inputMode="decimal"
            value={cell}
            data-zero={toNumber(cell) === 0}
            aria-label={`Kernel row ${Math.floor(i / state.size) + 1}, column ${(i % state.size) + 1}`}
            aria-invalid={!isNumber(cell)}
            onFocus={event => event.target.select()}
            onKeyDown={step(cell, setCell(i))}
            onChange={event => setCell(i)(event.target.value)}
          />
        ))}
      </div>
      <div className="image-kernel-divisor">
        <label>
          <span>Divisor</span>
          <input
            type="text"
            inputMode="decimal"
            value={state.divisor}
            aria-invalid={!isNumber(state.divisor)}
            onFocus={event => event.target.select()}
            onKeyDown={step(state.divisor, setDivisor)}
            onChange={event => setDivisor(event.target.value)}
          />
        </label>
        <Button onClick={() => setDivisor(tidy(sum) === '0' ? '1' : tidy(sum))}>Normalise</Button>
      </div>
      <p className="image-caption">{caption}</p>
    </div>
  )
}
