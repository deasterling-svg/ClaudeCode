// Schedule PDF parser (port of backend/app/parsers/pdf_schedule.py) on top of pdf.js.
// Per page: find the header row and its columns, cut off the Gantt timescale, assign text
// cells to columns, build rows around "anchor" lines (dates / ids / durations), and tell
// WBS bands (bold text or a colored fill) from activities.
import type { PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { OPS, Util } from "pdfjs-dist";
import { ParseError, WbsStack, cleanName, looksLikeActivityId, median, mkTask, parseDate, parseDuration,
  type DateVal, type ParseResult, type RawTask } from "./common";

const NAME_LABEL = /^(activity|task)\s*name$|^(activity\s*|task\s*)?description$|^name$/i;
const TIMESCALE = new RegExp(
  "^((19|20)\\d{2}|q[1-4]|qtr\\s*\\d.*|quarter\\s*\\d.*|h[12]|half\\s*\\d.*|" +
  "(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*(\\s+'?\\d{2,4})?|" +
  "[jfmasondtw]|w\\d+|wk\\s*\\d+|week\\s*\\d+|[\\d\\s]+|\\d{1,2}\\s*-\\s*\\d{1,2})$", "i");
const FOOTER = new RegExp(
  "^page:?\\s*\\d+\\s*of|run date|data date|remaining level of effort|actual level of effort|" +
  "critical remaining|^actual work|^remaining work|distribution date|^legend|print date|" +
  "^revision (number|comments|date)|^exported on|^data updated|^©", "i");
const DATE_KINDS = new Set(["start", "finish", "astart", "afinish"]);

class Span {
  col = -1;
  constructor(public x0: number, public y0: number, public x1: number, public y1: number,
    public text: string, public bold: boolean) {}
  get cx() { return (this.x0 + this.x1) / 2; }
  get cy() { return (this.y0 + this.y1) / 2; }
  get h() { return this.y1 - this.y0; }
}

interface Column { kind: string; x0: number; x1: number; lo: number; hi: number }

function labelKind(text: string): string {
  const t = text.toLowerCase().replace(/\s+/g, " ").trim();
  if (["line", "#", "row", "line #", "no.", "no"].includes(t)) return "line";
  if (/^(activity|task)\s*(id|number|no\.?|#)$|^id$|^act\.?\s*id$|^code$|^activity code$/.test(t)) return "id";
  if (NAME_LABEL.test(t)) return "name";
  if (t.includes("float") || t.includes("slack")) return "float";
  if (t.includes("%") || t.includes("percent") || t.includes("complete")) return "pct";
  if (["pred", "succ", "resource", "calendar", "notes"].some((k) => t.includes(k))) return "other";
  if (t.includes("baseline") || t.startsWith("bl ") || t.includes("variance")) return "other";
  if ((t.includes("rem") || t.includes("remaining")) && t.includes("dur")) return "rdur";
  if (t.includes("actual") && t.includes("start")) return "astart";
  if (t.includes("actual") && t.includes("finish")) return "afinish";
  if (t.includes("start")) return "start";
  if (t.includes("finish") || t === "end" || t === "end date") return "finish";
  if (t.includes("dur") || ["od", "o.d.", "orig", "original"].includes(t)) return "dur";
  return "other";
}

// ---------------------------------------------------------------- page geometry

interface Fill { x0: number; y0: number; x1: number; y1: number; color: string | null }

class PageReader {
  private ops: Promise<{ fills: Fill[] }> | null = null;
  constructor(public page: PDFPageProxy, private boldFonts: Map<string, boolean>) {}
  get vp() { return this.page.getViewport({ scale: 1 }); }

  /** Operator list: font names (bold) and filled rectangles. Loaded only when needed. */
  loadOps() {
    if (!this.ops) this.ops = this.page.getOperatorList().then((ol) => {
      const vt = this.vp.transform;
      const fills: Fill[] = [];
      let ctm = [1, 0, 0, 1, 0, 0];
      const stack: number[][] = [];
      let fill = "#000000";
      const fillStack: string[] = [];
      for (let i = 0; i < ol.fnArray.length; i++) {
        const fn = ol.fnArray[i], a = ol.argsArray[i];
        if (fn === OPS.save) { stack.push(ctm); fillStack.push(fill); }
        else if (fn === OPS.restore) { ctm = stack.pop() ?? ctm; fill = fillStack.pop() ?? fill; }
        else if (fn === OPS.transform) ctm = Util.transform(ctm, a);
        else if (fn === OPS.paintFormXObjectBegin) { stack.push(ctm); fillStack.push(fill); if (a?.[0]) ctm = Util.transform(ctm, a[0]); }
        else if (fn === OPS.paintFormXObjectEnd) { ctm = stack.pop() ?? ctm; fill = fillStack.pop() ?? fill; }
        else if (fn === OPS.setFillRGBColor) fill = typeof a[0] === "string" ? a[0] : fill;
        else if (fn === OPS.setFont) { const id = a[0]; if (!this.boldFonts.has(id)) this.boldFonts.set(id, fontIsBold(this.page, id)); }
        else if (fn === OPS.constructPath) {
          const paint = a[0];
          if (![OPS.fill, OPS.eoFill, OPS.fillStroke, OPS.eoFillStroke, OPS.closeFillStroke, OPS.closeEOFillStroke].includes(paint)) continue;
          const mm = a[2];
          if (!mm) continue;
          const m = Util.transform(vt, ctm);
          const p1 = apply(m, mm[0], mm[1]), p2 = apply(m, mm[2], mm[3]);
          const r = { x0: Math.min(p1[0], p2[0]), y0: Math.min(p1[1], p2[1]), x1: Math.max(p1[0], p2[0]), y1: Math.max(p1[1], p2[1]) };
          const rgb = [1, 3, 5].map((k) => parseInt(fill.slice(k, k + 2), 16) / 255);
          fills.push({ ...r, color: rgb.every((c) => c > 0.97) ? null : fill });
        }
      }
      return { fills };
    });
    return this.ops;
  }

  async spans(): Promise<Span[]> {
    const tc = await this.page.getTextContent();
    const unknown = Object.keys(tc.styles).some((f) => !this.boldFonts.has(f));
    if (unknown) await this.loadOps();
    const vt = this.vp.transform;
    // 1) pieces in content-stream order; 2) merge neighbours closer than the cell-gap limit
    //    (pdf.js breaks text at every small gap, PyMuPDF kept them in one span).
    interface Piece { x0: number; x1: number; y0: number; y1: number; base: number; size: number; font: string; text: string }
    const pieces: Piece[] = [];
    let cur: Piece | null = null;
    let spacePending = false;
    const flush = () => { if (cur) pieces.push(cur); cur = null; };
    for (const it of tc.items) {
      if (!("str" in it)) continue;
      if (!it.str.trim()) { if (it.str.length || it.width > 0) spacePending = true; continue; }
      const tx = Util.transform(vt, it.transform);
      if (Math.abs(tx[1]) > Math.abs(tx[0]) * 0.1) continue; // vertical / rotated text
      const size = Math.hypot(tx[2], tx[3]);
      if (size <= 0) continue;
      const st = tc.styles[it.fontName];
      const asc = st?.ascent || 0.8, desc = st?.descent || -0.2;
      const y0 = tx[5] - asc * size, y1 = tx[5] - desc * size;
      const scaleX = Math.hypot(tx[0], tx[1]) / Math.max(1e-6, Math.hypot(it.transform[0], it.transform[1]));
      const w = it.width * scaleX;
      const str = it.str;
      const cw = w / Math.max(1, str.length);
      const gapLimit = size * 0.45; // word gaps merge; column gaps (separate text runs) do not
      // split on wide internal gaps (3+ spaces)
      const re = /\S+(?:\s{1,2}\S+)*/g;
      let m: RegExpExecArray | null;
      let firstPart = true;
      while ((m = re.exec(str))) {
        const text = m[0].replace(/\s+/g, " ");
        const x0 = tx[4] + m.index * cw, x1 = tx[4] + (m.index + m[0].length) * cw;
        const lead = firstPart && m.index > 0;
        const c: Piece | null = cur;
        if (c && firstPart && c.font === it.fontName && Math.abs(c.size - size) < 0.05 * size
          && Math.abs(c.base - tx[5]) < 0.15 * size && x0 - c.x1 > -0.5 * size && x0 - c.x1 <= gapLimit) {
          const sep = spacePending || lead || x0 - c.x1 > size * 0.22 ? " " : "";
          c.text += sep + text;
          c.x1 = x1;
        } else {
          flush();
          cur = { x0, x1, y0, y1, base: tx[5], size, font: it.fontName, text };
        }
        firstPart = false;
        spacePending = false;
      }
      if (/\s$/.test(str)) spacePending = true;
    }
    flush();

    const out: Span[] = [];
    const index = new Map<string, Span>();
    for (const p of pieces) {
      const text = fixKerning(p.text);
      const rx = Math.round(p.x0), ry = Math.round(p.y0);
      const near = index.get(`${text}|${rx}|${ry}`) ?? index.get(`${text}|${rx + 1}|${ry}`) ?? index.get(`${text}|${rx - 1}|${ry}`);
      if (near) { near.bold = true; continue; } // same text drawn twice with an offset = faux bold
      const sp = new Span(p.x0, p.y0, p.x1, p.y1, text, this.boldFonts.get(p.font) ?? false);
      index.set(`${text}|${rx}|${ry}`, sp);
      out.push(sp);
    }
    return out;
  }
}

// pdf.js inserts a space at wide kerning pairs ("T owers", "W all").
const fixKerning = (t: string) => t.replace(/(^|[^A-Za-z])([TVWYF]) (?=[a-z]{2})/g, "$1$2").replace(/,(?=[A-Za-z])/g, ", ");

const apply = (m: number[], x: number, y: number) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function fontIsBold(page: PDFPageProxy, id: string): boolean {
  try {
    const f = page.commonObjs.get(id) as { name?: string; bold?: boolean; black?: boolean };
    return !!(f.bold || f.black || /bold|black|heavy|_[6-9]00wght/i.test(f.name || ""));
  } catch { return false; }
}

// ---------------------------------------------------------------- layout

interface Layout { columns: Column[]; gantt_x: number; data_top: number; data_bottom: number; has_id_col: boolean }

function findLayout(spans: Span[], pageW: number, pageH: number, prev: Layout | null): Layout | null {
  let nameLabels = spans.filter((s) => NAME_LABEL.test(s.text));
  if (!nameLabels.length) {
    for (const a of spans) {
      if (["activity", "task"].includes(a.text.toLowerCase())) {
        for (const b of spans)
          if (b.text.toLowerCase() === "name" && b.x0 - a.x1 > -2 && b.x0 - a.x1 < 8 && Math.abs(a.cy - b.cy) < 3)
            nameLabels.push(new Span(a.x0, a.y0, b.x1, b.y1, a.text + " Name", a.bold));
      }
    }
  }
  if (!nameLabels.length) {
    if (!prev) return null;
    const footer = spans.filter((s) => s.y0 > pageH * 0.5 && FOOTER.test(s.text)).map((s) => s.y0);
    return { ...prev, data_top: Math.min(prev.data_top, 20), data_bottom: footer.length ? Math.min(...footer) - 1 : pageH };
  }
  const label = nameLabels.reduce((a, b) => (b.y0 < a.y0 ? b : a));
  const lh = label.h;
  const bandTop = label.y0 - 1.2 * lh;
  let bandBot = label.y1 + 2.2 * lh;
  const firstData = spans.filter((s) => s.y0 > label.y1 - 0.2 * lh && parseDate(s.text)).map((s) => s.y0);
  if (firstData.length) bandBot = Math.min(bandBot, Math.min(...firstData) - 0.1);
  const header = spans.filter((s) => bandTop <= s.cy && s.cy <= bandBot && !FOOTER.test(s.text) && !/^(layout|filter|page)\b/i.test(s.text));

  const ts = header.filter((s) => s.x0 > label.x1 + 3 * lh && TIMESCALE.test(s.text) && !DATE_KINDS.has(labelKind(s.text)));
  let ganttX: number | null = null;
  if (ts.length >= 3) {
    const xs = ts.map((s) => s.x0).sort((a, b) => a - b);
    ganttX = xs[0];
    for (let i = 0; i < xs.length - 2; i++) if (xs[i + 2] - xs[i] < 20 * lh) { ganttX = xs[i]; break; }
  }
  if (ganttX == null) ganttX = prev ? prev.gantt_x : pageW;
  const gx = ganttX;

  const left = header.filter((s) => (s.x1 <= gx + 2 && !TIMESCALE.test(s.text)) || (s.x1 <= gx + 2 && labelKind(s.text) !== "other"));
  const groups: Span[][] = [];
  for (const s of [...left].sort((a, b) => a.x0 - b.x0 || a.y0 - b.y0)) {
    let placed = false;
    for (const g of groups) {
      const gx0 = Math.min(...g.map((t) => t.x0)), gx1 = Math.max(...g.map((t) => t.x1));
      if (Math.min(gx1, s.x1) - Math.max(gx0, s.x0) > 1 && Math.min(...g.map((t) => Math.abs(t.cy - s.cy))) < 2.2 * lh) {
        g.push(s); placed = true; break;
      }
    }
    if (!placed) groups.push([s]);
  }
  const cols: Column[] = groups.map((g) => {
    g.sort((a, b) => a.y0 - b.y0);
    return { kind: labelKind(g.map((s) => s.text).join(" ")), x0: Math.min(...g.map((s) => s.x0)), x1: Math.max(...g.map((s) => s.x1)), lo: 0, hi: 0 };
  });
  cols.sort((a, b) => a.x0 - b.x0);
  if (!cols.some((c) => c.kind === "name")) return prev;
  cols.forEach((c, i) => {
    c.lo = i === 0 ? -1e9 : (cols[i - 1].x1 + c.x0) / 2;
    c.hi = i === cols.length - 1 ? gx : (c.x1 + cols[i + 1].x0) / 2;
  });
  let dataTop = Math.max(...header.filter((s) => s.x1 <= gx + 2).map((s) => s.y1)) + 0.5;
  const tsBottom = ts.length ? Math.max(...ts.map((s) => s.y1)) : 0;
  if (tsBottom > dataTop && tsBottom - dataTop < 3 * lh) dataTop = tsBottom + 0.5;
  const footer = spans.filter((s) => s.y0 > dataTop && FOOTER.test(s.text)).map((s) => s.y0);
  return { columns: cols, gantt_x: gx, data_top: dataTop, data_bottom: footer.length ? Math.min(...footer) - 1 : pageH,
    has_id_col: cols.some((c) => c.kind === "id") };
}

function assignCol(s: Span, cols: Column[]): number {
  const numeric = parseDate(s.text) !== null || parseDuration(s.text) !== null || s.text === "A" || s.text === "*";
  const x = numeric ? s.cx : s.x0 + 1;
  for (let i = 0; i < cols.length; i++) if (cols[i].lo <= x && x < cols[i].hi) return i;
  return cols.length - 1;
}

function isIdCell(s: Span, idCol: Column | undefined): boolean {
  if (looksLikeActivityId(s.text)) return true;
  if (!idCol || s.x1 > idCol.hi + 2) return false;
  const words = s.text.split(/\s+/).filter(Boolean);
  return s.text.length <= 30 && words.length <= 4 && /\d/.test(s.text) && words.every((w) => /^[\w\-/.:#]+$/.test(w));
}

function toLines(spans: Span[]): Span[][] {
  if (!spans.length) return [];
  const tol = Math.max(1, median(spans.map((s) => s.h)) * 0.4);
  const sorted = [...spans].sort((a, b) => a.cy - b.cy);
  const lines: Span[][] = [[sorted[0]]];
  let sum = sorted[0].cy;
  for (const s of sorted.slice(1)) {
    const last = lines[lines.length - 1];
    if (Math.abs(s.cy - sum / last.length) <= tol) { last.push(s); sum += s.cy; }
    else { lines.push([s]); sum = s.cy; }
  }
  return lines.map((l) => l.sort((a, b) => a.x0 - b.x0));
}

interface Row { spans: Span[]; cy: number }

function buildRows(body: Span[], cols: Column[]): Row[] {
  const lines = toLines(body);
  if (!lines.length) return [];
  const lineH = median(body.map((s) => s.h));
  const isAnchor = (line: Span[]) => line.some((s) => {
    const k = cols[s.col].kind;
    return (DATE_KINDS.has(k) && parseDate(s.text)) || ((k === "dur" || k === "rdur") && parseDuration(s.text) !== null)
      || (k === "id" && looksLikeActivityId(s.text));
  });
  const avg = (l: Span[]) => l.reduce((a, s) => a + s.cy, 0) / l.length;
  const anchors: number[] = [];
  const rows = new Map<number, Row>();
  lines.forEach((l, i) => { if (isAnchor(l)) { anchors.push(i); rows.set(i, { spans: [...l], cy: avg(l) }); } });
  const loose: Row[] = [];
  lines.forEach((l, i) => {
    if (rows.has(i)) return;
    const cy = avg(l);
    let best = -1, bestD = Infinity;
    for (const a of anchors) { const d = Math.abs(rows.get(a)!.cy - cy); if (d < bestD) { best = a; bestD = d; } }
    if (best >= 0 && bestD <= 1.35 * lineH + 0.5) rows.get(best)!.spans.push(...l);
    else loose.push({ spans: [...l], cy });
  });
  return [...rows.values(), ...loose].sort((a, b) => a.cy - b.cy);
}

// ---------------------------------------------------------------- main

export async function parsePdf(doc: PDFDocumentProxy, onProgress?: (done: number, total: number) => void): Promise<ParseResult> {
  const tasks: RawTask[] = [];
  const warnings: string[] = [];
  const wbs = new WbsStack();
  const boldFonts = new Map<string, boolean>();
  let layout: Layout | null = null;
  let pagesWithout = 0;
  let projectName = "";

  for (let pno = 1; pno <= doc.numPages; pno++) {
    const page = await doc.getPage(pno);
    const reader = new PageReader(page, boldFonts);
    const spans = await reader.spans();
    const [, , pw, ph] = [0, 0, reader.vp.width, reader.vp.height];
    layout = findLayout(spans, pw, ph, layout);
    onProgress?.(pno, doc.numPages);
    if (!layout) { pagesWithout++; page.cleanup(); continue; }
    const L = layout;
    const cols = L.columns;
    const body = spans.filter((s) => L.data_top <= s.cy && s.cy <= L.data_bottom && s.x0 < L.gantt_x - 1);
    for (const s of body) s.col = assignCol(s, cols);
    const idCol = cols.find((c) => c.kind === "id");

    let fills: Fill[] | null = null;
    const fillAt = async (x: number, y: number) => {
      if (!fills) {
        fills = (await reader.loadOps()).fills.filter((f) => !(f.y1 - f.y0 > 40 || f.y1 - f.y0 < 3 || f.x1 - f.x0 < 20 || f.x0 > L.gantt_x));
      }
      let hit: string | null = null;
      for (const f of fills) if (f.x0 - 1 <= x && x <= f.x1 + 1 && f.y0 - 1 <= y && y <= f.y1 + 1) hit = f.color;
      return hit;
    };

    for (const row of buildRows(body, cols)) {
      const ss = [...row.spans].sort((a, b) => Math.round(a.cy) - Math.round(b.cy) || a.x0 - b.x0);
      let actId = "";
      let nameParts: Span[] = [];
      const dates: Record<string, DateVal> = {};
      const actualFlag = new Set<string>();
      let dur: number | null = null, rdur: number | null = null;
      for (const s of ss) {
        const k = cols[s.col].kind;
        if (k === "id" && !actId && isIdCell(s, idCol)) actId = s.text;
        else if (k === "id" || k === "name") nameParts.push(s);
        else if (DATE_KINDS.has(k)) {
          if (s.text === "A" || s.text === "*") { if (s.text === "A") actualFlag.add(k); continue; }
          const p = parseDate(s.text);
          if (p && !(k in dates)) dates[k] = p;
        } else if (k === "dur" && dur === null) dur = parseDuration(s.text);
        else if (k === "rdur" && rdur === null) rdur = parseDuration(s.text);
      }
      if (!actId && nameParts.length > 1 && looksLikeActivityId(nameParts[0].text)
        && nameParts[1].x0 - nameParts[0].x1 > 1.5 * nameParts[0].h
        && Math.abs(nameParts[1].cy - nameParts[0].cy) < 0.5 * nameParts[0].h) {
        actId = nameParts.shift()!.text;
      }
      if (!nameParts.length && actId) {
        const idSpan = ss.find((s) => s.text === actId)!;
        const band = idSpan.bold || (await fillAt(idSpan.x0 + 2, row.cy)) !== null;
        if (band || !(Object.keys(dates).length || dur !== null)) { nameParts = [idSpan]; actId = ""; }
      }
      let name = cleanName(nameParts.map((s) => s.text).join(" "));
      if (!name) {
        if (!actId) continue;
        name = "(unnamed activity)";
        nameParts = ss.filter((s) => s.text === actId).slice(0, 1);
      }
      if (dur === null) dur = rdur;

      const topCy = Math.min(...nameParts.map((s) => s.cy));
      const first = nameParts.filter((s) => s.cy - topCy < 0.5 * s.h).reduce((a, b) => (b.x0 < a.x0 ? b : a));
      const isBold = nameParts.every((s) => s.bold);
      const startsInIdCol = L.has_id_col && !actId && !!idCol && first.x0 < idCol.hi - 2;
      const hasDates = Object.keys(dates).length > 0;
      let kind: "wbs" | "task";
      if (isBold || startsInIdCol) kind = "wbs";
      else if (!actId && (await fillAt(first.x0 + 2, row.cy)) !== null) kind = "wbs";
      else if (hasDates || dur !== null || actId) kind = "task";
      else kind = "wbs";

      const tol = 0.2 * median(nameParts.map((s) => s.h));
      if (kind === "wbs") {
        wbs.push(first.x0, name, tol);
        if (!projectName) projectName = name;
        continue;
      }
      if (cols[first.col].kind === "name") wbs.popTo(first.x0, tol);
      const start = dates.start ?? dates.astart;
      const finish = dates.finish ?? dates.afinish;
      tasks.push(mkTask({
        name, activity_id: actId, wbs_path: wbs.path, duration_days: dur,
        start: start ? start[0] : null, finish: finish ? finish[0] : null,
        start_actual: (!!start && (start[1] || actualFlag.has("start"))) || "astart" in dates,
        finish_actual: (!!finish && (finish[1] || actualFlag.has("finish"))) || "afinish" in dates,
        milestone: dur === 0 || (!start) !== (!finish),
        source_ref: `p${pno}`,
      }));
    }
    page.cleanup();
  }
  if (!tasks.length) throw new ParseError("No schedule table found in this PDF. It may be scanned or use an unsupported layout.");
  if (pagesWithout) warnings.push(`${pagesWithout} page(s) had no recognizable schedule table.`);
  return { tasks, source_format: "pdf", project_name: projectName, warnings, pages: doc.numPages };
}
