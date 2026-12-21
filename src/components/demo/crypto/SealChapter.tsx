'use client'

import { Dispatch, FormEvent, SetStateAction, memo, useRef, useState } from 'react'
import { useShortcut } from '@/components/demo/DemoShell'
import { LedgerRow } from '@/components/demo/Ledger'
import { Actions, Button, Segmented } from '@/components/demo/controls'
import { toHex } from '@/lib/classic-ciphers'
import {
  FolioKeyError,
  SealedPost,
  UnlockGrants,
  derivePostKey,
  deriveTagKey,
  fromBase64Url,
  generateMasterSecret,
  issueKey,
  openKey,
  sealPost,
  toBase64Url,
  unsealPost
} from '@/lib/folio-crypto'
import type { VaultState } from './scenes'
import { TextField } from './TextField'

type Tag = 'friends' | 'family' | 'work'

export interface SealState {
  message: string
  // The tag the message is locked for
  tag: Tag
  email: string
  // The tag the next key is issued for
  keyTag: Tag
  sealed: SealedPost | null
  // The ciphertext as it stands, and as it was sealed
  body: Uint8Array | null
  original: Uint8Array | null
  locks: { tag: number; post: number } | null
  key: { text: string; email: string; tag: Tag } | null
  outcome: VaultState['outcome']
  // The message as the reader recovered it
  opened: string | null
  openMs: number
  errors: { seal?: string; issue?: string; unseal?: string }
  beat: number
  last: VaultState['last']
}

const SLUG = 'demo-message'
const TAGS: { value: Tag; label: string }[] = [
  { value: 'friends', label: 'friends' },
  { value: 'family', label: 'family' },
  { value: 'work', label: 'work' }
]
const encoder = new TextEncoder()
const decoder = new TextDecoder()

export const initialSeal: SealState = {
  message: 'Meet me by the old stone bridge.',
  tag: 'friends',
  email: 'reader@example.com',
  keyTag: 'friends',
  sealed: null,
  body: null,
  original: null,
  locks: null,
  key: null,
  outcome: null,
  opened: null,
  openMs: 0,
  errors: {},
  beat: 0,
  last: null
}

// What follows from the seal, and goes when there is a new message to seal
const UNSEALED = { sealed: null, body: null, original: null, locks: null, outcome: null, opened: null, errors: {} } satisfies Partial<SealState>

// A lock belongs to a key if that key cannot open the post without it
async function findLock(sealed: SealedPost, grants: UnlockGrants): Promise<number> {
  for (let index = 0; index < sealed.locks.length; index += 1) {
    const without = { ...sealed, locks: sealed.locks.filter((_, other) => other !== index) }
    if ((await unsealPost(without, grants)) === null) return index
  }
  throw new Error('No lock belongs to this key.')
}

export const flippedBits = ({ body, original }: SealState) => {
  let count = 0
  if (body && original) for (let index = 0; index < body.length; index += 1) for (let diff = body[index] ^ original[index]; diff; diff &= diff - 1) count += 1
  return count
}

/** Flips one bit of the ciphertext. Flipping it again puts it back. */
export const flipBit = (state: SealState, bit: number): SealState => {
  if (!state.body) return state
  const body = state.body.slice()
  const at = bit % (body.length * 8)
  body[at >> 3] ^= 128 >> (at & 7)
  return { ...state, body, outcome: null, opened: null, last: null, errors: { ...state.errors, unseal: undefined } }
}

function captionOf(state: SealState, available: boolean): string {
  if (!available) return 'Sealing needs crypto.subtle'
  if (!state.sealed) return state.message ? 'The message in plain bits, not sealed yet' : 'Nothing to seal yet'
  if (state.outcome === 'opened') return 'Opened with the reader’s key'
  if (state.outcome === 'altered') return 'The check failed, so nothing opens'
  if (state.outcome === 'wrong-key') return 'None of the 8 locks is for this key'
  if (state.outcome === 'wrong-email') return 'This key belongs to another email'
  const flipped = flippedBits(state)
  if (flipped) return `${flipped} ${flipped === 1 ? 'bit' : 'bits'} flipped since it was sealed`
  return 'Sealed. Press a diamond to flip its bit'
}

export function vaultOf(state: SealState, available: boolean, hot: number | null): VaultState {
  const opened = state.outcome === 'opened'
  return {
    bytes: state.body && !opened ? state.body : encoder.encode(opened ? (state.opened ?? '') : state.message),
    ciphertext: !!state.body && !opened,
    sealed: !!state.sealed,
    original: state.original,
    locks: state.locks,
    tag: state.tag,
    readerTag: state.key?.tag ?? null,
    outcome: state.outcome,
    beat: state.beat,
    last: state.last,
    caption: captionOf(state, available),
    hot
  }
}

