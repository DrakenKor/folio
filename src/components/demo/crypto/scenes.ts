// Where every diamond goes. Each function turns one chapter's state into a
// scene for the gem field and says what lies under the pointer.

import type { GemSpec, LineSpec, Pulse, Scene, TextSpec, Tone } from './gemField'

export interface Frame {
  width: number
  height: number
  ratio: number
  // The readout list is over the bottom left corner
  ledger: boolean
}

export interface Placement {
  scene: Scene
  // What is at this point: a byte of the digest, a bit of the ciphertext or a column of the chart
  hit: (x: number, y: number) => number | null
  pulses?: Pulse[]
}

const LEDGER_SPACE = 136
// The shaded diamonds keep this share of their cell, so neighbours almost touch
const FILL = 0.4

const spaceIn = ({ width, height, ledger }: Frame) => {
  const compact = height < 420
  const side = width < 500 ? 16 : 32
  const top = compact ? 12 : 32
  return { compact, side, top, bottom: height - (ledger ? LEDGER_SPACE : compact ? 12 : 28), inner: width - 2 * side, text: compact ? 11 : 13 }
}

const snapper = (ratio: number) => ({
  snap: (value: number) => Math.round(value * ratio) / ratio,
  // Whole backing pixels, so the gaps between gems are all the same
  cell: (value: number) => Math.max(1, Math.floor(value * ratio)) / ratio
})

export const bitsOf = (bytes: Uint8Array) => {
  const bits = new Uint8Array(bytes.length * 8)
  for (let index = 0; index < bits.length; index += 1) bits[index] = (bytes[index >> 3] >> (7 - (index & 7))) & 1
  return bits
}

const hexOf = (byte: number) => byte.toString(16).padStart(2, '0')
const binaryOf = (byte: number) => byte.toString(2).padStart(8, '0').replace(/(.{4})/, '$1 ')

/* ── 1. The digest ── */

export interface WallState {
  digest: Uint8Array
  // Bits that changed in the last edit, or null before there is one
  count: number | null
  // The count of every edit so far
  history: number[]
  // The digest byte being pointed at
  hot: number | null
}

