// CSV / pasted-from-Excel (tab separated) parsing and the roster / project importers.
import type { AppRole, DB, Phase, Person, Project, ProjectStatus } from '../types'
import { uid } from './dates'
import { PROJECT_COLORS } from './templates'

export function parseTable(text: string): string[][] {
  const firstLine = text.split(/\r?\n/, 1)[0] ?? ''
  const sep = firstLine.includes('\t') ? '\t' : firstLine.split(';').length > firstLine.split(',').length ? ';' : ','
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (quoted) {
      if (c === '"' && text[i + 1] === '"') { cell += '"'; i++ }
      else if (c === '"') quoted = false
      else cell += c
    } else if (c === '"' && cell === '') quoted = true
    else if (c === sep) { row.push(cell.trim()); cell = '' }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++
      row.push(cell.trim()); cell = ''
      if (row.some((x) => x !== '')) rows.push(row)
      row = []
    } else cell += c
  }
  row.push(cell.trim())
  if (row.some((x) => x !== '')) rows.push(row)
  return rows
}

/** Accepts 2027-03-01, 3/1/2027, 3/1/27. */
export function parseDate(v: string): string | null {
  const s = v.trim()
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s
  const m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})$/)
  if (!m) return null
  const y = m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3])
  const mm = Number(m[1])
  const dd = Number(m[2])
  if (mm < 1 || mm > 12 || dd < 1 || dd > 31) return null
  return `${y}-${String(mm).padStart(2, '0')}-${String(dd).padStart(2, '0')}`
}

const norm = (s: string) => s.toLowerCase().replace(/[^a-z0-9%]/g, '')

function headerIndex(header: string[], ...names: string[]) {
  const h = header.map(norm)
  for (const n of names) {
    const i = h.indexOf(norm(n))
    if (i >= 0) return i
  }
  return -1
}

export interface ImportResult {
  next: DB
  added: number
  updated: number
  problems: string[]
  created: string[] // e.g. new crews
}

export const ROSTER_TEMPLATE = 'Name,Skill level,Crew,Role,Email,Phone,Start date,End date\nJake Wilson,Journeyman,Crew A,crew,jake@example.com,555-0110,2021-03-01,\nDana Ortiz,General Foreman,Crew A,foreman,dana@example.com,555-0111,2018-06-04,'

const ROLES: Record<string, AppRole> = { admin: 'admin', office: 'admin', pm: 'pm', superintendent: 'pm', super: 'pm', foreman: 'foreman', crew: 'crew', '': 'crew' }

/** People: matched by email, then by name. Unknown crews are created; unknown skill levels are reported. */
export function importRoster(db: DB, text: string, today: string): ImportResult {
  const rows = parseTable(text)
  const next = structuredClone(db)
  const res: ImportResult = { next, added: 0, updated: 0, problems: [], created: [] }
  if (rows.length < 2) { res.problems.push('Need a header row and at least one person.'); return res }
  const [header, ...body] = rows
  const col = {
    name: headerIndex(header, 'name', 'full name', 'employee'),
    skill: headerIndex(header, 'skill level', 'skill', 'classification', 'class', 'level'),
    crew: headerIndex(header, 'crew'),
    role: headerIndex(header, 'role', 'app access', 'access'),
    email: headerIndex(header, 'email', 'e-mail'),
    phone: headerIndex(header, 'phone', 'mobile', 'cell'),
    start: headerIndex(header, 'start date', 'hire date', 'start'),
    end: headerIndex(header, 'end date', 'end'),
  }
  if (col.name < 0 || col.skill < 0) { res.problems.push('Columns "Name" and "Skill level" are required.'); return res }
  body.forEach((r, i) => {
    const line = i + 2
    const get = (c: number) => (c >= 0 ? (r[c] ?? '').trim() : '')
    const name = get(col.name)
    if (!name) return
    const skill = next.skills.find((s) => norm(s.name) === norm(get(col.skill)))
    if (!skill) { res.problems.push(`Line ${line} (${name}): unknown skill level "${get(col.skill)}"`); return }
    let crewId: string | null = null
    const crewName = get(col.crew)
    if (crewName) {
      let crew = next.crews.find((c) => norm(c.name) === norm(crewName))
      if (!crew) {
        crew = { id: uid(), name: crewName, foremanId: null }
        next.crews.push(crew)
        res.created.push(`Crew "${crewName}"`)
      }
      crewId = crew.id
    }
    const roleKey = norm(get(col.role))
    const role = ROLES[roleKey]
    if (role === undefined) res.problems.push(`Line ${line} (${name}): unknown role "${get(col.role)}", using crew`)
    const start = get(col.start) ? parseDate(get(col.start)) : today
    if (!start) { res.problems.push(`Line ${line} (${name}): can't read start date "${get(col.start)}"`); return }
    const end = get(col.end) ? parseDate(get(col.end)) : null
    const email = get(col.email)
    const existing = next.people.find((p) => (email && p.email && p.email.toLowerCase() === email.toLowerCase()) || norm(p.name) === norm(name))
    const fields: Partial<Person> = { name, skillId: skill.id, role: role ?? 'crew', startDate: start, endDate: end, planned: false }
    if (crewName) fields.crewId = crewId
    if (email) fields.email = email
    if (get(col.phone)) fields.phone = get(col.phone)
    if (existing) {
      if (existing.role === 'admin' && fields.role !== 'admin') delete fields.role // never demote an admin by import
      Object.assign(existing, fields)
      res.updated++
    } else {
      next.people.push({ id: uid(), crewId: null, ...fields } as Person)
      res.added++
    }
    if (role === 'foreman' && crewId) {
      const crew = next.crews.find((c) => c.id === crewId)!
      if (!crew.foremanId) crew.foremanId = (existing ?? next.people[next.people.length - 1]).id
    }
  })
  return res
}