export function sealRows(state: SealState): LedgerRow[] {
  const rows: LedgerRow[] = [
    { key: 'Message', value: `${encoder.encode(state.message).length} bytes` },
    { key: 'Ciphertext', value: state.body ? `${state.body.length} bytes` : 'none yet' }
  ]
  if (state.sealed) rows.push({ key: 'Locks', value: `2 real, ${state.sealed.locks.length - 2} decoys` })
  if (state.outcome) rows.push({ key: 'Last unseal', value: state.outcome === 'opened' ? `opened in ${state.openMs.toFixed(1)} ms` : 'failed', signal: state.outcome === 'opened' ? undefined : 'change' })
  return rows
}

const Problem = ({ text }: { text?: string }) =>
  text ? (
    <span role="alert" data-signal="change">
      {text}
    </span>
  ) : null

interface SealChapterProps {
  state: SealState
  onChange: Dispatch<SetStateAction<SealState>>
  // crypto.subtle exists (it does not on an insecure origin)
  available: boolean
  onReset: () => void
  // Brings the chapter into view when a key starts its action
  onShow: () => void
  hot: number | null
  onHot: (byte: number | null) => void
}

export const SealChapter = memo(function SealChapter({ state, onChange, available, onReset, onShow, hot, onHot }: SealChapterProps) {
  // Held in this tab's memory only. It is never stored, shown or logged.
  const [master] = useState(() => (available ? generateMasterSecret() : null))
  const busy = useRef(false)
  const { message, tag, email, keyTag, sealed, body, original, key, outcome, opened, errors } = state

  const patch = (partial: Partial<SealState>) => onChange(old => ({ ...old, ...partial }))
  // One action at a time, whether it came from a button or a key
  const once = async (action: () => Promise<void>) => {
    if (busy.current) return
    busy.current = true
    await action().finally(() => (busy.current = false))
  }

  const seal = () =>
    once(async () => {
      if (!master) return
      if (!message.trim()) return patch({ errors: { ...errors, seal: 'Write a message to seal first.' } })
      try {
        const next = await sealPost({ masterSecret: master, slug: SLUG, tagSlugs: [tag], plaintext: encoder.encode(message) })
        const locks = {
          tag: await findLock(next, { tags: new Map([[tag, await deriveTagKey(master, tag)]]), posts: new Map() }),
          post: await findLock(next, { tags: new Map(), posts: new Map([[SLUG, await derivePostKey(master, SLUG)]]) })
        }
        const bytes = fromBase64Url(next.body)
        // A message edited in the meantime has to be sealed again
        onChange(old => (old.message !== message || old.tag !== tag ? old : { ...old, ...UNSEALED, sealed: next, body: bytes, original: bytes, locks, beat: old.beat + 1, last: 'seal' }))
      } catch {
        patch({ errors: { ...errors, seal: 'Sealing failed. Press Seal to try again.' } })
      }
    })

  const issue = () =>
    once(async () => {
      if (!master) return
      if (!/^\S+@\S+$/.test(email.trim())) return patch({ errors: { ...errors, issue: 'Enter the reader’s email address first.' } })
      try {
        const text = await issueKey({ masterSecret: master, email, tags: [keyTag], label: 'demo key' })
        onChange(old => ({ ...old, key: { text, email, tag: keyTag }, outcome: null, opened: null, errors: { ...old.errors, issue: undefined, unseal: undefined }, beat: old.beat + 1, last: 'issue' }))
      } catch {
        patch({ errors: { ...errors, issue: 'Issuing failed. Press Issue a key to try again.' } })
      }
    })

  const unseal = () =>
    once(async () => {
      if (!sealed || !body) return patch({ errors: { ...errors, unseal: 'Seal a message first.' } })
      if (!key) return patch({ errors: { ...errors, unseal: 'Issue a key first.' } })
      const finish = (next: Pick<SealState, 'outcome'> & Partial<SealState>, problem?: string) =>
        onChange(old => ({ ...old, opened: null, ...next, errors: { ...old.errors, unseal: problem }, beat: old.beat + 1, last: 'unseal' }))
      const started = performance.now()
      let grants
      try {
        grants = await openKey(key.text, email)
      } catch (error) {
        return finish({ outcome: 'wrong-email' }, error instanceof FolioKeyError ? error.message : 'The key could not be read.')
      }
      try {
        const plain = await unsealPost({ ...sealed, body: toBase64Url(body) }, grants)
        if (!plain) return finish({ outcome: 'wrong-key' }, 'This key does not open this message.')
        finish({ outcome: 'opened', opened: decoder.decode(plain), openMs: performance.now() - started })
      } catch {
        finish({ outcome: 'altered' }, 'Authentication failed. The ciphertext was altered.')
      }
    })

  const onSeal = (event: FormEvent) => {
    event.preventDefault()
    seal()
  }
  const onIssue = (event: FormEvent) => {
    event.preventDefault()
    issue()
  }
  const onUnseal = (event: FormEvent) => {
    event.preventDefault()
    unseal()
  }

  useShortcut('s', 'Seal the message', () => {
    onShow()
    seal()
  })
  useShortcut('u', 'Unseal it with the reader’s key', () => {
    onShow()
    unseal()
  })

  if (!available) {
    return <p role="status">This browser hides crypto.subtle on an insecure origin, so sealing is off here. Open this page over HTTPS or on localhost.</p>
  }

  const flipped = flippedBits(state)

  return (
    <>
      <p>This is how the locked posts on this blog are sealed, run by the same code. The master secret here is a throwaway, made in this tab and gone when you leave.</p>

      <h3>Seal it</h3>
      <form className="crypto-form" onSubmit={onSeal} noValidate>
        <TextField label="Message" maxLength={80} value={message} onChange={text => patch({ message: text, ...UNSEALED })} />
        <Segmented label="Lock it for" value={tag} options={TAGS} onChange={next => patch({ tag: next, ...UNSEALED })} />
        <Actions>
          <Button type="submit" variant="primary">
            Seal
          </Button>
          <Problem text={errors.seal} />
        </Actions>
      </form>
      <p>The message gets its own random content key, and two locks each hold a copy of it. One opens with the key for the tag, the other with the key for this post. The other six locks are decoys, so the number of tags stays private.</p>

      <h3>Issue a key</h3>
      <form className="crypto-form" onSubmit={onIssue} noValidate>
        <TextField label="Reader’s email" type="email" value={email} onChange={text => patch({ email: text })} />
        <Segmented label="Their key opens" value={keyTag} options={TAGS} onChange={next => patch({ keyTag: next })} />
        <Actions>
          <Button type="submit">Issue a key</Button>
          <Problem text={errors.issue} />
        </Actions>
      </form>
      {key && (
        <div className="demo-field crypto-output">
          <p>
            Demo key for {key.tag}, issued to {key.email}
          </p>
          <code className="crypto-clip">{key.text}</code>
          <p>It starts with folio1_ because the library fixes that prefix. It opens nothing on the blog.</p>
        </div>
      )}

      <h3>Open it</h3>
      <form className="crypto-form" onSubmit={onUnseal}>
        <Actions>
          <Button type="submit">Unseal</Button>
          <Button onClick={onReset}>Reset</Button>
          <Problem text={errors.unseal} />
        </Actions>
      </form>
      {outcome === 'opened' && (
        <div className="demo-field crypto-output" role="status">
          <p>Unsealed</p>
          <code>{opened}</code>
        </div>
      )}
      <p>Then try to fool it. Issue a key for another tag, change the email, or flip one bit of the ciphertext, and unseal again.</p>
      {body && sealed && (
        <div className="demo-field crypto-output">
          <p>Ciphertext in hex. Press a byte to flip its lowest bit.{flipped > 0 && ` ${flipped} flipped so far.`}</p>
          <div className="crypto-bytes" role="group" aria-label="Ciphertext bytes" onPointerLeave={() => onHot(null)}>
            {Array.from(body, (byte, index) => {
              const changed = byte !== original?.[index]
              const hex = byte.toString(16).padStart(2, '0')
              return (
                <button
                  key={index}
                  type="button"
                  data-signal={changed ? 'change' : undefined}
                  data-hot={hot === index || undefined}
                  aria-label={`Byte ${index + 1}, ${hex}${changed ? ', changed' : ''}`}
                  onPointerEnter={event => event.pointerType === 'mouse' && outcome !== 'opened' && onHot(index)}
                  onClick={() => {
                    onHot(null)
                    onChange(old => flipBit(old, index * 8 + 7))
                  }}>
                  {hex}
                </button>
              )
            })}
          </div>
          <p>The last 16 bytes are the authentication tag, which is how one changed bit is noticed.</p>
          <details>
            <summary>Nonce and lock ids</summary>
            <dl className="crypto-ids">
              <div>
                <dt>Nonce</dt>
                <dd>{toHex(fromBase64Url(sealed.nonce))}</dd>
              </div>
              {sealed.locks.map((lock, index) => (
                <div key={lock.lid}>
                  <dt>{index === state.locks?.tag ? `${tag} lock` : index === state.locks?.post ? 'post lock' : 'decoy'}</dt>
                  <dd>{lock.lid}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      )}
    </>
  )
})