/** One diamond per bit, 16 wide for 256 bits and 8 wide for 32, over a scale that marks how many each edit changed. */
export function wallScene(frame: Frame, { digest, count, history, hot }: WallState): Placement {
  const space = spaceIn(frame)
  const { snap, cell: whole } = snapper(frame.ratio)
  const bits = bitsOf(digest)
  const columns = bits.length > 32 ? 16 : 8
  const rows = bits.length / columns
  const foot = space.compact ? 42 : 66
  const height = space.bottom - space.top - foot
  const cell = whole(Math.min(space.inner / columns, height / rows, columns === 16 ? 40 : 60))
  const left = snap((frame.width - cell * columns) / 2)
  const top = snap(space.top + Math.max(0, height - cell * rows) / 2)
  const r = cell * FILL

  const gems: GemSpec[] = Array.from(bits, (bit, index) => {
    const column = index % columns
    const row = Math.floor(index / columns)
    return {
      id: `g${index}`,
      x: left + column * cell + cell / 2,
      y: top + row * cell + cell / 2,
      r: index >> 3 === hot ? r * 1.16 : r,
      on: bit === 1,
      alpha: hot === null || index >> 3 === hot ? 1 : 0.6
    }
  })

  // As wide as the wall, or wider where the wall is too narrow for the words
  const reach = Math.max(cell * columns - cell + 2 * r, Math.min(space.inner, 340)) / 2
  const from = snap(frame.width / 2 - reach)
  const to = snap(frame.width / 2 + reach)
  const line = top + cell * rows
  const text = line + (space.compact ? 18 : 26)
  const scale = snap(line + (space.compact ? 33 : 44)) + 0.5 / frame.ratio
  const along = (bit: number) => from + ((to - from) * bit) / bits.length
  const level = (x0: number, x1: number, y0: number, y1: number) => [x0, y0, x0, y0, x1, y1, x1, y1]

  const marks = new Set(history.slice(-60))
  const lines: LineSpec[] = [
    { id: 'scale', path: level(from, to, scale, scale), tone: 'dim', alpha: 0.6 },
    ...[0, bits.length / 2, bits.length].map(bit => ({ id: `end${(bit / bits.length) * 2}`, path: level(along(bit), along(bit), scale - 4, scale + 4), tone: 'dim' as const })),
    ...[...marks].map(bit => ({ id: `mark${bits.length}-${bit}`, path: level(along(bit), along(bit), scale - 7, scale + 7), tone: 'plain' as const, alpha: 0.35 }))
  ]
  if (count !== null) gems.push({ id: 'marker', x: along(count), y: scale, r: space.compact ? 5 : 6.5, on: true, tone: 'change', fixed: true })

  const texts: TextSpec[] = []
  const say = (id: string, value: string, x: number, align: CanvasTextAlign, tone: Tone) => texts.push({ id, text: value, x, y: text, size: space.text, align, tone })
  if (hot !== null && hot < digest.length) {
    say('count', `Byte ${hot + 1} of ${digest.length} is ${hexOf(digest[hot])}`, from, 'left', 'plain')
    say('share', binaryOf(digest[hot]), to, 'right', 'dim')
  } else if (count === null) {
    say('count', space.compact ? 'Change a letter, or tap here' : 'Change a letter, or click the wall', from, 'left', 'dim')
    say('share', `${bits.length} bits`, to, 'right', 'plain')
  } else {
    say('count', `${count} of ${bits.length} bits changed`, from, 'left', 'plain')
    say('share', `${((count / bits.length) * 100).toFixed(1)}%`, to, 'right', 'plain')
  }
  if (!space.compact) {
    const under = scale + 22
    texts.push(
      { id: 'none', text: 'none', x: from, y: under, size: 12, align: 'left' },
      { id: 'half', text: 'half', x: along(bits.length / 2), y: under, size: 12, align: 'center' },
      { id: 'all', text: 'all', x: to, y: under, size: 12, align: 'right' }
    )
  }

  return {
    scene: { kind: 'wall', gems, lines, texts },
    hit: (x, y) => {
      const column = Math.floor((x - left) / cell)
      const row = Math.floor((y - top) / cell)
      return column < 0 || row < 0 || column >= columns || row >= rows ? null : (row * columns + column) >> 3
    }
  }
}

/* ── 2. The sealed message ── */

export interface VaultState {
  // What the block at the foot shows: the message, or its ciphertext as it stands
  bytes: Uint8Array
  ciphertext: boolean
  sealed: boolean
  // Bytes as they were sealed, to mark the bits changed since
  original: Uint8Array | null
  // Positions of the two real locks among the eight
  locks: { tag: number; post: number } | null
  tag: string
  // The tag the reader's key was issued for
  readerTag: string | null
  outcome: 'opened' | 'altered' | 'wrong-key' | 'wrong-email' | null
  // Counts the visitor's actions; `last` is the latest
  beat: number
  last: 'seal' | 'issue' | 'unseal' | null
  caption: string
  hot: number | null
}

const LOCKS = 8
const TAG_BITS = 128

