import { useMemo, useState } from 'react'
import { useLookups, useStore } from '../store'
import { buckets, defaultOptions, demand, flag, forecast, fte, type ForecastOptions, type Grain } from '../lib/forecast'
import { addMonths, monthStart, today, workDaysBetween } from '../lib/dates'
import { ForecastChart } from '../components/ForecastChart'
import { FlagBadge, Seg, fmtN } from '../components/ui'

const COUNTS: Record<Grain, number> = { week: 26, month: 24, quarter: 12, year: 5 }

export function ForecastOptionsBar({ o, set }: { o: ForecastOptions; set: (o: ForecastOptions) => void }) {
  const t = (k: keyof ForecastOptions) => (
    <input type="checkbox" checked={Boolean(o[k])} onChange={(e) => set({ ...o, [k]: e.target.checked })} />
  )
  return (
    <div className="toolbar">
      <label className="chk">{t('includePipeline')}<i className="dot" style={{ background: 'var(--pipeline)' }} /> Pipeline bids</label>
      <label className="chk" style={{ opacity: o.includePipeline ? 1 : 0.4 }}>{t('weightPipeline')} Weight bids by win %</label>
      <label className="chk">{t('includeScenarios')}<i className="dot" style={{ background: 'var(--scenario)' }} /> Scenarios</label>
      <label className="chk">{t('includePlannedHires')} Planned hires</label>
      <label className="chk">{t('includePendingTimeOff')} Count pending time off</label>
    </div>
  )
}

