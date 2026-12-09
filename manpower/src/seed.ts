// Demo data for an electrical subcontractor. Dates are generated relative to today so the demo never goes stale.
import type { DB, Phase, Person } from './types'
import { addDays, today, weekStart } from './lib/dates'

const SK = { app: 'sk-app', jw: 'sk-jw', fm: 'sk-fm', gf: 'sk-gf', sup: 'sk-sup' }

export function seed(): DB {
  const t0 = weekStart(today())
  const d = (weeks: number, days = 0) => addDays(t0, weeks * 7 + days)
  const fri = (weeks: number) => d(weeks, 4)

  const names = [
    ['Marcus Hill', SK.sup, null, 'pm'],
    ['Dana Ortiz', SK.gf, 'c1', 'foreman'],
    ['Ray Patel', SK.fm, 'c1', 'foreman'],
    ['Luis Romero', SK.fm, 'c2', 'foreman'],
    ['Kim Nguyen', SK.fm, 'c3', 'foreman'],
    ['Tom Becker', SK.fm, 'c4', 'foreman'],
    ['Jake Wilson', SK.jw, 'c1', 'crew'],
    ['Andre Brooks', SK.jw, 'c1', 'crew'],
    ['Sara Lind', SK.jw, 'c1', 'crew'],
    ['Chris Duval', SK.jw, 'c2', 'crew'],
    ['Mike Santos', SK.jw, 'c2', 'crew'],
    ['Paul Greer', SK.jw, 'c2', 'crew'],
    ['Nate Fisher', SK.jw, 'c3', 'crew'],
    ['Omar Haddad', SK.jw, 'c3', 'crew'],
    ['Erin Walsh', SK.jw, 'c4', 'crew'],
    ['Ben Cole', SK.jw, 'c4', 'crew'],
    ['Tyler Moss', SK.app, 'c1', 'crew'],
    ['Jordan Price', SK.app, 'c1', 'crew'],
    ['Alex Kim', SK.app, 'c2', 'crew'],
    ['Riley Shaw', SK.app, 'c2', 'crew'],
    ['Sam Ochoa', SK.app, 'c3', 'crew'],
    ['Devin Ray', SK.app, 'c3', 'crew'],
    ['Casey Lowe', SK.app, 'c4', 'crew'],
    ['Morgan Tate', SK.app, 'c4', 'crew'],
  ] as const

  const people: Person[] = names.map(([name, skillId, crewId, role], i) => ({
    id: 'p' + (i + 1),
    name,
    skillId,
    crewId,
    role,
    phone: `555-01${String(i + 10).padStart(2, '0')}`,
    email: name.toLowerCase().replace(' ', '.') + '@example.com',
    startDate: '2019-01-07',
    endDate: null,
  }))
  people.push(
    { id: 'p25', name: 'Planned hire – Journeyman', skillId: SK.jw, crewId: null, role: 'crew', startDate: d(12), endDate: null, planned: true },
    { id: 'p26', name: 'Planned hire – Journeyman', skillId: SK.jw, crewId: null, role: 'crew', startDate: d(12), endDate: null, planned: true },
    { id: 'p27', name: 'Planned hire – Apprentice', skillId: SK.app, crewId: null, role: 'crew', startDate: d(20), endDate: null, planned: true },
  )
  people.find((p) => p.id === 'p16')!.endDate = fri(30) // retiring

  const appScale = 1.5 // apprentices carry more of the hours on these jobs
  const ph = (id: string, name: string, costCode: string, sw: number, ew: number, hrs: [number, number, number, number?, number?]): Phase => ({
    id,
    name,
    costCode,
    start: d(sw),
    end: fri(ew),
    hours: { [SK.app]: Math.round(hrs[0] * appScale), [SK.jw]: hrs[1], [SK.fm]: hrs[2], [SK.gf]: hrs[3] ?? 0, [SK.sup]: hrs[4] ?? 0 },
    tasks: [],
  })

  const db: DB = {
    settings: { companyName: 'Bright Line Electric (demo)', hoursPerDay: 8, workDays: [1, 2, 3, 4, 5], surplusThreshold: 20 },
    skills: [
      { id: SK.app, name: 'Apprentice', order: 1 },
      { id: SK.jw, name: 'Journeyman', order: 2 },
      { id: SK.fm, name: 'Foreman', order: 3 },
      { id: SK.gf, name: 'General Foreman', order: 4 },
      { id: SK.sup, name: 'Superintendent', order: 5 },
    ],
    availabilityTypes: [
      { id: 'at-pto', name: 'PTO / Vacation', color: '#84b9f3', reducesCapacity: true, requiresApproval: true },
      { id: 'at-sick', name: 'Sick', color: '#f18a59', reducesCapacity: true, requiresApproval: false },
      { id: 'at-train', name: 'Training / Cert class', color: '#9887ef', reducesCapacity: true, requiresApproval: true },
      { id: 'at-pref', name: 'Prefers not to travel', color: '#c2c2c2', reducesCapacity: false, requiresApproval: false },
    ],
    people,
    crews: [
      { id: 'c1', name: 'Crew A – Dana', foremanId: 'p2' },
      { id: 'c2', name: 'Crew B – Luis', foremanId: 'p4' },
      { id: 'c3', name: 'Crew C – Kim', foremanId: 'p5' },
      { id: 'c4', name: 'Crew D – Tom', foremanId: 'p6' },
    ],
    projects: [
      {
        id: 'pr1', name: 'Riverside Medical Office', gc: 'Turner & Hale Builders', number: '26-104', location: 'Austin, TX', status: 'awarded', winProbability: 100, color: '#257de0',
        phases: [
          ph('pr1a', 'Underground / slab', '26-0500', -4, 2, [320, 480, 160, 80]),
          ph('pr1b', 'Wall rough', '26-0510', 2, 12, [1200, 1600, 400, 200]),
          ph('pr1c', 'Ceiling rough', '26-0520', 8, 18, [1000, 1400, 400, 160]),
          ph('pr1d', 'Gear / switchgear', '26-2400', 14, 20, [160, 480, 160]),
          ph('pr1e', 'Wire pull', '26-0519', 16, 26, [1200, 1400, 400, 160]),
          ph('pr1f', 'Fixtures & trim', '26-5100', 24, 34, [1000, 1400, 400, 160]),
          ph('pr1g', 'Testing & commissioning', '26-0800', 33, 37, [80, 320, 120, 40]),
        ],
      },
      {
        id: 'pr2', name: 'Lakeview Elementary Addition', gc: 'Summit Construction', number: '26-111', location: 'Round Rock, TX', status: 'awarded', winProbability: 100, color: '#00b894',
        phases: [
          ph('pr2a', 'Wall rough', '26-0510', -2, 8, [800, 1000, 400]),
          ph('pr2b', 'Ceiling rough', '26-0520', 6, 14, [600, 800, 320]),
          ph('pr2c', 'Fire alarm & low voltage', '28-3100', 10, 18, [400, 640, 200]),
          ph('pr2d', 'Fixtures & trim', '26-5100', 16, 24, [640, 800, 320]),
        ],
      },
      {
        id: 'pr3', name: 'Cedar Park Retail Center', gc: 'Turner & Hale Builders', number: '25-098', location: 'Cedar Park, TX', status: 'awarded', winProbability: 100, color: '#6a4ce2',
        phases: [
          ph('pr3a', 'Wire pull', '26-0519', -6, 3, [400, 600, 200]),
          ph('pr3b', 'Fixtures & trim', '26-5100', 2, 9, [320, 520, 200]),
          ph('pr3c', 'Punch & closeout', '26-0900', 9, 11, [40, 160, 80]),
        ],
      },
      {
        id: 'pr4', name: 'Data Center Phase 2', gc: 'Apex Industrial', number: 'BID-2207', location: 'Taylor, TX', status: 'pipeline', winProbability: 60, color: '#f47230',
        phases: [
          ph('pr4a', 'Underground / duct bank', '26-0543', 18, 28, [1600, 2400, 600, 240]),
          ph('pr4b', 'Gear / switchgear', '26-2400', 26, 44, [1600, 4000, 800, 400]),
          ph('pr4c', 'Wire pull & terminations', '26-0519', 36, 60, [3200, 5600, 1200, 480]),
          ph('pr4d', 'Testing & commissioning', '26-0800', 58, 68, [400, 1600, 400, 200]),
        ],
      },
      {
        id: 'pr5', name: 'Hillside Apartments', gc: 'Summit Construction', number: 'BID-2215', location: 'Georgetown, TX', status: 'pipeline', winProbability: 35, color: '#ee7fac',
        phases: [
          ph('pr5a', 'Rough-in', '26-0510', 30, 50, [3000, 3000, 800]),
          ph('pr5b', 'Trim', '26-5100', 46, 60, [1600, 1600, 400]),
        ],
      },
      {
        id: 'pr6', name: 'What-if: Hospital tower (2027-28)', gc: 'Turner & Hale Builders', number: 'SCN-1', location: 'Austin, TX', status: 'scenario', winProbability: 100, color: '#f2a600',
        phases: [
          ph('pr6a', 'Rough-in', '26-0510', 52, 80, [5000, 7000, 1600, 600]),
          ph('pr6b', 'Trim & commissioning', '26-5100', 76, 96, [3000, 4500, 1000, 400]),
        ],
      },
    ],
    assignments: [],
    availability: [
      { id: 'a1', personId: 'p7', typeId: 'at-pto', start: d(2), end: fri(2), status: 'approved', note: 'Family trip' },
      { id: 'a2', personId: 'p10', typeId: 'at-train', start: d(4, 1), end: d(4, 3), status: 'approved', note: 'Arc flash / NFPA 70E' },
      { id: 'a3', personId: 'p18', typeId: 'at-pto', start: d(3), end: fri(4), status: 'pending', note: 'Holidays' },
      { id: 'a4', personId: 'p13', typeId: 'at-pto', start: d(6), end: fri(6), status: 'pending' },
      { id: 'a5', personId: 'p21', typeId: 'at-train', start: d(1, 2), end: d(1, 2), status: 'approved', note: 'Apprenticeship school' },
    ],
  }

  // Crews on their main jobs; foremen split between jobs.
  const crewJob: Record<string, [string, number, number]> = { c1: ['pr1', -4, 24], c2: ['pr2', -2, 24], c3: ['pr3', -6, 11], c4: ['pr1', 8, 20] }
  let n = 0
  for (const p of people) {
    if (!p.crewId) continue
    const [projectId, sw, ew] = crewJob[p.crewId]
    db.assignments.push({ id: 'as' + ++n, personId: p.id, projectId, phaseId: null, start: d(sw), end: fri(ew), allocation: 100 })
  }
  // Dana (general foreman) splits time 60/40; Marcus (superintendent) oversees all three jobs.
  db.assignments = db.assignments.filter((a) => a.personId !== 'p2')
  db.assignments.push(
    { id: 'as' + ++n, personId: 'p2', projectId: 'pr1', phaseId: null, start: d(-4), end: fri(24), allocation: 60 },
    { id: 'as' + ++n, personId: 'p2', projectId: 'pr3', phaseId: null, start: d(-4), end: fri(11), allocation: 40 },
    { id: 'as' + ++n, personId: 'p1', projectId: 'pr1', phaseId: null, start: d(-4), end: fri(37), allocation: 40 },
    { id: 'as' + ++n, personId: 'p1', projectId: 'pr2', phaseId: null, start: d(-4), end: fri(24), allocation: 30 },
    { id: 'as' + ++n, personId: 'p1', projectId: 'pr3', phaseId: null, start: d(-4), end: fri(11), allocation: 30 },
  )
  return db
}
