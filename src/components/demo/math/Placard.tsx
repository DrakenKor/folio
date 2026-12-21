'use client'

import { useEffect, useState } from 'react'
import { useIsPhone } from '@/components/demo/Rail'
import { Placard as PlacardText } from '@/types/math-visualization'

/**
 * The wall label beside an exhibit: its title, its formula and two sentences.
 * On a phone or a short window the sentences start folded away, so the
 * exhibit keeps the room.
 */
export function Placard({ title, formula, text }: PlacardText) {
  const phone = useIsPhone()
  const short = useShort()
  // null until the visitor folds or unfolds it themselves
  const [chosen, setChosen] = useState<boolean | null>(null)
  const open = chosen ?? !(phone || short)

  return (
    <div className="math-placard">
      <details open={open}>
        <summary
          onClick={event => {
            event.preventDefault()
            setChosen(!open)
          }}>
          <h2>{title}</h2>
          <span className="math-placard-formula">{formula}</span>
          <span className="math-placard-fold">{open ? 'Less' : 'More'}</span>
        </summary>
        <p>{text}</p>
      </details>
    </div>
  )
}

const SHORT = '(max-height: 719px)'

function useShort(): boolean {
  const [short, setShort] = useState(false)
  useEffect(() => {
    const query = window.matchMedia(SHORT)
    const update = () => setShort(query.matches)
    update()
    query.addEventListener('change', update)
    return () => query.removeEventListener('change', update)
  }, [])
  return short
}
