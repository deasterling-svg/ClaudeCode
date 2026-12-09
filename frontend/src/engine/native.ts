// Native scheduler exports: Primavera P6 XER, P6 XML (PMXML) and MS Project XML (MSPDI).
import { ParseError, isoDate, mkTask, type ParseResult, type RawTask } from "./common";

const iso = (v: string | undefined | null): string | null => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec((v || "").trim());
  return m ? isoDate(+m[1], +m[2], +m[3]) : null;
};
const round2 = (n: number) => Math.round(n * 100) / 100;

// ------------------------------------------------------------------ XER

function readXer(text: string): Map<string, Record<string, string>[]> {
  const tables = new Map<string, Record<string, string>[]>();
  let fields: string[] = [], rows: Record<string, string>[] | null = null;
  for (const line of text.split(/\r?\n/)) {
    if (line.startsWith("%T\t")) { rows = []; tables.set(line.slice(3).trim(), rows); }
    else if (line.startsWith("%F\t")) fields = line.slice(3).split("\t");
    else if (line.startsWith("%R\t") && rows) {
      const v = line.slice(3).split("\t");
      const o: Record<string, string> = {};
      fields.forEach((f, i) => (o[f] = v[i] ?? ""));
      rows.push(o);
    }
  }
  return tables;
}

export function parseXer(text: string): ParseResult {
  const t = readXer(text);
  const acts = t.get("TASK") ?? [];
  if (!acts.length) throw new ParseError("This XER file has no activities (TASK table).");
  const projects = new Map((t.get("PROJECT") ?? []).map((p) => [p.proj_id, p]));
  const cal = new Map((t.get("CALENDAR") ?? []).map((c) => [c.clndr_id, parseFloat(c.day_hr_cnt) || 8]));
  const wbsRows = t.get("PROJWBS") ?? [];
  const wbs = new Map(wbsRows.map((w) => [w.wbs_id, w]));
  const order = new Map<string, string>(); // wbs_id -> sortable key along the tree
  const keyOf = (id: string, depth = 0): string => {
    if (order.has(id)) return order.get(id)!;
    const w = wbs.get(id);
    if (!w || depth > 50) return "";
    const k = (w.parent_wbs_id && wbs.has(w.parent_wbs_id) ? keyOf(w.parent_wbs_id, depth + 1) + "/" : "") +
      String(parseInt(w.seq_num || "0") || 0).padStart(6, "0") + ":" + w.wbs_short_name;
    order.set(id, k);
    return k;
  };
  const pathOf = (id: string): string[] => {
    const out: string[] = [];
    let w = wbs.get(id);
    for (let i = 0; w && i < 50; i++) {
      if (w.proj_node_flag !== "Y") out.unshift(w.wbs_name);
      w = w.parent_wbs_id ? wbs.get(w.parent_wbs_id) : undefined;
    }
    return out;
  };
  const multi = projects.size > 1;
  const rows = acts.filter((a) => a.task_type !== "TT_WBS").map((a) => {
    const hpd = cal.get(a.clndr_id) ?? 8;
    const astart = iso(a.act_start_date), afinish = iso(a.act_end_date);
    const start = astart ?? iso(a.restart_date) ?? iso(a.early_start_date) ?? iso(a.target_start_date);
    const finish = afinish ?? iso(a.reend_date) ?? iso(a.early_end_date) ?? iso(a.target_end_date);
    const hrs = parseFloat(a.target_drtn_hr_cnt || a.remain_drtn_hr_cnt);
    const dur = isNaN(hrs) ? null : round2(hrs / hpd);
    const mile = a.task_type === "TT_Mile" || a.task_type === "TT_FinMile";
    let path = pathOf(a.wbs_id);
    if (multi) path = [projects.get(a.proj_id)?.proj_short_name ?? "", ...path];
    const pct = parseFloat(a.phys_complete_pct);
    return {
      k: keyOf(a.wbs_id),
      t: mkTask({
        name: a.task_name, activity_id: a.task_code, wbs_path: path, duration_days: mile ? 0 : dur,
        start: start ?? finish, finish: mile ? start ?? finish : finish,
        start_actual: !!astart || a.status_code === "TK_Complete", finish_actual: !!afinish || a.status_code === "TK_Complete",
        milestone: mile, percent_complete: isNaN(pct) ? null : pct, source_ref: a.task_code,
      }),
    };
  });
  rows.sort((x, y) => (x.k < y.k ? -1 : x.k > y.k ? 1 : 0));
  const proj = [...projects.values()][0];
  const root = wbsRows.find((w) => w.proj_node_flag === "Y" && (!proj || w.proj_id === proj.proj_id));
  return { tasks: rows.map((r) => r.t), source_format: "xer", project_name: root?.wbs_name || proj?.proj_short_name || "", warnings: [], pages: null };
}

// ------------------------------------------------------------------ XML helpers (no DOMParser in workers)

const decode = (s: string) => s.replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1").replace(/&lt;/g, "<").replace(/&gt;/g, ">")
  .replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&#(\d+);/g, (_, n) => String.fromCharCode(+n))
  .replace(/&#x([0-9a-f]+);/gi, (_, n) => String.fromCharCode(parseInt(n, 16))).replace(/&amp;/g, "&");

function blocks(xml: string, tag: string): string[] {
  const re = new RegExp(`<(?:\\w+:)?${tag}(?:\\s[^>]*)?>([\\s\\S]*?)</(?:\\w+:)?${tag}>`, "g");
  const out: string[] = [];
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) out.push(m[1]);
  return out;
}