/** Keys above, eight locks between, the reader below them, and the message itself as a block of bits. */
export function vaultScene(frame: Frame, state: VaultState, play: boolean): Placement {
  const space = spaceIn(frame)
  const { snap, cell: whole } = snapper(frame.ratio)
  const { ciphertext, sealed, locks, outcome } = state
  const small = space.compact || frame.width < 420
  const size = small ? 11 : 12
  const height = space.bottom - space.top
  const centre = snap(frame.width / 2)
  // A short stage has no room under the reader's key, so its label goes beside it
  const low = small || height < 470
  const key = small ? 8 : low ? 11 : 15
  const big = small ? 10 : low ? 15 : 22
  const lock = small ? 7 : low ? 9 : 12

  const row = (share: number) => snap(space.top + height * share)
  const masterY = row(0) + big
  const keysY = row(space.compact ? 0.2 : 0.17)
  const locksY = row(space.compact ? 0.38 : 0.32)
  const contentY = row(space.compact ? 0.54 : 0.46)
  const spread = Math.min(space.inner * 0.2, 130)
  const step = snap(Math.min((space.inner * (small ? 0.7 : 0.78)) / LOCKS, 56))
  const lockX = (index: number) => centre + (index - (LOCKS - 1) / 2) * step
  const readerX = snap(Math.max(space.side + (small ? 10 : 48), centre - Math.max(spread * 1.9, step * 3.5)))

  // The delays follow the pulses, so each part changes as its pulse arrives
  const seal = play && state.last === 'seal'
  const unseal = play && state.last === 'unseal'
  const at = (ms: number) => (seal || unseal ? ms : 0)

  const gems: GemSpec[] = []
  const lines: LineSpec[] = []
  const texts: TextSpec[] = []
  const pulses: Pulse[] = []

  // The block of bits
  const bits = bitsOf(state.bytes)
  const checkBits = ciphertext ? Math.min(TAG_BITS, bits.length) : 0
  const bodyBits = bits.length - checkBits
  const blockTop = row(space.compact ? 0.66 : 0.56)
  const blockHeight = space.bottom - blockTop - (space.compact ? 18 : 30)
  let columns = 32
  let cell = 0
  for (const option of [16, 32, 64, 128]) {
    const rows = Math.ceil(bodyBits / option) + checkBits / option + (checkBits ? 0.6 : 0)
    const fits = Math.min(space.inner / option, blockHeight / Math.max(1, rows), small ? 11 : 17)
    // 32 to a row unless another width makes the bits clearly bigger
    if (fits > cell * (columns === 32 && !space.compact ? 1.15 : 1)) {
      cell = fits
      columns = option
    }
  }
  cell = whole(cell)
  const bodyRows = Math.ceil(bodyBits / columns)
  const left = snap((frame.width - cell * columns) / 2)
  const placeBit = (index: number) => {
    const inCheck = index >= bodyBits
    const within = inCheck ? index - bodyBits : index
    const line = Math.floor(within / columns) + (inCheck ? bodyRows : 0)
    return { x: left + (within % columns) * cell + cell / 2, y: snap(blockTop + line * cell + (inCheck ? cell * 0.6 : 0)) + cell / 2, line }
  }
  const before = ciphertext && state.original ? bitsOf(state.original) : null
  const altered = before ? bits.findIndex((bit, index) => bit !== before[index]) : -1
  const origin = altered >= 0 ? placeBit(altered) : null
  const reached = seal ? 620 : unseal && (outcome === 'opened' || outcome === 'altered') ? 760 : 0
  bits.forEach((bit, index) => {
    const { x, y, line } = placeBit(index)
    const changed = !!before && bit !== before[index]
    const spreadFrom = origin ? Math.hypot(x - origin.x, y - origin.y) * 0.9 : line * 22 + (index % columns) * 3
    gems.push({
      id: `g${index}`,
      x,
      y,
      r: changed ? Math.max(cell * FILL * 1.3, 5) : cell * FILL,
      on: bit === 1,
      tone: changed ? 'change' : 'plain',
      alpha: state.hot === null || index >> 3 === state.hot ? 1 : 0.3,
      delay: reached ? reached + spreadFrom : 0,
      beat: outcome === 'altered' ? state.beat : 0
    })
  })

  // Keys, locks and the curves between them
  const node = (id: string, x: number, y: number, r: number, on: boolean, extra: Partial<GemSpec> = {}) =>
    gems.push({ id, x, y, r, on, fixed: true, ...extra })
  const label = (id: string, text: string, x: number, y: number, align: CanvasTextAlign, tone: Tone = 'dim', extra: Partial<TextSpec> = {}) =>
    texts.push({ id, text, x, y: y + size * 0.36, size, align, tone, ...extra })
  const gap = low ? 4 : 7
  const drop = (x0: number, y0: number, x1: number, y1: number) => [x0, y0, x0, (y0 + y1) / 2, x1, (y0 + y1) / 2, x1, y1]

  const tagX = centre - spread
  const postX = centre + spread
  const masterPaths = { tag: drop(centre, masterY + big + gap, tagX, keysY - key - gap), post: drop(centre, masterY + big + gap, postX, keysY - key - gap) }
  const idle = 0.28
  const used = outcome === 'opened' || outcome === 'altered'
  const derived: Partial<LineSpec> = { tone: sealed ? 'plain' : 'dim', alpha: sealed ? (used ? 0.35 : 0.7) : idle }

  node('master', centre, masterY, big, true)
  lines.push({ id: 'to-tag', path: masterPaths.tag, ...derived }, { id: 'to-post', path: masterPaths.post, ...derived })
  node('tag', tagX, keysY, key, sealed, { delay: at(seal ? 260 : 0) })
  node('post', postX, keysY, key, sealed, { delay: at(seal ? 260 : 0) })
  label('master', 'master secret', centre + big + 12, masterY, 'left', 'plain')
  label('hkdf', 'HKDF', centre, (masterY + big + keysY) / 2 + (small ? 4 : 10), 'center')
  label('tag', `${state.tag} key`, tagX - key - 10, keysY, 'right', sealed ? 'plain' : 'dim')
  label('post', 'post key', postX + key + 10, keysY, 'left', sealed ? 'plain' : 'dim')

  const missed = outcome === 'wrong-key'
  for (let index = 0; index < LOCKS; index += 1) {
    const real = !!locks && (index === locks.tag || index === locks.post)
    node(`lock${index}`, lockX(index), locksY, lock, real, {
      delay: seal ? 440 + index * 24 : unseal && missed ? 300 + index * 70 : 0,
      alpha: sealed ? 1 : 0.4,
      beat: missed ? state.beat : 0
    })
  }
  label('locks', sealed ? '8 locks' : 'locks', lockX(LOCKS - 1) + lock + 10, locksY, 'left')

  node('content', centre, contentY, key, sealed, { delay: at(seal ? 440 : 0) })
  label('content', 'content key', centre + key + 10, contentY, 'left', sealed ? 'plain' : 'dim')
  const blockPath = [centre, contentY + key + gap, centre, contentY + key + gap, centre, blockTop - gap - 2, centre, blockTop - gap - 2]
  lines.push({ id: 'to-block', path: blockPath, tone: sealed ? 'plain' : 'dim', alpha: sealed ? 0.7 : idle })
  if (!space.compact) label('aes', 'AES-GCM', centre + 12, (contentY + key + blockTop) / 2 - 2, 'left')

  const lockPaths = locks && {
    tag: drop(tagX, keysY + key + gap, lockX(locks.tag), locksY - lock - gap),
    post: drop(postX, keysY + key + gap, lockX(locks.post), locksY - lock - gap),
    tagContent: drop(lockX(locks.tag), locksY + lock + gap, centre, contentY - key - gap),
    postContent: drop(lockX(locks.post), locksY + lock + gap, centre, contentY - key - gap)
  }
  if (locks && lockPaths) {
    const wrapped = used ? 0.35 : 0.7
    lines.push(
      { id: 'tag-lock', path: lockPaths.tag, alpha: wrapped, delay: seal ? 260 : 0 },
      { id: 'post-lock', path: lockPaths.post, alpha: wrapped, delay: seal ? 260 : 0 },
      { id: 'tag-content', path: lockPaths.tagContent, alpha: used ? 1 : 0.7, delay: seal ? 440 : 0 },
      { id: 'post-content', path: lockPaths.postContent, alpha: wrapped, delay: seal ? 440 : 0 }
    )
  }

  // The reader comes from below the locks and never meets the master secret
  if (state.readerTag) {
    const readerY = contentY
    const refused = outcome === 'wrong-key' || outcome === 'wrong-email'
    node('reader', readerX, readerY, key, true, { tone: refused ? 'change' : 'plain', beat: outcome === 'wrong-email' ? state.beat : 0 })
    if (low) {
      label('reader', 'reader’s key', readerX + key + 8, readerY - 6, 'left', 'plain')
      label('reader-tag', state.readerTag, readerX + key + 8, readerY + 7, 'left', refused ? 'change' : 'dim')
    } else {
      label('reader', 'reader’s key', readerX, readerY + key + 18, 'center', 'plain')
      label('reader-tag', state.readerTag, readerX, readerY + key + 35, 'center', refused ? 'change' : 'dim')
    }
    const start = readerY - key - gap
    if (used && lockPaths && locks) {
      const path = drop(readerX, start, lockX(locks.tag), locksY + lock + gap)
      lines.push({ id: 'reader-lock', path, alpha: 1 })
      if (unseal) pulses.push({ path, delay: 0, ms: 320 }, { path: lockPaths.tagContent, delay: 320, ms: 260 }, { path: blockPath, delay: 580, ms: 180, tone: outcome === 'altered' ? 'change' : 'plain' })
    } else if (missed) {
      // Past every lock, and none of them is this key's
      const under = locksY + lock + (low ? 8 : 16)
      const rise = drop(readerX, start, lockX(0), under)
      const along = [lockX(0), under, lockX(2), under, lockX(5), under, lockX(LOCKS - 1), under]
      lines.push({ id: 'reader-miss', path: rise, tone: 'change', alpha: 0.9 }, { id: 'reader-miss-along', path: along, tone: 'change', alpha: 0.35, delay: unseal ? 300 : 0 })
      if (unseal) pulses.push({ path: rise, delay: 0, ms: 300, tone: 'change' }, { path: along, delay: 300, ms: 560, tone: 'change' })
    }
  }
  if (seal && lockPaths) {
    pulses.push(
      { path: masterPaths.tag, delay: 0, ms: 260 },
      { path: masterPaths.post, delay: 0, ms: 260 },
      { path: lockPaths.tag, delay: 260, ms: 240 },
      { path: lockPaths.post, delay: 260, ms: 240 },
      { path: blockPath, delay: 470, ms: 170 }
    )
  }

  const blockBottom = bits.length ? placeBit(bits.length - 1).y + cell / 2 : blockTop
  const captionY = snap(space.compact ? space.bottom - 2 : blockBottom + 30)
  const pointing = state.hot !== null && state.hot < state.bytes.length
  texts.push({
    // A new outcome is said once the picture has got there
    id: pointing ? 'byte' : `say-${outcome ?? (sealed ? 'sealed' : 'plain')}`,
    delay: seal ? 620 : unseal && !pointing ? (missed ? 600 : reached + 120) : 0,
    text: pointing && state.hot !== null ? `Byte ${state.hot + 1} is ${hexOf(state.bytes[state.hot])}, ${binaryOf(state.bytes[state.hot])}` : state.caption,
    x: centre,
    y: captionY,
    size: space.text,
    align: 'center',
    tone: outcome && outcome !== 'opened' && state.hot === null ? 'change' : 'plain'
  })

  return {
    scene: { kind: 'vault', gems, lines, texts },
    pulses,
    hit: (x, y) => {
      const column = Math.floor((x - left) / cell)
      if (column < 0 || column >= columns) return null
      const body = Math.floor((y - blockTop) / cell)
      const index = body * columns + column
      if (body >= 0 && body < bodyRows) return index < bodyBits ? index : null
      const check = Math.floor((y - blockTop - (bodyRows + 0.6) * cell) / cell)
      const tail = bodyBits + check * columns + column
      return checkBits && check >= 0 && tail < bits.length ? tail : null
    }
  }
}

