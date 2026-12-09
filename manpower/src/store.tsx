// App state. v1 keeps data in the browser (localStorage); swap `load`/`save` for Supabase calls to go multi-user.
import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { DB } from './types'
import { seed } from './seed'

const KEY = 'crewcast.db.v1'
const USER_KEY = 'crewcast.user.v1'

function load(): DB {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw) as DB
  } catch {
    /* fall through to demo data */
  }
  return seed()
}

/** Who is signed in. Until auth exists, a switcher picks the person to view the app as. */
export interface Viewer {
  personId: string | null // null = office admin
}

interface Store {
  db: DB
  update: (mutate: (draft: DB) => void) => void
  replace: (db: DB) => void
  reset: () => void
  viewer: Viewer
  setViewer: (v: Viewer) => void
}

const Ctx = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<DB>(load)
  const [viewer, setViewerState] = useState<Viewer>(() => {
    try {
      return JSON.parse(localStorage.getItem(USER_KEY) || '') as Viewer
    } catch {
      return { personId: null }
    }
  })

  useEffect(() => {
    localStorage.setItem(KEY, JSON.stringify(db))
  }, [db])

  const store = useMemo<Store>(
    () => ({
      db,
      update: (mutate) =>
        setDb((prev) => {
          const draft = structuredClone(prev)
          mutate(draft)
          return draft
        }),
      replace: setDb,
      reset: () => setDb(seed()),
      viewer,
      setViewer: (v) => {
        localStorage.setItem(USER_KEY, JSON.stringify(v))
        setViewerState(v)
      },
    }),
    [db, viewer],
  )
  return <Ctx.Provider value={store}>{children}</Ctx.Provider>
}

export function useStore() {
  const s = useContext(Ctx)
  if (!s) throw new Error('useStore outside StoreProvider')
  return s
}

/** Lookups used across views. */
export function useLookups() {
  const { db } = useStore()
  return useMemo(() => {
    const person = new Map(db.people.map((p) => [p.id, p]))
    const skill = new Map(db.skills.map((s) => [s.id, s]))
    const crew = new Map(db.crews.map((c) => [c.id, c]))
    const project = new Map(db.projects.map((p) => [p.id, p]))
    const avType = new Map(db.availabilityTypes.map((t) => [t.id, t]))
    const skillsSorted = [...db.skills].sort((a, b) => a.order - b.order)
    return { person, skill, crew, project, avType, skillsSorted }
  }, [db])
}
