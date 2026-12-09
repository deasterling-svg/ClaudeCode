// Maps the in-memory DB to Supabase tables and back, and turns two DB snapshots into the writes between them.
// Views keep calling `update(draft => …)`; the store diffs the result and saves only rows that changed.
import type { SupabaseClient } from '@supabase/supabase-js'
import type { DB, Person } from '../types'

type Row = Record<string, unknown>
export type Tables = Record<TableName, Row[]>

/** Save order respects foreign keys; deletes run in reverse. */
export const TABLES = ['skill_levels', 'availability_types', 'crews', 'people', 'projects', 'phases', 'phase_hours', 'tasks', 'assignments', 'availability'] as const
export type TableName = (typeof TABLES)[number]

/** Stable order so lists don't reshuffle after a save. */
const ORDER: Record<TableName, string> = {
  skill_levels: 'sort_order', availability_types: 'name', crews: 'name', people: 'name', projects: 'name',
  phases: 'start_date', phase_hours: 'skill_id', tasks: 'start_date', assignments: 'start_date', availability: 'start_date',
}

const keyOf = (t: TableName, r: Row) => (t === 'phase_hours' ? `${r.phase_id}|${r.skill_id}` : String(r.id))
const n = <T,>(v: T | undefined | null) => (v === undefined || v === '' ? null : v)

export function toRows(db: DB, company: string): Tables {
  const phases = db.projects.flatMap((p) => p.phases.map((ph) => ({ ph, p })))
  return {
    skill_levels: db.skills.map((s) => ({ id: s.id, company_id: company, name: s.name, sort_order: s.order })),
    availability_types: db.availabilityTypes.map((t) => ({ id: t.id, company_id: company, name: t.name, color: t.color, reduces_capacity: t.reducesCapacity, requires_approval: t.requiresApproval })),
    crews: db.crews.map((c) => ({ id: c.id, company_id: company, name: c.name, foreman_id: n(c.foremanId) })),
    people: db.people.map((p) => ({
      id: p.id, company_id: company, name: p.name, skill_id: p.skillId, crew_id: n(p.crewId), role: p.role, phone: n(p.phone), email: n(p.email),
      start_date: p.startDate, end_date: n(p.endDate), planned: Boolean(p.planned),
    })),
    projects: db.projects.map((p) => ({ id: p.id, company_id: company, name: p.name, gc: n(p.gc), number: n(p.number), location: n(p.location), status: p.status, win_probability: p.winProbability, color: p.color })),
    phases: phases.map(({ ph, p }) => ({ id: ph.id, company_id: company, project_id: p.id, name: ph.name, cost_code: n(ph.costCode), start_date: ph.start, end_date: ph.end })),
    phase_hours: phases.flatMap(({ ph }) => Object.entries(ph.hours).map(([skill, hours]) => ({ company_id: company, phase_id: ph.id, skill_id: skill, hours: Number(hours) || 0 }))),
    tasks: phases.flatMap(({ ph }) => ph.tasks.map((t) => ({ id: t.id, company_id: company, phase_id: ph.id, name: t.name, start_date: t.start, end_date: t.end }))),
    assignments: db.assignments.map((a) => ({ id: a.id, company_id: company, person_id: a.personId, project_id: a.projectId, phase_id: n(a.phaseId), start_date: a.start, end_date: a.end, allocation: a.allocation })),
    availability: db.availability.map((a) => ({ id: a.id, company_id: company, person_id: a.personId, type_id: a.typeId, start_date: a.start, end_date: a.end, status: a.status, note: n(a.note) })),
  }
}

