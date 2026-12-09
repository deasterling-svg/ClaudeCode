// Excel (.xlsx/.xlsm via ExcelJS) and CSV schedules (port of backend/app/parsers/tabular.py).
import { ParseError, WbsStack, cleanName, coerceDate, mkTask, parseDuration, type ParseResult, type RawTask } from "./common";

const SYNONYMS: Record<string, RegExp[]> = {
  id: [/^(activity|task|act)\.? ?(id|#|no\.?|number|code)$/, /^id$/, /^unique ?id$/, /^task ?number$/],
  name: [/^(activity|task) ?name$/, /^name$/, /^description$/, /^(activity|task) description$/, /^activity$/, /^task$/, /^item$/, /^scope$/],
  start: [/^(early |planned |current |sched(uled)? )?start( date)?$/, /^begin$/],
  finish: [/^(early |planned |current |sched(uled)? )?(finish|end|completion)( date)?$/],
  astart: [/^actual start( date)?$/],
  afinish: [/^actual (finish|end)( date)?$/],
  dur: [/^(orig(inal)?\.? ?)?dur(ation)?\.?( \(d(ays)?\))?$/, /^od$/, /^planned duration$/, /^days$/],
  pct: [/^(%|percent|pct)\.? ?complete$/, /^% ?comp(lete)?\.?$/, /^progress$/],
  wbs: [/^wbs( name| path)?$/, /^phase$/, /^area$/, /^location$/, /^group$/, /^section$/],
  outline: [/^outline ?level$/, /^level$/, /^indent( level)?$/],
  summary: [/^summary$/, /^is ?summary$/, /^type$/, /^activity type$/],
};

type Cell = unknown;
interface Fmt { bold: boolean; indent: number }

function kindOf(header: Cell): string | null {
  if (header == null || header instanceof Date) return null;
  const h = String(header).trim().toLowerCase().replace(/\s+/g, " ");
  if (!h) return null;
  for (const [k, pats] of Object.entries(SYNONYMS)) if (pats.some((p) => p.test(h))) return k;
  return null;
}

function findHeader(rows: Cell[][]): [number, Record<string, number>, number] | null {
  let best: [number, Record<string, number>, number] | null = null;
  rows.slice(0, 60).forEach((row, r) => {
    const cols: Record<string, number> = {};
    row.forEach((v, c) => { const k = kindOf(v); if (k && !(k in cols)) cols[k] = c; });
    const score = Object.keys(cols).length + ("name" in cols ? 3 : 0) + ("start" in cols || "finish" in cols ? 2 : 0);
    if ("name" in cols && (!best || score > best[2])) best = [r, cols, score];
  });
  return best;
}

function cellValue(v: unknown): Cell {
  if (v == null) return null;
  if (v instanceof Date || typeof v !== "object") return v;
  const o = v as Record<string, unknown>;
  if ("result" in o) return cellValue(o.result);
  if ("richText" in o) return (o.richText as { text: string }[]).map((t) => t.text).join("");
  if ("text" in o) return cellValue(o.text);
  if ("error" in o) return null;
  return String(v);
}

async function rowsFromXlsx(data: ArrayBuffer) {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  try { await wb.xlsx.load(data); } catch (e) { throw new ParseError(`Could not open this Excel file: ${(e as Error).message}`); }
  let best: { score: number; rows: Cell[][]; fmt: Fmt[][]; title: string } | null = null;
  for (const ws of wb.worksheets) {
    const rows: Cell[][] = [], fmt: Fmt[][] = [];
    const nCols = ws.columnCount;
    ws.eachRow({ includeEmpty: true }, (row, r) => {
      const vals: Cell[] = [], f: Fmt[] = [];
      for (let c = 1; c <= nCols; c++) {
        const cell = row.getCell(c);
        vals.push(cellValue(cell.value));
        f.push({ bold: !!cell.font?.bold, indent: Number(cell.alignment?.indent || 0) });
      }
      rows[r - 1] = vals; fmt[r - 1] = f;
    });
    for (let i = 0; i < rows.length; i++) if (!rows[i]) { rows[i] = []; fmt[i] = []; }
    const h = findHeader(rows);
    if (!h) continue;
    const score = Object.keys(h[1]).length;
    if (!best || score > best.score) best = { score, rows, fmt, title: ws.name };
  }
  if (!best) throw new ParseError("No worksheet looks like a schedule (no task/activity name column found).");
  return best;
}

export function parseCsvText(text: string): string[][] {
  const sample = text.slice(0, 5000).split(/\r?\n/).slice(0, 20);
  let delim = ",", bestScore = -1;
  for (const d of [",", ";", "\t", "|"]) {
    const counts = sample.filter(Boolean).map((l) => l.split(d).length - 1);
    const s = counts.length ? Math.min(...counts) * 2 + counts.reduce((a, b) => a + b, 0) / counts.length : 0;
    if (s > bestScore) { bestScore = s; delim = d; }
  }
  const rows: string[][] = [];
  let row: string[] = [], field = "", q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) {
      if (ch === '"') { if (text[i + 1] === '"') { field += '"'; i++; } else q = false; }
      else field += ch;
    } else if (ch === '"' && field === "") q = true;
    else if (ch === delim) { row.push(field); field = ""; }
    else if (ch === "\n" || ch === "\r") {
      if (ch === "\r" && text[i + 1] === "\n") i++;
      row.push(field); rows.push(row); row = []; field = "";
    } else field += ch;
  }
  if (field || row.length) { row.push(field); rows.push(row); }
  return rows;
}

