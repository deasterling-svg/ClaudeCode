import { describe, expect, it } from 'vitest'
import { importProjects, importRoster, parseDate, parseTable, projectTemplate, ROSTER_TEMPLATE } from './csv'
import { seed } from '../seed'

describe('csv', () => {
  it('parses quoted CSV and Excel tab-separated paste', () => {
    expect(parseTable('a,b\n"x, y","say ""hi"""\n')).toEqual([['a', 'b'], ['x, y', 'say "hi"']])
    expect(parseTable('Name\tSkill\r\nJo\tJourneyman\r\n')).toEqual([['Name', 'Skill'], ['Jo', 'Journeyman']])
  })
  it('reads US and ISO dates', () => {
    expect(parseDate('3/1/2027')).toBe('2027-03-01')
    expect(parseDate('03/01/27')).toBe('2027-03-01')
    expect(parseDate('2027-03-01')).toBe('2027-03-01')
    expect(parseDate('13/45/2027')).toBeNull()
  })
  it('imports a roster: adds, updates by email, creates crews, reports bad rows', () => {
    const db = seed()
    const r = importRoster(db, ROSTER_TEMPLATE + '\nNew Guy,apprentice,Crew A,,new@example.com,,1/5/2027,\nNo Skill,Plumber,,,,,,', '2026-12-09')
    expect(r.added).toBe(1) // New Guy; Jake and Dana already exist by name → updated
    expect(r.updated).toBe(2)
    expect(r.next.people.find((p) => p.name === 'New Guy')).toMatchObject({ skillId: 'sk-app', startDate: '2027-01-05', role: 'crew' })
    expect(r.created).toEqual(['Crew "Crew A"'])
    expect(r.problems[0]).toMatch(/unknown skill level "Plumber"/)
    const jake = r.next.people.find((p) => p.name === 'Jake Wilson')!
    expect(jake.email).toBe('jake@example.com')
    expect(r.next.crews.find((c) => c.name === 'Crew A')!.foremanId).toBe(r.next.people.find((p) => p.name === 'Dana Ortiz')!.id)
    expect(db.people.length).toBe(27) // original untouched
  })
  it('imports project phases with hours per skill level', () => {
    const db = seed()
    const r = importProjects(db, projectTemplate(db))
    expect(r.added).toBe(2)
    const p = r.next.projects.find((x) => x.name === 'Riverside Medical')!
    expect(p.status).toBe('awarded')
    expect(p.phases[0].hours['sk-jw']).toBe(1600)
    const again = importProjects(r.next, projectTemplate(db))
    expect(again.updated).toBe(2)
    expect(again.added).toBe(0)
  })
})
