// Forecast engine: spreads phase man-hours across working days, compares demand with crew supply.
import type { DB, ISODate, Person, Phase, Project, ProjectStatus } from '../types'
import { addDays, addMonths, monthName, monthStart, overlapWorkDays, toDate, weekStart, workDaysBetween } from './dates'

export type Grain = 'week' | 'month' | 'quarter' | 'year'

export interface Bucket {
  start: ISODate
  end: ISODate
  label: string
}

export interface Cell {
  committed: number // hours from awarded work
  pipeline: number // hours from bids (weighted by win % when weighting is on)
  scenario: number // hours from what-if scenarios
  supply: number // available crew hours after time off
  fteHours: number // hours one full-time person works in the bucket
}

export interface ForecastOptions {
  includePipeline: boolean
  weightPipeline: boolean
  includeScenarios: boolean
  includePlannedHires: boolean
  includePendingTimeOff: boolean
  projectIds?: string[] | null // limit to these projects (null = all)
}

export const defaultOptions: ForecastOptions = {
  includePipeline: true,
  weightPipeline: true,
  includeScenarios: true,
  includePlannedHires: true,
  includePendingTimeOff: false,
  projectIds: null,
}

export function buckets(start: ISODate, count: number, grain: Grain): Bucket[] {
  const out: Bucket[] = []
  if (grain === 'week') {
    let s = weekStart(start)
    for (let i = 0; i < count; i++) {
      const d = toDate(s)
      out.push({ start: s, end: addDays(s, 6), label: `${monthName(d.getUTCMonth())} ${d.getUTCDate()} '${String(d.getUTCFullYear()).slice(2)}` })
      s = addDays(s, 7)
    }
    return out
  }
  const step = grain === 'month' ? 1 : grain === 'quarter' ? 3 : 12
  let s = monthStart(start)
  if (grain === 'quarter') s = addMonths(s, -(toDate(s).getUTCMonth() % 3))
  if (grain === 'year') s = s.slice(0, 4) + '-01-01'
  for (let i = 0; i < count; i++) {
    const next = addMonths(s, step)
    const d = toDate(s)
    const y = d.getUTCFullYear()
    const label =
      grain === 'month' ? `${monthName(d.getUTCMonth())} '${String(y).slice(2)}` : grain === 'quarter' ? `Q${Math.floor(d.getUTCMonth() / 3) + 1} '${String(y).slice(2)}` : String(y)
    out.push({ start: s, end: addDays(next, -1), label })
    s = next
  }
  return out
}

export function phaseHoursInRange(phase: Phase, skillId: string, s: ISODate, e: ISODate, workDays: number[]) {
  const total = workDaysBetween(phase.start, phase.end, workDays)
  if (!total) return 0
  return ((phase.hours[skillId] ?? 0) * overlapWorkDays(phase.start, phase.end, s, e, workDays)) / total
}

function projectFactor(p: Project, o: ForecastOptions): { key: 'committed' | 'pipeline' | 'scenario'; factor: number } | null {
  if (o.projectIds && !o.projectIds.includes(p.id)) return null
  const map: Record<ProjectStatus, 'committed' | 'pipeline' | 'scenario' | null> = {
    awarded: 'committed',
    pipeline: o.includePipeline ? 'pipeline' : null,
    scenario: o.includeScenarios ? 'scenario' : null,
    complete: null,
  }
  const key = map[p.status]
  if (!key) return null
  const factor = key === 'pipeline' && o.weightPipeline ? p.winProbability / 100 : 1
  return { key, factor }
}

/** Working hours a person can give in [s, e] after employment dates and time off. */
export function personSupplyHours(db: DB, person: Person, s: ISODate, e: ISODate, includePending: boolean) {
  const { workDays, hoursPerDay } = db.settings
  const empEnd = person.endDate || '9999-12-31'
  const from = person.startDate > s ? person.startDate : s
  const to = empEnd < e ? empEnd : e
  let days = workDaysBetween(from, to, workDays)
  if (!days) return 0
  for (const a of db.availability) {
    if (a.personId !== person.id) continue
    if (a.status === 'denied' || (a.status === 'pending' && !includePending)) continue
    const t = db.availabilityTypes.find((x) => x.id === a.typeId)
    if (!t?.reducesCapacity) continue
    days -= overlapWorkDays(a.start, a.end, from, to, workDays)
  }
  return Math.max(0, days) * hoursPerDay
}

