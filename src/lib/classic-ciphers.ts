// Classical ciphers, a breaker for each, and two measuring helpers.

const A = 65
const LETTERS = 26

// Relative frequency of each letter in English text, percent, a to z
export const ENGLISH_FREQUENCIES = [
  8.167, 1.492, 2.782, 4.253, 12.702, 2.228, 2.015, 6.094, 6.966, 0.153, 0.772, 4.025, 2.406,
  6.749, 7.507, 1.929, 0.095, 5.987, 6.327, 9.056, 2.758, 0.978, 2.36, 0.15, 1.974, 0.074
]

// How often one character follows another in English, a to z and then a space.
// Row is the first character, column the second, each digit is base 36 and
// stands for log10 of the probability: digit / 7 - 5. Counted from the public
// posts on this blog.
const PAIRS =
  'borpclnbo9lsoudo7sqtnmhfobs' +
  'taaavaddqkatddsdaonjshaaqao' +
  'uanft6btp6ppaaui6omsn666p6o' +
  'rfaludlhsbblggpi6mqcohegm6w' +
  'qgpqomijkddonrinktsphnkml7w' +
  'r999sq99t99pe9u99rfpp999j9u' +
  'qf9cufnrq99phpof9qpfo999j9w' +
  'ug9gx666s66hihrd6nhmk696i6s' +
  'mlropoo595jqovskbott9o5h5ll' +
  'shkhvhhhqhhhkhuphhshvhhhhhk' +
  'libkwnlhrbbmbpjjbbsgmhhblbv' +
  'riequl99t6gsjdsj6jonoijbs6t' +
  'undivg88r88jojts88o8o8b8i8t' +
  'pcqtsjsdn8jmglqfacrtlkabl5v' +
  'lllpkqmdlfkpquno4tppsnqfjbs' +
  't8flubekq8btg8sq8tqop888f8r' +
  'eeeeeeeeehekeeeqeeeezekeeej' +
  'rcmovhkdr5ojlnsh5nqpnne5p5u' +
  'o9mctf8pq4kjkfpmbaptockdm4x' +
  'qci8sc9vs44lcere4ppmn4k4m4v' +
  'pnqosgo7p7drpshp7tttc777hbp' +
  'taaayahauaaaaaoaaaaadaaadah' +
  's99es99us9ck9rt99spf9999f9s' +
  'sipeteekseeeeeiveeiteeeeieu' +
  'iglfo999l99kmkrj9csme9g999y' +
  'uiiixiioqiiliipiiiiiiiiiint' +
  'tprpoplnrilopoqplqrtmkq8kb1'
const SYMBOLS = LETTERS + 1
const SPACE = LETTERS
const PAIR_SCORES = Float64Array.from(PAIRS, digit => parseInt(digit, 36) / 7 - 5)

const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

// Applies a letter-to-letter map, keeping case and leaving everything else alone
function mapLetters(text: string, map: (index: number) => number): string {
  return text.replace(/[a-z]/gi, char => {
    const base = char <= 'Z' ? A : A + 32
    return String.fromCharCode(base + map(char.charCodeAt(0) - base))
  })
}

export function caesarEncrypt(text: string, shift: number): string {
  return mapLetters(text, index => (((index + shift) % LETTERS) + LETTERS) % LETTERS)
}

export function caesarDecrypt(text: string, shift: number): string {
  return caesarEncrypt(text, -shift)
}

/** Share of each letter a to z among the letters of the text (all zero if there are none). */
export function letterFrequencies(text: string): number[] {
  const counts = new Array<number>(LETTERS).fill(0)
  let total = 0
  for (const match of text.toLowerCase().matchAll(/[a-z]/g)) {
    counts[match[0].charCodeAt(0) - A - 32] += 1
    total += 1
  }
  return counts.map(count => (total ? count / total : 0))
}

/** Chi-squared distance of the text from English: lower is more English-like. */
function englishScore(text: string): number {
  const observed = letterFrequencies(text)
  return observed.reduce((sum, share, index) => {
    const expected = ENGLISH_FREQUENCIES[index] / 100
    return sum + (share - expected) ** 2 / expected
  }, 0)
}

