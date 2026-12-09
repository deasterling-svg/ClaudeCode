import { describe, expect, it } from 'vitest'
import { buckets, defaultOptions, forecast, personLoad } from './forecast'
import { workDaysBetween } from './dates'
import type { DB } from '../types'

const base = (): DB => ({
  settings: { companyName: 't', hoursPerDay: 8, workDays: [1, 2, 3, 4, 5], surplusThreshold: 20 },
  skills: [{ id: 'jw', name: 'Journeyman', order: 1 }],
  availabilityTypes: [{ id: 'pto', name: 'PTO', color: '#000', reducesCapacity: true, requiresApproval: true }],
  people: [
    { id: 'a', name: 'A', skillId: 'jw', crewId: null, role: 'crew', startDate: '2020-01-01' },
    { id: 'b', name: 'B', skillId: 'jw', crewId: null, role: 'crew', startDate: '2027-03-01', planned: true },
  ],
  crews: [],
  projects: [
    { id: 'p1', name: 'P1', gc: '', status: 'awarded', winProbability: 100, color: '#000',
      phases: [{ id: 'x', name: 'x', costCode: '', start: '2027-01-04', end: '2027-01-15', hours: { jw: 160 }, tasks: [] }] },
    { id: 'p2', name: 'P2', gc: '', status: 'pipeline', winProbability: 50, color: '#000',
      phases: [{ id: 'y', name: 'y', costCode: '', start: '2027-01-04', end: '2027-01-08', hours: { jw: 80 }, tasks: [] }] },
  ],
  assignments: [],
  availability: [{ id: 'o', personId: 'a', typeId: 'pto', start: '2027-01-06', end: '2027-01-07', status: 'approved' }],
})

describe('dates', () => {
  it('counts working days', () => {
    expect(workDaysBetween('2027-01-04', '2027-01-15', [1, 2, 3, 4, 5])).toBe(10)
    expect(workDaysBetween('2027-01-09', '2027-01-10', [1, 2, 3, 4, 5])).toBe(0)
  })
})

describe('forecast', () => {
  it('spreads phase hours evenly and weights pipeline', () => {
    const db = base()
    const wk = buckets('2027-01-04', 2, 'week')
    const f = forecast(db, wk, defaultOptions)
    expect(f.cells.jw[0].committed).toBeCloseTo(80) // half of 160 h in week 1
    expect(f.cells.jw[1].committed).toBeCloseTo(80)
    expect(f.cells.jw[0].pipeline).toBeCloseTo(40) // 80 h × 50%
    expect(f.cells.jw[1].pipeline).toBe(0)
  })
  it('removes approved time off and respects planned hires toggle', () => {
    const db = base()
    const wk = buckets('2027-01-04', 1, 'week')
    expect(forecast(db, wk, defaultOptions).cells.jw[0].supply).toBe(24) // 5 days - 2 PTO = 3 × 8
    const m = buckets('2027-03-01', 1, 'month')
    expect(forecast(db, m, defaultOptions).cells.all[0].supply).toBe(2 * 23 * 8)
    expect(forecast(db, m, { ...defaultOptions, includePlannedHires: false }).cells.all[0].supply).toBe(23 * 8)
  })
  it('excludes pipeline when switched off', () => {
    const f = forecast(base(), buckets('2027-01-04', 1, 'week'), { ...defaultOptions, includePipeline: false })
    expect(f.cells.jw[0].pipeline).toBe(0)
  })
  it('sums split allocations for load', () => {
    const db = base()
    db.assignments = [
      { id: '1', personId: 'a', projectId: 'p1', phaseId: null, start: '2027-01-04', end: '2027-01-08', allocation: 60 },
      { id: '2', personId: 'a', projectId: 'p2', phaseId: null, start: '2027-01-04', end: '2027-01-08', allocation: 60 },
    ]
    expect(personLoad(db, 'a', '2027-01-04', '2027-01-10')).toBeCloseTo(1.2)
  })
})
