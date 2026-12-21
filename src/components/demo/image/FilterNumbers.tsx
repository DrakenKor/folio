import { gaussianWeights } from '@/lib/image-filters'

// The widest blur the slider reaches, so the bars spread as the radius grows
const SLOTS = 97

/** The weights a blur runs, as bars: one per pixel it reads along a row or a column. */
export function BlurWeights({ sigma }: { sigma: number }) {
  const half = sigma > 0 ? Array.from(gaussianWeights(sigma)) : [1]
  const weights = [...half.slice(1).reverse(), ...half]
  const peak = half[0]
  const first = (SLOTS - weights.length) / 2
  return (
    <figure className="image-numbers">
      <figcaption>Weights</figcaption>
      <svg viewBox={`0 0 ${SLOTS} 40`} preserveAspectRatio="none" aria-hidden="true">
        {weights.map((w, i) => {
          const height = Math.max(0.8, (w / peak) * 40)
          return <rect key={i} x={first + i + 0.15} y={40 - height} width={0.7} height={height} />
        })}
      </svg>
      <p>
        {weights.length === 1
          ? 'A radius of 0 reads one pixel, so nothing changes.'
          : `Each pixel becomes a weighted mean of ${weights.length} along its row, then ${weights.length} down its column.`}
      </p>
    </figure>
  )
}

const CHANNELS = ['Red', 'Green', 'Blue']
const number = (v: number) => String(Number(v.toFixed(Math.abs(v) >= 10 ? 1 : 3)))

/** The numbers a colour filter runs: one row per new channel, without the unused alpha column. */
export function ColourMatrix({ m }: { m: number[] }) {
  return (
    <figure className="image-numbers">
      <figcaption>Colour matrix</figcaption>
      <table>
        <thead>
          <tr>
            <th scope="col">New</th>
            {CHANNELS.map(c => (
              <th key={c} scope="col">
                {c}
              </th>
            ))}
            <th scope="col">Add</th>
          </tr>
        </thead>
        <tbody>
          {CHANNELS.map((c, row) => (
            <tr key={c}>
              <th scope="row">{c}</th>
              {[0, 1, 2, 4].map(column => {
                const v = m[row * 5 + column]
                return (
                  <td key={column} data-zero={v === 0}>
                    {number(v)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <p>Each row makes one new channel: so much of the old red, green and blue, plus a constant.</p>
    </figure>
  )
}
