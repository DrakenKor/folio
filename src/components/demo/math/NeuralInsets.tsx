'use client'

import { KeyboardEvent, PointerEvent, useCallback, useRef } from 'react'
import { NeuralNetworkPlayground } from '@/lib/math-visualization/NeuralNetworkPlayground'

/**
 * The network as nodes and lines, drawn by the exhibit on a canvas of its own.
 * Pointing at a neuron, or focusing it, puts that neuron's output on the stage.
 * The neurons are one tab stop: arrow keys move between them.
 */
export function NetworkDiagram({ exhibit }: { exhibit: NeuralNetworkPlayground }) {
  const { layers, probe, parameters } = exhibit.getDiagram()
  const slot = exhibit.getInsetSlot()
  const neurons = useRef<HTMLDivElement | null>(null)
  const attach = useCallback((node: HTMLCanvasElement | null) => exhibit.attachDiagram(node), [exhibit])
  const entry = probe ?? { layer: 1, index: 0 }

  const onPointer = (event: PointerEvent<HTMLDivElement>) => {
    const box = event.currentTarget.getBoundingClientRect()
    const x = event.clientX - box.left
    const y = event.clientY - box.top
    let best: { layer: number; index: number } | null = null
    let gap = 16
    layers.forEach((count, layer) => {
      for (let index = 0; index < count; index++) {
        const node = exhibit.nodeAt(layer, index)
        const away = Math.hypot(node.x - x, node.y - y)
        if (away < gap) {
          gap = away
          best = { layer, index }
        }
      }
    })
    exhibit.setProbe(best)
  }

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const across = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    const along = event.key === 'ArrowDown' ? 1 : event.key === 'ArrowUp' ? -1 : 0
    if (!across && !along) return
    event.preventDefault()
    const layer = Math.min(layers.length - 1, Math.max(0, entry.layer + across))
    const index = Math.min(layers[layer] - 1, Math.max(0, entry.index + along))
    neurons.current?.querySelector<HTMLElement>(`[data-neuron="${layer}-${index}"]`)?.focus()
  }

  return (
    <div
      className="math-diagram demo-chrome"
      style={{ left: slot.x, top: slot.y, width: slot.width, height: slot.height }}
      onPointerMove={onPointer}
      onPointerDown={onPointer}
      onPointerLeave={() => exhibit.setProbe(null)}>
      <canvas ref={attach} aria-hidden="true" />
      <div ref={neurons} role="group" aria-label="Network diagram. Focus a neuron to see its output on the stage." onKeyDown={onKeyDown}>
        {layers.map((count, layer) =>
          Array.from({ length: count }, (_, index) => {
            const node = exhibit.nodeAt(layer, index)
            return (
              <button
                key={`${layer}-${index}`}
                type="button"
                data-neuron={`${layer}-${index}`}
                tabIndex={entry.layer === layer && entry.index === index ? 0 : -1}
                aria-label={layer === 0 ? `Input ${index === 0 ? 'x' : 'y'}` : layer === layers.length - 1 ? 'Output' : `Layer ${layer}, neuron ${index + 1}`}
                style={{ left: node.x, top: node.y }}
                onFocus={() => exhibit.setProbe({ layer, index })}
                onBlur={() => exhibit.setProbe(null)}
              />
            )
          })
        )}
      </div>
      <p>{parameters} weights and biases</p>
    </div>
  )
}

// Loss against step on a log scale, drawn as one line. No chart library.
export function LossChart({ exhibit }: { exhibit: NeuralNetworkPlayground }) {
  const history = exhibit.getHistory().filter(point => point.loss > 0 && Number.isFinite(point.loss))
  if (history.length < 2) {
    return (
      <div className="math-loss">
        <p>
          <span className="demo-key">Loss</span> the curve draws as the network trains
        </p>
      </div>
    )
  }
  const logs = history.map(point => Math.log10(point.loss))
  const top = Math.max(...logs)
  const bottom = Math.min(...logs)
  const first = history[0].step
  const span = history[history.length - 1].step - first || 1
  const points = history
    .map((point, i) => `${(((point.step - first) / span) * 100).toFixed(2)},${(2 + ((top - logs[i]) / (top - bottom || 1)) * 36).toFixed(2)}`)
    .join(' ')
  const label = (value: number) => Math.pow(10, value).toPrecision(1)

  return (
    <div className="math-loss">
      <p>
        <span className="demo-key">Loss</span> against step, log scale
      </p>
      <svg viewBox="0 0 100 40" preserveAspectRatio="none" role="img" aria-label={`Loss has gone from ${label(logs[0])} to ${label(logs[logs.length - 1])}`}>
        <polyline points={points} vectorEffect="non-scaling-stroke" />
      </svg>
      <p className="math-loss-range">
        <span>high {label(top)}</span>
        <span>low {label(bottom)}</span>
      </p>
    </div>
  )
}
