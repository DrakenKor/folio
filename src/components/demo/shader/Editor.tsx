'use client'

import { CSSProperties, KeyboardEvent, Ref, memo, useImperativeHandle, useMemo, useRef } from 'react'

type Tone = 'comment' | 'word' | 'number'

interface Token {
  text: string
  tone?: Tone
}

const WORDS = [
  'void', 'bool', 'int', 'uint', 'float', 'vec2', 'vec3', 'vec4', 'ivec2', 'ivec3', 'ivec4',
  'bvec2', 'bvec3', 'bvec4', 'mat2', 'mat3', 'mat4', 'sampler2D', 'uniform', 'const', 'in', 'out',
  'inout', 'if', 'else', 'for', 'while', 'do', 'return', 'break', 'continue', 'discard', 'struct',
  'precision', 'highp', 'mediump', 'lowp', 'true', 'false',
  // The inputs the page provides
  'iResolution', 'iTime', 'iTimeDelta', 'iFrameRate', 'iFrame', 'iMouse', 'iDate', 'iFocus', 'iDrag'
]

// Three tones and no more: comments, types and keywords, numbers
const TOKENS = new RegExp(
  [
    '(\\/\\/.*|\\/\\*.*?(?:\\*\\/|$))',
    `(#\\w+|\\b(?:${WORDS.join('|')})\\b)`,
    '((?:\\b\\d+\\.?\\d*|\\.\\d+)(?:[eE][-+]?\\d+)?[fFuU]?)'
  ].join('|'),
  'g'
)

// An annotation is a comment that makes a control, so it stands out from one
const ANNOTATION = /^(\/\/\s*)(@(?:slider|color|toggle)\b.*)$/

interface Row {
  text: string
  // The line begins inside a block comment
  commented: boolean
}

// The source as lines, each knowing enough to be coloured on its own
function split(source: string): Row[] {
  let commented = false
  return source.split('\n').map(text => {
    const row = { text, commented }
    for (let at = 0; ; ) {
      if (commented) {
        const close = text.indexOf('*/', at)
        if (close < 0) return row
        commented = false
        at = close + 2
      } else {
        const open = /\/\/|\/\*/.exec(text.slice(at))
        if (!open || open[0] === '//') return row
        commented = true
        at += open.index + 2
      }
    }
  })
}

function tokenise({ text, commented }: Row): Token[] {
  const tokens: Token[] = []
  let last = 0
  if (commented) {
    const close = text.indexOf('*/')
    last = close < 0 ? text.length : close + 2
    tokens.push({ text: text.slice(0, last), tone: 'comment' })
  }
  const rest = text.slice(last)
  let at = 0
  for (const match of rest.matchAll(TOKENS)) {
    if (match.index > at) tokens.push({ text: rest.slice(at, match.index) })
    at = match.index + match[0].length
    const note = match[1] && ANNOTATION.exec(match[1])
    if (note) tokens.push({ text: note[1], tone: 'comment' }, { text: note[2], tone: 'number' })
    else tokens.push({ text: match[0], tone: match[1] ? 'comment' : match[2] ? 'word' : 'number' })
  }
  if (at < rest.length) tokens.push({ text: rest.slice(at) })
  return tokens
}

// Memoised, so a key press colours the line it changed and no other
const Line = memo(function Line({ text, commented, index, error }: Row & { index: number; error: boolean }) {
  return (
    <span
      className="shader-editor-line"
      data-error={error ? 'true' : undefined}
      style={{ '--line': index } as CSSProperties}>
      <span>
        {tokenise({ text, commented }).map((token, at) =>
          token.tone ? (
            <span key={at} className={`shader-tone-${token.tone}`}>
              {token.text}
            </span>
          ) : (
            token.text
          )
        )}
      </span>
    </span>
  )
})

const INDENT = '  '

// Replaces part of the text the way typing would, so undo still works
function replace(area: HTMLTextAreaElement, from: number, to: number, text: string) {
  area.setSelectionRange(from, to)
  if (document.execCommand(text ? 'insertText' : 'delete', false, text)) return
  area.setRangeText(text, from, to, 'end')
  area.dispatchEvent(new Event('input', { bubbles: true }))
}

// Applies a change to every line the selection touches, and keeps it selected
function editLines(area: HTMLTextAreaElement, change: (lines: string[]) => string[]) {
  const { value, selectionStart: start, selectionEnd: end } = area
  const from = value.lastIndexOf('\n', start - 1) + 1
  // A selection that stops at the start of a line does not include that line
  const last = end > start && value[end - 1] === '\n' ? end - 1 : end
  const to = value.indexOf('\n', last) < 0 ? value.length : value.indexOf('\n', last)
  const before = value.slice(from, to)
  const lines = before.split('\n')
  const changed = change(lines)
  const after = changed.join('\n')
  if (after === before) return
  replace(area, from, to, after)
  const first = changed[0].length - lines[0].length
  area.setSelectionRange(Math.max(from, start + first), Math.max(from, end + after.length - before.length))
}

