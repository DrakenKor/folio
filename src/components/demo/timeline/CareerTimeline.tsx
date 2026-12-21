'use client'

import dynamic from 'next/dynamic'
import {
  Component,
  ReactNode,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore
} from 'react'
import { ScrollLayout, useDemoShell, useShortcut } from '@/components/demo/DemoShell'
import { Ledger } from '@/components/demo/Ledger'
import { Notes, NotesSection, NotesSource } from '@/components/demo/Notes'
import { Button, Select, Toggle } from '@/components/demo/controls'
import { experiencesOldestFirst } from '@/lib/resume-data-loader'
import { TimelinePositionCalculator, roleEnd, timelineStats } from '@/lib/timeline-position-calculator'
import { RoleArticle, TimelineRole, capSentences } from './RoleArticle'
import { YearRail } from './YearRail'
import { View } from './view'
import './timeline.css'

// The scene's JavaScript (three.js and friends) loads after the list is on screen
const Scene = dynamic(() => import('./Scene'), { ssr: false })

const EXPERIENCES = experiencesOldestFirst()
const TECHNOLOGIES = [...new Set(EXPERIENCES.flatMap(role => role.technologies))].sort((a, b) => a.localeCompare(b))
const TECHNOLOGY_OPTIONS = [
  { value: '', label: 'All technologies' },
  ...TECHNOLOGIES.map(name => ({
    value: name,
    label: `${name} (${EXPERIENCES.filter(role => role.technologies.includes(name)).length})`
  }))
]
const DAY_MS = 86_400_000
// Until the browser knows today's date, the last role is drawn a year long
const FALLBACK_END = new Date(EXPERIENCES[EXPERIENCES.length - 1].startDate.getTime() + 365 * DAY_MS)
const KEY_TURN = Math.PI / 8

const noSubscribe = () => () => {}

let webgl: boolean | undefined
const hasWebGL = () => {
  if (webgl === undefined) {
    webgl = false
    // Development only: ?nogl shows the page as it is without WebGL
    if (process.env.NODE_ENV !== 'production' && window.location.search.includes('nogl')) return webgl
    try {
      const context = document.createElement('canvas').getContext('webgl2')
      webgl = context !== null
      context?.getExtension('WEBGL_lose_context')?.loseContext()
    } catch {
      webgl = false
    }
  }
  return webgl
}

// Today as a whole day, or 0 on the server: the page never prints a date it cannot know when it is built
const today = () => Math.floor(Date.now() / DAY_MS) * DAY_MS

// If the scene cannot load or start, the page carries on as it does without WebGL
class SceneBoundary extends Component<{ onError: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false }
  static getDerivedStateFromError() {
    return { failed: true }
  }
  componentDidCatch() {
    this.props.onError()
  }
  render() {
    return this.state.failed ? null : this.props.children
  }
}

// Reads y for x along a rising polyline
const interpolate = (xs: number[], ys: number[], x: number) => {
  if (x <= xs[0]) return ys[0]
  const i = xs.findIndex(stop => x < stop)
  if (i === -1) return ys[ys.length - 1]
  return ys[i - 1] + ((ys[i] - ys[i - 1]) * (x - xs[i - 1])) / (xs[i] - xs[i - 1])
}

