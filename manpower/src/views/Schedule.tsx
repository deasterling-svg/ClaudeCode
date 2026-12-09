import { useMemo, useState } from 'react'
import { useLookups, useStore } from '../store'
import type { Assignment } from '../types'
import { addDays, fmt, fmtShort, today, uid, weekStart } from '../lib/dates'
import { personLoad } from '../lib/forecast'
import { Field, Modal, Seg } from '../components/ui'

type Group = 'crew' | 'skill' | 'project'

export function Schedule() {
  const { db } = useStore()
  const { crew, skill, project, avType, skillsSorted } = useLookups()
  const [start, setStart] = useState(weekStart(today()))
  const [weeks, setWeeks] = useState(12)
  const [group, setGroup] = useState<Group>('crew')
  const [editing, setEditing] = useState<Partial<Assignment> | null>(null)
  const [crewAssign, setCrewAssign] = useState(false)
  const [showPlanned, setShowPlanned] = useState(true)

  const cols = Array.from({ length: weeks }, (_, i) => addDays(start, i * 7))

  const groups = useMemo(() => {
    const people = db.people.filter((p) => showPlanned || !p.planned).filter((p) => !p.endDate || p.endDate >= start)
    const bySkill = (a: (typeof people)[0], b: (typeof people)[0]) => (skill.get(b.skillId)?.order ?? 0) - (skill.get(a.skillId)?.order ?? 0) || a.name.localeCompare(b.name)
    if (group === 'crew') {
      const g = db.crews.map((c) => ({ key: c.id, label: c.name, people: people.filter((p) => p.crewId === c.id).sort(bySkill) }))
      g.push({ key: 'none', label: 'Not on a crew', people: people.filter((p) => !p.crewId || !crew.has(p.crewId)).sort(bySkill) })
      return g.filter((x) => x.people.length)
    }
    if (group === 'skill') return [...skillsSorted].reverse().map((s) => ({ key: s.id, label: s.name, people: people.filter((p) => p.skillId === s.id).sort(bySkill) })).filter((x) => x.people.length)
    const end = addDays(start, weeks * 7 - 1)
    const onProject = (pid: string) => new Set(db.assignments.filter((a) => a.projectId === pid && a.start <= end && a.end >= start).map((a) => a.personId))
    const g = db.projects.filter((p) => p.status !== 'complete').map((p) => {
      const ids = onProject(p.id)
      return { key: p.id, label: p.name, people: people.filter((x) => ids.has(x.id)).sort(bySkill) }
    })
    const assigned = new Set(db.assignments.filter((a) => a.start <= end && a.end >= start).map((a) => a.personId))
    g.push({ key: 'bench', label: 'Unassigned in this window', people: people.filter((p) => !assigned.has(p.id)).sort(bySkill) })
    return g.filter((x) => x.people.length)
  }, [db, group, start, weeks, showPlanned, crew, skill, skillsSorted])

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Schedule board</h1>
          <div className="muted">Who is where, week by week. Click a cell to assign; red = over 100%, grey = free.</div>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setCrewAssign(true)}>Assign a crew</button>
          <button className="btn primary" onClick={() => setEditing({ start, end: addDays(start, 4), allocation: 100 })}>+ Assignment</button>
        </div>
      </div>
      <div className="toolbar">
        <div className="row">
          <button className="btn sm" onClick={() => setStart(addDays(start, -7 * 4))}>◀◀</button>
          <button className="btn sm" onClick={() => setStart(addDays(start, -7))}>◀</button>
          <button className="btn sm" onClick={() => setStart(weekStart(today()))}>This week</button>
          <button className="btn sm" onClick={() => setStart(addDays(start, 7))}>▶</button>
          <button className="btn sm" onClick={() => setStart(addDays(start, 7 * 4))}>▶▶</button>
        </div>
        <select value={weeks} onChange={(e) => setWeeks(Number(e.target.value))} aria-label="Weeks shown">
          {[6, 12, 26].map((n) => <option key={n} value={n}>{n} weeks</option>)}
        </select>
        <span className="muted small">Group by</span>
        <Seg value={group} onChange={setGroup} options={[{ value: 'crew', label: 'Crew' }, { value: 'skill', label: 'Skill' }, { value: 'project', label: 'Project' }]} />
        <label className="chk"><input type="checkbox" checked={showPlanned} onChange={(e) => setShowPlanned(e.target.checked)} /> Show planned hires</label>
      </div>

      <div className="board">
        <table>
          <thead>
            <tr>
              <th className="sticky">Person</th>
              {cols.map((c) => <th key={c} className="num" style={{ textAlign: 'center' }}>{fmtShort(c)}</th>)}
            </tr>
          </thead>
          <tbody>
            {groups.map((g) => [
              <tr key={'g' + g.key} className="group">
                <td colSpan={cols.length + 1}>{g.label} <span className="muted">· {g.people.length}</span></td>
              </tr>,
              ...g.people.map((p) => (
                <tr key={g.key + p.id}>
                  <td className="sticky">
                    <div style={{ fontWeight: 500 }}>{p.name}{p.planned && <span className="pill" style={{ marginLeft: 6 }}>planned</span>}</div>
                    <div className="small muted">{skill.get(p.skillId)?.name}</div>
                  </td>
                  {cols.map((w) => {
                    const we = addDays(w, 6)
                    const employed = p.startDate <= we && (!p.endDate || p.endDate >= w)
                    if (!employed) return <td key={w} className="wk" style={{ background: 'repeating-linear-gradient(45deg,#f4f4f4,#f4f4f4 4px,#fff 4px,#fff 8px)' }} title={p.startDate > we ? `Starts ${fmt(p.startDate)}` : `Leaves ${fmt(p.endDate)}`} />
                    const as = db.assignments.filter((a) => a.personId === p.id && a.start <= we && a.end >= w)
                    const off = db.availability.filter((a) => a.personId === p.id && a.status !== 'denied' && a.start <= we && a.end >= w)
                    const load = personLoad(db, p.id, w, we)
                    const cls = load > 1.001 ? 'over' : load < 0.01 ? 'idle' : ''
                    return (
                      <td key={w} className={'wk ' + cls} onClick={() => setEditing({ personId: p.id, start: w, end: addDays(w, 4), allocation: 100 })} title={`${Math.round(load * 100)}% assigned`}>
                        {as.map((a) => {
                          const pr = project.get(a.projectId)
                          return (
                            <span key={a.id} className="chip" style={{ background: pr?.color ?? '#888', opacity: pr?.status === 'awarded' ? 1 : 0.75 }} onClick={(e) => { e.stopPropagation(); setEditing(a) }} title={`${pr?.name} · ${a.allocation}% · ${fmt(a.start)} – ${fmt(a.end)}`}>
                              {a.allocation < 100 ? `${a.allocation}% ` : ''}{pr?.name}
                            </span>
                          )
                        })}
                        {off.map((a) => (
                          <span key={a.id} className="chip off" style={{ background: avType.get(a.typeId)?.color ?? '#ddd', border: a.status === 'pending' ? '1px dashed #333' : undefined }} title={`${avType.get(a.typeId)?.name} ${a.status === 'pending' ? '(pending)' : ''} ${fmt(a.start)} – ${fmt(a.end)}`}>
                            {avType.get(a.typeId)?.name}{a.status === 'pending' ? ' ?' : ''}
                          </span>
                        ))}
                      </td>
                    )
                  })}
                </tr>
              )),
            ])}
          </tbody>
        </table>
      </div>
      {editing && <AssignmentModal initial={editing} onClose={() => setEditing(null)} />}
      {crewAssign && <CrewAssignModal start={start} onClose={() => setCrewAssign(false)} />}
    </div>
  )
}