const outdent = (lines: string[]) => lines.map(line => line.replace(/^ {1,2}|^\t/, ''))

const comment = (lines: string[]) => {
  const full = lines.filter(line => line.trim())
  if (full.every(line => /^\s*\/\//.test(line))) return lines.map(line => line.replace(/^(\s*)\/\/ ?/, '$1'))
  const column = Math.min(...full.map(line => line.search(/\S/)))
  return lines.map(line => (line.trim() ? `${line.slice(0, column)}// ${line.slice(column)}` : line))
}

export interface EditorHandle {
  // Puts the caret on a line, counted from 1, and brings it into view
  reveal: (line: number) => void
}

interface EditorProps {
  ref?: Ref<EditorHandle>
  value: string
  // Names the textarea for assistive technology
  label: string
  onChange?: (value: string) => void
  // Cmd or Ctrl with Enter, or with S
  onCompile?: () => void
  readOnly?: boolean
  // The source writes itself in from the top
  entering?: boolean
  // 1-based lines to underline, as a comma-separated list
  errorLines?: string
  describedBy?: string
}

/**
 * A textarea over a coloured copy of its own text. The two share font metrics,
 * width and one scrolling parent, so they wrap alike and the caret sits on the
 * coloured glyphs.
 */
export const Editor = memo(function Editor({
  ref,
  value,
  label,
  onChange,
  onCompile,
  readOnly,
  entering,
  errorLines = '',
  describedBy
}: EditorProps) {
  const area = useRef<HTMLTextAreaElement | null>(null)
  const code = useRef<HTMLPreElement | null>(null)
  const rows = useMemo(() => split(value), [value])
  const errors = new Set(errorLines.split(',').filter(Boolean).map(Number))
  // Tab indents, which would trap a keyboard. Escape lets the next Tab out.
  const escaped = useRef(false)

  useImperativeHandle(ref, () => ({
    reveal(line) {
      const input = area.current
      if (!input) return
      const lines = input.value.split('\n')
      const start = lines.slice(0, line - 1).join('\n').length + (line > 1 ? 1 : 0)
      const indent = lines[line - 1]?.search(/\S|$/) ?? 0
      input.focus({ preventScroll: true })
      input.setSelectionRange(start + indent, start + indent)
      code.current?.children[line - 1]?.scrollIntoView({ block: 'nearest' })
    }
  }))

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    const input = event.currentTarget
    if (event.nativeEvent.isComposing) return
    if (event.metaKey || event.ctrlKey) {
      if (event.key === 'Enter' || event.key.toLowerCase() === 's') {
        event.preventDefault()
        onCompile?.()
      } else if (event.key === '/' && !readOnly) {
        event.preventDefault()
        editLines(input, comment)
      }
      return
    }
    if (event.key === 'Shift') return
    const leave = escaped.current
    escaped.current = event.key === 'Escape'
    if (readOnly) return

    const { value: text, selectionStart: start, selectionEnd: end } = input
    const line = text.slice(text.lastIndexOf('\n', start - 1) + 1, start)
    if (event.key === 'Tab' && !leave) {
      event.preventDefault()
      if (event.shiftKey) editLines(input, outdent)
      else if (text.slice(start, end).includes('\n')) editLines(input, lines => lines.map(row => (row ? INDENT + row : row)))
      else replace(input, start, end, INDENT)
    } else if (event.key === 'Enter' && !event.altKey) {
      // A new line starts where the last one did, or one step in after a brace
      event.preventDefault()
      replace(input, start, end, `\n${/^\s*/.exec(line)?.[0] ?? ''}${/\{\s*$/.test(line) ? INDENT : ''}`)
    } else if (event.key === '}' && start === end && /^\s+$/.test(line)) {
      event.preventDefault()
      replace(input, start - Math.min(INDENT.length, line.length), end, '}')
    }
  }

  return (
    <div className="shader-editor" data-readonly={readOnly ? 'true' : 'false'} data-entering={entering ? 'true' : 'false'}>
      <div className="shader-editor-sheet">
        <pre ref={code} className="shader-editor-code" aria-hidden="true">
          {rows.map((row, index) => (
            <Line key={index} index={index} text={row.text} commented={row.commented} error={errors.has(index + 1)} />
          ))}
        </pre>
        <textarea
          ref={area}
          className="shader-editor-input"
          aria-label={label}
          aria-describedby={describedBy}
          aria-invalid={errors.size > 0 || undefined}
          value={value}
          readOnly={readOnly}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          autoCorrect="off"
          onChange={event => onChange?.(event.target.value)}
          onKeyDown={onKeyDown}
        />
      </div>
    </div>
  )
})