export function CareerTimeline() {
  const { setReady, reducedMotion } = useDemoShell()
  const supported = useSyncExternalStore(noSubscribe, hasWebGL, () => null)
  const [failed, setFailed] = useState(false)
  const gl = failed ? false : supported
  const todayMs = useSyncExternalStore(noSubscribe, today, () => 0)

  const [active, setActive] = useState(0)
  const activeRef = useRef(0)
  const [tech, setTech] = useState<string | null>(null)
  const [lookAround, setLookAround] = useState(false)
  const listRef = useRef<HTMLOListElement | null>(null)
  const barRef = useRef<HTMLDivElement | null>(null)
  const fillRef = useRef<HTMLSpanElement | null>(null)
  const [view] = useState(() => new View())

  const end = useMemo(() => (todayMs ? new Date(todayMs) : FALLBACK_END), [todayMs])
  const roles = useMemo<TimelineRole[]>(
    () =>
      EXPERIENCES.map(role => ({
        id: role.id,
        company: role.company,
        position: role.position,
        location: role.location,
        place: role.location.split(',')[0],
        start: role.startDate,
        end: roleEnd(role, end),
        current: role.endDate === null,
        description: capSentences(role.description),
        achievements: role.achievements,
        technologies: role.technologies
      })),
    [end]
  )
  const calc = useMemo(() => new TimelinePositionCalculator(roles[0].start, end), [roles, end])
  const stats = useMemo(() => timelineStats(EXPERIENCES, end), [end])
  const matches = useMemo(() => roles.map(role => !tech || role.technologies.includes(tech)), [roles, tech])

  // Ready once the list is up and, with WebGL, the scene has drawn: until then the shell
  // keeps its constellation up instead of showing an empty pane while three.js loads.
  useEffect(() => {
    if (gl === false) setReady()
  }, [gl, setReady])

  // Scroll to time. Each role begins when its top reaches the toolbar, the first one at the
  // top of the page, and the last ends as the pinned helix starts to leave.
  const stops = useRef<{ scroll: number[]; t: number[] }>({ scroll: [0, 1], t: [0, 1] })
  // A jump goes straight to its goal while the page's own scroll catches up
  const travel = useRef<number | null>(null)

  const follow = useCallback(() => {
    const { scroll, t } = stops.current
    if (travel.current !== null && Math.abs(window.scrollY - travel.current) < 2) travel.current = null
    const at = travel.current ?? window.scrollY
    const index = Math.max(0, scroll.slice(0, -1).findLastIndex(stop => stop <= at + 1))
    if (index !== activeRef.current) setActive((activeRef.current = index))
    const now = interpolate(scroll, t, at)
    if (fillRef.current) fillRef.current.style.transform = `scaleY(${now})`
    // Under reduced motion the camera cuts from station to station
    view.set({ t: reducedMotion ? t[index] : now })
  }, [view, reducedMotion])

  useLayoutEffect(() => {
    const list = listRef.current
    const bar = barRef.current
    const section = list?.closest<HTMLElement>('.demo-scroll')
    if (!list || !bar || !section) return
    const measure = () => {
      const line = parseFloat(getComputedStyle(bar).top) + bar.offsetHeight
      const tops = Array.from(list.children, item => Math.round(item.getBoundingClientRect().top + window.scrollY - line) + 1)
      const last = Math.round(section.getBoundingClientRect().bottom + window.scrollY - window.innerHeight)
      const scroll = [0, ...tops.slice(1)]
      scroll.push(Math.max(last, scroll[scroll.length - 1] + 1))
      stops.current = { scroll, t: [...roles.map(role => calc.paramAtDate(role.start)), 1] }
      follow()
    }
    const observer = new ResizeObserver(measure)
    observer.observe(section)
    window.addEventListener('resize', measure)
    return () => {
      observer.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [roles, calc, follow])

  // Read by the scroll listener, which leaves look around only if it is on
  const lookingRef = useRef(false)
  useEffect(() => {
    lookingRef.current = lookAround
  }, [lookAround])

  const leave = useCallback(() => {
    setLookAround(false)
    view.set({ yaw: 0, pitch: 0 })
  }, [view])

  useEffect(() => {
    const onScroll = () => {
      follow()
      if (lookingRef.current) leave()
    }
    const cancel = () => {
      travel.current = null
    }
    window.addEventListener('scroll', onScroll, { passive: true })
    window.addEventListener('wheel', cancel, { passive: true })
    window.addEventListener('touchmove', cancel, { passive: true })
    window.addEventListener('scrollend', cancel)
    return () => {
      window.removeEventListener('scroll', onScroll)
      window.removeEventListener('wheel', cancel)
      window.removeEventListener('touchmove', cancel)
      window.removeEventListener('scrollend', cancel)
    }
  }, [follow, leave])

  const seek = useCallback(
    (t: number, smooth: boolean) => {
      const top = Math.round(interpolate(stops.current.t, stops.current.scroll, t))
      const travels = smooth && !reducedMotion && Math.abs(top - window.scrollY) > 2
      travel.current = travels ? top : null
      window.scrollTo({ top, behavior: travels ? 'smooth' : 'instant' })
      leave()
      follow()
    },
    [reducedMotion, follow, leave]
  )
  const goToRole = useCallback((index: number) => seek(stops.current.t[index], true), [seek])

  // With a technology chosen, the steps go between the roles that used it
  const step = (direction: 1 | -1) => {
    for (let index = active + direction; roles[index]; index += direction) if (matches[index]) return goToRole(index)
  }
  const nextMatch = () => {
    const after = matches.findIndex((match, index) => match && index > active)
    goToRole(after === -1 ? matches.indexOf(true) : after)
  }
  const toggleLook = (on: boolean) => {
    if (on) setLookAround(true)
    else leave()
  }
  const reset = () => {
    setTech(null)
    seek(0, true)
  }
  useShortcut('n', 'Next role', () => step(1))
  useShortcut('p', 'Previous role', () => step(-1))
  useShortcut('l', 'Look around', () => gl && toggleLook(!lookAround))
  useShortcut('r', 'Reset', reset)

  // While looking around, the side arrows turn the helix and Escape goes back
  useEffect(() => {
    if (!lookAround) return
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof Element && event.target.matches('select, [role="slider"]')) return
      if (event.key === 'Escape') leave()
      const turn = event.key === 'ArrowLeft' ? -1 : event.key === 'ArrowRight' ? 1 : 0
      if (!turn) return
      event.preventDefault()
      view.set({ yaw: view.yaw + turn * KEY_TURN })
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [lookAround, leave, view])

  const startLook = useCallback(() => setLookAround(true), [])
  const onSceneError = useCallback(() => setFailed(true), [])

  const ledger = (
    <Ledger
      label="Career in numbers"
      rows={[
        { key: 'Roles', value: stats.roles },
        { key: 'Years', value: todayMs ? stats.years.toFixed(1) : '\u00a0' },
        { key: 'Companies', value: stats.companies },
        { key: 'Technologies', value: stats.technologies }
      ]}
    />
  )

  return (
    <>
      <ScrollLayout
        className={gl === false ? 'timeline timeline-nogl' : 'timeline'}
        visual={
          gl !== false && (
            <div className="timeline-stage">
              {gl && (
                <SceneBoundary onError={onSceneError}>
                  <Scene
                    roles={roles}
                    calc={calc}
                    view={view}
                    active={active}
                    tech={tech}
                    lookAround={lookAround}
                    onLookAround={startLook}
                    onRole={goToRole}
                    onError={onSceneError}
                  />
                </SceneBoundary>
              )}
              {ledger}
              <div className="timeline-look demo-chrome">
                <Toggle label="Look around" checked={lookAround} onChange={toggleLook} />
                {lookAround && (
                  <p>
                    Drag to turn<span>, scroll to return</span>
                  </p>
                )}
              </div>
            </div>
          )
        }>
        <div className="timeline-lede">{ledger}</div>
        <div ref={barRef} className="timeline-bar">
          <Select label="Technology" value={tech ?? ''} options={TECHNOLOGY_OPTIONS} onChange={value => setTech(value || null)} />
          {tech && <Button onClick={nextMatch}>Next match</Button>}
          <Button onClick={reset}>Reset</Button>
          <p role="status" className="demo-visually-hidden">
            {tech ? `${matches.filter(Boolean).length} of ${roles.length} roles used ${tech}` : ''}
          </p>
        </div>
        <ol ref={listRef} className="timeline-roles">
          {roles.map((role, index) => (
            <li key={role.id} id={role.id}>
              <RoleArticle
                role={role}
                active={index === active}
                match={tech ? matches[index] : null}
                tech={tech}
                onTech={setTech}
              />
            </li>
          ))}
        </ol>
        <YearRail roles={roles} calc={calc} active={active} matches={tech ? matches : null} onSeek={seek} fillRef={fillRef} />
      </ScrollLayout>
      <Notes slug="timeline">
        <NotesSection title="What you are looking at">
          <p>
            My work since 2017, wound around a helix. Height is time and one turn is three years. Each diamond is the
            start of a role, and the lit stretch is how long the role in view lasted. The short ticks are weeks, the
            longer ones months and the longest years. A ring marks a move to a new city, and a dotted arc joins a role to
            the last one that shared a technology.
          </p>
          <p>
            Scroll to climb, or use the year rail at the right edge. Choose a technology, above the list or in any role,
            to light the roles that used it. Drag the helix to step back and turn it, and click a diamond to go to that
            role.
          </p>
          <p>
            From the keyboard, N and P go to the next and previous role, and R goes back to the start. L steps back to see
            the whole helix, where the left and right arrow keys turn it and Escape returns. The year rail takes the arrow
            keys, Home and End.
          </p>
        </NotesSection>
        <NotesSection title="How it works">
          <p>
            The list is the timeline and the helix is its illustration. The roles are plain HTML, on screen before the
            code that draws the helix has loaded, and the page is complete without WebGL.
          </p>
          <p>
            The scroll position is turned into a date, and the date into a point on the helix. Every role gets at least a
            screen of scrolling, so one of three months is not skipped beside one of four years. The camera follows on a
            damped spring and always turns the short way round, so a jump of several years rises past the turns between
            instead of spinning through them.
          </p>
          <p>
            Five shaders draw the scene in five calls. The glow is not a blur laid over the picture: each pixel near the
            lit stretch is shaded by its distance from the thread, and where two lights overlap the brighter one wins, so
            a tight turn never burns out. Nothing is drawn while nothing moves.
          </p>
        </NotesSection>
        <NotesSource
          files={[
            'src/components/demo/timeline/CareerTimeline.tsx',
            'src/components/demo/timeline/helix.ts',
            'src/components/demo/timeline/shaders.ts',
            'src/lib/resume-data-loader.ts'
          ]}
        />
      </Notes>
    </>
  )
}
