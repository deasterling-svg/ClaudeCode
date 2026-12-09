import { useRef, useState } from 'react'
import { useStore } from '../store'
import type { DB } from '../types'
import { uid } from '../lib/dates'
import { ConfirmButton, Field } from '../components/ui'

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']

export function Settings() {
  const { db, update, reset, replace, cloud, loadSample } = useStore()
  const fileRef = useRef<HTMLInputElement>(null)
  const [msg, setMsg] = useState('')
  const s = db.settings

  const exportJson = () => {
    const blob = new Blob([JSON.stringify(db, null, 2)], { type: 'application/json' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'crewcast-data.json'
    a.click()
  }
  const importJson = async (f: File) => {
    try {
      const data = JSON.parse(await f.text()) as DB
      if (!data.people || !data.projects || !data.skills) throw new Error('Not a CrewCast export')
      replace(data)
      setMsg('Imported.')
    } catch (e) {
      setMsg('Could not import: ' + (e as Error).message)
    }
  }

  return (
    <div>
      <div className="page-head"><div><h1>Settings</h1><div className="muted">Each contractor sets these for their own company.</div></div></div>

      <div className="grid cols-2">
        <div className="card">
          <h2>Company & work week</h2>
          <div className="form">
            <Field label="Company name"><input type="text" value={s.companyName} onChange={(e) => update((d) => { d.settings.companyName = e.target.value })} /></Field>
            <Field label="Hours per work day"><input type="number" min={1} max={14} value={s.hoursPerDay} onChange={(e) => update((d) => { d.settings.hoursPerDay = Number(e.target.value) })} /></Field>
            <Field label="Surplus flag when idle above (%)"><input type="number" min={0} max={100} value={s.surplusThreshold} onChange={(e) => update((d) => { d.settings.surplusThreshold = Number(e.target.value) })} /></Field>
          </div>
          <div className="row" style={{ marginTop: 12 }}>
            <span className="small muted">Work days:</span>
            {DAYS.map((name, i) => (
              <label key={i} className="chk"><input type="checkbox" checked={s.workDays.includes(i)} onChange={(e) => update((d) => { d.settings.workDays = e.target.checked ? [...d.settings.workDays, i].sort() : d.settings.workDays.filter((x) => x !== i) })} />{name}</label>
            ))}
          </div>
        </div>

        <div className="card">
          <h2>Skill levels</h2>
          <p className="small muted">Phase man-hours and the forecast are broken down by these. Order: lowest to highest.</p>
          {[...db.skills].sort((a, b) => a.order - b.order).map((sk, i, arr) => (
            <div key={sk.id} className="row" style={{ marginBottom: 6 }}>
              <input type="text" value={sk.name} onChange={(e) => update((d) => { d.skills.find((x) => x.id === sk.id)!.name = e.target.value })} />
              <button className="btn sm" disabled={i === 0} onClick={() => update((d) => { const a = d.skills.find((x) => x.id === sk.id)!; const b = d.skills.find((x) => x.id === arr[i - 1].id)!; [a.order, b.order] = [b.order, a.order] })}>↑</button>
              <button className="btn sm danger" disabled={db.people.some((p) => p.skillId === sk.id)} title={db.people.some((p) => p.skillId === sk.id) ? 'People have this skill level' : ''} onClick={() => update((d) => { d.skills = d.skills.filter((x) => x.id !== sk.id) })}>Remove</button>
            </div>
          ))}
          <button className="btn sm" onClick={() => update((d) => { d.skills.push({ id: uid(), name: 'New level', order: Math.max(0, ...d.skills.map((x) => x.order)) + 1 }) })}>+ Skill level</button>
        </div>

        <div className="card">
          <h2>Availability types</h2>
          <p className="small muted">You decide what affects availability: name each type, whether it reduces capacity in the forecast, and whether crew requests need approval.</p>
          <table>
            <thead><tr><th>Name</th><th>Color</th><th>Reduces capacity</th><th>Needs approval</th><th></th></tr></thead>
            <tbody>
              {db.availabilityTypes.map((t) => (
                <tr key={t.id}>
                  <td><input type="text" value={t.name} onChange={(e) => update((d) => { d.availabilityTypes.find((x) => x.id === t.id)!.name = e.target.value })} /></td>
                  <td><input type="color" value={t.color} onChange={(e) => update((d) => { d.availabilityTypes.find((x) => x.id === t.id)!.color = e.target.value })} /></td>
                  <td><input type="checkbox" checked={t.reducesCapacity} onChange={(e) => update((d) => { d.availabilityTypes.find((x) => x.id === t.id)!.reducesCapacity = e.target.checked })} /></td>
                  <td><input type="checkbox" checked={t.requiresApproval} onChange={(e) => update((d) => { d.availabilityTypes.find((x) => x.id === t.id)!.requiresApproval = e.target.checked })} /></td>
                  <td><button className="btn sm danger" disabled={db.availability.some((a) => a.typeId === t.id)} onClick={() => update((d) => { d.availabilityTypes = d.availabilityTypes.filter((x) => x.id !== t.id) })}>Remove</button></td>
                </tr>
              ))}
            </tbody>
          </table>
          <button className="btn sm" style={{ marginTop: 8 }} onClick={() => update((d) => { d.availabilityTypes.push({ id: uid(), name: 'New type', color: '#9dc8f7', reducesCapacity: true, requiresApproval: true }) })}>+ Type</button>
        </div>

        <div className="card">
          <h2>Data</h2>
          {cloud ? (
            <>
              <p className="small muted">Your data is saved in the CrewCast database, backed up daily. Export a copy any time.</p>
              <div className="row">
                <button className="btn" onClick={exportJson}>Export JSON</button>
                {db.projects.length === 0 && <ConfirmButton className="btn" label="Load sample crews & projects" confirmLabel="Click again to add sample data" onConfirm={() => { loadSample(); setMsg('Sample data added.') }} />}
              </div>
            </>
          ) : (
            <>
              <p className="small muted">Demo mode keeps data in this browser only. Export a backup, or load demo data again.</p>
              <div className="row">
                <button className="btn" onClick={exportJson}>Export JSON</button>
                <button className="btn" onClick={() => fileRef.current?.click()}>Import JSON</button>
                <input ref={fileRef} type="file" accept="application/json" hidden onChange={(e) => e.target.files?.[0] && importJson(e.target.files[0])} />
                <ConfirmButton label="Reset demo data" confirmLabel="Click again: replaces all data" onConfirm={reset} />
              </div>
            </>
          )}
          {msg && <div className="small" style={{ marginTop: 8 }}>{msg}</div>}
        </div>
      </div>
    </div>
  )
}
