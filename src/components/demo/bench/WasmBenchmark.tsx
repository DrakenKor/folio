'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ScrollLayout, useDemoShell, useShortcut } from '@/components/demo/DemoShell'
import { Ledger, type LedgerRow } from '@/components/demo/Ledger'
import { Notes, NotesSection, NotesSource } from '@/components/demo/Notes'
import { useIsPhone } from '@/components/demo/Rail'
import { Actions, Button, Slider } from '@/components/demo/controls'
import type { WasmStatus, WorkloadResult } from '@/lib/bench'
import { createBenchClient, type BenchClient } from '@/lib/bench-client'
import { workloads, type Recording, type Workload } from '@/lib/bench-workloads'
import { RaceLanes } from './RaceLanes'
import { ResultRow, type RowBusy } from './ResultBars'
import { SWEEP_SIZES, SweepChart, sweepSizes, sweepText } from './SweepChart'
import { SAMPLES, TABLE_HEAD, cells, count, geomean, leader, markdown, ms, range, verdictSignal, verdictText, type Live, type Run } from './format'
import { readEnvironment, type Environment } from './environment'
import './bench.css'

const MAIN = workloads.filter(w => w.group === 'main')
const SMALL = workloads.filter(w => w.group === 'small')
const SHOWN = [...MAIN, ...SMALL]
const byId = (id: string) => SHOWN.find(w => w.id === id)!

const SWEEP_SAMPLES = 10
// How long the slower lane takes to play
const RACE_MS = 1400

const STEP: Record<string, number> = {
  mandelbrot: 64,
  nbody: 250,
  matrix: 32,
  sieve: 100_000,
  sort: 10_000,
  'tiny-calls': 100_000,
  'strings-reverse': 100_000,
  'strings-count': 100_000,
}

// For a row that has not run: what the job is
const ABOUT: Record<string, string> = {
  mandelbrot: 'Up to 255 steps for every pixel',
  nbody: 'Every body pulls on every other, 50 times',
  matrix: 'Every row against every column',
  sieve: 'Cross out the multiples, keep the primes',
  sort: 'Random order in, ascending order out',
  'tiny-calls': 'fibonacci(10), over and over',
  'strings-reverse': 'Copied in as UTF-8, and back out',
  'strings-count': 'Copied in as UTF-8, a number out',
  'sort-small': 'Too small to repay the copying',
}

// Under the picture: what it shows
const CAPTION: Record<string, (size: number) => string> = {
  mandelbrot: () => 'Each pixel is coloured by how many steps it takes to escape. Black never does.',
  nbody: () => 'Grey is the starting disc. Each streak is the path one body takes over 50 steps.',
  matrix: () => 'Grey is the left-hand matrix. Each row of it becomes a row of the product.',
  sieve: () => 'The first 10,000 numbers on a spiral from the centre. What stays lit is prime.',
  sort: size => `The first ${Math.min(size, 512)} numbers, sorted in blocks that double.`,
  'tiny-calls': size => `One dot for every ${count(size / 10_000)} calls to fibonacci(10).`,
  'strings-reverse': () => 'The last 336 characters in, and the first 336 out.',
  'strings-count': () => 'The first 336 characters, with every other word dimmed as it is counted.',
  'sort-small': () => 'All 100 numbers, sorted in blocks that double.',
}

const PHRASE: Record<string, string> = {
  'tiny-calls': 'tiny calls',
  'strings-reverse': 'reversing a string',
  'strings-count': 'counting words',
  'sort-small': 'sorting 100 numbers',
}

interface Busy {
  kind: 'run' | 'sweep'
  id: string | null
  waiting: string[]
}

const defaultSizes = () => Object.fromEntries(SHOWN.map(w => [w.id, w.defaultSize]))
const wait = (duration: number) => new Promise<void>(resolve => setTimeout(resolve, duration))
const listed = (items: string[]) => (items.length > 1 ? `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}` : items[0])

