// App state. Two modes:
//  • demo  – no Supabase keys: data lives in this browser (localStorage), "Viewing as" switcher.
//  • cloud – Supabase: sign-in, company data loaded from the database, every change saved (diffed, debounced)
//            and other users' changes arriving live.
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import type { Session } from '@supabase/supabase-js'
import type { AppRole, DB } from './types'
import { seed } from './seed'
import { cloudMode, supabase } from './lib/supabase'
import { diff, isEmpty, loadAll, mergeSample, push, withFreshIds } from './data/remote'

const KEY = 'crewcast.db.v1'
const USER_KEY = 'crewcast.user.v1'

const EMPTY: DB = {
  settings: { companyName: '', hoursPerDay: 8, workDays: [1, 2, 3, 4, 5], surplusThreshold: 20 },
  skills: [], availabilityTypes: [], people: [], crews: [], projects: [], assignments: [], availability: [],
}

function loadLocal(): DB {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw) as DB
  } catch {
    /* fall through to demo data */
  }
  return seed()
}

/** Who is using the app. Demo: picked with the switcher. Cloud: the signed-in person. */
export interface Viewer {
  personId: string | null // null = office view
}

export type Status = 'loading' | 'signed-out' | 'no-company' | 'ready' | 'error'
export type SaveState = 'saved' | 'saving' | 'error'

interface Store {
  db: DB
  update: (mutate: (draft: DB) => void) => void
  replace: (db: DB) => void
  reset: () => void
  loadSample: () => void
  viewer: Viewer
  setViewer: (v: Viewer) => void
  cloud: boolean
  status: Status
  session: Session | null
  role: AppRole | null
  saveState: SaveState
  message: string
  setMessage: (m: string) => void
  signOut: () => void
  refresh: () => Promise<void>
}

const Ctx = createContext<Store | null>(null)

export function StoreProvider({ children }: { children: ReactNode }) {
  const [db, setDb] = useState<DB>(() => (cloudMode ? EMPTY : loadLocal()))
  const [viewer, setViewerState] = useState<Viewer>(() => {
    if (cloudMode) return { personId: null }
    try {
      return JSON.parse(localStorage.getItem(USER_KEY) || '') as Viewer
    } catch {
      return { personId: null }
    }
  })
  const [status, setStatus] = useState<Status>(cloudMode ? 'loading' : 'ready')
  const [session, setSession] = useState<Session | null>(null)
  const [role, setRole] = useState<AppRole | null>(null)
  const [saveState, setSaveState] = useState<SaveState>('saved')
  const [message, setMessage] = useState('')

  const current = useRef(db) // latest local state
  const synced = useRef(db) // last state known to match the server
  const company = useRef<string | null>(null)
  const timer = useRef<number | undefined>(undefined)
  const flushing = useRef(false)

  // ---- demo mode persistence
  useEffect(() => {
    current.current = db
    if (!cloudMode) localStorage.setItem(KEY, JSON.stringify(db))
  }, [db])

  // ---- cloud: load everything for the signed-in person's company
  const refresh = useCallback(async () => {
    if (!supabase || !company.current) return
    if (flushing.current || timer.current) return // local edits pending; the next flush reloads
    try {
      const fresh = await loadAll(supabase, company.current)
      synced.current = fresh
      current.current = fresh
      setDb(fresh)
    } catch (e) {
      setMessage('Could not load data: ' + (e as Error).message)
    }
  }, [])

  const start = useCallback(async (s: Session | null) => {
    setSession(s)
    if (!supabase) return
    if (!s) {
      company.current = null
      setStatus('signed-out')
      return
    }
    setStatus('loading')
    const claim = await supabase.rpc('claim_person')
    if (claim.error) {
      setMessage(claim.error.message)
      setStatus('error')
      return
    }
    if (!claim.data) {
      setStatus('no-company')
      return
    }
    const me = await supabase.from('people').select('id, company_id, role').eq('id', claim.data).single()
    if (me.error) {
      setMessage(me.error.message)
      setStatus('error')
      return
    }
    company.current = me.data.company_id
    setRole(me.data.role)
    setViewerState({ personId: me.data.role === 'admin' || me.data.role === 'pm' ? null : me.data.id })
    try {
      const fresh = await loadAll(supabase, me.data.company_id)
      synced.current = fresh
      current.current = fresh
      setDb(fresh)
      setStatus('ready')
    } catch (e) {
      setMessage((e as Error).message)
      setStatus('error')
    }
  }, [])

  useEffect(() => {
    if (!supabase) return
    supabase.auth.getSession().then(({ data }) => start(data.session))
    const { data } = supabase.auth.onAuthStateChange((event, s) => {
      if (event === 'SIGNED_IN' || event === 'SIGNED_OUT') start(s)
      else setSession(s)
    })
    return () => data.subscription.unsubscribe()
  }, [start])

  // ---- cloud: live updates from other users
  useEffect(() => {
    if (!supabase || status !== 'ready' || !company.current) return
    const sb = supabase
    let t: number | undefined
    const channel = sb.channel('company-' + company.current)
    for (const table of ['people', 'crews', 'projects', 'phases', 'phase_hours', 'tasks', 'assignments', 'availability', 'skill_levels', 'availability_types', 'companies'])
      channel.on('postgres_changes', { event: '*', schema: 'public', table }, () => {
        clearTimeout(t)
        t = window.setTimeout(refresh, 800)
      })
    channel.subscribe()
    return () => {
      clearTimeout(t)
      sb.removeChannel(channel)
    }
  }, [status, refresh])

  // ---- cloud: save local edits (batched while typing)
  const flush = useCallback(async () => {
    timer.current = undefined
    if (!supabase || !company.current || flushing.current) return
    const target = current.current
    const ops = diff(synced.current, target, company.current)
    if (isEmpty(ops)) return
    flushing.current = true
    setSaveState('saving')
    try {
      await push(supabase, company.current, ops)
      synced.current = target
      setSaveState('saved')
    } catch (e) {
      setSaveState('error')
      setMessage('Not saved: ' + (e as Error).message + '. Reloaded the latest data.')
      synced.current = target // avoid retry loops; reload below restores server truth
      flushing.current = false
      await refresh()
      return
    }
    flushing.current = false
    if (current.current !== target) timer.current = window.setTimeout(flush, 400) // more edits arrived while saving
  }, [refresh])

  const store = useMemo<Store>(() => {
    const schedule = () => {
      if (!cloudMode) return
      clearTimeout(timer.current)
      timer.current = window.setTimeout(flush, 400)
    }
    return {
      db,
      update: (mutate) => {
        const draft = structuredClone(current.current)
        mutate(draft)
        current.current = draft
        setDb(draft)
        schedule()
      },
      replace: (next) => {
        current.current = next
        setDb(next)
        schedule()
      },
      reset: () => {
        if (cloudMode) return
        setDb(seed())
      },
      loadSample: () => {
        const next = mergeSample(current.current, withFreshIds(seed()))
        current.current = next
        setDb(next)
        schedule()
      },
      viewer,
      setViewer: (v) => {
        if (cloudMode) return
        localStorage.setItem(USER_KEY, JSON.stringify(v))
        setViewerState(v)
      },
      cloud: cloudMode,
      status,
      session,
      role,
      saveState,
      message,
      setMessage,
      signOut: () => {
        supabase?.auth.signOut()
      },
      refresh,
    }
  }, [db, viewer, status, session, role, saveState, message, flush, refresh])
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