/** Tries all 26 shifts. `scores[shift]` is the distance of that decryption from English. */
export function breakCaesar(ciphertext: string): { shift: number; scores: number[] } {
  const scores = Array.from({ length: LETTERS }, (_, shift) => englishScore(caesarDecrypt(ciphertext, shift)))
  return { shift: scores.indexOf(Math.min(...scores)), scores }
}

export interface SubstitutionBreak {
  // map[c] is the plain letter read for cipher letter c. Each entry improves on the one before.
  steps: Uint8Array[]
  // Keys scored
  tried: number
}

/**
 * Breaks a substitution from the text alone. It starts by matching letters to
 * English by how common they are, then swaps two at a time and keeps any swap
 * whose letter pairs look more like English. Restarts from a shuffled copy of
 * the best key get it out of dead ends.
 */
export function breakSubstitution(ciphertext: string, restarts = 60): SubstitutionBreak {
  const text = ciphertext.toLowerCase().replace(/[’']/g, '').replace(/[^a-z]+/g, ' ')
  const symbol = (index: number) => (text[index] === ' ' ? SPACE : text.charCodeAt(index) - A - 32)
  const pairs = new Float64Array(SYMBOLS * SYMBOLS)
  const counts = new Float64Array(LETTERS)
  for (let index = 0; index < text.length; index += 1) {
    if (symbol(index) !== SPACE) counts[symbol(index)] += 1
    if (index) pairs[symbol(index - 1) * SYMBOLS + symbol(index)] += 1
  }

  const order = (weight: ArrayLike<number>) => Array.from({ length: LETTERS }, (_, letter) => letter).sort((a, b) => weight[b] - weight[a])
  const english = order(ENGLISH_FREQUENCIES)
  const start = new Uint8Array(SYMBOLS)
  start[SPACE] = SPACE
  order(counts).forEach((letter, rank) => (start[letter] = english[rank]))

  // Score of every pair that touches cipher letters a or b
  const touching = (map: Uint8Array, a: number, b: number) => {
    let sum = 0
    for (let other = 0; other < SYMBOLS; other += 1) {
      sum += pairs[a * SYMBOLS + other] * PAIR_SCORES[map[a] * SYMBOLS + map[other]]
      sum += pairs[b * SYMBOLS + other] * PAIR_SCORES[map[b] * SYMBOLS + map[other]]
      if (other === a || other === b) continue
      sum += pairs[other * SYMBOLS + a] * PAIR_SCORES[map[other] * SYMBOLS + map[a]]
      sum += pairs[other * SYMBOLS + b] * PAIR_SCORES[map[other] * SYMBOLS + map[b]]
    }
    return sum
  }
  const swap = (map: Uint8Array, a: number, b: number) => {
    const held = map[a]
    map[a] = map[b]
    map[b] = held
  }

  // A fixed seed, so the same ciphertext always gives the same answer
  let seed = 7
  const random = (below: number) => {
    seed = (Math.imul(seed, 1103515245) + 12345) >>> 0
    return (seed >>> 8) % below
  }

  const steps = [start.slice()]
  let best = start
  let bestScore = 0
  let tried = 1
  for (let round = 0; round < restarts; round += 1) {
    const map = best.slice()
    let score = bestScore
    const move = (a: number, b: number) => {
      const before = touching(map, a, b)
      swap(map, a, b)
      return touching(map, a, b) - before
    }
    if (round) {
      for (let index = 0; index < 5 * (1 + (round % 3)); index += 1) {
        const a = random(LETTERS)
        const b = random(LETTERS)
        if (a !== b) score += move(a, b)
      }
    }
    for (let improved = true; improved; ) {
      improved = false
      for (let a = 0; a < LETTERS - 1; a += 1) {
        for (let b = a + 1; b < LETTERS; b += 1) {
          if (!counts[a] && !counts[b]) continue
          const gain = move(a, b)
          tried += 1
          if (gain > 1e-9) {
            score += gain
            improved = true
            if (!round) steps.push(map.slice())
          } else {
            swap(map, a, b)
          }
        }
      }
    }
    if (score > bestScore + 1e-9) {
      best = map
      bestScore = score
      if (round) steps.push(map.slice())
    }
  }
  return { steps, tried }
}

export function isSubstitutionKey(key: string): boolean {
  return /^[a-z]{26}$/i.test(key) && new Set(key.toLowerCase()).size === LETTERS
}

// Key letter i replaces alphabet letter i
export function substitutionEncrypt(text: string, key: string): string {
  const lower = key.toLowerCase()
  return mapLetters(text, index => lower.charCodeAt(index) - A - 32)
}

export function substitutionDecrypt(text: string, key: string): string {
  const lower = key.toLowerCase()
  return mapLetters(text, index => lower.indexOf(String.fromCharCode(A + 32 + index)))
}

export function xorEncrypt(text: string, key: string): Uint8Array {
  const keyBytes = textEncoder.encode(key)
  return textEncoder.encode(text).map((byte, index) => byte ^ keyBytes[index % keyBytes.length])
}

export function xorDecrypt(data: Uint8Array, key: string): string {
  const keyBytes = textEncoder.encode(key)
  return textDecoder.decode(data.map((byte, index) => byte ^ keyBytes[index % keyBytes.length]))
}

/** Positions where the bytes match themselves slid along by `offset`. */
export function matchesAtOffset(data: Uint8Array, offset: number): number {
  let count = 0
  for (let index = offset; index < data.length; index += 1) if (data[index] === data[index - offset]) count += 1
  return count
}

// Log probability of a byte in English text: a space, a letter, common marks, then anything else
const BYTE_SCORES = Float64Array.from({ length: 256 }, (_, byte) => {
  const letter = (byte | 32) - A - 32
  if (byte === 32) return Math.log(0.18)
  if (byte > 64 && letter >= 0 && letter < LETTERS) return Math.log((ENGLISH_FREQUENCIES[letter] / 100) * (byte & 32 ? 0.75 : 0.03))
  if (byte === 44 || byte === 46) return Math.log(0.01)
  if ([10, 33, 34, 39, 45, 63].includes(byte)) return Math.log(0.002)
  if (byte >= 48 && byte <= 57) return Math.log(0.001)
  return Math.log(byte > 32 && byte < 127 ? 0.0002 : 0.000002)
})

export interface XorBreak {
  key: Uint8Array
  // Key bytes scored
  tried: number
}

/**
 * Breaks a repeating XOR key. For each length up to `longest`, every key byte
 * is the one of 256 that leaves its share of the text reading most like
 * English. A longer key always fits a little better, so each extra byte has to
 * earn its place.
 */
export function breakXor(data: Uint8Array, longest = 26): XorBreak {
  let best = { key: new Uint8Array(1), score: -Infinity }
  let tried = 0
  for (let length = 1; length <= Math.min(longest, Math.max(1, data.length >> 2)); length += 1) {
    const key = new Uint8Array(length)
    let score = -length * Math.log(256)
    for (let column = 0; column < length; column += 1) {
      let top = -Infinity
      for (let byte = 0; byte < 256; byte += 1) {
        let sum = 0
        for (let index = column; index < data.length; index += length) sum += BYTE_SCORES[data[index] ^ byte]
        if (sum > top) {
          top = sum
          key[column] = byte
        }
      }
      tried += 256
      score += top
    }
    if (score > best.score) best = { key, score }
  }
  return { key: best.key, tried }
}

export function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Shannon entropy in bits per Unicode code point. */
export function shannonEntropy(text: string): number {
  const counts = new Map<string, number>()
  let total = 0
  for (const point of text) {
    counts.set(point, (counts.get(point) ?? 0) + 1)
    total += 1
  }
  let sum = 0
  for (const count of counts.values()) sum += (count / total) * Math.log2(count / total)
  return 0 - sum
}

/** Number of bits that differ between two equal-length byte strings. */
export function bitDifference(left: Uint8Array, right: Uint8Array): number {
  let count = 0
  for (let index = 0; index < left.length; index += 1) {
    let diff = left[index] ^ right[index]
    while (diff) {
      count += diff & 1
      diff >>= 1
    }
  }
  return count
}