function sectionSentence(runs: Record<string, Run>, wasm: boolean | null): string {
  if (wasm === false) return 'WebAssembly did not load, so there is nothing to compare here.'
  const ran = SMALL.filter(w => runs[w.id])
  if (ran.length === 0) return 'Run these to see when WebAssembly is worth reaching for on this machine.'
  const named = (test: (result: WorkloadResult) => boolean) => ran.filter(w => test(runs[w.id].result)).map(w => PHRASE[w.id])
  const rust = named(result => leader(result) === 'rust')
  const js = named(result => leader(result) === 'js')
  const level = named(result => result.valid && !leader(result))
  const differ = named(result => !result.valid)
  return [
    js.length && `Here JavaScript was faster at ${listed(js)}: the work was too small to repay the crossing.`,
    rust.length && `Rust was faster at ${listed(rust)}${js.length ? '' : ', crossing included'}.`,
    level.length && `There was nothing in it for ${listed(level)}.`,
    differ.length && `The outputs differed for ${listed(differ)}, so no verdict is given.`,
  ].filter(Boolean).join(' ')
}

// What the shown run is made of, for the ledger
function evidence(run: Run | undefined): LedgerRow[] {
  if (!run) return ['Outputs', 'Rust range', 'JavaScript range', 'Calls per sample'].map(key => ({ key, value: 'not run' }))
  const { result } = run
  const { rust, js } = result.stats
  const outputs = !rust ? 'nothing to compare with' : !result.valid ? 'differ' : result.maxError ? `agree to ${result.maxError.toExponential(0)}` : 'identical'
  return [
    { key: 'Outputs', value: outputs, signal: result.valid ? undefined : 'change' },
    ...(rust ? [{ key: 'Rust range', value: range(rust) }] : []),
    { key: 'JavaScript range', value: range(js) },
    { key: 'Calls per sample', value: rust ? `${count(rust.iterations)} and ${count(js.iterations)}` : count(js.iterations) },
  ]
}

// Static, so it is built once and skipped by every re-render
const NOTES = (
  <Notes slug="wasm">
    <NotesSection title="What you are looking at">
      <p>
        The same jobs, written once in Rust and once in JavaScript, timed on your machine just now. Teal is Rust compiled to WebAssembly and amber is JavaScript. Different machines and browsers give different answers.
      </p>
      <p>
        Pick a workload to see its input in grey, and run it to watch each engine turn that input into output. Change its size and run it again, or sweep it to time five sizes from the smallest to the largest. Run all takes about half a minute.
      </p>
      <p>
        From the keyboard, Tab reaches every row and Enter picks or runs it. <code>G</code> runs the selected workload, <code>A</code> runs all nine, <code>Escape</code> cancels and <code>R</code> starts again. Every picture and chart has a text description, and every result is also in the table.
      </p>
    </NotesSection>
    <NotesSection title="How it works">
      <p>
        The timing runs in a worker. Each side warms up for 200 ms. Browsers round <code>performance.now()</code>, so a job is repeated until one sample lasts at least 20 ms, and the time per call is the span divided by the calls in it. The two sides take {SAMPLES} samples each in turn, so heat slows both alike. A sweep takes {SWEEP_SAMPLES} at each size. If each median falls inside the other side&apos;s range, the page says it is too close to call.
      </p>
      <p>
        Both sides get the same seeded input, and their outputs are compared before any verdict: exactly for integers, bytes and strings, and to a relative error of 1e-9 for floating point. Making the inputs is never timed. Copying data into WebAssembly memory and back is timed, because a JavaScript caller pays for it. Both sides follow the same steps in the same order, except in the sorts: JavaScript uses the browser&apos;s own typed-array sort, which is native code, and Rust uses the one in its standard library.
      </p>
      <p>
        The race is a replay. Before the timing, each engine does the job once while its output is kept, and a short rehearsal measures its pace. The lanes then play those two recordings, slowed by the same factor so that you can follow them. The sieve and the sorts replay only the part in view, and no reported time comes from the replay.
      </p>
      <p>
        None of this covers memory use, threads or SIMD, and one browser on one machine is one sample of the world.
      </p>
    </NotesSection>
    <NotesSource files={['wasm/src/bench.rs', 'src/lib/bench-workloads.ts', 'src/lib/bench.ts', 'src/components/demo/bench/drawing.ts']} />
  </Notes>
)