/** Direct simple child values of an element body (nested blocks removed first). */
function fields(body: string, nested: string[]): Record<string, string> {
  let b = body;
  for (const n of nested) b = b.replace(new RegExp(`<(?:\\w+:)?${n}(?:\\s[^>]*)?>[\\s\\S]*?</(?:\\w+:)?${n}>`, "g"), "");
  const o: Record<string, string> = {};
  const re = /<(?:\w+:)?(\w+)(?:\s[^>]*)?>([^<]*)<\/(?:\w+:)?\1>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(b))) if (!(m[1] in o)) o[m[1]] = decode(m[2]);
  return o;
}

// ------------------------------------------------------------------ MS Project XML (MSPDI)

function isoDurHours(d: string | undefined): number | null {
  const m = /^-?P(?:(\d+(?:\.\d+)?)Y)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)D)?(?:T(?:(\d+(?:\.\d+)?)H)?(?:(\d+(?:\.\d+)?)M)?(?:(\d+(?:\.\d+)?)S)?)?$/.exec((d || "").trim());
  if (!m) return null;
  const [, y, mo, dd, h, mi, s] = m.map((x) => (x ? parseFloat(x) : 0));
  return (y * 365 + mo * 30 + dd) * 24 + h + mi / 60 + s / 3600;
}

export function parseMspdi(xml: string): ParseResult {
  const head = xml.slice(0, xml.search(/<Tasks[\s>]/) > 0 ? xml.search(/<Tasks[\s>]/) : 4000);
  const hp = fields(head, ["Calendars", "ExtendedAttributes", "OutlineCodes", "WBSMasks"]);
  const minPerDay = parseFloat(hp.MinutesPerDay) || 480;
  const tasks: RawTask[] = [];
  const stack: string[] = [];
  let projectName = hp.Title || hp.Name || "";
  for (const body of blocks(xml, "Task")) {
    const f = fields(body, ["Baseline", "ExtendedAttribute", "TimephasedData", "PredecessorLink"]);
    if (!f.Name) continue;
    const level = parseInt(f.OutlineLevel || "1");
    if (f.OutlineLevel === "0" || f.ID === "0") { if (!projectName) projectName = f.Name; continue; }
    stack.length = Math.max(0, level - 1);
    if (f.Summary === "1") { stack[level - 1] = f.Name; continue; }
    const hrs = isoDurHours(f.Duration);
    const mile = f.Milestone === "1";
    const astart = iso(f.ActualStart), afinish = iso(f.ActualFinish);
    const pct = parseFloat(f.PercentComplete);
    tasks.push(mkTask({
      name: f.Name, activity_id: f.ID || f.UID || "", wbs_path: stack.filter(Boolean),
      duration_days: hrs === null ? null : round2(hrs / (minPerDay / 60)),
      start: iso(f.Start) ?? astart, finish: iso(f.Finish) ?? afinish,
      start_actual: !!astart, finish_actual: !!afinish, milestone: mile,
      percent_complete: isNaN(pct) ? null : pct, source_ref: `ID ${f.ID || f.UID || ""}`,
    }));
  }
  if (!tasks.length) throw new ParseError("No tasks found in this MS Project XML file.");
  return { tasks, source_format: "msp-xml", project_name: projectName, warnings: [], pages: null };
}

// ------------------------------------------------------------------ Primavera P6 XML (PMXML)

export function parsePmxml(xml: string): ParseResult {
  const tasks: RawTask[] = [];
  let projectName = "";
  const projects = blocks(xml, "Project");
  for (const pb of projects.length ? projects : [xml]) {
    const pf = fields(pb, ["WBS", "Activity", "Relationship", "ResourceAssignment", "Calendar", "UDF", "Code", "ActivityCode", "ActivityCodeType", "ActivityNote", "ProjectNote"]);
    if (!projectName) projectName = pf.Name || pf.Id || "";
    const wbs = new Map<string, { name: string; parent: string; seq: number }>();
    for (const wb of blocks(pb, "WBS")) {
      const f = fields(wb, ["UDF", "Code"]);
      wbs.set(f.ObjectId, { name: f.Name, parent: f.ParentObjectId, seq: parseInt(f.SequenceNumber || "0") });
    }
    const pathOf = (id: string) => {
      const out: string[] = [];
      for (let w = wbs.get(id), i = 0; w && i < 50; w = wbs.get(w.parent), i++) out.unshift(w.name);
      return out;
    };
    for (const ab of blocks(pb, "Activity")) {
      const f = fields(ab, ["UDF", "Code", "ActivityCode", "ActivityNote"]);
      if (!f.Name) continue;
      const type = f.Type || "";
      const mile = /Milestone/i.test(type);
      const astart = iso(f.ActualStartDate), afinish = iso(f.ActualFinishDate);
      const hrs = parseFloat(f.PlannedDuration || f.RemainingDuration);
      const pct = parseFloat(f.PhysicalPercentComplete || f.PercentComplete);
      tasks.push(mkTask({
        name: f.Name, activity_id: f.Id || "", wbs_path: pathOf(f.WBSObjectId),
        duration_days: mile ? 0 : isNaN(hrs) ? null : round2(hrs / 8),
        start: astart ?? iso(f.StartDate) ?? iso(f.PlannedStartDate),
        finish: afinish ?? iso(f.FinishDate) ?? iso(f.PlannedFinishDate),
        start_actual: !!astart, finish_actual: !!afinish, milestone: mile,
        percent_complete: isNaN(pct) ? null : pct <= 1 ? pct * 100 : pct, source_ref: f.Id || "",
      }));
    }
  }
  if (!tasks.length) throw new ParseError("No activities found in this Primavera XML file.");
  return { tasks, source_format: "p6-xml", project_name: projectName, warnings: [], pages: null };
}
