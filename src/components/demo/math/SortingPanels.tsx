'use client'

import { AlgorithmVisualizer } from '@/lib/math-visualization/AlgorithmVisualizer'
import { useExhibit } from './ExhibitHost'

const number = (value: number) => value.toLocaleString('en-GB')
const ORDINALS = ['', '1st', '2nd', '3rd', '4th', '5th', '6th']

// The name and live counts over each panel of bars, and the labels of the
// timeline. The bars and the ridges are on the canvas.
export function SortingPanels({ exhibit }: { exhibit: AlgorithmVisualizer }) {
  const panels = exhibit.getPanels()
  const timeline = exhibit.getTimeline()
  const single = exhibit.getParameter('mode') === 'single'
  return (
    <div className="math-panels">
      {panels.map(panel => (
        <div
          key={panel.id}
          className="math-panel"
          role="group"
          aria-label={`${panel.name} sort`}
          data-state={panel.state}
          data-input={panel.inputFingerprint}
          style={{ left: panel.x, top: panel.y, width: panel.width, height: panel.height }}>
          <p>
            <button type="button" aria-label={single ? 'Back to the race' : `Show ${panel.name} alone`} onClick={() => exhibit.open(panel.id)}>
              {panel.name}
            </button>
            <span>{panel.place && !single ? `Finished ${ORDINALS[panel.place]}` : panel.state}</span>
          </p>
          {!panel.compact && (
            <p>
              <span>
                <span className="demo-key">Comparisons</span> {number(panel.comparisons)}
              </span>
              <span>
                <span className="demo-key">Writes</span> {number(panel.writes)}
              </span>
            </p>
          )}
        </div>
      ))}
      {timeline && (
        <div className="math-timeline" style={{ left: timeline.x, top: timeline.y, width: timeline.width, height: timeline.height }}>
          <p>Distance from sorted, step by step</p>
          {timeline.rows.map(row => (
            <div key={row.id} style={{ top: row.y }} data-lit={row.hovered || single ? 'true' : 'false'}>
              <span>{row.name}</span>
              <span>{number(row.total)} steps</span>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

// Sound is opt-in. While it is on, this stays in view, even with the chrome hidden.
export function SortingMute({ exhibit }: { exhibit: AlgorithmVisualizer }) {
  if (exhibit.getParameter('sound') !== true) return null
  return (
    <button type="button" className="math-mute" onClick={() => exhibit.setParameter('sound', false)}>
      <span>Sound on. </span>Mute
    </button>
  )
}

// The race as a table, filled as panels finish
export function SortingResults({ exhibit }: { exhibit: AlgorithmVisualizer }) {
  // Follows the race whichever exhibit is up
  useExhibit(exhibit)
  const results = exhibit.getResults()
  if (!results.length) return <p>No algorithm has finished yet. Open the Sorting exhibit and start a race to fill this table.</p>
  return (
    <table className="math-results">
      <caption>The latest race, in finishing order</caption>
      <thead>
        <tr>
          <th scope="col">Place</th>
          <th scope="col">Algorithm</th>
          <th scope="col">Comparisons</th>
          <th scope="col">Writes</th>
        </tr>
      </thead>
      <tbody>
        {results.map(result => (
          <tr key={result.name}>
            <td>{ORDINALS[result.place]}</td>
            <th scope="row">{result.name}</th>
            <td>{number(result.comparisons)}</td>
            <td>{number(result.writes)}</td>
          </tr>
        ))}
      </tbody>
    </table>
  )
}
