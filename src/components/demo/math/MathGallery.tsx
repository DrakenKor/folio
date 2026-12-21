'use client'

import { useSearchParams } from 'next/navigation'
import { KeyboardEvent, memo, useCallback, useState } from 'react'
import { Stage, useShortcut } from '@/components/demo/DemoShell'
import { Ledger } from '@/components/demo/Ledger'
import { Notes, NotesSection, NotesSource } from '@/components/demo/Notes'
import { Rail } from '@/components/demo/Rail'
import { AlgorithmVisualizer } from '@/lib/math-visualization/AlgorithmVisualizer'
import { FourierVisualizer } from '@/lib/math-visualization/FourierVisualizer'
import { FractalExplorer } from '@/lib/math-visualization/FractalExplorer'
import { GalleryManager } from '@/lib/math-visualization/GalleryManager'
import { NeuralNetworkPlayground } from '@/lib/math-visualization/NeuralNetworkPlayground'
import { ControlPanel } from './ControlPanel'
import { Corner, ExhibitHost, useExhibit } from './ExhibitHost'
import { FourierSpectrum } from './FourierSpectrum'
import { LossChart, NetworkDiagram } from './NeuralInsets'
import { Placard } from './Placard'
import { SortingMute, SortingPanels, SortingResults } from './SortingPanels'
import './math.css'

const createGallery = () => {
  const gallery = {
    manager: new GalleryManager(),
    fractal: new FractalExplorer(),
    fourier: new FourierVisualizer(),
    sorting: new AlgorithmVisualizer(),
    neural: new NeuralNetworkPlayground()
  }
  for (const exhibit of [gallery.fractal, gallery.fourier, gallery.sorting, gallery.neural]) {
    gallery.manager.registerVisualization(exhibit)
  }
  return gallery
}

/**
 * Four exhibits, one at a time, each filling the stage. The exhibit on show
 * is named in the URL as ?exhibit=fourier; the gallery opens on the fractal.
 */