export function projectTemplate(db: DB) {
  const skills = [...db.skills].sort((a, b) => a.order - b.order)
  return [
    ['Project', 'GC', 'Status', 'Win %', 'Phase', 'Cost code', 'Start', 'End', ...skills.map((s) => `${s.name} hrs`)].join(','),
    ['Riverside Medical', 'Turner & Hale', 'awarded', '100', 'Wall rough', '26-0510', '2027-01-04', '2027-03-26', ...skills.map((_, i) => (i < 3 ? String([1200, 1600, 400][i]) : '0'))].join(','),
    ['Riverside Medical', 'Turner & Hale', 'awarded', '100', 'Wire pull', '26-0519', '2027-03-01', '2027-05-28', ...skills.map((_, i) => (i < 3 ? String([1200, 1400, 400][i]) : '0'))].join(','),
  ].join('\n')
}

/** One row per phase. Projects matched by name; phases within a project matched by name. */
export function importProjects(db: DB, text: string): ImportResult {
  const rows = parseTable(text)
  const next = structuredClone(db)
  const res: ImportResult = { next, added: 0, updated: 0, problems: [], created: [] }
  if (rows.length < 2) { res.problems.push('Need a header row and at least one phase.'); return res }
  const [header, ...body] = rows
  const col = {
    project: headerIndex(header, 'project', 'job', 'project name'),
    gc: headerIndex(header, 'gc', 'general contractor', 'customer'),
    status: headerIndex(header, 'status'),
    win: headerIndex(header, 'win %', 'win', 'probability', 'win probability'),
    phase: headerIndex(header, 'phase'),
    code: headerIndex(header, 'cost code', 'code'),
    start: headerIndex(header, 'start', 'start date'),
    end: headerIndex(header, 'end', 'end date', 'finish'),
  }
  if (col.project < 0 || col.phase < 0 || col.start < 0 || col.end < 0) { res.problems.push('Columns "Project", "Phase", "Start" and "End" are required.'); return res }
  const skillCols = next.skills.map((s) => ({ s, i: headerIndex(header, `${s.name} hrs`, `${s.name} hours`, s.name) })).filter((x) => x.i >= 0)
  if (!skillCols.length) res.problems.push('No hours columns found (e.g. "Journeyman hrs"). Phases imported with zero hours.')
  body.forEach((r, i) => {
    const line = i + 2
    const get = (c: number) => (c >= 0 ? (r[c] ?? '').trim() : '')
    const pname = get(col.project)
    const phname = get(col.phase)
    if (!pname || !phname) return
    const start = parseDate(get(col.start))
    const end = parseDate(get(col.end))
    if (!start || !end || end < start) { res.problems.push(`Line ${line} (${pname} / ${phname}): bad dates "${get(col.start)}" – "${get(col.end)}"`); return }
    let project = next.projects.find((p) => norm(p.name) === norm(pname))
    if (!project) {
      const st = (norm(get(col.status)) || 'pipeline') as ProjectStatus
      const status: ProjectStatus = ['awarded', 'pipeline', 'scenario', 'complete'].includes(st) ? st : 'pipeline'
      project = { id: uid(), name: pname, gc: get(col.gc), status, winProbability: status === 'pipeline' ? Number(get(col.win).replace('%', '')) || 50 : 100, color: PROJECT_COLORS[next.projects.length % PROJECT_COLORS.length], phases: [] } as Project
      next.projects.push(project)
      res.created.push(`Project "${pname}"`)
    }
    const hours = Object.fromEntries(skillCols.map(({ s, i: c }) => [s.id, Number(get(c).replace(/,/g, '')) || 0]))
    const existing = project.phases.find((ph) => norm(ph.name) === norm(phname))
    if (existing) {
      Object.assign(existing, { start, end, costCode: get(col.code) || existing.costCode, hours: { ...existing.hours, ...hours } })
      res.updated++
    } else {
      project.phases.push({ id: uid(), name: phname, costCode: get(col.code), start, end, hours, tasks: [] } as Phase)
      res.added++
    }
  })
  return res
}