export function fromRows(company: Row, t: Tables): DB {
  const s = (v: unknown) => (v == null ? undefined : String(v))
  const phasesByProject = new Map<string, Row[]>()
  for (const ph of t.phases) phasesByProject.set(String(ph.project_id), [...(phasesByProject.get(String(ph.project_id)) ?? []), ph])
  return {
    settings: { companyName: String(company.name), hoursPerDay: Number(company.hours_per_day), workDays: (company.work_days as number[]) ?? [1, 2, 3, 4, 5], surplusThreshold: Number(company.surplus_threshold) },
    skills: t.skill_levels.map((r) => ({ id: String(r.id), name: String(r.name), order: Number(r.sort_order) })),
    availabilityTypes: t.availability_types.map((r) => ({ id: String(r.id), name: String(r.name), color: String(r.color), reducesCapacity: Boolean(r.reduces_capacity), requiresApproval: Boolean(r.requires_approval) })),
    crews: t.crews.map((r) => ({ id: String(r.id), name: String(r.name), foremanId: s(r.foreman_id) ?? null })),
    people: t.people.map((r): Person => ({
      id: String(r.id), name: String(r.name), skillId: String(r.skill_id), crewId: s(r.crew_id) ?? null, role: r.role as Person['role'], phone: s(r.phone), email: s(r.email),
      startDate: String(r.start_date), endDate: s(r.end_date) ?? null, planned: Boolean(r.planned), linked: r.user_id != null,
    })),
    projects: t.projects.map((r) => ({
      id: String(r.id), name: String(r.name), gc: s(r.gc) ?? '', number: s(r.number), location: s(r.location), status: r.status as DB['projects'][0]['status'], winProbability: Number(r.win_probability), color: String(r.color),
      phases: (phasesByProject.get(String(r.id)) ?? []).map((ph) => ({
        id: String(ph.id), name: String(ph.name), costCode: s(ph.cost_code) ?? '', start: String(ph.start_date), end: String(ph.end_date),
        hours: Object.fromEntries(t.phase_hours.filter((h) => h.phase_id === ph.id).map((h) => [String(h.skill_id), Number(h.hours)])),
        tasks: t.tasks.filter((x) => x.phase_id === ph.id).map((x) => ({ id: String(x.id), name: String(x.name), start: String(x.start_date), end: String(x.end_date) })),
      })),
    })),
    assignments: t.assignments.map((r) => ({ id: String(r.id), personId: String(r.person_id), projectId: String(r.project_id), phaseId: s(r.phase_id) ?? null, start: String(r.start_date), end: String(r.end_date), allocation: Number(r.allocation) })),
    availability: t.availability.map((r) => ({ id: String(r.id), personId: String(r.person_id), typeId: String(r.type_id), start: String(r.start_date), end: String(r.end_date), status: r.status as DB['availability'][0]['status'], note: s(r.note) })),
  }
}

export interface Ops {
  company: Row | null
  upserts: [TableName, Row[]][]
  deletes: [TableName, Row[]][]
}

export function diff(prev: DB, next: DB, company: string): Ops {
  const a = toRows(prev, company)
  const b = toRows(next, company)
  const upserts: Ops['upserts'] = []
  const deletes: Ops['deletes'] = []
  for (const t of TABLES) {
    const before = new Map(a[t].map((r) => [keyOf(t, r), JSON.stringify(r)]))
    const after = new Set(b[t].map((r) => keyOf(t, r)))
    const changed = b[t].filter((r) => before.get(keyOf(t, r)) !== JSON.stringify(r))
    if (changed.length) upserts.push([t, changed])
    const removed = a[t].filter((r) => !after.has(keyOf(t, r)))
    if (removed.length) deletes.unshift([t, removed])
  }
  const s0 = prev.settings
  const s1 = next.settings
  const company_ = JSON.stringify(s0) === JSON.stringify(s1) ? null : { name: s1.companyName, hours_per_day: s1.hoursPerDay, work_days: s1.workDays, surplus_threshold: s1.surplusThreshold }
  return { company: company_, upserts, deletes }
}

export const isEmpty = (o: Ops) => !o.company && !o.upserts.length && !o.deletes.length

