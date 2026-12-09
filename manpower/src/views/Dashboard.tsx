import { useMemo } from 'react'
import { useLookups, useStore } from '../store'
import { addDays, monthStart, today, weekStart } from '../lib/dates'
import { buckets, defaultOptions, demand, flag, forecast, fte, personLoad } from '../lib/forecast'
import { ForecastChart } from '../components/ForecastChart'
import { StaffCheck } from './Forecast'
import { fmtN } from '../components/ui'

export function Dashboard({ go }: { go: (v: string) => void }) {
  const { db } = useStore()
  const { skillsSorted } = useLookups()
  const t = today()
  const ws = weekStart(t)
  const we = addDays(ws, 6)

  const stats = useMemo(() => {
    const active = db.people.filter((p) => !p.planned && p.startDate <= we && (!p.endDate || p.endDate >= ws))
    const loads = active.map((p) => personLoad(db, p.id, ws, we))
    const free = loads.filter((l) => l < 0.01).length
    const over = loads.filter((l) => l > 1.001).length
    const pending = db.availability.filter((a) => a.status === 'pending').length
    return { active: active.length, free, over, pending, util: loads.reduce((a, b) => a + Math.min(1, b), 0) / Math.max(1, active.length) }
  }, [db, ws, we])

  const bks = useMemo(() => buckets(monthStart(t), 18, 'month'), [t])
  const f = useMemo(() => forecast(db, bks, defaultOptions), [db, bks])

  const alerts = useMemo(() => {
    const out: { label: string; skill: string; gap: number; kind: 'short' | 'surplus' }[] = []
    for (const s of skillsSorted) {
      f.cells[s.id].forEach((c, i) => {
        const fl = flag(c, db.settings.surplusThreshold)
        if (fl !== 'ok') out.push({ label: bks[i].label, skill: s.name, gap: fte(c.supply - demand(c), c), kind: fl })
      })
    }
    return out
  }, [f, bks, skillsSorted, db.settings.surplusThreshold])
  const shorts = alerts.filter((a) => a.kind === 'short')
  const surplus = alerts.filter((a) => a.kind === 'surplus')

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>{db.settings.companyName}</h1>
          <div className="muted">Manpower at a glance: this week and the next 18 months.</div>
        </div>
      </div>
      <div className="grid cols-4">
        <div className="card stat"><div className="l">On the roster this week</div><div className="v">{stats.active}</div></div>
        <div className="card stat"><div className="l">Assigned this week</div><div className="v">{Math.round(stats.util * 100)}%</div></div>
        <div className="card stat" style={{ cursor: 'pointer' }} onClick={() => go('schedule')}><div className="l">Free (unassigned) this week</div><div className="v">{stats.free}</div>{stats.over > 0 && <div className="flag short">▲ {stats.over} over-booked</div>}</div>
        <div className="card stat" style={{ cursor: 'pointer' }} onClick={() => go('timeoff')}><div className="l">Time-off requests to review</div><div className="v">{stats.pending}</div></div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="row" style={{ justifyContent: 'space-between' }}>
          <h2 style={{ margin: 0 }}>Next 18 months: people needed vs. available</h2>
          <button className="btn sm" onClick={() => go('forecast')}>Open forecast →</button>
        </div>
        <p className="small muted" style={{ marginTop: 4 }}>Includes pipeline bids weighted by win % and what-if scenarios. Switch them off on the Forecast page.</p>
        <ForecastChart buckets={bks} cells={f.cells.all} show={{ pipeline: true, scenario: true }} />
      </div>

      <div className="grid cols-2" style={{ marginTop: 16 }}>
        <div className="card">
          <h2>Hire / staff-up flags</h2>
          {shorts.length ? (
            <table>
              <thead><tr><th>Month</th><th>Skill level</th><th className="num">People short</th></tr></thead>
              <tbody>{shorts.slice(0, 10).map((a) => <tr key={a.label + a.skill} className="cell-short"><td>{a.label}</td><td>{a.skill}</td><td className="num"><span className="flag short">▲ {fmtN(-a.gap)}</span></td></tr>)}</tbody>
            </table>
          ) : <div className="flag ok">✓ No shortages in the next 18 months</div>}
          {shorts.length > 10 && <div className="small muted" style={{ marginTop: 6 }}>+{shorts.length - 10} more on the Forecast page</div>}
        </div>
        <div className="card">
          <h2>Slow-season flags (sell more work)</h2>
          {surplus.length ? (
            <table>
              <thead><tr><th>Month</th><th>Skill level</th><th className="num">Spare people</th></tr></thead>
              <tbody>{surplus.slice(0, 10).map((a) => <tr key={a.label + a.skill} className="cell-surplus"><td>{a.label}</td><td>{a.skill}</td><td className="num"><span className="flag surplus">▼ {fmtN(a.gap)}</span></td></tr>)}</tbody>
            </table>
          ) : <div className="flag ok">✓ No big idle periods</div>}
          {surplus.length > 10 && <div className="small muted" style={{ marginTop: 6 }}>+{surplus.length - 10} more on the Forecast page</div>}
        </div>
      </div>

      <div style={{ marginTop: 16 }}><StaffCheck /></div>
    </div>
  )
}