export type Forecast = { buckets: Bucket[]; cells: Record<string, Cell[]> } // keyed by skill id and 'all'

export function forecast(db: DB, bks: Bucket[], o: ForecastOptions): Forecast {
  const { workDays, hoursPerDay } = db.settings
  const keys = [...db.skills.map((s) => s.id), 'all']
  const cells: Record<string, Cell[]> = {}
  for (const k of keys) cells[k] = bks.map((b) => ({ committed: 0, pipeline: 0, scenario: 0, supply: 0, fteHours: workDaysBetween(b.start, b.end, workDays) * hoursPerDay }))

  for (const p of db.projects) {
    const pf = projectFactor(p, o)
    if (!pf) continue
    for (const ph of p.phases) {
      bks.forEach((b, i) => {
        if (ph.end < b.start || ph.start > b.end) return
        for (const sk of db.skills) {
          const h = phaseHoursInRange(ph, sk.id, b.start, b.end, workDays) * pf.factor
          cells[sk.id][i][pf.key] += h
          cells.all[i][pf.key] += h
        }
      })
    }
  }

  for (const person of db.people) {
    if (person.planned && !o.includePlannedHires) continue
    bks.forEach((b, i) => {
      const h = personSupplyHours(db, person, b.start, b.end, o.includePendingTimeOff)
      if (cells[person.skillId]) cells[person.skillId][i].supply += h
      cells.all[i].supply += h
    })
  }
  return { buckets: bks, cells }
}

export const demand = (c: Cell) => c.committed + c.pipeline + c.scenario
export const fte = (hours: number, c: Cell) => (c.fteHours ? hours / c.fteHours : 0)

export type Flag = 'short' | 'surplus' | 'ok'
export function flag(c: Cell, surplusPct: number): Flag {
  const d = demand(c)
  if (d - c.supply > 0.25 * (c.fteHours || 1)) return 'short' // ignore gaps under a quarter of a person
  const spare = c.supply - d
  if (c.supply > 0 && spare >= (c.fteHours || 1) && spare / c.supply > surplusPct / 100) return 'surplus' // at least one idle person
  return 'ok'
}

/** Weekly assigned FTE (sum of allocation) for a person; used by the schedule board. */
export function personLoad(db: DB, personId: string, s: ISODate, e: ISODate) {
  const { workDays } = db.settings
  const days = workDaysBetween(s, e, workDays) || 1
  let load = 0
  for (const a of db.assignments) {
    if (a.personId !== personId) continue
    load += (a.allocation / 100) * (overlapWorkDays(a.start, a.end, s, e, workDays) / days)
  }
  return load
}

/** Needed vs. assigned people for one project, per bucket. */
export function projectStaffing(db: DB, project: Project, bks: Bucket[]) {
  const { workDays, hoursPerDay } = db.settings
  return bks.map((b) => {
    const fteHours = workDaysBetween(b.start, b.end, workDays) * hoursPerDay || 1
    let needed = 0
    for (const ph of project.phases) for (const sk of db.skills) needed += phaseHoursInRange(ph, sk.id, b.start, b.end, workDays)
    let assigned = 0
    for (const a of db.assignments) {
      if (a.projectId !== project.id) continue
      assigned += (a.allocation / 100) * overlapWorkDays(a.start, a.end, b.start, b.end, workDays) * hoursPerDay
    }
    return { bucket: b, needed: needed / fteHours, assigned: assigned / fteHours }
  })
}

export const projectRange = (p: Project) => {
  if (!p.phases.length) return null
  return { start: p.phases.reduce((m, x) => (x.start < m ? x.start : m), p.phases[0].start), end: p.phases.reduce((m, x) => (x.end > m ? x.end : m), p.phases[0].end) }
}

export const projectHours = (p: Project) => p.phases.reduce((s, ph) => s + Object.values(ph.hours).reduce((a, b) => a + (b || 0), 0), 0)
