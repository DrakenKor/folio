import { ReactNode, useId } from 'react'

interface TextFieldProps {
  label: string
  value: string
  onChange: (value: string) => void
  // More than one line
  rows?: number
  type?: 'text' | 'email'
  maxLength?: number
  // What is wrong with the value, beside the field that holds it
  problem?: string | null
  // A readout under the field
  children?: ReactNode
}

/** A labelled text input, styled like the rest of the controls in the column. */
export function TextField({ label, value, onChange, rows, type = 'text', maxLength, problem, children }: TextFieldProps) {
  const id = useId()
  const shared = {
    id,
    value,
    maxLength,
    className: 'crypto-input',
    autoComplete: 'off',
    autoCapitalize: 'off',
    spellCheck: false,
    'aria-invalid': problem ? true : undefined,
    'aria-describedby': problem ? `${id}-problem` : undefined
  }
  return (
    <div className="demo-field crypto-field">
      <label htmlFor={id}>{label}</label>
      {rows ? (
        <textarea {...shared} rows={rows} onChange={event => onChange(event.target.value)} />
      ) : (
        <input {...shared} type={type} onChange={event => onChange(event.target.value)} />
      )}
      {problem && (
        <p id={`${id}-problem`} role="alert" data-signal="change">
          {problem}
        </p>
      )}
      {children}
    </div>
  )
}