export function MathGallery() {
  const search = useSearchParams()
  const [gallery] = useState(createGallery)
  const { manager, fractal, fourier, sorting, neural } = gallery
  const exhibits = manager.getAllVisualizations()
  const exhibit = manager.getVisualization(search.get('exhibit') ?? '') ?? fractal
  useExhibit(exhibit)
  const placard = exhibit.getPlacard()

  const [corner, setCorner] = useState<Corner>({ width: 0, height: 0 })
  const measureCorner = useCallback((node: HTMLDivElement | null) => {
    if (!node) return
    const observer = new ResizeObserver(() => {
      const next = { width: node.offsetWidth, height: node.offsetHeight }
      setCorner(current => (current.width === next.width && current.height === next.height ? current : next))
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])

  const show = (id: string) => {
    const path = window.location.pathname
    window.history.replaceState(null, '', id === fractal.id ? path : `${path}?exhibit=${id}`)
  }

  // 1 to 4 open the exhibits in tab order
  useShortcut('1', exhibits[0].name, () => show(exhibits[0].id))
  useShortcut('2', exhibits[1].name, () => show(exhibits[1].id))
  useShortcut('3', exhibits[2].name, () => show(exhibits[2].id))
  useShortcut('4', exhibits[3].name, () => show(exhibits[3].id))
  useShortcut('r', 'Reset', () => exhibit.reset())

  const onTabKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = exhibits[(exhibits.indexOf(exhibit) + step + exhibits.length) % exhibits.length]
    show(next.id)
    document.getElementById(`math-tab-${next.id}`)?.focus()
  }

  const attachOrbit = useCallback((node: SVGGElement | null) => fractal.attachOrbit(node), [fractal])
  const inset = exhibit === fractal ? fractal.getInset() : null
  // The orbit is drawn over the picture but not over the inset
  const around = inset && `path(evenodd, "M0 0H9999V9999H0Z M${inset.x} ${inset.y}h${inset.width}v${inset.height}h${-inset.width}Z")`

  return (
    <>
      <Stage className="math-gallery">
        <div className="math-scrim" aria-hidden="true" />
        <div className="math-tabs demo-chrome" role="tablist" aria-label="Exhibits" onKeyDown={onTabKey}>
          {exhibits.map(entry => (
            <button
              key={entry.id}
              type="button"
              role="tab"
              id={`math-tab-${entry.id}`}
              aria-selected={entry === exhibit}
              aria-controls="math-stage"
              tabIndex={entry === exhibit ? 0 : -1}
              onClick={() => show(entry.id)}>
              {entry.name}
            </button>
          ))}
        </div>

        <ExhibitHost manager={manager} exhibit={exhibit} corner={corner} />

        <div className="math-overlay" key={exhibit.id}>
          {exhibit === fractal && (
            <svg width="100%" height="100%" aria-hidden="true" style={{ clipPath: around ?? undefined }}>
              <defs>
                <marker id="math-step" markerWidth="4" markerHeight="4" refX="2" refY="2">
                  <circle cx="2" cy="2" r="1.7" fill="var(--demo-white)" />
                </marker>
              </defs>
              <g ref={attachOrbit} fill="none" stroke="var(--demo-white)">
                <polyline strokeOpacity="0.65" markerMid="url(#math-step)" markerEnd="url(#math-step)" />
                <circle r="7" strokeWidth="1.5" visibility="hidden" />
              </g>
            </svg>
          )}
          {inset && (
            <div
              className="math-inset"
              // Under the tabs the caption goes below the inset, clear of them
              data-caption={inset.y < 200 ? 'below' : 'above'}
              style={{ left: inset.x, top: inset.y, width: inset.width, height: inset.height }}>
              <button type="button" onClick={() => fractal.openInset()}>
                Open its Julia set
              </button>
            </div>
          )}
          {exhibit === sorting && <SortingPanels exhibit={sorting} />}
          {exhibit === sorting && <SortingMute exhibit={sorting} />}
          {exhibit === neural && <NetworkDiagram exhibit={neural} />}
          {placard.prompt && <p className="math-prompt">{placard.prompt}</p>}
        </div>

        <div className="math-corner demo-chrome" ref={measureCorner}>
          {/* Above the corner, so it comes and goes without moving anything */}
          {placard.note && (
            <p className="math-note" role="status">
              {placard.note}
            </p>
          )}
          {exhibit === fourier && <FourierSpectrum exhibit={fourier} />}
          <div className="math-card">
            <Placard {...placard} />
            <Ledger rows={exhibit.getLedger()} placement="inline" />
          </div>
        </div>
        <p id="math-description" className="demo-visually-hidden">
          {exhibit.describe()}
        </p>

        <Rail>
          <ControlPanel exhibit={exhibit} />
          {exhibit === neural && <LossChart exhibit={neural} />}
        </Rail>
      </Stage>

      <GalleryNotes sorting={sorting} />
    </>
  )
}

// The notes do not change with the exhibit, so they stay out of its re-renders
const GalleryNotes = memo(function GalleryNotes({ sorting }: { sorting: AlgorithmVisualizer }) {
  return (
    <Notes slug="math">
      <NotesSection title="What you are looking at">
        <p>
          Four pieces of mathematics, one at a time, each drawn live and each answering the hand. The tabs, or the keys 1
          to 4, choose one. R puts the one on show back to how it started. Click the stage first, and its own keys
          work too.
        </p>
        <p>
          <strong>Fractal.</strong> Drag to pan, scroll or pinch to zoom, double-click to dive in. On the Mandelbrot
          set, the point under the pointer shows its orbit and its Julia set; click to pin it, and click the inset to
          open that set. Keys: arrows pan, Shift for small steps, + and - zoom, Enter pins the centre.
        </p>
        <p>
          <strong>Fourier.</strong> Circles on circles redraw a shape. Draw your own on the stage, or point at the
          strip of sizes to light one circle. Keys: arrows change the number of circles, Shift by 10.
        </p>
        <p>
          <strong>Sorting.</strong> Six algorithms sort the same array at the same pace. Drag sideways over the bars or
          the timeline to move through time, and press a panel to watch it alone. Keys: arrows step, Shift by 10.
        </p>
        <p>
          <strong>Neural net.</strong> A small network learns to tell filled points from hollow ones. Click to add a
          point, Shift-click for a hollow one, drag one to move it, click one to flip it. Point at a neuron in the
          diagram to see what it has learned. Keys: arrows move a cursor, Enter adds a point there.
        </p>
      </NotesSection>
      <NotesSection title="How it works">
        <h3>Fractal</h3>
        <p>
          Take a point c, start at zero, square and add c, again and again. A point that stays near forever is in the
          Mandelbrot set and is drawn black; any other is shaded by how many steps it took to pass 256 from the centre,
          with the fraction of the last step added so the bands join up. Your graphics card does this for every pixel
          in one fragment shader. The contours are drawn at every whole step, thinned to fade before they crowd.
        </p>
        <p>
          A still picture is the average of eight samples per pixel, taken a frame each, so edges settle smooth and
          then the stage draws nothing. Flights follow the path of van Wijk and Nuij: up, across and down, which the
          eye reads as one movement. The shader works in 32-bit floats, so neighbouring pixels become the same number
          near 30,000x and zooming stops there. Without WebGL2 the same picture is worked out in JavaScript in 64-bit
          floats, coarse first, a few milliseconds a frame.
        </p>
        <p>
          <code>z → z² + c</code>
        </p>
        <h3>Fourier</h3>
        <p>
          A closed shape is read as 512 complex numbers and a discrete Fourier transform turns them into up to 300
          circles, each with a size, a starting angle and a whole number of turns per lap. Laid end to end, largest
          first, the last rim retraces the shape. The strip above the placard shows every size on a log scale. The
          error is the average distance between the shape and its rebuild, so you can watch it fall as circles are
          added. The portrait is one closed line through the outlines of this site’s portrait.
        </p>
        <p>
          <code>cₖ = (1/N) Σ zₙ e^(−2πikn/N)</code>
        </p>
        <h3>Sorting</h3>
        <p>
          Each algorithm is run once, in full, before anything moves, and records every comparison and write as a
          step. The stage replays those steps on one clock, forwards or backwards, so the race can be scrubbed and
          stays fair: a step is a step whatever it costs. The timeline plots how far each array is from sorted, the
          sum of every bar’s distance from its final height, so you see quick sort fall in steps and bubble sort
          melt. Quick sort here takes the last element as its pivot, which is why sorted input hurts it.
        </p>
        <SortingResults exhibit={sorting} />
        <p>
          <code>bubble, selection, insertion: about n²/2 comparisons. merge, quick, heap: about n log₂ n</code>
        </p>
        <h3>Neural net</h3>
        <p>
          The network maps a point to a number between 0 and 1. Each training step takes 16 points, measures the
          squared error and moves every weight a little downhill by backpropagation. Training stops by itself once
          every point is right and the loss is under 0.0005, and starts again when the data changes.
        </p>
        <p>
          The stage is that answer on a 96 by 96 grid. The thin lines are contours of the network’s raw output before
          its last sigmoid, one per whole number, found by marching squares; the white line is where it is exactly
          one half. In the diagram a line is as thick as its weight is large, teal where it adds and amber where it
          takes away, and each neuron is lit by its output for the point under the pointer.
        </p>
        <p>
          <code>w ← w − η ∂E/∂w</code>
        </p>
      </NotesSection>
      <NotesSource
        files={[
          'src/components/demo/math/MathGallery.tsx',
          'src/components/demo/math/ExhibitHost.tsx',
          'src/shaders/fractal.glsl',
          'src/lib/math-visualization/FractalExplorer.ts',
          'src/lib/math-visualization/fractal-cpu.ts',
          'src/lib/math-visualization/FourierVisualizer.ts',
          'src/lib/math-visualization/AlgorithmVisualizer.ts',
          'src/lib/math-visualization/NeuralNetworkPlayground.ts'
        ]}
      />
    </Notes>
  )
})