export function AssignmentModal({ initial, onClose }: { initial: Partial<Assignment>; onClose: () => void }) {
  const { db, update } = useStore()
  const { avType } = useLookups()
  const [a, setA] = useState<Partial<Assignment>>({ allocation: 100, phaseId: null, ...initial })
  const isNew = !initial.id
  const proj = db.projects.find((p) => p.id === a.projectId)
  const valid = a.personId && a.projectId && a.start && a.end && a.end >= a.start && (a.allocation ?? 0) > 0

  const conflicts = useMemo(() => {
    if (!a.personId || !a.start || !a.end) return []
    const out: string[] = []
    const others = db.assignments.filter((x) => x.personId === a.personId && x.id !== a.id && x.start <= a.end! && x.end >= a.start!)
    const total = others.reduce((s, x) => s + x.allocation, 0) + (a.allocation ?? 0)
    if (total > 100) out.push(`Over-booked: ${total}% across ${others.length + 1} assignments in this window (${others.map((x) => db.projects.find((p) => p.id === x.projectId)?.name).join(', ')}).`)
    for (const t of db.availability.filter((x) => x.personId === a.personId && x.status !== 'denied' && x.start <= a.end! && x.end >= a.start!))
      out.push(`${avType.get(t.typeId)?.name}${t.status === 'pending' ? ' (pending)' : ''}: ${fmt(t.start)} – ${fmt(t.end)}`)
    return out
  }, [a, db, avType])

  const save = () => {
    update((d) => {
      if (isNew) d.assignments.push({ ...(a as Assignment), id: uid() })
      else d.assignments = d.assignments.map((x) => (x.id === a.id ? (a as Assignment) : x))
    })
    onClose()
  }
  const del = () => {
    update((d) => { d.assignments = d.assignments.filter((x) => x.id !== a.id) })
    onClose()
  }
  const people = [...db.people].sort((x, y) => x.name.localeCompare(y.name))

  return (
    <Modal
      title={isNew ? 'New assignment' : 'Edit assignment'}
      onClose={onClose}
      footer={<>
        {!isNew && <button className="btn danger" onClick={del} style={{ marginRight: 'auto' }}>Remove</button>}
        <button className="btn" onClick={onClose}>Cancel</button>
        <button className="btn primary" disabled={!valid} onClick={save}>Save</button>
      </>}
    >
      <div className="form">
        <Field label="Person">
          <select value={a.personId ?? ''} onChange={(e) => setA({ ...a, personId: e.target.value })}>
            <option value="">Choose…</option>
            {people.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Project">
          <select value={a.projectId ?? ''} onChange={(e) => setA({ ...a, projectId: e.target.value, phaseId: null })}>
            <option value="">Choose…</option>
            {db.projects.filter((p) => p.status !== 'complete').map((p) => <option key={p.id} value={p.id}>{p.name}{p.status !== 'awarded' ? ` (${p.status})` : ''}</option>)}
          </select>
        </Field>
        <Field label="Phase (optional)">
          <select value={a.phaseId ?? ''} onChange={(e) => setA({ ...a, phaseId: e.target.value || null })} disabled={!proj}>
            <option value="">Whole project</option>
            {proj?.phases.map((ph) => <option key={ph.id} value={ph.id}>{ph.name}</option>)}
          </select>
        </Field>
        <Field label="Start"><input type="date" value={a.start ?? ''} onChange={(e) => setA({ ...a, start: e.target.value })} /></Field>
        <Field label="End"><input type="date" value={a.end ?? ''} onChange={(e) => setA({ ...a, end: e.target.value })} /></Field>
        <Field label="Share of their week (%)">
          <input type="number" min={5} max={100} step={5} value={a.allocation ?? 100} onChange={(e) => setA({ ...a, allocation: Number(e.target.value) })} />
        </Field>
      </div>
      <p className="small muted">Foremen and supers can run several jobs: split their week with percentages (for example 60% / 40%).</p>
      {conflicts.length > 0 && (
        <div className="answer no" style={{ marginTop: 8 }}>
          <b>Heads up</b>
          <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>{conflicts.map((c) => <li key={c}>{c}</li>)}</ul>
        </div>
      )}
    </Modal>
  )
}

function CrewAssignModal({ start, onClose }: { start: string; onClose: () => void }) {
  const { db, update } = useStore()
  const [crewId, setCrewId] = useState(db.crews[0]?.id ?? '')
  const [projectId, setProjectId] = useState('')
  const [s, setS] = useState(start)
  const [e, setE] = useState(addDays(start, 7 * 8 - 3))
  const [replace, setReplace] = useState(true)
  const members = db.people.filter((p) => p.crewId === crewId)
  const save = () => {
    update((d) => {
      for (const m of members) {
        if (replace) {
          // trim their overlapping assignments so they move as a unit
          d.assignments = d.assignments.flatMap((x) => {
            if (x.personId !== m.id || x.end < s || x.start > e) return [x]
            const parts: Assignment[] = []
            if (x.start < s) parts.push({ ...x, end: addDays(s, -1) })
            if (x.end > e) parts.push({ ...x, id: uid(), start: addDays(e, 1) })
            return parts
          })
        }
        d.assignments.push({ id: uid(), personId: m.id, projectId, phaseId: null, start: s, end: e, allocation: 100 })
      }
    })
    onClose()
  }
  return (
    <Modal title="Assign a whole crew" onClose={onClose} footer={<><button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!projectId || e < s} onClick={save}>Assign {members.length} people</button></>}>
      <div className="form">
        <Field label="Crew"><select value={crewId} onChange={(x) => setCrewId(x.target.value)}>{db.crews.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}</select></Field>
        <Field label="Project">
          <select value={projectId} onChange={(x) => setProjectId(x.target.value)}>
            <option value="">Choose…</option>
            {db.projects.filter((p) => p.status !== 'complete').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
        <Field label="Start"><input type="date" value={s} onChange={(x) => setS(x.target.value)} /></Field>
        <Field label="End"><input type="date" value={e} onChange={(x) => setE(x.target.value)} /></Field>
      </div>
      <label className="chk" style={{ marginTop: 12 }}><input type="checkbox" checked={replace} onChange={(x) => setReplace(x.target.checked)} /> Move them off their other jobs for these dates</label>
      <p className="small muted">Members: {members.map((m) => m.name).join(', ') || 'none'}</p>
    </Modal>
  )
}
