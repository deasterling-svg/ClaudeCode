// Excel export (port of backend/app/export.py) with ExcelJS.
import type { Task } from "../types";
import { TRADE_BY_ID } from "./classifier";

const label = (id: string | null | undefined) => (id ? TRADE_BY_ID.get(id)?.label ?? id : "Unclassified");
const d = (v: string | null) => (v ? new Date(v + "T00:00:00Z") : null);
const HEAD = { type: "pattern", pattern: "solid", fgColor: { argb: "FF1F2937" } } as const;

export async function buildWorkbook(tasks: Task[], projectName: string, filterSummary: string): Promise<ArrayBuffer> {
  const ExcelJS = (await import("exceljs")).default;
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet("Tasks");
  const cols: [string, number][] = [["Activity ID", 14], ["Activity Name", 60], ["Primary Trade", 30], ["All Trades", 40],
    ["Activity Type", 20], ["Start", 12], ["Finish", 12], ["Duration (d)", 12], ["Status", 12], ["WBS Path", 60],
    ["Confidence", 11], ["Why", 50], ["Source", 10]];
  let top = 1;
  if (projectName || filterSummary) {
    ws.getCell(1, 1).value = projectName || "Schedule";
    ws.getCell(1, 1).font = { bold: true, size: 13 };
    ws.getCell(2, 1).value = filterSummary;
    ws.getCell(2, 1).font = { italic: true, color: { argb: "FF555555" } };
    top = 4;
  }
  cols.forEach(([h, w], i) => {
    const c = ws.getCell(top, i + 1);
    c.value = h; c.fill = HEAD; c.font = { bold: true, color: { argb: "FFFFFFFF" } };
    ws.getColumn(i + 1).width = w;
  });
  tasks.forEach((t, k) => {
    const status = t.finish_actual ? "Complete" : t.start_actual ? "In progress" : "Not started";
    const row = ws.getRow(top + 1 + k);
    row.values = [t.activity_id || "", t.name, label(t.primary_trade), t.trades.map(label).join(", "), t.activity_type,
      d(t.start), d(t.finish), t.duration_days, status, t.wbs_path.join(" > "), t.confidence, t.match_reason, t.source_ref];
  });
  ws.getColumn(6).numFmt = "mm/dd/yyyy";
  ws.getColumn(7).numFmt = "mm/dd/yyyy";
  ws.views = [{ state: "frozen", xSplit: 2, ySplit: top }];
  ws.autoFilter = { from: { row: top, column: 1 }, to: { row: top + Math.max(tasks.length, 1), column: cols.length } };

  const s = wb.addWorksheet("By Trade");
  const heads = ["Trade", "CSI", "Tasks", "Earliest Start", "Latest Finish", "Not Started", "In Progress", "Complete"];
  heads.forEach((h, i) => { const c = s.getCell(1, i + 1); c.value = h; c.fill = HEAD; c.font = { bold: true, color: { argb: "FFFFFFFF" } }; });
  const agg = new Map<string, { n: number; s: string | null; f: string | null; ns: number; ip: number; c: number }>();
  for (const t of tasks) for (const tr of t.trades.length ? t.trades : [""]) {
    const a = agg.get(tr) ?? { n: 0, s: null, f: null, ns: 0, ip: 0, c: 0 };
    agg.set(tr, a);
    a.n++;
    if (t.start && (!a.s || t.start < a.s)) a.s = t.start;
    if (t.finish && (!a.f || t.finish > a.f)) a.f = t.finish;
    if (t.finish_actual) a.c++; else if (t.start_actual) a.ip++; else a.ns++;
  }
  [...agg].sort((x, y) => y[1].n - x[1].n).forEach(([tr, a], i) => {
    s.getRow(i + 2).values = [label(tr || null), TRADE_BY_ID.get(tr)?.csi ?? "", a.n, d(a.s), d(a.f), a.ns, a.ip, a.c];
  });
  [42, 16, 8, 15, 15, 12, 12, 10].forEach((w, i) => (s.getColumn(i + 1).width = w));
  s.getColumn(4).numFmt = "mm/dd/yyyy";
  s.getColumn(5).numFmt = "mm/dd/yyyy";
  s.views = [{ state: "frozen", ySplit: 1 }];
  return (await wb.xlsx.writeBuffer()) as ArrayBuffer;
}
