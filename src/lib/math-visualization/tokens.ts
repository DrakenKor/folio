// A canvas cannot read CSS custom properties, so these mirror the tokens in
// src/app/(demos)/demos.css. They add no colour of their own.
export const COLORS = {
  black: '#000000',
  white: '#ffffff',
  dim: '#8b8b8b',
  bone: '#d1d1d1',
  line: 'rgba(255, 255, 255, 0.12)',
  teal: '#5eead4',
  amber: '#facc15',
  pink: '#ff5b8d'
}

export const rgb = (hex: string): [number, number, number] => [
  parseInt(hex.slice(1, 3), 16),
  parseInt(hex.slice(3, 5), 16),
  parseInt(hex.slice(5, 7), 16)
]

// A small seeded generator, so a shuffle or a set of weights can be repeated
export const mulberry32 = (seed: number) => {
  let state = seed >>> 0
  return () => {
    state = (state + 0x6d2b79f5) >>> 0
    let t = state
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

// The colour `t` of the way from one to the other
export const mix = (from: string, to: string, t: number) => {
  const a = rgb(from)
  const b = rgb(to)
  return `rgb(${a.map((channel, i) => Math.round(channel + (b[i] - channel) * t)).join(', ')})`
}

export const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value))

export const easeInOut = (t: number) => (t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2)
export const easeOut = (t: number) => 1 - Math.pow(1 - t, 3)

// Where the chrome sits over the stage, in CSS pixels: the bar and the tabs
// along the top, the rail down the right
export const TOP = 116
export const RAIL = 368
export const GUTTER = 24
export const PHONE_GUTTER = 16
// Room for the shell's "Paused. Play" pill, which sits at the bottom centre
export const PILL = 56
const WIDE = 1080

/**
 * Where an inset sits over the stage, in CSS pixels: beside the rail at the
 * bottom on a wide stage, under the tabs on a narrow one.
 */
export function insetSlot(stage: { width: number; height: number; phone: boolean }, width: number, height: number) {
  if (stage.width >= WIDE) return { x: stage.width - RAIL - width, y: stage.height - GUTTER - PILL - height, width, height }
  const scale = Math.min(1, (stage.width * 0.42) / width)
  return { x: stage.phone ? PHONE_GUTTER : GUTTER, y: TOP, width: width * scale, height: height * scale }
}
