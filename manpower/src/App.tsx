import { useEffect, useState } from 'react'
import { useStore } from './store'
import { Dashboard } from './views/Dashboard'
import { Forecast } from './views/Forecast'
import { Schedule } from './views/Schedule'
import { People } from './views/People'
import { ProjectDetail, Projects } from './views/Projects'
import { TimeOff } from './views/TimeOff'
import { MyPortal } from './views/MyPortal'
import { Settings } from './views/Settings'

const NAV = [
  { id: 'dashboard', label: 'Dashboard' },
  { id: 'schedule', label: 'Schedule board' },
  { id: 'forecast', label: 'Forecast' },
  { id: 'projects', label: 'Projects & bids' },
  { id: 'people', label: 'Crew & people' },
  { id: 'timeoff', label: 'Time off' },
  { id: 'settings', label: 'Settings' },
]

function useHashRoute(): [string, (r: string) => void] {
  const get = () => window.location.hash.replace(/^#\/?/, '') || 'dashboard'
  const [route, setRoute] = useState(get)
  useEffect(() => {
    const on = () => setRoute(get())
    window.addEventListener('hashchange', on)
    return () => window.removeEventListener('hashchange', on)
  }, [])
  return [route, (r) => { window.location.hash = r }]
}

export function App() {
  const { db, viewer, setViewer } = useStore()
  const [route, go] = useHashRoute()
  const me = viewer.personId ? db.people.find((p) => p.id === viewer.personId) : null
  const crewView = me && (me.role === 'crew' || me.role === 'foreman')
  const pending = db.availability.filter((a) => a.status === 'pending').length
  const [view, param] = route.startsWith('project-') ? ['project', route.slice(8)] : [route, '']

  let body
  if (crewView) body = <MyPortal personId={me.id} />
  else if (view === 'project' && param) body = <ProjectDetail id={param} back={() => go('projects')} />
  else if (view === 'forecast') body = <Forecast />
  else if (view === 'schedule') body = <Schedule />
  else if (view === 'projects') body = <Projects open={(id) => go('project-' + id)} />
  else if (view === 'people') body = <People />
  else if (view === 'timeoff') body = <TimeOff />
  else if (view === 'settings') body = <Settings />
  else body = <Dashboard go={go} />

  return (
    <div className="app">
      <nav className="side">
        <div className="brand">⚡ CrewCast</div>
        <div className="brand-sub">Electrical manpower planning</div>
        {crewView ? (
          <button className="nav active">My schedule</button>
        ) : (
          NAV.map((n) => (
            <button key={n.id} className={'nav' + (view === n.id || (n.id === 'projects' && view === 'project') ? ' active' : '')} onClick={() => go(n.id)}>
              {n.label}
              {n.id === 'timeoff' && pending > 0 && <span className="badge">{pending}</span>}
            </button>
          ))
        )}
        <div className="side-foot">
          Viewing as (demo – sign-in comes later)
          <select value={viewer.personId ?? ''} onChange={(e) => setViewer({ personId: e.target.value || null })}>
            <option value="">Office / admin</option>
            {db.people.filter((p) => !p.planned).map((p) => (
              <option key={p.id} value={p.id}>{p.name} ({p.role})</option>
            ))}
          </select>
        </div>
      </nav>
      <main className="main">{body}</main>
    </div>
  )
}
