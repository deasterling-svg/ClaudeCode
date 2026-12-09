// Change history from the database audit log: who changed what, when.
import { useEffect, useState } from 'react'
import { supabase } from '../lib/supabase'
import { useLookups, useStore } from '../store'
import { fmt } from '../lib/dates'

interface Entry {
  id: number
  table_name: string
  action: 'insert' | 'update' | 'delete'
  person_name: string | null
  old_row: Record<string, string> | null
  new_row: Record<string, string> | null
  at: string
}

export function Activity() {
  const { db } = useStore()
  const { person, project, avType } = useLookups()
  const [rows, setRows] = useState<Entry[] | null>(null)
  const [err, setErr] = useState('')

  useEffect(() => {
    if (!supabase) return
    supabase.from('audit_log').select('id, table_name, action, person_name, old_row, new_row, at').order('at', { ascending: false }).limit(300)
      .then(({ data, error }) => (error ? setErr(error.message) : setRows(data as Entry[])))
  }, [db])

  const describe = (e: Entry) => {
    const r = e.new_row ?? e.old_row ?? {}
    const who = (id?: string) => (id && person.get(id)?.name) || 'someone'
    const proj = (id?: string) => (id && project.get(id)?.name) || 'a project'
    const verb = e.action === 'insert' ? 'added' : e.action === 'delete' ? 'removed' : 'changed'
    const range = r.start_date ? ` (${fmt(r.start_date)} – ${fmt(r.end_date)})` : ''
    switch (e.table_name) {
      case 'assignments':
        return e.action === 'insert' ? `Assigned ${who(r.person_id)} to ${proj(r.project_id)}${range}` : e.action === 'delete' ? `Took ${who(r.person_id)} off ${proj(r.project_id)}${range}` : `Changed ${who(r.person_id)}'s assignment on ${proj(r.project_id)}${range}`
      case 'availability': {
        const type = avType.get(r.type_id)?.name ?? 'time off'
        if (e.action === 'update' && e.old_row?.status !== e.new_row?.status) return `${e.new_row?.status === 'approved' ? 'Approved' : e.new_row?.status === 'denied' ? 'Denied' : 'Reopened'} ${who(r.person_id)}'s ${type}${range}`
        return `${e.action === 'insert' ? (r.status === 'pending' ? 'Requested' : 'Added') : verb[0].toUpperCase() + verb.slice(1)} ${type} for ${who(r.person_id)}${range}`
      }
      case 'people':
        return `${verb[0].toUpperCase() + verb.slice(1)} person ${r.name}`
      case 'projects':
        return e.action === 'update' && e.old_row?.status !== e.new_row?.status ? `${r.name}: ${e.old_row?.status} → ${e.new_row?.status}` : `${verb[0].toUpperCase() + verb.slice(1)} project ${r.name}`
      case 'phases':
        return `${verb[0].toUpperCase() + verb.slice(1)} phase ${r.name} on ${proj(r.project_id)}${range}`
      default:
        return `${verb} ${e.table_name}`
    }
  }

  return (
    <div>
      <div className="page-head"><div><h1>Activity</h1><div className="muted">Every change to schedules, time off, people and projects, newest first.</div></div></div>
      <div className="card">
        {err && <div className="flag short">{err}</div>}
        {!rows && !err && <div className="muted">Loading…</div>}
        {rows && !rows.length && <div className="muted">No changes yet.</div>}
        {rows && rows.length > 0 && (
          <table>
            <thead><tr><th>When</th><th>Who</th><th>What</th></tr></thead>
            <tbody>
              {rows.map((e) => (
                <tr key={e.id}>
                  <td className="small" style={{ whiteSpace: 'nowrap' }}>{new Date(e.at).toLocaleString()}</td>
                  <td>{e.person_name ?? 'System'}</td>
                  <td>{describe(e)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  )
}
