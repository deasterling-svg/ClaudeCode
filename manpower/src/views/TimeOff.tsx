import { useState } from 'react'
import { useLookups, useStore } from '../store'
import type { RequestStatus } from '../types'
import { fmt, today, workDaysBetween } from '../lib/dates'
import { Seg } from '../components/ui'

export function TimeOff() {
  const { db, update } = useStore()
  const { person, avType, project } = useLookups()
  const [filter, setFilter] = useState<'pending' | 'upcoming' | 'all'>('pending')
  const t = today()
  const rows = db.availability
    .filter((a) => (filter === 'pending' ? a.status === 'pending' : filter === 'upcoming' ? a.end >= t : true))
    .sort((a, b) => a.start.localeCompare(b.start))
  const setStatus = (id: string, status: RequestStatus) => update((d) => { d.availability.find((a) => a.id === id)!.status = status })

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Time off & availability</h1>
          <div className="muted">Requests from crew members. Approved time off comes out of available hours in the forecast.</div>
        </div>
      </div>
      <div className="toolbar">
        <Seg value={filter} onChange={setFilter} options={[{ value: 'pending', label: 'To review' }, { value: 'upcoming', label: 'Upcoming' }, { value: 'all', label: 'All' }]} />
      </div>
      <div className="card">
        {rows.length ? (
          <table>
            <thead><tr><th>Person</th><th>Type</th><th>Dates</th><th className="num">Work days</th><th>Jobs affected</th><th>Note</th><th>Status</th><th></th></tr></thead>
            <tbody>
              {rows.map((a) => {
                const jobs = [...new Set(db.assignments.filter((x) => x.personId === a.personId && x.start <= a.end && x.end >= a.start).map((x) => project.get(x.projectId)?.name))]
                return (
                  <tr key={a.id}>
                    <td><b>{person.get(a.personId)?.name}</b></td>
                    <td><i className="dot" style={{ background: avType.get(a.typeId)?.color }} /> {avType.get(a.typeId)?.name}</td>
                    <td>{fmt(a.start)} – {fmt(a.end)}</td>
                    <td className="num">{workDaysBetween(a.start, a.end, db.settings.workDays)}</td>
                    <td className="small">{jobs.join(', ') || <span className="muted">none</span>}</td>
                    <td className="small muted">{a.note}</td>
                    <td><span className="pill">{a.status}</span></td>
                    <td>
                      <div className="row">
                        {a.status !== 'approved' && <button className="btn sm primary" onClick={() => setStatus(a.id, 'approved')}>Approve</button>}
                        {a.status !== 'denied' && <button className="btn sm" onClick={() => setStatus(a.id, 'denied')}>Deny</button>}
                      </div>
                    </td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        ) : <div className="muted">Nothing here.</div>}
      </div>
    </div>
  )
}