/* ── 3. The pattern a cipher leaves ── */

export interface Column {
  // Keeps its identity while it moves along the row
  id: string
  // Where it stands, 0 to 25
  at: number
  count: number
  // Written under the stack while it stands away from home
  foot?: string
  muted?: boolean
}

export interface PatternState {
  // 'letters' counts letters; 'offsets' counts bytes that match at each offset
  kind: 'letters' | 'offsets'
  columns: Column[]
  // How tall English would make each place, and whether only that height is marked
  expected: number[]
  level: boolean
  axis: string[]
  // Names for the filled and the hollow diamonds
  filled: string
  hollow: string
  hot: number | null
  // Shown for the column being pointed at
  detail: (at: number) => string
  caption: string | null
}

const PLACES = 26

/** Stacks of diamonds over a row of 26 places, with hollow ones where ordinary English would reach. */
export function patternScene(frame: Frame, state: PatternState): Placement {
  const space = spaceIn(frame)
  const { snap, cell: whole } = snapper(frame.ratio)
  const small = space.inner < 500
  const footHeight = space.compact ? 48 : 78
  const height = space.bottom - space.top - footHeight
  const tallest = Math.max(1, ...state.columns.map(column => column.count), ...state.expected.map(Math.ceil))
  const widest = Math.min(space.inner / PLACES, 40)
  // Below a third of the width a diamond is too small to read, so it stands for several
  const fewest = Math.max(1, Math.floor(height / Math.max(widest * 0.5, 7)))
  const each = Math.ceil(tallest / fewest)
  const tall = Math.ceil(tallest / each)
  const pitch = whole(widest)
  const rise = whole(Math.min(pitch, height / tall))
  const r = rise * 0.46
  const left = snap((frame.width - pitch * PLACES) / 2)
  const chartHeight = rise * tall
  const floor = snap(space.top + height - Math.max(0, height - chartHeight) / 2)
  const xOf = (place: number) => left + place * pitch + pitch / 2
  const yOf = (row: number) => floor - row * rise - rise / 2

  const gems: GemSpec[] = []
  const texts: TextSpec[] = []
  state.expected.forEach((expected, place) => {
    const full = expected / each
    for (let row = state.level ? Math.max(0, Math.round(full) - 1) : 0; row < (state.level ? Math.round(full) : full); row += 1) {
      const share = state.level ? 1 : Math.min(1, full - row)
      if (share < 0.08) continue
      gems.push({ id: `s${place}-${row}`, x: xOf(place), y: yOf(row), r, on: false, alpha: (state.hot === null || state.hot === place ? 0.85 : 0.35) * share, fixed: true })
    }
  })
  const loop = pitch * PLACES
  for (const column of state.columns) {
    const stack = Math.ceil(column.count / each)
    const lit = (state.hot === null || state.hot === column.at) && !column.muted
    for (let row = 0; row < stack; row += 1) {
      gems.push({ id: `g${column.id}-${row}`, x: xOf(column.at), y: yOf(row), r: r * 0.84, on: true, alpha: lit ? 1 : 0.32, loop: state.kind === 'letters' ? loop : undefined })
    }
  }

  const letter = space.compact || small ? 10 : 12
  const axisY = floor + letter + (space.compact ? 5 : 10)
  state.axis.forEach((text, place) => {
    if (state.kind === 'offsets' && small && place % 5 !== 4) return
    texts.push({ id: `a${state.kind}${place}`, text, x: xOf(place), y: axisY, size: letter, align: 'center', tone: state.hot === place ? 'plain' : 'dim' })
  })
  const footY = axisY + letter + (space.compact ? 3 : 7)
  for (const column of state.columns) {
    if (column.foot) texts.push({ id: `f${column.id}`, text: column.foot, x: xOf(column.at), y: footY, size: letter, align: 'center', tone: 'plain', loop })
  }

  const captionY = footY + (space.compact ? 18 : 30)
  const from = xOf(0) - r
  const to = xOf(PLACES - 1) + r
  if (state.hot !== null) {
    texts.push({ id: 'detail', text: state.detail(state.hot), x: from, y: captionY, size: space.text, tone: 'plain' })
  } else {
    const mark = space.compact ? 4.5 : 6
    const width = space.text * 0.6
    const start = from + mark * 2 + 7
    const second = start + state.filled.length * width + 20
    gems.push({ id: 'key-filled', x: from + mark, y: captionY - space.text * 0.34, r: mark, on: true, fixed: true })
    texts.push({ id: 'filled', text: state.filled, x: start, y: captionY, size: space.text })
    gems.push({ id: 'key-hollow', x: second + mark, y: captionY - space.text * 0.34, r: mark, on: false, fixed: true })
    texts.push({ id: 'hollow', text: state.hollow, x: second + mark * 2 + 7, y: captionY, size: space.text })
  }
  const note = state.caption ?? (each > 1 ? `one diamond for ${each}` : null)
  if (note && (!small || state.hot === null) && !(small && space.compact)) texts.push({ id: 'note', text: note, x: to, y: captionY + (small ? 20 : 0), size: space.text, align: 'right', tone: 'plain' })

  return {
    scene: { kind: state.kind, gems, lines: [], texts },
    hit: (x, y) => {
      const place = Math.floor((x - left) / pitch)
      return place < 0 || place >= PLACES || y < floor - chartHeight - rise || y > footY + 8 ? null : place
    }
  }
}