export function WasmBenchmark() {
  const { setReady, reducedMotion } = useDemoShell()
  const phone = useIsPhone()
  const clientRef = useRef<BenchClient | null>(null)
  const reducedRef = useRef(false)
  // The pinned visual follows the run until the visitor picks a row
  const followRef = useRef(true)

  const [status, setStatus] = useState<WasmStatus | null>(null)
  const [env, setEnv] = useState<Environment | null>(null)
  const [selected, setSelected] = useState(MAIN[0].id)
  const [sizes, setSizes] = useState<Record<string, number>>(defaultSizes)
  const [runs, setRuns] = useState<Record<string, Run>>({})
  const [live, setLive] = useState<Live | null>(null)
  const [busy, setBusy] = useState<Busy | null>(null)
  const [sweeps, setSweeps] = useState<Record<string, WorkloadResult[]>>({})
  const [view, setView] = useState<'race' | 'sweep'>('race')
  const [announce, setAnnounce] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => setReady(), [setReady])
  useEffect(() => {
    reducedRef.current = reducedMotion
  }, [reducedMotion])

  // One workload through the worker. The race plays the recorded runs while the timing goes on behind it.
  const runOne = useCallback(async (client: BenchClient, w: Workload, size: number): Promise<Run> => {
    setLive({ id: w.id, size, samples: {} })
    let lanes: Record<string, Recording> = {}
    let raceOver = Promise.resolve()
    const samples: Record<string, number[]> = {}
    let firstSample = 0
    let frame = 0
    const show = () => {
      frame = 0
      const done = Object.values(samples).flat().length
      const left = ((performance.now() - firstSample) / done) * (SAMPLES * Object.keys(samples).length - done)
      setLive(prev => prev && { ...prev, samples: Object.fromEntries(Object.entries(samples).map(([side, list]) => [side, [...list]])), secondsLeft: left / 1000 })
    }
    try {
      const result = await client.run(w.id, size, {
        onRecording: recorded => {
          lanes = recorded
          // With reduced motion the finished pictures appear at once, without the replay
          if (reducedRef.current) return setLive(prev => prev && { ...prev, lanes })
          const slowest = Math.max(...Object.values(lanes).map(lane => lane.ms))
          const slowdown = Math.max(1, RACE_MS / slowest)
          setLive(prev => prev && { ...prev, lanes, race: { startedAt: performance.now(), slowdown } })
          raceOver = wait(slowest * slowdown).then(() => setLive(prev => prev && prev.lanes === lanes ? { ...prev, race: undefined } : prev))
        },
        onSample: (side, sampleMs) => {
          firstSample ||= performance.now()
          ;(samples[side] ??= []).push(sampleMs)
          if (!frame) frame = requestAnimationFrame(show)
        },
      })
      await raceOver
      return { result, lanes }
    } finally {
      cancelAnimationFrame(frame)
    }
  }, [])

  const stopped = useCallback((client: BenchClient, error: unknown, what: string) => {
    const message = error instanceof Error ? error.message : String(error)
    if (clientRef.current !== client) return
    setLive(null)
    if (message === 'cancelled') {
      setNotice('Cancelled. Finished results are kept.')
      setAnnounce('Cancelled')
      return
    }
    // A worker that failed may hold a broken module, so the next run starts a fresh one
    client.cancel()
    setNotice(`The ${what} stopped: ${message}. Run it again, or try a smaller size.`)
    setAnnounce(`The ${what} stopped`)
  }, [])

  // Runs jobs one after another, then goes back to the workload given, if any. Announces once per
  // workload, never per sample.
  const runJobs = useCallback(async (jobs: { w: Workload; size: number }[], back?: string) => {
    const client = clientRef.current
    if (!client) return
    followRef.current = true
    setView('race')
    setNotice('')
    const started = performance.now()
    try {
      for (const [i, { w, size }] of jobs.entries()) {
        setBusy({ kind: 'run', id: w.id, waiting: jobs.slice(i + 1).map(job => job.w.id) })
        if (followRef.current) setSelected(w.id)
        const run = await runOne(client, w, size)
        if (clientRef.current !== client) return
        setRuns(prev => ({ ...prev, [w.id]: run }))
        setLive(null)
        setAnnounce(`${w.label}, ${w.sizeLabel(size)}: ${verdictText(run.result)}`)
      }
      if (back && followRef.current) setSelected(back)
      if (jobs.length > 1) setNotice(`Ran ${jobs.length} workloads in ${((performance.now() - started) / 1000).toFixed(1)} s.`)
    } catch (error) {
      stopped(client, error, 'run')
    } finally {
      if (clientRef.current === client) setBusy(null)
    }
  }, [runOne, stopped])

  const runSweep = async (w: Workload) => {
    const client = clientRef.current
    if (!client) return
    setBusy({ kind: 'sweep', id: w.id, waiting: [] })
    setNotice('')
    setView('sweep')
    setAnnounce(`Sweeping ${w.label} across ${SWEEP_SIZES} sizes`)
    const points: WorkloadResult[] = []
    setSweeps(prev => ({ ...prev, [w.id]: [] }))
    try {
      for (const size of sweepSizes(w)) {
        points.push(await client.run(w.id, size, { samples: SWEEP_SAMPLES }))
        setSweeps(prev => ({ ...prev, [w.id]: [...points] }))
      }
      setAnnounce(`${w.label} sweep: ${sweepText(points, false)}`)
    } catch (error) {
      stopped(client, error, 'sweep')
    } finally {
      if (clientRef.current === client) setBusy(null)
    }
  }

  // A fresh worker, and the opening race if it is wanted.
  const start = useCallback((open: boolean) => {
    const client = createBenchClient()
    clientRef.current = client
    client.status().then(async next => {
      if (clientRef.current !== client) return
      setStatus(next)
      setEnv(readEnvironment())
      if (open) await runJobs([{ w: MAIN[0], size: MAIN[0].defaultSize }])
    }).catch(error => stopped(client, error, 'module'))
  }, [runJobs, stopped])

  useEffect(() => {
    start(true)
    return () => {
      clientRef.current?.dispose()
      clientRef.current = null
    }
  }, [start])

  const restart = (open: boolean) => {
    clientRef.current?.dispose()
    setStatus(null)
    setBusy(null)
    setLive(null)
    setNotice('')
    start(open)
  }

  const reset = () => {
    setSizes(defaultSizes())
    setRuns({})
    setSweeps({})
    setSelected(MAIN[0].id)
    restart(true)
  }

  const copy = async () => {
    const rows = SHOWN.filter(w => runs[w.id]).map(w => cells(w, runs[w.id].result))
    try {
      await navigator.clipboard.writeText(markdown(rows))
      setNotice(`Copied ${rows.length} ${rows.length === 1 ? 'row' : 'rows'} as a Markdown table.`)
    } catch {
      setNotice('The browser blocked the clipboard. Select the table and copy it by hand.')
    }
  }

  const w = byId(selected)
  const idle = busy === null && status !== null
  const fixed = w.minSize === w.maxSize
  const wasm = status ? status.wasm : null
  const run = runs[w.id]
  const shownLive = live?.id === w.id ? live : undefined
  const size = shownLive?.size ?? run?.result.size ?? sizes[w.id]
  const input = useMemo(() => w.picture!(size), [w, size])
  const sweep = sweeps[w.id]
  const sweeping = busy?.kind === 'sweep' && busy.id === w.id
  const showSweep = view === 'sweep' && !!sweep
  const table = useMemo(() => SHOWN.filter(entry => runs[entry.id]), [runs])
  const tableView = useMemo(
    () =>
      table.length === 0 ? (
        <p>Nothing has been measured yet.</p>
      ) : (
        <table className="wasm-table">
          <thead>
            <tr>{TABLE_HEAD.map(head => <th key={head} scope="col">{head}</th>)}</tr>
          </thead>
          <tbody>
            {table.map(entry => (
              <tr key={entry.id}>{cells(entry, runs[entry.id].result).map((cell, i) => (i === 0 ? <th key={i} scope="row">{cell}</th> : <td key={i}>{cell}</td>))}</tr>
            ))}
          </tbody>
        </table>
      ),
    [table, runs],
  )
  const mean = geomean(MAIN.map(entry => runs[entry.id]?.result))

  const runAll = () => idle && void runJobs(SHOWN.map(entry => ({ w: entry, size: sizes[entry.id] })), w.id)
  const runSelected = () => idle && void runJobs([{ w, size: sizes[w.id] }])
  const cancel = () => busy && clientRef.current?.cancel()
  useShortcut('g', 'Run the selected workload', runSelected)
  useShortcut('a', 'Run all nine', runAll)
  useShortcut('Escape', 'Cancel', cancel)
  useShortcut('r', 'Reset', reset)

  // Stable for the memoised rows
  const latest = useRef({ idle, sizes, runJobs })
  useEffect(() => {
    latest.current = { idle, sizes, runJobs }
  })
  const select = useCallback((id: string) => {
    followRef.current = false
    setSelected(id)
    setView('race')
  }, [])
  const runRow = useCallback((id: string) => {
    const { idle, sizes, runJobs } = latest.current
    if (idle) void runJobs([{ w: byId(id), size: sizes[id] }])
  }, [])

  const rowBusy = (id: string): RowBusy =>
    busy === null ? (status ? null : 'locked') : busy.id === id ? (busy.kind === 'sweep' ? 'sweeping' : 'running') : busy.waiting.includes(id) ? 'waiting' : 'locked'

  const rows = (list: Workload[]) => (
    <ul className="wasm-rows">
      {list.map(entry => (
        <ResultRow
          key={entry.id}
          workload={entry}
          about={ABOUT[entry.id]}
          size={sizes[entry.id]}
          result={runs[entry.id]?.result}
          live={live?.id === entry.id ? live : undefined}
          busy={rowBusy(entry.id)}
          selected={selected === entry.id}
          wasm={wasm}
          onSelect={select}
          onRun={runRow}
        />
      ))}
    </ul>
  )

  const samplesDone = Math.max(0, ...Object.values(shownLive?.samples ?? {}).map(list => list.length))
  const secondsLeft = Math.round(shownLive?.secondsLeft ?? 0)
  const state = showSweep
    ? sweepText(sweep, sweeping)
    : shownLive
      ? shownLive.race
        ? shownLive.race.slowdown > 1.05 ? `Replay, ${shownLive.race.slowdown < 10 ? shownLive.race.slowdown.toFixed(1) : count(Number(shownLive.race.slowdown.toPrecision(2)))}x slower than it ran` : 'Replay, at the speed it ran'
        : samplesDone > 0 ? `Timing, sample ${samplesDone} of ${SAMPLES}${secondsLeft > 4 ? `, about ${secondsLeft} s left` : ''}`
        : 'Warming up both engines'
      : run ? verdictText(run.result)
      : status === null ? 'Loading the WebAssembly module' : 'Not run. This is the input.'


  return (
    <>
      <ScrollLayout visual={
        <div className="wasm-visual">
          <div className="wasm-head">
            <h2>
              {w.label} <span>{showSweep ? `at ${SWEEP_SIZES} sizes` : w.sizeLabel(size)}</span>
            </h2>
            <p data-signal={run && !shownLive && !showSweep ? verdictSignal(run.result) : undefined} data-resting={!run && !shownLive && !showSweep ? 'true' : undefined}>{state}</p>
            {sweep && !sweeping && (
              <Button onClick={() => setView(showSweep ? 'race' : 'sweep')}>{showSweep ? 'Show the race' : 'Show the sweep'}</Button>
            )}
          </div>
          {showSweep ? (
            <SweepChart workload={w} points={sweep} />
          ) : (
            <RaceLanes key={w.id} workload={w} input={input} run={run} live={shownLive} wasm={wasm} caption={CAPTION[w.id](size)} />
          )}
          {!phone && run && !shownLive && !showSweep && <Ledger rows={evidence(run)} label="This run" />}
        </div>
      }>
        {phone && <Ledger rows={evidence(run)} placement="inline" label="This run" />}
        <h2>Workloads</h2>
        {status && !status.wasm ? (
          <div className="wasm-failed" role="alert">
            <p>
              <span data-signal="change">The WebAssembly module failed to load.</span> {status.error}
            </p>
            <p>JavaScript still runs on its own below, with no verdict.</p>
            <Button onClick={() => restart(false)}>Try loading it again</Button>
          </div>
        ) : (
          <p>The same jobs in Rust and in JavaScript. Pick one to see its input, then run it.</p>
        )}
        {env?.noWorker && <p>This browser has no Worker support, so the page freezes while a job runs.</p>}

        <div className="wasm-controls">
          <Slider
            label={fixed ? `${w.label}, one size` : `${w.label}, size to run`}
            value={sizes[w.id]}
            min={w.minSize}
            max={w.maxSize}
            step={STEP[w.id] ?? 1}
            defaultValue={w.defaultSize}
            format={w.sizeLabel}
            disabled={fixed}
            onChange={value => setSizes(prev => ({ ...prev, [w.id]: value }))}
          />
          <Actions>
            <Button variant="primary" className="wasm-run" disabled={!idle && !busy} onClick={event => {
              if (!busy) runSelected()
              // The second click of a double click on Run is not a cancel
              else if (event.detail < 2) cancel()
            }}>
              {busy ? 'Cancel' : 'Run'}
            </Button>
            <Button disabled={!idle} onClick={runAll}>Run all</Button>
            <Button disabled={!idle || fixed} onClick={() => void runSweep(w)}>Sweep sizes</Button>
            <Button onClick={reset}>Reset</Button>
          </Actions>
          <p className="wasm-notice">{notice}</p>
        </div>
        <p className="demo-visually-hidden" role="status">{announce}</p>

        {rows(MAIN)}
        <p className="wasm-mean">
          <span>Geometric mean</span>
          {mean.n > 1 ? (
            <>
              <span data-signal={mean.faster === 'rust' ? 'compiled' : mean.faster === 'js' ? 'interpreted' : undefined}>{mean.text}</span>
              <span>{mean.n} of {MAIN.length} workloads</span>
            </>
          ) : (
            <span>Needs two results</span>
          )}
        </p>
        <p className="wasm-key">
          Bars start at zero. The white tick is the median, and the faded end runs from the 10th to the 90th percentile of {SAMPLES} samples. Each pair has its own scale.
        </p>

        <h2>Small work and strings</h2>
        <p>Here the cost of crossing into WebAssembly is large next to the work done, so the result can go the other way.</p>
        {rows(SMALL)}
        <p>{sectionSentence(runs, wasm)}</p>

        <h2>Every result</h2>
        {tableView}
        <Actions>
          <Button disabled={table.length === 0} onClick={copy}>Copy as Markdown</Button>
        </Actions>

        <h2>Environment</h2>
        <dl className="wasm-environment" aria-label="Environment, read when the page loaded">
          <dt>Module</dt>
          <dd data-signal={wasm === false ? 'change' : undefined}>{status === null ? 'loading' : status.info ? `loaded in ${ms(status.info.loadMs)}` : 'failed to load'}</dd>
          <dt>Binary</dt>
          <dd>
            {status?.info ? `${count(status.info.rawBytes)} bytes` : status ? 'not loaded' : ''}
            {status?.info?.encodedBytes && status.info.encodedBytes !== status.info.rawBytes ? `, ${count(status.info.encodedBytes)} compressed` : ''}
          </dd>
          <dt>Browser</dt>
          <dd>{env?.browser}</dd>
          <dt>Cores</dt>
          <dd>{env?.cores}</dd>
          <dt>Timer step</dt>
          <dd>{status && (status.timerMs === null ? 'not measurable' : ms(status.timerMs))}</dd>
          <dt>SIMD</dt>
          <dd>{env && (env.simd ? 'supported, not used here' : 'not supported')}</dd>
        </dl>
      </ScrollLayout>
      {NOTES}
    </>
  )
}