export async function push(sb: SupabaseClient, companyId: string, ops: Ops) {
  const check = (r: { error: { message: string } | null }) => {
    if (r.error) throw new Error(r.error.message)
  }
  if (ops.company) check(await sb.from('companies').update(ops.company).eq('id', companyId))
  // Deletes of children first, then upserts parent → child.
  for (const [t, rows] of ops.deletes) {
    if (t === 'phase_hours') {
      for (const r of rows) check(await sb.from(t).delete().eq('phase_id', r.phase_id).eq('skill_id', r.skill_id))
    } else check(await sb.from(t).delete().in('id', rows.map((r) => r.id)))
  }
  for (const [t, rows] of ops.upserts) check(await sb.from(t).upsert(rows, { onConflict: t === 'phase_hours' ? 'phase_id,skill_id' : 'id' }))
}

export async function loadAll(sb: SupabaseClient, companyId: string): Promise<DB> {
  const company = await sb.from('companies').select('*').eq('id', companyId).single()
  if (company.error) throw new Error(company.error.message)
  const results = await Promise.all(TABLES.map((t) => sb.from(t).select('*').eq('company_id', companyId).order(ORDER[t], { ascending: true }).limit(10000)))
  const tables = {} as Tables
  TABLES.forEach((t, i) => {
    if (results[i].error) throw new Error(results[i].error!.message)
    tables[t] = results[i].data as Row[]
  })
  return fromRows(company.data as Row, tables)
}

/** Give every record a fresh UUID (used to load the demo data into a real company). */
export function withFreshIds(db: DB): DB {
  const map = new Map<string, string>()
  const id = (old: string | null | undefined) => {
    if (!old) return old ?? null
    if (!map.has(old)) map.set(old, crypto.randomUUID())
    return map.get(old)!
  }
  return {
    settings: db.settings,
    skills: db.skills.map((s) => ({ ...s, id: id(s.id)! })),
    availabilityTypes: db.availabilityTypes.map((t) => ({ ...t, id: id(t.id)! })),
    crews: db.crews.map((c) => ({ ...c, id: id(c.id)!, foremanId: id(c.foremanId) })),
    people: db.people.map((p) => ({ ...p, id: id(p.id)!, skillId: id(p.skillId)!, crewId: id(p.crewId), email: undefined })),
    projects: db.projects.map((p) => ({
      ...p, id: id(p.id)!,
      phases: p.phases.map((ph) => ({ ...ph, id: id(ph.id)!, hours: Object.fromEntries(Object.entries(ph.hours).map(([k, v]) => [id(k)!, v])), tasks: ph.tasks.map((t) => ({ ...t, id: id(t.id)! })) })),
    })),
    assignments: db.assignments.map((a) => ({ ...a, id: id(a.id)!, personId: id(a.personId)!, projectId: id(a.projectId)!, phaseId: id(a.phaseId) })),
    availability: db.availability.map((a) => ({ ...a, id: id(a.id)!, personId: id(a.personId)!, typeId: id(a.typeId)! })),
  }
}

/** Adds sample crews, people, projects and schedule to a company, matched to its skill levels and time-off types by name. */
export function mergeSample(cur: DB, s: DB): DB {
  const skillMap = new Map(s.skills.map((x) => [x.id, cur.skills.find((y) => y.name === x.name)?.id ?? cur.skills[0]?.id]))
  const typeMap = new Map(s.availabilityTypes.map((x) => [x.id, cur.availabilityTypes.find((y) => y.name === x.name)?.id ?? cur.availabilityTypes[0]?.id]))
  return {
    ...cur,
    crews: [...cur.crews, ...s.crews],
    people: [...cur.people, ...s.people.map((p) => ({ ...p, skillId: skillMap.get(p.skillId)! }))],
    projects: [...cur.projects, ...s.projects.map((p) => ({ ...p, phases: p.phases.map((ph) => ({ ...ph, hours: Object.fromEntries(Object.entries(ph.hours).map(([k, v]) => [skillMap.get(k)!, v])) })) }))],
    assignments: [...cur.assignments, ...s.assignments],
    availability: [...cur.availability, ...s.availability.map((a) => ({ ...a, typeId: typeMap.get(a.typeId)! }))],
  }
}
