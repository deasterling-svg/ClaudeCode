// Shared parsing helpers: dates, durations, activity ids, WBS stack.
// Dates are ISO strings (YYYY-MM-DD) everywhere.

const MONTHS: Record<string, number> = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12, sept: 9 };
const DAY = "(?:mon|tue|tues|wed|thu|thur|thurs|fri|sat|sun)\\.?,?\\s+";
const RE_DMY = /^(\d{1,2})[-\s/]([A-Za-z]{3,4})[-\s/](\d{2}|\d{4})\s*(A|\*)?\s*\*?$/i;
const RE_MDY = new RegExp(`^(?:${DAY})?(\\d{1,2})/(\\d{1,2})/(\\d{2}|\\d{4})\\s*(A|\\*)?$`, "i");
const RE_ISO = /^(\d{4})-(\d{2})-(\d{2})(?:[ T].*)?\s*(A|\*)?$/;
const RE_MON_D_Y = new RegExp(`^(?:${DAY})?([A-Za-z]{3,9})\\.?\\s+(\\d{1,2}),?\\s+'?(\\d{2}|\\d{4})\\s*(A|\\*)?$`, "i");

export type DateVal = [string, boolean]; // [iso, isActual]

const yr = (y: string) => { const n = +y; return n < 100 ? n + 2000 : n; };
const pad = (n: number) => String(n).padStart(2, "0");

export function isoDate(y: number, m: number, d: number): string | null {
  if (m < 1 || m > 12 || d < 1) return null;
  const dim = new Date(Date.UTC(y, m, 0)).getUTCDate();
  if (d > dim) return null;
  return `${y}-${pad(m)}-${pad(d)}`;
}

const memo = new Map<string, DateVal | null>();

export function parseDate(text: string | null | undefined): DateVal | null {
  if (!text) return null;
  const t = text.trim();
  if (!t || t.length > 24) return null;
  const hit = memo.get(t);
  if (hit !== undefined) return hit;
  const r = parseDateInner(t);
  if (memo.size > 50000) memo.clear();
  memo.set(t, r);
  return r;
}

function parseDateInner(t: string): DateVal | null {
  let m = RE_DMY.exec(t);
  if (m) {
    const mon = MONTHS[m[2].toLowerCase().slice(0, 4)] || MONTHS[m[2].toLowerCase().slice(0, 3)];
    if (mon) { const d = isoDate(yr(m[3]), mon, +m[1]); return d ? [d, (m[4] || "").toUpperCase() === "A"] : null; }
  }
  m = RE_MDY.exec(t);
  if (m) { const d = isoDate(yr(m[3]), +m[1], +m[2]); return d ? [d, (m[4] || "").toUpperCase() === "A"] : null; }
  m = RE_ISO.exec(t);
  if (m) { const d = isoDate(+m[1], +m[2], +m[3]); return d ? [d, (m[4] || "").toUpperCase() === "A"] : null; }
  m = RE_MON_D_Y.exec(t);
  if (m) {
    const mon = MONTHS[m[1].toLowerCase().slice(0, 3)];
    if (mon) { const d = isoDate(yr(m[3]), mon, +m[2]); return d ? [d, (m[4] || "").toUpperCase() === "A"] : null; }
  }
  return null;
}

/** Spreadsheet values may already be Date objects. */
export function coerceDate(v: unknown): DateVal | null {
  if (v == null || v === "") return null;
  if (v instanceof Date) {
    if (isNaN(v.getTime())) return null;
    return [isoDate(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate())!, false];
  }
  return parseDate(String(v));
}

const RE_DUR = /^(-?\d+(?:\.\d+)?)\s*(d|day|days|dy|dys|ed|edays|w|wk|wks|week|weeks|mo|mon|mons|month|months|h|hr|hrs|hour|hours)?\??$/i;
const UNIT_DAYS: Record<string, number> = {
  w: 5, wk: 5, wks: 5, week: 5, weeks: 5, mo: 20, mon: 20, mons: 20, month: 20, months: 20,
  h: 1 / 8, hr: 1 / 8, hrs: 1 / 8, hour: 1 / 8, hours: 1 / 8,
};

export function parseDuration(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v === "number") return v;
  const m = RE_DUR.exec(String(v).trim());
  if (!m) return null;
  const n = parseFloat(m[1]);
  const unit = (m[2] || "d").toLowerCase();
  return Math.round(n * (UNIT_DAYS[unit] ?? 1) * 100) / 100;
}

const RE_ID = /^[A-Za-z0-9][A-Za-z0-9\-/._:#]*$/;
export function looksLikeActivityId(text: string): boolean {
  const t = text.trim();
  return t.length > 0 && t.length <= 30 && !t.includes(" ") && RE_ID.test(t) && /\d/.test(t);
}

export const cleanName = (t: string | null | undefined) => (t || "").replace(/\s+/g, " ").trim();

export class WbsStack {
  private stack: [number, string][] = [];
  push(indent: number, name: string, tol = 0.5) { this.popTo(indent, tol); this.stack.push([indent, name]); }
  popTo(indent: number, tol = 0.5) {
    while (this.stack.length && this.stack[this.stack.length - 1][0] >= indent - tol) this.stack.pop();
  }
  get path(): string[] { return this.stack.map((s) => s[1]); }
}

export class ParseError extends Error {}

export interface RawTask {
  name: string;
  activity_id: string;
  wbs_path: string[];
  duration_days: number | null;
  start: string | null;
  finish: string | null;
  start_actual: boolean;
  finish_actual: boolean;
  milestone: boolean;
  percent_complete: number | null;
  source_ref: string;
}

export interface ParseResult {
  tasks: RawTask[];
  source_format: string;
  project_name: string;
  warnings: string[];
  pages: number | null;
}

export function mkTask(p: Partial<RawTask> & { name: string }): RawTask {
  return {
    activity_id: "", wbs_path: [], duration_days: null, start: null, finish: null, start_actual: false,
    finish_actual: false, milestone: false, percent_complete: null, source_ref: "", ...p,
  };
}

export const median = (xs: number[]) => {
  const s = [...xs].sort((a, b) => a - b);
  const n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};
