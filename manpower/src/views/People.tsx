import { useState } from 'react'
import { useLookups, useStore } from '../store'
import type { AppRole, AvailabilityEntry, Crew, Person } from '../types'
import { fmt, today, uid } from '../lib/dates'
import { ConfirmButton, Field, Modal } from '../components/ui'

const ROLES: { value: AppRole; label: string }[] = [
  { value: 'admin', label: 'Office admin' },
  { value: 'pm', label: 'PM / Superintendent' },
  { value: 'foreman', label: 'Foreman' },
  { value: 'crew', label: 'Crew member' },
]

export function People() {
  const { db } = useStore()
  const { skill, crew, project, avType, skillsSorted } = useLookups()
  const [edit, setEdit] = useState<Partial<Person> | null>(null)
  const [editCrew, setEditCrew] = useState<Partial<Crew> | null>(null)
  const [q, setQ] = useState('')
  const [skillF, setSkillF] = useState('')
  const t = today()

  const rows = db.people
    .filter((p) => (!q || p.name.toLowerCase().includes(q.toLowerCase())) && (!skillF || p.skillId === skillF))
    .sort((a, b) => (skill.get(b.skillId)?.order ?? 0) - (skill.get(a.skillId)?.order ?? 0) || a.name.localeCompare(b.name))

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Crew & people</h1>
          <div className="muted">{db.people.filter((p) => !p.planned).length} on the roster · {db.people.filter((p) => p.planned).length} planned hires · {db.crews.length} crews</div>
        </div>
        <div className="row">
          <button className="btn" onClick={() => setEdit({ planned: true, role: 'crew', skillId: skillsSorted[1]?.id ?? skillsSorted[0]?.id, startDate: t, crewId: null, name: 'Planned hire' })}>+ Planned hire</button>
          <button className="btn primary" onClick={() => setEdit({ role: 'crew', skillId: skillsSorted[0]?.id, startDate: t, crewId: null })}>+ Person</button>
        </div>
      </div>

      <div className="grid" style={{ gridTemplateColumns: 'minmax(0,1fr) 300px', alignItems: 'start' }}>
        <div className="card">
          <div className="toolbar">
            <input type="text" placeholder="Search name…" value={q} onChange={(e) => setQ(e.target.value)} />
            <select value={skillF} onChange={(e) => setSkillF(e.target.value)}>
              <option value="">All skill levels</option>
              {skillsSorted.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </div>
          <div className="scroll-x">
            <table>
              <thead><tr><th>Name</th><th>Skill level</th><th>Crew</th><th>On now</th><th>Next time off</th><th>Dates</th></tr></thead>
              <tbody>
                {rows.map((p) => {
                  const now = db.assignments.filter((a) => a.personId === p.id && a.start <= t && a.end >= t)
                  const next = db.availability.filter((a) => a.personId === p.id && a.end >= t && a.status !== 'denied').sort((a, b) => a.start.localeCompare(b.start))[0]
                  return (
                    <tr key={p.id} className="click" onClick={() => setEdit(p)}>
                      <td><b>{p.name}</b>{p.planned && <span className="pill" style={{ marginLeft: 6 }}>planned</span>}{p.linked && <span className="pill" style={{ marginLeft: 6 }} title="Has signed in to CrewCast">app ✓</span>}<div className="small muted">{ROLES.find((r) => r.value === p.role)?.label}</div></td>
                      <td>{skill.get(p.skillId)?.name}</td>
                      <td>{p.crewId ? crew.get(p.crewId)?.name : <span className="muted">–</span>}</td>
                      <td>{now.length ? now.map((a) => <div key={a.id} className="row small"><i className="dot" style={{ background: project.get(a.projectId)?.color }} />{project.get(a.projectId)?.name}{a.allocation < 100 ? ` (${a.allocation}%)` : ''}</div>) : <span className="flag surplus">Free</span>}</td>
                      <td className="small">{next ? <>{avType.get(next.typeId)?.name} {fmt(next.start)}{next.status === 'pending' && <span className="pill" style={{ marginLeft: 4 }}>pending</span>}</> : <span className="muted">–</span>}</td>
                      <td className="small">{p.startDate > t ? `Starts ${fmt(p.startDate)}` : p.endDate ? `Leaves ${fmt(p.endDate)}` : ''}</td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        </div>

        <div className="card">
          <div className="row" style={{ justifyContent: 'space-between' }}>
            <h2 style={{ margin: 0 }}>Crews</h2>
            <button className="btn sm" onClick={() => setEditCrew({ name: '', foremanId: null })}>+ Crew</button>
          </div>
          <p className="small muted">People move between crews: change a person's crew any time, or assign them to a different job on the schedule.</p>
          {db.crews.map((c) => {
            const members = db.people.filter((p) => p.crewId === c.id)
            return (
              <div key={c.id} className="list-item" style={{ cursor: 'pointer' }} onClick={() => setEditCrew(c)}>
                <div style={{ flex: 1 }}>
                  <b>{c.name}</b>
                  <div className="small muted">Foreman: {c.foremanId ? db.people.find((p) => p.id === c.foremanId)?.name : '–'}</div>
                  <div className="small muted">{skillsSorted.map((s) => { const n = members.filter((m) => m.skillId === s.id).length; return n ? `${n} ${s.name}` : null }).filter(Boolean).join(' · ')}</div>
                </div>
                <span className="pill">{members.length}</span>
              </div>
            )
          })}
        </div>
      </div>
      {edit && <PersonModal initial={edit} onClose={() => setEdit(null)} />}
      {editCrew && <CrewModal initial={editCrew} onClose={() => setEditCrew(null)} />}
    </div>
  )
}

function PersonModal({ initial, onClose }: { initial: Partial<Person>; onClose: () => void }) {
  const { db, update } = useStore()
  const { skillsSorted, avType } = useLookups()
  const [p, setP] = useState<Partial<Person>>(initial)
  const isNew = !initial.id
  const [newOff, setNewOff] = useState<Partial<AvailabilityEntry>>({ typeId: db.availabilityTypes[0]?.id, start: today(), end: today() })
  const entries = isNew ? [] : db.availability.filter((a) => a.personId === p.id).sort((a, b) => b.start.localeCompare(a.start))
  const valid = p.name && p.skillId && p.startDate

  const save = () => {
    update((d) => {
      if (isNew) d.people.push({ ...(p as Person), id: uid() })
      else d.people = d.people.map((x) => (x.id === p.id ? (p as Person) : x))
    })
    onClose()
  }
  const del = () => {
    update((d) => {
      d.people = d.people.filter((x) => x.id !== p.id)
      d.assignments = d.assignments.filter((x) => x.personId !== p.id)
      d.availability = d.availability.filter((x) => x.personId !== p.id)
      d.crews.forEach((c) => { if (c.foremanId === p.id) c.foremanId = null })
    })
    onClose()
  }
  const addOff = () => {
    if (!newOff.typeId || !newOff.start || !newOff.end || newOff.end < newOff.start) return
    update((d) => { d.availability.push({ ...(newOff as AvailabilityEntry), id: uid(), personId: p.id!, status: 'approved' }) })
  }

  return (
    <Modal
      wide
      title={isNew ? (p.planned ? 'Plan a hire' : 'Add person') : p.name ?? ''}
      onClose={onClose}
      footer={<>{!isNew && <ConfirmButton style={{ marginRight: 'auto' }} label="Remove person" confirmLabel="Click again: removes their assignments and time off too" onConfirm={del} />}<button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!valid} onClick={save}>Save</button></>}
    >
      <div className="form">
        <Field label="Name"><input type="text" value={p.name ?? ''} onChange={(e) => setP({ ...p, name: e.target.value })} /></Field>
        <Field label="Skill level"><select value={p.skillId} onChange={(e) => setP({ ...p, skillId: e.target.value })}>{skillsSorted.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select></Field>
        <Field label="Crew">
          <select value={p.crewId ?? ''} onChange={(e) => setP({ ...p, crewId: e.target.value || null })}>
            <option value="">No crew</option>
            {db.crews.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
          </select>
        </Field>
        <Field label="App access"><select value={p.role} onChange={(e) => setP({ ...p, role: e.target.value as AppRole })}>{ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}</select></Field>
        <Field label="Phone"><input type="text" value={p.phone ?? ''} onChange={(e) => setP({ ...p, phone: e.target.value })} /></Field>
        <Field label="Email (they sign in with this)"><input type="email" value={p.email ?? ''} onChange={(e) => setP({ ...p, email: e.target.value })} /></Field>
        <Field label={p.planned ? 'Target start date' : 'Hire date'}><input type="date" value={p.startDate ?? ''} onChange={(e) => setP({ ...p, startDate: e.target.value })} /></Field>
        <Field label="End date (optional)"><input type="date" value={p.endDate ?? ''} onChange={(e) => setP({ ...p, endDate: e.target.value || null })} /></Field>
      </div>
      <label className="chk" style={{ marginTop: 12 }}><input type="checkbox" checked={Boolean(p.planned)} onChange={(e) => setP({ ...p, planned: e.target.checked })} /> Planned hire (not on payroll yet; can be switched off in the forecast)</label>

      {!isNew && (
        <>
          <h3 style={{ marginTop: 20 }}>Availability & time off</h3>
          <div className="row" style={{ marginBottom: 8 }}>
            <select value={newOff.typeId} onChange={(e) => setNewOff({ ...newOff, typeId: e.target.value })}>{db.availabilityTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
            <input type="date" value={newOff.start} onChange={(e) => setNewOff({ ...newOff, start: e.target.value })} />
            <span>to</span>
            <input type="date" value={newOff.end} onChange={(e) => setNewOff({ ...newOff, end: e.target.value })} />
            <input type="text" placeholder="Note" value={newOff.note ?? ''} onChange={(e) => setNewOff({ ...newOff, note: e.target.value })} />
            <button className="btn" onClick={addOff}>Add</button>
          </div>
          {entries.length ? (
            <table>
              <tbody>
                {entries.map((a) => (
                  <tr key={a.id}>
                    <td><i className="dot" style={{ background: avType.get(a.typeId)?.color }} /> {avType.get(a.typeId)?.name}</td>
                    <td>{fmt(a.start)} – {fmt(a.end)}</td>
                    <td className="small muted">{a.note}</td>
                    <td><span className="pill">{a.status}</span></td>
                    <td><button className="btn sm danger" onClick={() => update((d) => { d.availability = d.availability.filter((x) => x.id !== a.id) })}>Delete</button></td>
                  </tr>
                ))}
              </tbody>
            </table>
          ) : <div className="muted small">No time off entered.</div>}
        </>
      )}
    </Modal>
  )
}

function CrewModal({ initial, onClose }: { initial: Partial<Crew>; onClose: () => void }) {
  const { db, update } = useStore()
  const [c, setC] = useState<Partial<Crew>>(initial)
  const isNew = !initial.id
  const leads = db.people.filter((p) => p.role === 'foreman' || p.role === 'pm')
  const save = () => {
    update((d) => {
      if (isNew) d.crews.push({ ...(c as Crew), id: uid() })
      else d.crews = d.crews.map((x) => (x.id === c.id ? (c as Crew) : x))
    })
    onClose()
  }
  const del = () => {
    update((d) => {
      d.crews = d.crews.filter((x) => x.id !== c.id)
      d.people.forEach((p) => { if (p.crewId === c.id) p.crewId = null })
    })
    onClose()
  }
  return (
    <Modal title={isNew ? 'New crew' : 'Edit crew'} onClose={onClose} footer={<>{!isNew && <button className="btn danger" style={{ marginRight: 'auto' }} onClick={del}>Delete crew</button>}<button className="btn" onClick={onClose}>Cancel</button><button className="btn primary" disabled={!c.name} onClick={save}>Save</button></>}>
      <div className="form">
        <Field label="Crew name"><input type="text" value={c.name ?? ''} onChange={(e) => setC({ ...c, name: e.target.value })} /></Field>
        <Field label="Foreman">
          <select value={c.foremanId ?? ''} onChange={(e) => setC({ ...c, foremanId: e.target.value || null })}>
            <option value="">None</option>
            {leads.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </select>
        </Field>
      </div>
    </Modal>
  )
}
