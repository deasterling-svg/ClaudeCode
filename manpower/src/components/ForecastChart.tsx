// Needed (stacked bars: awarded, pipeline, scenario) vs. available (step line), in people (FTE).
import { useState } from 'react'
import type { Bucket, Cell } from '../lib/forecast'
import { demand, fte } from '../lib/forecast'
import { fmtN } from './ui'

const W = 1000
const H = 300
const M = { t: 12, r: 12, b: 34, l: 40 }

function niceMax(v: number) {
  if (v <= 5) return 5
  const p = Math.pow(10, Math.floor(Math.log10(v)))
  for (const m of [1, 2, 2.5, 5, 10]) if (m * p >= v) return m * p
  return 10 * p
}

export function ForecastChart({ buckets, cells, show }: { buckets: Bucket[]; cells: Cell[]; show: { pipeline: boolean; scenario: boolean } }) {
  const [hover, setHover] = useState<number | null>(null)
  const rows = cells.map((c) => ({
    committed: fte(c.committed, c),
    pipeline: fte(c.pipeline, c),
    scenario: fte(c.scenario, c),
    supply: fte(c.supply, c),
    need: fte(demand(c), c),
  }))
  const max = niceMax(Math.max(1, ...rows.map((r) => Math.max(r.need, r.supply))) * 1.08)
  const iw = W - M.l - M.r
  const ih = H - M.t - M.b
  const bw = iw / Math.max(1, buckets.length)
  const barW = Math.max(2, Math.min(40, bw - Math.max(2, bw * 0.25)))
  const y = (v: number) => M.t + ih - (v / max) * ih
  const ticks = Array.from({ length: 6 }, (_, i) => (max / 5) * i)
  const labelEvery = Math.ceil(buckets.length / 14)

  const seg = (x: number, from: number, to: number, color: string, top: boolean, key: string) => {
    if (to - from <= 0.001) return null
    const y0 = y(from)
    const y1 = y(to)
    const h = Math.max(0, y0 - y1 - (from > 0 ? 2 : 0)) // 2px surface gap between stacked segments
    if (h <= 0) return null
    const r = top ? Math.min(4, barW / 2, h) : 0
    const yy = y1
    const d = r
      ? `M${x},${yy + h} V${yy + r} Q${x},${yy} ${x + r},${yy} H${x + barW - r} Q${x + barW},${yy} ${x + barW},${yy + r} V${yy + h} Z`
      : `M${x},${yy + h} V${yy} H${x + barW} V${yy + h} Z`
    return <path key={key} d={d} fill={color} />
  }

  // Step line for supply
  let line = ''
  rows.forEach((r, i) => {
    const x0 = M.l + i * bw
    line += `${i === 0 ? 'M' : 'L'}${x0},${y(r.supply)} H${x0 + bw} `
  })

  const tipRow = hover != null ? rows[hover] : null
  const tipLeftPct = hover != null ? ((M.l + hover * bw + bw / 2) / W) * 100 : 0

  return (
    <div className="chart-wrap" onMouseLeave={() => setHover(null)}>
      <div className="legend">
        <span><i className="dot" style={{ background: 'var(--committed)' }} /> Awarded work</span>
        {show.pipeline && <span><i className="dot" style={{ background: 'var(--pipeline)' }} /> Pipeline bids</span>}
        {show.scenario && <span><i className="dot" style={{ background: 'var(--scenario)' }} /> Scenarios</span>}
        <span><svg width="22" height="10"><path d="M0,5 H22" stroke="#191919" strokeWidth="2" /></svg> Available crew</span>
        <span><span className="flag short">▲</span> Short of people</span>
        <span>Scale: people (full-time equivalents)</span>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label="Manpower needed versus available">
        {ticks.map((t) => (
          <g key={t}>
            <line x1={M.l} x2={W - M.r} y1={y(t)} y2={y(t)} stroke={t === 0 ? 'var(--axis)' : 'var(--grid)'} strokeWidth={1} />
            <text x={M.l - 6} y={y(t) + 4} textAnchor="end" fontSize="11" fill="var(--ink-2)" style={{ fontVariantNumeric: 'tabular-nums' }}>
              {Number.isInteger(t) ? t : t.toFixed(1)}
            </text>
          </g>
        ))}
        {hover != null && <rect x={M.l + hover * bw} y={M.t} width={bw} height={ih} fill="#000" opacity={0.04} />}
        {rows.map((r, i) => {
          const x = M.l + i * bw + (bw - barW) / 2
          const parts: [number, string][] = [[r.committed, 'var(--committed)'], [r.pipeline, 'var(--pipeline)'], [r.scenario, 'var(--scenario)']]
          const lastIdx = parts.map((p) => p[0] > 0.001).lastIndexOf(true)
          let acc = 0
          return (
            <g key={i}>
              {parts.map(([v, c], k) => {
                const el = seg(x, acc, acc + v, c, k === lastIdx, `${i}-${k}`)
                acc += v
                return el
              })}
              {r.need - r.supply > 0.25 && (
                <text x={M.l + i * bw + bw / 2} y={y(Math.max(r.need, r.supply)) - 4} textAnchor="middle" fontSize="10" fill="var(--critical)">▲</text>
              )}
            </g>
          )
        })}
        <path d={line} fill="none" stroke="#191919" strokeWidth={2} />
        {buckets.map((b, i) =>
          i % labelEvery === 0 ? (
            <text key={b.start} x={M.l + i * bw + bw / 2} y={H - M.b + 16} textAnchor="middle" fontSize="11" fill="var(--ink-2)">
              {b.label}
            </text>
          ) : null,
        )}
        {buckets.map((b, i) => (
          <rect key={'h' + b.start} x={M.l + i * bw} y={M.t} width={bw} height={ih} fill="transparent" onMouseEnter={() => setHover(i)} />
        ))}
      </svg>
      {tipRow && hover != null && (
        <div className="tip" style={{ left: `${tipLeftPct}%`, top: 30, transform: tipLeftPct > 60 ? 'translateX(-105%)' : 'translateX(8px)' }}>
          <div style={{ fontWeight: 600, marginBottom: 4 }}>{buckets[hover].label}</div>
          <div className="r"><span><i className="dot" style={{ background: 'var(--committed)' }} /> Awarded</span><b className="num">{fmtN(tipRow.committed)}</b></div>
          {show.pipeline && <div className="r"><span><i className="dot" style={{ background: 'var(--pipeline)' }} /> Pipeline</span><b className="num">{fmtN(tipRow.pipeline)}</b></div>}
          {show.scenario && <div className="r"><span><i className="dot" style={{ background: 'var(--scenario)' }} /> Scenario</span><b className="num">{fmtN(tipRow.scenario)}</b></div>}
          <div className="r" style={{ borderTop: '1px solid var(--grid)', marginTop: 4, paddingTop: 4 }}><span>Needed</span><b className="num">{fmtN(tipRow.need)}</b></div>
          <div className="r"><span>Available</span><b className="num">{fmtN(tipRow.supply)}</b></div>
          <div className="r">
            <span>{tipRow.supply >= tipRow.need ? 'Spare' : 'Short'}</span>
            <b className="num" style={{ color: tipRow.supply >= tipRow.need ? 'var(--good-text)' : 'var(--critical)' }}>{fmtN(Math.abs(tipRow.supply - tipRow.need))}</b>
          </div>
          <div className="muted small" style={{ marginTop: 4 }}>People = full-time equivalents</div>
        </div>
      )}
    </div>
  )
}
