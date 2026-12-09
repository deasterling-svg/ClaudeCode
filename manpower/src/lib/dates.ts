// Date helpers on 'YYYY-MM-DD' strings, computed in UTC so time zones never shift a day.
import type { ISODate } from '../types'

const DAY = 86_400_000

export const toDate = (d: ISODate) => new Date(d + 'T00:00:00Z')
export const toISO = (d: Date): ISODate => d.toISOString().slice(0, 10)

export function today(): ISODate {
  const n = new Date()
  return toISO(new Date(Date.UTC(n.getFullYear(), n.getMonth(), n.getDate())))
}

export const addDays = (d: ISODate, n: number): ISODate => toISO(new Date(toDate(d).getTime() + n * DAY))
export const diffDays = (a: ISODate, b: ISODate) => Math.round((toDate(b).getTime() - toDate(a).getTime()) / DAY)
export const dow = (d: ISODate) => toDate(d).getUTCDay()

/** Monday of the week containing d. */
export function weekStart(d: ISODate): ISODate {
  const w = dow(d)
  return addDays(d, w === 0 ? -6 : 1 - w)
}

export function addMonths(d: ISODate, n: number): ISODate {
  const x = toDate(d)
  return toISO(new Date(Date.UTC(x.getUTCFullYear(), x.getUTCMonth() + n, 1)))
}

export const monthStart = (d: ISODate): ISODate => d.slice(0, 8) + '01'

export const maxDate = (a: ISODate, b: ISODate) => (a > b ? a : b)
export const minDate = (a: ISODate, b: ISODate) => (a < b ? a : b)

/** Working days in [start, end] inclusive. */
export function workDaysBetween(start: ISODate, end: ISODate, workDays: number[]): number {
  if (end < start) return 0
  const total = diffDays(start, end) + 1
  const full = Math.floor(total / 7)
  let count = full * workDays.length
  const startDow = dow(start)
  for (let i = 0; i < total % 7; i++) if (workDays.includes((startDow + i) % 7)) count++
  return count
}

/** Working days shared by two inclusive ranges. */
export function overlapWorkDays(aS: ISODate, aE: ISODate, bS: ISODate, bE: ISODate, workDays: number[]) {
  return workDaysBetween(maxDate(aS, bS), minDate(aE, bE), workDays)
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec']
export const monthName = (m: number) => MONTHS[m]

export function fmt(d: ISODate | null | undefined): string {
  if (!d) return '–'
  const x = toDate(d)
  return `${MONTHS[x.getUTCMonth()]} ${x.getUTCDate()}, ${x.getUTCFullYear()}`
}

export function fmtShort(d: ISODate): string {
  const x = toDate(d)
  return `${MONTHS[x.getUTCMonth()]} ${x.getUTCDate()}`
}

export const uid = () => Math.random().toString(36).slice(2, 10)
