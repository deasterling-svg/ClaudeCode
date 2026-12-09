import { useState, type ReactNode } from 'react'
import type { ProjectStatus } from '../types'
import type { Flag } from '../lib/forecast'

export function Modal({ title, onClose, children, footer, wide }: { title: string; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={'modal' + (wide ? ' wide' : '')} role="dialog" aria-label={title}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 12 }}>
          <h2 style={{ margin: 0 }}>{title}</h2>
          <button className="btn sm" onClick={onClose} aria-label="Close">✕</button>
        </div>
        {children}
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>
  )
}

export function Seg<T extends string>({ value, options, onChange }: { value: T; options: { value: T; label: string }[]; onChange: (v: T) => void }) {
  return (
    <div className="seg">
      {options.map((o) => (
        <button key={o.value} className={o.value === value ? 'on' : ''} onClick={() => onChange(o.value)}>
          {o.label}
        </button>
      ))}
    </div>
  )
}

const STATUS_LABEL: Record<ProjectStatus, string> = { awarded: 'Awarded', pipeline: 'Pipeline', scenario: 'Scenario', complete: 'Complete' }
export const statusLabel = (s: ProjectStatus) => STATUS_LABEL[s]

export function StatusPill({ status, win }: { status: ProjectStatus; win?: number }) {
  return (
    <span className={'pill st-' + status}>
      {STATUS_LABEL[status]}
      {status === 'pipeline' && win != null ? ` · ${win}%` : ''}
    </span>
  )
}

export function FlagBadge({ flag, gap }: { flag: Flag; gap?: number }) {
  if (flag === 'short') return <span className="flag short">▲ Short{gap != null ? ` ${gap.toFixed(1)}` : ''}</span>
  if (flag === 'surplus') return <span className="flag surplus">▼ Surplus{gap != null ? ` ${gap.toFixed(1)}` : ''}</span>
  return <span className="flag ok">✓ OK</span>
}

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="field">
      <span>{label}</span>
      {children}
    </label>
  )
}

/** Two-step button instead of window.confirm (blocked in sandboxed frames). */
export function ConfirmButton({ label, confirmLabel, onConfirm, className = 'btn danger', style }: { label: string; confirmLabel: string; onConfirm: () => void; className?: string; style?: React.CSSProperties }) {
  const [armed, setArmed] = useState(false)
  return (
    <button className={className} style={style} onBlur={() => setArmed(false)} onClick={() => (armed ? onConfirm() : setArmed(true))}>
      {armed ? confirmLabel : label}
    </button>
  )
}

export const fmtN = (n: number, d = 1) => (Math.abs(n) < 0.05 ? '0' : n.toFixed(d))
