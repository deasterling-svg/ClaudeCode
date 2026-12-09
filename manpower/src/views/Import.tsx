import { useMemo, useState } from 'react'
import { useStore } from '../store'
import { importProjects, importRoster, projectTemplate, ROSTER_TEMPLATE } from '../lib/csv'
import { today } from '../lib/dates'
import { Seg } from '../components/ui'

export function Import() {
  const { db, replace } = useStore()
  const [kind, setKind] = useState<'roster' | 'projects'>('roster')
  const [text, setText] = useState('')
  const [done, setDone] = useState('')
  const template = kind === 'roster' ? ROSTER_TEMPLATE : projectTemplate(db)
  const result = useMemo(() => (text.trim() ? (kind === 'roster' ? importRoster(db, text, today()) : importProjects(db, text)) : null), [db, text, kind])

  const readFile = async (f: File) => setText(await f.text())
  const apply = () => {
    if (!result) return
    replace(result.next)
    setDone(`Imported: ${result.added} added, ${result.updated} updated.`)
    setText('')
  }
  const copy = async () => {
    try { await navigator.clipboard.writeText(template) } catch { /* clipboard blocked */ }
  }

  return (
    <div>
      <div className="page-head">
        <div>
          <h1>Import</h1>
          <div className="muted">Bring in your roster or project phases from Excel or CSV. Copy the rows in Excel and paste them below, or upload a .csv file.</div>
        </div>
      </div>
      <div className="toolbar">
        <Seg value={kind} onChange={(k) => { setKind(k); setText(''); setDone('') }} options={[{ value: 'roster', label: 'Roster (people)' }, { value: 'projects', label: 'Projects & phases' }]} />
      </div>
      <div className="grid cols-2" style={{ alignItems: 'start' }}>
        <div className="card">
          <h2>1. Paste or upload</h2>
          <textarea value={text} onChange={(e) => { setText(e.target.value); setDone('') }} rows={12} style={{ width: '100%', fontFamily: 'ui-monospace, monospace', fontSize: 12 }} placeholder="Paste rows here, including the header row" />
          <div className="row" style={{ marginTop: 8 }}>
            <label className="btn">Upload CSV<input type="file" accept=".csv,.tsv,.txt" hidden onChange={(e) => e.target.files?.[0] && readFile(e.target.files[0])} /></label>
            {text && <button className="btn" onClick={() => setText('')}>Clear</button>}
          </div>
          <h3 style={{ marginTop: 16 }}>Expected columns</h3>
          <pre style={{ background: '#f6f7f9', padding: 10, borderRadius: 6, fontSize: 12, overflowX: 'auto' }}>{template}</pre>
          <div className="row">
            <button className="btn sm" onClick={copy}>Copy template</button>
            <button className="btn sm" onClick={() => setText(template)}>Try with the example</button>
          </div>
          <p className="small muted">
            {kind === 'roster'
              ? 'Name and Skill level are required. People are matched by email, then name, so re-importing updates them. New crew names create crews. Role: crew, foreman, pm or admin. The email is what they sign in with.'
              : 'One row per phase. Project, Phase, Start and End are required. Hours columns are named after your skill levels ("Journeyman hrs"). Status: awarded, pipeline or scenario. Existing projects and phases are matched by name and updated.'}
          </p>
        </div>
        <div className="card">
          <h2>2. Check and import</h2>
          {done && <div className="answer yes"><div className="big">{done}</div></div>}
          {!result && !done && <div className="muted">Paste data to see a preview.</div>}
          {result && (
            <>
              <div className="grid cols-4" style={{ gridTemplateColumns: 'repeat(3, 1fr)' }}>
                <div className="stat"><div className="l">New</div><div className="v">{result.added}</div></div>
                <div className="stat"><div className="l">Updated</div><div className="v">{result.updated}</div></div>
                <div className="stat"><div className="l">Problems</div><div className="v" style={{ color: result.problems.length ? 'var(--critical)' : undefined }}>{result.problems.length}</div></div>
              </div>
              {result.created.length > 0 && <p className="small">Will also create: {result.created.join(', ')}</p>}
              {result.problems.length > 0 && (
                <div className="answer no">
                  <b>Rows that will be skipped or need a look</b>
                  <ul style={{ margin: '4px 0 0 16px', padding: 0 }}>{result.problems.slice(0, 30).map((p) => <li key={p} className="small">{p}</li>)}</ul>
                </div>
              )}
              <button className="btn primary" style={{ marginTop: 12 }} disabled={!result.added && !result.updated} onClick={apply}>
                Import {result.added + result.updated} {kind === 'roster' ? 'people' : 'phases'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  )
}
