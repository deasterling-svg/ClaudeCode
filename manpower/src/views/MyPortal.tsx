// What a crew member sees on their phone: where they're working and their time off.
import { useState } from 'react'
import { useLookups, useStore } from '../store'
import type { AvailabilityEntry } from '../types'
import { addDays, fmt, today, uid, weekStart } from '../lib/dates'
import { Field } from '../components/ui'

export function MyPortal({ personId }: { personId: string }) {
  const { db, update } = useStore()
  const { person, project, avType, crew, skill } = useLookups()
  const me = person.get(personId)
  const t = today()
  const [req, setReq] = useState<Partial<AvailabilityEntry>>({ typeId: db.availabilityTypes[0]?.id, start: addDays(t, 14), end: addDays(t, 14) })
  const [sent, setSent] = useState(false)
  if (!me) return <div className="card">Person not found.</div>

  const weeks = Array.from({ length: 6 }, (_, i) => addDays(weekStart(t), i * 7))
  const mine = db.availability.filter((a) => a.personId === personId).sort((a, b) => b.start.localeCompare(a.start))
  const type = avType.get(req.typeId ?? '')
  const submit = () => {
    if (!req.typeId || !req.start || !req.end || req.end < req.start) return
    update((d) => { d.availability.push({ ...(req as AvailabilityEntry), id: uid(), personId, status: type?.requiresApproval ? 'pending' : 'approved' }) })
    setSent(true)
    setTimeout(() => setSent(false), 2500)
  }
  const foreman = me.crewId ? person.get(crew.get(me.crewId)?.foremanId ?? '') : undefined

  return (
    <div className="mobile-frame">
      <div className="page-head">
        <div>
          <h1>Hi, {me.name.split(' ')[0]}</h1>
          <div className="muted">{skill.get(me.skillId)?.name}{me.crewId ? ` · ${crew.get(me.crewId)?.name}` : ''}{foreman ? ` · Foreman ${foreman.name} ${foreman.phone ?? ''}` : ''}</div>
        </div>
      </div>

      <div className="card">
        <h2>My schedule</h2>
        {weeks.map((w) => {
          const we = addDays(w, 6)
          const as = db.assignments.filter((a) => a.personId === personId && a.start <= we && a.end >= w)
          const off = db.availability.filter((a) => a.personId === personId && a.status !== 'denied' && a.start <= we && a.end >= w)
          return (
            <div key={w} className="list-item" style={{ alignItems: 'flex-start' }}>
              <div style={{ width: 80 }} className="small muted">Week of<br /><b style={{ color: 'var(--ink)' }}>{fmt(w).replace(/, \d+$/, '')}</b></div>
              <div style={{ flex: 1 }}>
                {as.length ? as.map((a) => {
                  const p = project.get(a.projectId)
                  return <div key={a.id} className="row"><i className="dot" style={{ background: p?.color }} /><b>{p?.name}</b>{a.allocation < 100 && <span className="small muted">{a.allocation}%</span>}<div className="small muted" style={{ width: '100%', marginLeft: 18 }}>{p?.location}</div></div>
                }) : <span className="muted">Not scheduled yet</span>}
                {off.map((a) => <div key={a.id} className="small"><i className="dot" style={{ background: avType.get(a.typeId)?.color }} /> {avType.get(a.typeId)?.name} {fmt(a.start)}–{fmt(a.end)} {a.status === 'pending' && <span className="pill">pending</span>}</div>)}
              </div>
            </div>
          )
        })}
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h2>Request time off / set availability</h2>
        <div className="grid" style={{ gap: 10 }}>
          <Field label="Type">
            <select value={req.typeId} onChange={(e) => setReq({ ...req, typeId: e.target.value })}>{db.availabilityTypes.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
          </Field>
          <div className="row">
            <Field label="From"><input type="date" value={req.start} onChange={(e) => setReq({ ...req, start: e.target.value, end: req.end && req.end < e.target.value ? e.target.value : req.end })} /></Field>
            <Field label="To"><input type="date" value={req.end} onChange={(e) => setReq({ ...req, end: e.target.value })} /></Field>
          </div>
          <Field label="Note (optional)"><input type="text" value={req.note ?? ''} onChange={(e) => setReq({ ...req, note: e.target.value })} /></Field>
          <button className="btn primary" onClick={submit} disabled={!req.start || !req.end || req.end < req.start}>{type?.requiresApproval ? 'Send request' : 'Save'}</button>
          {sent && <div className="flag ok">✓ {type?.requiresApproval ? 'Sent to the office for approval' : 'Saved'}</div>}
        </div>
      </div>

      <div className="card" style={{ marginTop: 16 }}>
        <h2>My requests</h2>
        {mine.length ? mine.map((a) => (
          <div key={a.id} className="list-item">
            <i className="dot" style={{ background: avType.get(a.typeId)?.color }} />
            <div style={{ flex: 1 }}>{avType.get(a.typeId)?.name}<div className="small muted">{fmt(a.start)} – {fmt(a.end)}</div></div>
            <span className="pill">{a.status}</span>
            {a.status === 'pending' && <button className="btn sm" onClick={() => update((d) => { d.availability = d.availability.filter((x) => x.id !== a.id) })}>Cancel</button>}
          </div>
        )) : <div className="muted">No requests yet.</div>}
      </div>
    </div>
  )
}
