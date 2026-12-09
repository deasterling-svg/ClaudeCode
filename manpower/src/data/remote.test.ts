import { describe, expect, it } from 'vitest'
import { diff, fromRows, toRows, withFreshIds } from './remote'
import { seed } from '../seed'

const C = 'company-1'

describe('remote mapping', () => {
  it('round-trips the whole DB through table rows', () => {
    const db = seed()
    const rows = toRows(db, C)
    const back = fromRows({ name: db.settings.companyName, hours_per_day: 8, work_days: [1, 2, 3, 4, 5], surplus_threshold: 20 }, rows)
    // fromRows normalises optional fields; compare via rows again
    expect(toRows(back, C)).toEqual(rows)
  })

  it('diffs only what changed, deleting children before parents', () => {
    const a = seed()
    const b = structuredClone(a)
    b.assignments[0].allocation = 50
    b.projects = b.projects.filter((p) => p.id !== 'pr6') // removes project, its phases and hours
    b.availability.push({ id: 'new', personId: 'p7', typeId: 'at-pto', start: '2027-01-04', end: '2027-01-05', status: 'pending' })
    const ops = diff(a, b, C)
    expect(ops.company).toBeNull()
    expect(ops.upserts.map(([t, r]) => [t, r.length])).toEqual([['assignments', 1], ['availability', 1]])
    const delTables = ops.deletes.map(([t]) => t)
    expect(delTables).toEqual(['phase_hours', 'phases', 'projects'])
  })

  it('detects settings changes and no-ops', () => {
    const a = seed()
    expect(diff(a, structuredClone(a), C)).toEqual({ company: null, upserts: [], deletes: [] })
    const b = structuredClone(a)
    b.settings.hoursPerDay = 10
    expect(diff(a, b, C).company).toMatchObject({ hours_per_day: 10 })
  })

  it('gives every record a valid uuid and keeps references intact', () => {
    const d = withFreshIds(seed())
    const uuid = /^[0-9a-f-]{36}$/
    expect(d.people.every((p) => uuid.test(p.id) && d.skills.some((s) => s.id === p.skillId))).toBe(true)
    expect(d.assignments.every((a) => d.people.some((p) => p.id === a.personId) && d.projects.some((p) => p.id === a.projectId))).toBe(true)
    expect(d.people.every((p) => !p.email)).toBe(true)
  })
})
