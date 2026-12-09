import { useMemo, useState } from 'react'
import { useLookups, useStore } from '../store'
import type { Phase, Project, ProjectStatus } from '../types'
import { addDays, fmt, today, uid, weekStart, workDaysBetween } from '../lib/dates'
import { buckets, projectHours, projectRange, projectStaffing } from '../lib/forecast'
import { ELECTRICAL_PHASES, OTHER_PHASES, PROJECT_COLORS } from '../lib/templates'
import { Field, Modal, Seg, StatusPill, fmtN } from '../components/ui'

export function Projects({ open }: { open: (id: string) => void }) {
  const { db } = useStore()
  const [status, setStatus] = useState<'all' | ProjectStatus>('all')
  const [creating, setCreating] = useState(false)
  const rows = db.projects.filter((p) => status === 'all' || p.status === status)
  const hpd = db.settings.hoursPerDay

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Projects & bids</h1>
          <div className="muted">Awarded work, pipeline bids and what-if scenarios. Each project breaks into phases with man-hours by skill level.</div>
        </div>
        <button className="btn primary" onClick={() => setCreating(true)}>+ Project or bid</button>
      </div>
      <div className="toolbar">
        <Seg value={status} onChange={setStatus} options={[{ value: 'all', label: 'All' }, { value: 'awarded', label: 'Awarded' }, { value: 'pipeline', label: 'Pipeline' }, { value: 'scenario', label: 'Scenarios' }, { value: 'complete', label: 'Complete' }]} />
      </div>
      <div className="card">
        <div className="scroll-x">
          <table>
            <thead><tr><th>Project</th><th>GC</th><th>Status</th><th>Start</th><th>Finish</th><th className="num">Man-hours</th><th className="num">Avg crew</th><th className="num">Phases</th></tr></thead>
            <tbody>
              {rows.map((p) => {
                const r = projectRange(p)
                const hrs = projectHours(p)
                const days = r ? workDaysBetween(r.start, r.end, db.settings.workDays) : 0
                return (
                  <tr key={p.id} className="click" onClick={() => open(p.id)}>
                    <td><div className="row"><i className="dot" style={{ background: p.color }} /><b>{p.name}</b></div><div className="small muted">{p.number} · {p.location}</div></td>
                    <td>{p.gc}</td>
                    <td><StatusPill status={p.status} win={p.winProbability} /></td>
                    <td>{fmt(r?.start)}</td>
                    <td>{fmt(r?.end)}</td>
                    <td className="num">{Math.round(hrs).toLocaleString()}</td>
                    <td className="num">{days ? fmtN(hrs / (days * hpd)) : '–'}</td>
                    <td className="num">{p.phases.length}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </div>
      {creating && <NewProjectModal onClose={() => setCreating(false)} onCreated={(id) => { setCreating(false); open(id) }} />}
    </div>
  )
}

function NewProjectModal({ onClose, onCreated }: { onClose: () => void; onCreated: (id: string) => void }) {
  const { db, update } = useStore()
  const { skillsSorted } = useLookups()
  const [name, setName] = useState('')
  const [gc, setGc] = useState('')
  const [status, setStatus] = useState<ProjectStatus>('pipeline')
  const [win, setWin] = useState(50)
  const [start, setStart] = useState(weekStart(addDays(today(), 60)))
  const [weeks, setWeeks] = useState(40)
  const [hours, setHours] = useState(20000)
  const [useTemplate, setUseTemplate] = useState(true)
  const defMix: Record<string, number> = { Apprentice: 40, Journeyman: 45, Foreman: 12, 'General Foreman': 3 }
  const [mix, setMix] = useState<Record<string, number>>(() => Object.fromEntries(skillsSorted.map((s) => [s.id, defMix[s.name] ?? 0])))
  const mixTotal = Object.values(mix).reduce((a, b) => a + b, 0)

  const create = () => {
    const id = uid()
    const totalDays = weeks * 7
    const phases: Phase[] = useTemplate
      ? ELECTRICAL_PHASES.map((t) => {
          const s = weekStart(addDays(start, Math.round(t.start * totalDays)))
          const e = addDays(weekStart(addDays(start, Math.round(t.end * totalDays) - 1)), 4)
          return {
            id: uid(), name: t.name, costCode: t.costCode, start: s, end: e < s ? addDays(s, 4) : e, tasks: [],
            hours: Object.fromEntries(skillsSorted.map((sk) => [sk.id, Math.round((hours * t.share * (mix[sk.id] ?? 0)) / Math.max(1, mixTotal))])),
          }
        })
      : []
    update((d) => {
      d.projects.push({ id, name, gc, status, winProbability: status === 'pipeline' ? win : 100, color: PROJECT_COLORS[d.projects.length % PROJECT_COLORS.length], phases })
    })
    onCreated(id)
  }

  return (
    <Modal wide title="New project, bid or scenario" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!name} onClick={create}>Create</button></>}>
      <div className="form">
        <Field label="Project name"><input type="text" value={name} onChange={(e) => setName(e.target.value)} autoFocus /></Field>
        <Field label="General contractor"><input type="text" value={gc} onChange={(e) => setGc(e.target.value)} /></Field>
        <Field label="Status">
          <select value={status} onChange={(e) => setStatus(e.target.value as ProjectStatus)}>
            <option value="awarded">Awarded</option><option value="pipeline">Pipeline bid</option><option value="scenario">What-if scenario</option>
          </select>
        </Field>
        {status === 'pipeline' && <Field label="Win probability %"><input type="number" min={0} max={100} value={win} onChange={(e) => setWin(Number(e.target.value))} /></Field>}
      </div>
      <label className="chk" style={{ margin: '16px 0 8px' }}><input type="checkbox" checked={useTemplate} onChange={(e) => setUseTemplate(e.target.checked)} /> <b>Build phases from the bid</b> (standard electrical phases, hours split by typical share; edit afterwards)</label>
      {useTemplate && (
        <>
          <div className="form">
            <Field label="Start (week of)"><input type="date" value={start} onChange={(e) => setStart(e.target.value)} /></Field>
            <Field label="Duration (weeks)"><input type="number" min={2} value={weeks} onChange={(e) => setWeeks(Math.max(2, Number(e.target.value)))} /></Field>
            <Field label="Total labor man-hours (from estimate)"><input type="number" min={0} step={100} value={hours} onChange={(e) => setHours(Number(e.target.value))} /></Field>
          </div>
          <h3 style={{ marginTop: 12 }}>Crew mix (% of hours)</h3>
          <div className="form">
            {skillsSorted.map((s) => (
              <Field key={s.id} label={s.name}><input type="number" min={0} max={100} value={mix[s.id] ?? 0} onChange={(e) => setMix({ ...mix, [s.id]: Number(e.target.value) })} /></Field>
            ))}
          </div>
          <p className="small muted">Mix totals {mixTotal}% (normalised to 100). Average crew ≈ {fmtN(hours / (weeks * 5 * db.settings.hoursPerDay))} people over {weeks} weeks; peak is higher where phases overlap.</p>
        </>
      )}
    </Modal>
  )
}

export function ProjectDetail({ id, back }: { id: string; back: () => void }) {
  const { db, update } = useStore()
  const { skillsSorted, person } = useLookups()
  const p = db.projects.find((x) => x.id === id)
  const [openPhase, setOpenPhase] = useState<string | null>(null)
  const staffing = useMemo(() => {
    if (!p) return []
    const r = projectRange(p)
    if (!r) return []
    const n = Math.min(80, Math.ceil(workDaysBetween(weekStart(r.start), r.end, [0, 1, 2, 3, 4, 5, 6]) / 7))
    return projectStaffing(db, p, buckets(r.start, n, 'week'))
  }, [db, p])

  if (!p) return <div className="card">Project not found. <button className="btn link" onClick={back}>Back</button></div>

  const set = (patch: Partial<Project>) => update((d) => { Object.assign(d.projects.find((x) => x.id === id)!, patch) })
  const setPhase = (pid: string, patch: Partial<Phase>) => update((d) => { Object.assign(d.projects.find((x) => x.id === id)!.phases.find((ph) => ph.id === pid)!, patch) })
  const addPhase = (name: string, costCode: string) => update((d) => {
    const r = projectRange(p) ?? { start: weekStart(today()), end: addDays(weekStart(today()), 25) }
    d.projects.find((x) => x.id === id)!.phases.push({ id: uid(), name, costCode, start: r.start, end: r.end, hours: {}, tasks: [] })
  })
  const delPhase = (pid: string) => update((d) => {
    const pr = d.projects.find((x) => x.id === id)!
    pr.phases = pr.phases.filter((ph) => ph.id !== pid)
  })
  const del = () => {
    if (!confirm(`Delete ${p.name}? Assignments to it are removed.`)) return
    update((d) => { d.projects = d.projects.filter((x) => x.id !== id); d.assignments = d.assignments.filter((a) => a.projectId !== id) })
    back()
  }
  const peopleOn = [...new Set(db.assignments.filter((a) => a.projectId === id).map((a) => a.personId))]
  const maxV = Math.max(1, ...staffing.map((s) => Math.max(s.needed, s.assigned)))
  const totals = skillsSorted.map((s) => p.phases.reduce((a, ph) => a + (ph.hours[s.id] ?? 0), 0))

  return (
    <div>
      <button className="btn link" onClick={back}>← All projects</button>
      <div className="page-head" style={{ marginTop: 8 }}>
        <div className="row"><i className="dot" style={{ background: p.color, width: 14, height: 14 }} /><h1 style={{ margin: 0 }}>{p.name}</h1><StatusPill status={p.status} win={p.winProbability} /></div>
        <button className="btn danger" onClick={del}>Delete project</button>
      </div>

      <div className="card">
        <div className="form">
          <Field label="Project name"><input type="text" value={p.name} onChange={(e) => set({ name: e.target.value })} /></Field>
          <Field label="General contractor"><input type="text" value={p.gc} onChange={(e) => set({ gc: e.target.value })} /></Field>
          <Field label="Job / bid number"><input type="text" value={p.number ?? ''} onChange={(e) => set({ number: e.target.value })} /></Field>
          <Field label="Location"><input type="text" value={p.location ?? ''} onChange={(e) => set({ location: e.target.value })} /></Field>
          <Field label="Status">
            <select value={p.status} onChange={(e) => set({ status: e.target.value as ProjectStatus, winProbability: e.target.value === 'pipeline' ? p.winProbability : 100 })}>
              <option value="awarded">Awarded</option><option value="pipeline">Pipeline bid</option><option value="scenario">What-if scenario</option><option value="complete">Complete</option>
            </select>
          </Field>
          {p.status === 'pipeline' && <Field label="Win probability %"><input type="number" min={0} max={100} value={p.winProbability} onChange={(e) => set({ winProbability: Number(e.target.value) })} /></Field>}
          <Field label="Color"><input type="color" value={p.color} onChange={(e) => set({ color: e.target.value })} style={{ height: 32, width: 60, padding: 2 }} /></Field>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <div className="row" style={{ justifyContent: 'space-between', marginBottom: 8 }}>
          <h2 style={{ margin: 0 }}>Phases & man-hours</h2>
          <div className="row">
            <select value="" onChange={(e) => {
              const t = [...ELECTRICAL_PHASES, ...OTHER_PHASES].find((x) => x.name === e.target.value)
              if (t) addPhase(t.name, t.costCode)
            }}>
              <option value="">+ Add phase…</option>
              {[...ELECTRICAL_PHASES, ...OTHER_PHASES].map((t) => <option key={t.name} value={t.name}>{t.costCode} {t.name}</option>)}
            </select>
            <button className="btn sm" onClick={() => addPhase('New phase', '')}>+ Custom</button>
          </div>
        </div>
        <div className="scroll-x">
          <table>
            <thead>
              <tr><th></th><th>Phase</th><th>Cost code</th><th>Start</th><th>End</th>{skillsSorted.map((s) => <th key={s.id} className="num">{s.name} hrs</th>)}<th className="num">Crew</th><th></th></tr>
            </thead>
            <tbody>
              {[...p.phases].sort((a, b) => a.start.localeCompare(b.start)).map((ph) => {
                const tot = Object.values(ph.hours).reduce((a, b) => a + (b || 0), 0)
                const days = workDaysBetween(ph.start, ph.end, db.settings.workDays)
                return [
                  <tr key={ph.id}>
                    <td><button className="btn sm" onClick={() => setOpenPhase(openPhase === ph.id ? null : ph.id)} title="Tasks">{openPhase === ph.id ? '▾' : '▸'} {ph.tasks.length || ''}</button></td>
                    <td><input type="text" value={ph.name} onChange={(e) => setPhase(ph.id, { name: e.target.value })} /></td>
                    <td><input type="text" value={ph.costCode} onChange={(e) => setPhase(ph.id, { costCode: e.target.value })} style={{ width: 90 }} /></td>
                    <td><input type="date" value={ph.start} onChange={(e) => setPhase(ph.id, { start: e.target.value })} /></td>
                    <td><input type="date" value={ph.end} onChange={(e) => setPhase(ph.id, { end: e.target.value })} /></td>
                    {skillsSorted.map((s) => (
                      <td key={s.id}><input type="number" min={0} step={8} value={ph.hours[s.id] ?? 0} onChange={(e) => setPhase(ph.id, { hours: { ...ph.hours, [s.id]: Number(e.target.value) } })} style={{ width: 80, textAlign: 'right' }} /></td>
                    ))}
                    <td className="num" title="Average people on this phase">{days ? fmtN(tot / (days * db.settings.hoursPerDay)) : '–'}</td>
                    <td><button className="btn sm danger" onClick={() => delPhase(ph.id)}>✕</button></td>
                  </tr>,
                  openPhase === ph.id && (
                    <tr key={ph.id + 't'}>
                      <td></td>
                      <td colSpan={skillsSorted.length + 6} style={{ background: '#fafbfc' }}>
                        <TaskEditor projectId={p.id} phase={ph} />
                      </td>
                    </tr>
                  ),
                ]
              })}
              <tr>
                <td></td><td colSpan={4}><b>Total</b></td>
                {totals.map((t, i) => <td key={i} className="num"><b>{t.toLocaleString()}</b></td>)}
                <td className="num"><b>{Math.round(totals.reduce((a, b) => a + b, 0)).toLocaleString()} h</b></td><td></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h2>Staffing: needed vs. assigned (people per week)</h2>
        {staffing.length ? (
          <>
            <div className="legend"><span><i className="dot" style={{ background: 'var(--committed)' }} /> Needed</span><span><i className="dot" style={{ background: '#191919' }} /> Assigned</span></div>
            <div style={{ display: 'flex', alignItems: 'flex-end', gap: 2, height: 140, overflowX: 'auto' }}>
              {staffing.map((s) => (
                <div key={s.bucket.start} title={`Week of ${fmt(s.bucket.start)}: needed ${fmtN(s.needed)}, assigned ${fmtN(s.assigned)}`} style={{ flex: '1 0 10px', position: 'relative', height: '100%' }}>
                  <div style={{ position: 'absolute', bottom: 0, left: 1, right: 1, height: `${(s.needed / maxV) * 100}%`, background: s.assigned + 0.25 < s.needed ? 'var(--critical)' : 'var(--committed)', borderRadius: '4px 4px 0 0', opacity: 0.85 }} />
                  <div style={{ position: 'absolute', left: 0, right: 0, bottom: `${(s.assigned / maxV) * 100}%`, borderTop: '2px solid #191919' }} />
                </div>
              ))}
            </div>
            <div className="row small muted" style={{ justifyContent: 'space-between' }}><span>{fmt(staffing[0].bucket.start)}</span><span>{fmt(staffing[staffing.length - 1].bucket.end)}</span></div>
            <p className="small muted">Red bars = weeks where fewer people are assigned than the phase hours need. Peak need: {fmtN(Math.max(...staffing.map((s) => s.needed)))} people.</p>
          </>
        ) : <div className="muted">Add phases with dates to see staffing.</div>}
        <h3 style={{ marginTop: 12 }}>Assigned people ({peopleOn.length})</h3>
        <div className="small">{peopleOn.map((pid) => person.get(pid)?.name).join(', ') || <span className="muted">Nobody yet. Assign from the schedule board.</span>}</div>
      </div>
    </div>
  )
}

function TaskEditor({ projectId, phase }: { projectId: string; phase: Phase }) {
  const { update } = useStore()
  const [name, setName] = useState('')
  const mut = (fn: (ph: Phase) => void) => update((d) => fn(d.projects.find((x) => x.id === projectId)!.phases.find((x) => x.id === phase.id)!))
  return (
    <div>
      <div className="small muted" style={{ marginBottom: 6 }}>Tasks (optional detail, e.g. "Rough Level 3 east wing"). Hours stay at the phase level.</div>
      {phase.tasks.map((t) => (
        <div key={t.id} className="row" style={{ marginBottom: 4 }}>
          <input type="text" value={t.name} onChange={(e) => mut((ph) => { ph.tasks.find((x) => x.id === t.id)!.name = e.target.value })} style={{ minWidth: 240 }} />
          <input type="date" value={t.start} onChange={(e) => mut((ph) => { ph.tasks.find((x) => x.id === t.id)!.start = e.target.value })} />
          <input type="date" value={t.end} onChange={(e) => mut((ph) => { ph.tasks.find((x) => x.id === t.id)!.end = e.target.value })} />
          <button className="btn sm danger" onClick={() => mut((ph) => { ph.tasks = ph.tasks.filter((x) => x.id !== t.id) })}>✕</button>
        </div>
      ))}
      <div className="row">
        <input type="text" placeholder="New task name" value={name} onChange={(e) => setName(e.target.value)} style={{ minWidth: 240 }} />
        <button className="btn sm" disabled={!name} onClick={() => { mut((ph) => ph.tasks.push({ id: uid(), name, start: phase.start, end: phase.end })); setName('') }}>Add task</button>
      </div>
    </div>
  )
}
