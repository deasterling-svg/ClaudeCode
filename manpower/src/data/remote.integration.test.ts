// Runs the real save/load code against Postgres + PostgREST with the production access rules.
// Started by supabase/tests/integration.sh (skipped in plain `npm test`).
import { createHmac } from 'node:crypto'
import { PostgrestClient } from '@supabase/postgrest-js'
import type { SupabaseClient } from '@supabase/supabase-js'
import { describe, expect, it } from 'vitest'
import { diff, loadAll, mergeSample, push, toRows, withFreshIds } from './remote'
import { seed } from '../seed'
import type { DB } from '../types'

const URL = process.env.PGRST_URL
const SECRET = process.env.PGRST_JWT_SECRET ?? ''
const b64 = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url')
function client(sub: string, email: string) {
  const head = b64({ alg: 'HS256', typ: 'JWT' })
  const body = b64({ sub, email, role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 600 })
  const sig = createHmac('sha256', SECRET).update(`${head}.${body}`).digest('base64url')
  return new PostgrestClient(URL!, { headers: { Authorization: `Bearer ${head}.${body}.${sig}` } }) as unknown as SupabaseClient
}
const ALICE = ['00000000-0000-0000-0000-0000000000a1', 'alice@sparky.test'] as const
const CARL = ['00000000-0000-0000-0000-0000000000c1', 'carl@sparky.test'] as const
const MALLORY = ['00000000-0000-0000-0000-0000000000e1', 'mallory@other.test'] as const
/** Table rows sorted, so row order from the server doesn't matter. */
const strip = (db: DB, c: string) => {
  const r = toRows(db, c)
  for (const k of Object.keys(r) as (keyof typeof r)[]) r[k] = [...r[k]].sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)))
  return r
}

describe.skipIf(!URL)('Supabase sync (integration)', () => {
  let company = ''
  let alice: DB

  it('signs up a company and saves the full sample through the access rules', async () => {
    const sb = client(...ALICE)
    const { data, error } = await sb.rpc('create_company', { company_name: 'Sparky Electric', your_name: 'Alice' })
    expect(error).toBeNull()
    company = data as string
    const empty = await loadAll(sb, company)
    expect(empty.skills).toHaveLength(5)
    expect(empty.people).toHaveLength(1)

    const merged = mergeSample(empty, withFreshIds(seed()))
    merged.people.find((p) => p.name === 'Jake Wilson')!.email = CARL[1]
    await push(sb, company, diff(empty, merged, company))
    alice = await loadAll(sb, company)
    expect(strip(alice, company)).toEqual(strip(merged, company))
  })

  it('saves edits and deletes, children before parents', async () => {
    const sb = client(...ALICE)
    const next = structuredClone(alice)
    next.projects = next.projects.slice(0, -1) // delete a project with its phases, hours and assignments
    next.assignments = next.assignments.filter((a) => next.projects.some((p) => p.id === a.projectId))
    next.assignments[0].allocation = 55
    next.projects[0].phases[0].hours[next.skills[0].id] = 999
    next.settings.hoursPerDay = 10
    await push(sb, company, diff(alice, next, company))
    alice = await loadAll(sb, company)
    expect(strip(alice, company)).toEqual(strip(next, company))
    expect(alice.settings.hoursPerDay).toBe(10)
  })

  it('crew member sees only their own schedule and can only request time off', async () => {
    const sb = client(...CARL)
    const { data: me } = await sb.rpc('claim_person')
    expect(me).toBeTruthy()
    const carl = await loadAll(sb, company)
    expect(carl.assignments.every((a) => a.personId === me)).toBe(true)
    expect(carl.assignments.length).toBeGreaterThan(0)
    expect(carl.availability.every((a) => a.personId === me)).toBe(true)

    const req = structuredClone(carl)
    req.availability.push({ id: crypto.randomUUID(), personId: me as string, typeId: carl.availabilityTypes.find((t) => t.requiresApproval)!.id, start: '2027-06-07', end: '2027-06-11', status: 'approved' })
    await push(sb, company, diff(carl, req, company))
    const after = await loadAll(sb, company)
    expect(after.availability.find((a) => a.start === '2027-06-07')?.status).toBe('pending')

    const sneaky = structuredClone(after)
    sneaky.assignments[0].allocation = 10
    await expect(push(sb, company, diff(after, sneaky, company))).rejects.toThrow()
  })

  it('another company sees nothing and cannot write', async () => {
    const sb = client(...MALLORY)
    await sb.rpc('create_company', { company_name: 'Other', your_name: 'Mallory' })
    await expect(loadAll(sb, company)).rejects.toThrow() // company row not visible
    const res = await sb.from('people').select('id').eq('company_id', company)
    expect(res.data).toEqual([])
    const write = await sb.from('projects').insert({ company_id: company, name: 'x' })
    expect(write.error).not.toBeNull()
  })
})