const truthy = (v: Cell) => ["yes", "y", "true", "1", "summary", "wbs", "wbs summary"].includes(String(v ?? "").trim().toLowerCase());

export async function parseTabular(data: ArrayBuffer, filename: string): Promise<ParseResult> {
  const ext = filename.toLowerCase().split(".").pop() || "";
  let rows: Cell[][], fmt: Fmt[][] | null, sheet: string, fmtName: string;
  if (ext === "xlsx" || ext === "xlsm") {
    const x = await rowsFromXlsx(data);
    rows = x.rows; fmt = x.fmt; sheet = x.title; fmtName = "excel";
  } else {
    let text = new TextDecoder("utf-8").decode(data);
    if (text.charCodeAt(0) === 0xfeff) text = text.slice(1);
    rows = parseCsvText(text); fmt = null; sheet = ""; fmtName = "csv";
  }
  const h = findHeader(rows);
  if (!h) throw new ParseError("Couldn't find a header row with a task/activity name column.");
  const [hr, cols] = h;
  const cell = (row: Cell[], k: string) => (k in cols && cols[k] < row.length ? row[cols[k]] : null);
  const tasks: RawTask[] = [];
  const wbs = new WbsStack();

  for (let r = hr + 1; r < rows.length; r++) {
    const row = rows[r];
    const rawNameV = cell(row, "name");
    if (rawNameV == null || String(rawNameV).trim() === "") continue;
    const rawName = rawNameV instanceof Date ? rawNameV.toISOString().slice(0, 10) : String(rawNameV);
    const name = cleanName(rawName);
    const start = coerceDate(cell(row, "start")) ?? coerceDate(cell(row, "astart"));
    const finish = coerceDate(cell(row, "finish")) ?? coerceDate(cell(row, "afinish"));
    const durV = cell(row, "dur");
    const dur = durV == null || durV === "" || durV instanceof Date ? null : parseDuration(durV);
    let actId = String(cell(row, "id") ?? "").trim();
    if (actId.endsWith(".0")) actId = actId.slice(0, -2);
    const nf = fmt && "name" in cols ? fmt[r]?.[cols.name] ?? { bold: false, indent: 0 } : { bold: false, indent: 0 };
    const leading = rawName.length - rawName.replace(/^ +/, "").length;
    let level: number | null = null;
    if ("outline" in cols) { const n = parseFloat(String(cell(row, "outline"))); level = isNaN(n) ? null : Math.trunc(n); }

    let isSummary = false;
    if ("summary" in cols && truthy(cell(row, "summary"))) isSummary = true;
    else if (nf.bold && !("summary" in cols)) isSummary = true;
    else if (!start && !finish && dur === null) isSummary = true;
    const indentKey = level ?? nf.indent * 4 + leading;
    if (isSummary) { wbs.push(indentKey, name, 0.1); continue; }
    if (level !== null || nf.indent || leading) wbs.popTo(indentKey, 0.1);

    let path = wbs.path;
    const wv = cell(row, "wbs");
    if ("wbs" in cols && wv) {
      const extra = String(wv).split(/\s*(?:>|\/|\\|\|)\s*/).map((p) => p.trim()).filter(Boolean);
      path = [...path, ...extra.filter((p) => !path.includes(p))];
    }
    let pct: number | null = null;
    const pv = cell(row, "pct");
    if (pv != null && pv !== "") {
      const n = parseFloat(String(pv).replace(/[% ]/g, ""));
      if (!isNaN(n)) pct = n <= 1 && !String(pv).includes("%") ? n * 100 : n;
    }
    tasks.push(mkTask({
      name, activity_id: actId, wbs_path: path, duration_days: dur,
      start: start?.[0] ?? null, finish: finish?.[0] ?? null,
      start_actual: !!start?.[1] || coerceDate(cell(row, "astart")) !== null,
      finish_actual: !!finish?.[1] || coerceDate(cell(row, "afinish")) !== null,
      milestone: dur === 0 || !start !== !finish, percent_complete: pct, source_ref: `row ${r + 1}`,
    }));
  }
  if (!tasks.length) throw new ParseError("Found a header row but no task rows under it.");
  let title = "";
  outer: for (const row of rows.slice(0, hr)) for (const c of row) if (c != null && String(c).trim()) { title = String(c).trim(); break outer; }
  return { tasks, source_format: fmtName, project_name: title || sheet, warnings: [], pages: null };
}