export function Forecast() {
  const { db } = useStore()
  const { skillsSorted } = useLookups()
  const [grain, setGrain] = useState<Grain>('month')
  const [from, setFrom] = useState(monthStart(today()).slice(0, 7))
  const [skill, setSkill] = useState('all')
  const [o, setO] = useState<ForecastOptions>(defaultOptions)
  const [projectFilter, setProjectFilter] = useState<string>('all')
  const [view, setView] = useState<'chart' | 'table'>('chart')

  const opts = { ...o, projectIds: projectFilter === 'all' ? null : [projectFilter] }
  const bks = useMemo(() => buckets(from + '-01', COUNTS[grain], grain), [from, grain])
  const f = useMemo(() => forecast(db, bks, opts), [db, bks, JSON.stringify(opts)])
  const cells = f.cells[skill]

  const shortages = cells.map((c, i) => ({ c, b: bks[i] })).filter(({ c }) => flag(c, db.settings.surplusThreshold) === 'short')

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Manpower forecast</h1>
          <div className="muted">Needed people (from phase man-hours) against available crew, after time off and planned hires.</div>
        </div>
      </div>

      <StaffCheck />

      <div className="card" style={{ marginTop: 16 }}>
        <div className="toolbar">
          <Seg value={grain} onChange={setGrain} options={[{ value: 'week', label: 'Weeks' }, { value: 'month', label: 'Months' }, { value: 'quarter', label: 'Quarters' }, { value: 'year', label: 'Years' }]} />
          <label className="row">From <input type="month" value={from} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <select value={skill} onChange={(e) => setSkill(e.target.value)} aria-label="Skill level">
            <option value="all">All skill levels</option>
            {skillsSorted.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <select value={projectFilter} onChange={(e) => setProjectFilter(e.target.value)} aria-label="Project">
            <option value="all">All projects</option>
            {db.projects.filter((p) => p.status !== 'complete').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
          <div style={{ marginLeft: 'auto' }}>
            <Seg value={view} onChange={setView} options={[{ value: 'chart', label: 'Chart' }, { value: 'table', label: 'Table' }]} />
          </div>
        </div>
        <ForecastOptionsBar o={o} set={setO} />

        {view === 'chart' ? (
          <ForecastChart buckets={bks} cells={cells} show={{ pipeline: o.includePipeline, scenario: o.includeScenarios }} />
        ) : (
          <ForecastTable bks={bks} f={f} skill={skill} />
        )}

        <div style={{ marginTop: 12 }} className="small">
          {shortages.length ? (
            <span className="flag short">▲ Short of people in {shortages.length} of {bks.length} periods: {shortages.slice(0, 6).map((s) => s.b.label).join(', ')}{shortages.length > 6 ? '…' : ''}</span>
          ) : (
            <span className="flag ok">✓ Enough people in every period shown</span>
          )}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h2>By skill level</h2>
        <SkillBreakdown bks={bks} f={f} />
      </div>
    </div>
  )
}

function ForecastTable({ bks, f, skill }: { bks: ReturnType<typeof buckets>; f: ReturnType<typeof forecast>; skill: string }) {
  const { db } = useStore()
  const cells = f.cells[skill]
  return (
    <div className="scroll-x" style={{ maxHeight: 420 }}>
      <table>
        <thead>
          <tr><th>Period</th><th className="num">Awarded</th><th className="num">Pipeline</th><th className="num">Scenario</th><th className="num">Needed</th><th className="num">Available</th><th className="num">Gap</th><th>Status</th></tr>
        </thead>
        <tbody>
          {cells.map((c, i) => {
            const fl = flag(c, db.settings.surplusThreshold)
            const gap = fte(c.supply - demand(c), c)
            return (
              <tr key={bks[i].start} className={fl === 'short' ? 'cell-short' : fl === 'surplus' ? 'cell-surplus' : ''}>
                <td>{bks[i].label}</td>
                <td className="num">{fmtN(fte(c.committed, c))}</td>
                <td className="num">{fmtN(fte(c.pipeline, c))}</td>
                <td className="num">{fmtN(fte(c.scenario, c))}</td>
                <td className="num"><b>{fmtN(fte(demand(c), c))}</b></td>
                <td className="num">{fmtN(fte(c.supply, c))}</td>
                <td className="num">{gap > 0 ? '+' : ''}{fmtN(gap)}</td>
                <td><FlagBadge flag={fl} /></td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}

/** Heat-table: each skill × period, showing gap (available − needed). */
function SkillBreakdown({ bks, f }: { bks: ReturnType<typeof buckets>; f: ReturnType<typeof forecast> }) {
  const { db } = useStore()
  const { skillsSorted } = useLookups()
  return (
    <div className="scroll-x">
      <table>
        <thead>
          <tr>
            <th>Skill level</th>
            {bks.map((b) => <th key={b.start} className="num">{b.label}</th>)}
          </tr>
        </thead>
        <tbody>
          {skillsSorted.map((s) => (
            <tr key={s.id}>
              <td style={{ whiteSpace: 'nowrap' }}>{s.name}</td>
              {f.cells[s.id].map((c, i) => {
                const fl = flag(c, db.settings.surplusThreshold)
                const gap = fte(c.supply - demand(c), c)
                return (
                  <td key={i} className={'num ' + (fl === 'short' ? 'cell-short' : fl === 'surplus' ? 'cell-surplus' : '')} title={`Needed ${fmtN(fte(demand(c), c))} · Available ${fmtN(fte(c.supply, c))}`}>
                    {gap > 0 ? '+' : ''}{fmtN(gap)}
                  </td>
                )
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <div className="small muted" style={{ marginTop: 6 }}>
        Numbers are spare people (+) or people short (−). <span className="cell-short" style={{ padding: '0 4px' }}>Red</span> = short, <span className="cell-surplus" style={{ padding: '0 4px' }}>amber</span> = more than {db.settings.surplusThreshold}% idle (time to sell work).
      </div>
    </div>
  )
}

/** "In December 2027, can I put a crew of X on a new job?" */
export function StaffCheck() {
  const { db } = useStore()
  const { skillsSorted } = useLookups()
  const [month, setMonth] = useState(addMonths(monthStart(today()), 12).slice(0, 7))
  const [size, setSize] = useState(8)
  const [skill, setSkill] = useState('all')
  const [counting, setCounting] = useState<'awarded' | 'pipeline'>('pipeline')

  const result = useMemo(() => {
    const opts: ForecastOptions = { ...defaultOptions, includePipeline: counting === 'pipeline', includeScenarios: false }
    const bks = buckets(month + '-01', 1, 'month')
    const c = forecast(db, bks, opts).cells[skill][0]
    const free = fte(c.supply - demand(c), c)
    // look ±6 months for the nearest month that works
    const around = buckets(addMonths(month + '-01', -6), 13, 'month')
    const fa = forecast(db, around, opts).cells[skill]
    const okMonths = around.filter((_, i) => fte(fa[i].supply - demand(fa[i]), fa[i]) >= size).map((b) => b.label)
    return { c, free, okMonths, days: workDaysBetween(bks[0].start, bks[0].end, db.settings.workDays) }
  }, [db, month, size, skill, counting])

  const yes = result.free >= size
  const skillName = skill === 'all' ? 'people' : skillsSorted.find((s) => s.id === skill)?.name.toLowerCase() + 's'
  return (
    <div className="card">
      <h2>Can I staff it?</h2>
      <div className="toolbar" style={{ marginBottom: 0 }}>
        <span>In</span>
        <input type="month" value={month} onChange={(e) => e.target.value && setMonth(e.target.value)} />
        <span>do I have a crew of</span>
        <input type="number" min={1} value={size} onChange={(e) => setSize(Math.max(1, Number(e.target.value)))} style={{ width: 70 }} />
        <select value={skill} onChange={(e) => setSkill(e.target.value)}>
          <option value="all">people (any skill)</option>
          {skillsSorted.map((s) => <option key={s.id} value={s.id}>{s.name.toLowerCase()}s</option>)}
        </select>
        <span>free, counting</span>
        <select value={counting} onChange={(e) => setCounting(e.target.value as 'awarded' | 'pipeline')}>
          <option value="awarded">awarded work only</option>
          <option value="pipeline">awarded + weighted pipeline</option>
        </select>
        <span>?</span>
      </div>
      <div className={'answer ' + (yes ? 'yes' : 'no')}>
        <div className="big">
          {yes
            ? `Yes – about ${fmtN(result.free)} ${skillName} are free (${fmtN(result.free - size)} to spare).`
            : result.free <= 0
              ? `No – you are already short ${fmtN(-result.free)} ${skillName}. You'd need to hire or bring in ${fmtN(size - result.free)}.`
              : `No – only ${fmtN(result.free)} ${skillName} are free. Hire or bring in ${fmtN(size - result.free)} more.`}
        </div>
        <div className="small muted">
          Available {fmtN(fte(result.c.supply, result.c))} · already needed {fmtN(fte(demand(result.c), result.c))} · {result.days} work days.
          {!yes && (result.okMonths.length ? ` Months nearby that work: ${result.okMonths.join(', ')}.` : ' No month within ±6 months has that many free.')}
        </div>
      </div>
    </div>
  )
}
