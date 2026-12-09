// Everything runs in the browser: files never leave the viewer's machine.
import { ACTIVITY_TYPE_NAMES, TRADES } from "./engine/classifier";
import type { CustomRule, ParseResponse, Taxonomy, Task } from "./types";

let worker: Worker | null = null;
let seq = 0;
const pending = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void; progress?: (d: number, t: number) => void }>();

function getWorker() {
  if (!worker) {
    worker = new Worker(new URL("./engine/worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (ev) => {
      const m = ev.data;
      const p = pending.get(m.id);
      if (!p) return;
      if (m.type === "progress") { p.progress?.(m.done, m.total); return; }
      pending.delete(m.id);
      if (m.type === "done") p.resolve(m.result); else p.reject(new Error(m.message));
    };
    worker.onerror = (e) => {
      for (const p of pending.values()) p.reject(new Error(e.message || "The parser stopped unexpectedly."));
      pending.clear();
      worker = null;
    };
  }
  return worker;
}

function call<T>(msg: Record<string, unknown>, transfer: Transferable[] = [], progress?: (d: number, t: number) => void): Promise<T> {
  const id = ++seq;
  return new Promise<T>((resolve, reject) => {
    pending.set(id, { resolve, reject, progress });
    getWorker().postMessage({ id, ...msg }, transfer);
  });
}

export async function getTaxonomy(): Promise<Taxonomy> {
  return { trades: TRADES.map(({ id, label, group, csi }) => ({ id, label, group, csi })), activity_types: ACTIVITY_TYPE_NAMES };
}

export async function parseSchedule(file: File, rules: CustomRule[], progress?: (done: number, total: number) => void): Promise<ParseResponse> {
  const data = await file.arrayBuffer();
  return call<ParseResponse>({ type: "parse", data, name: file.name, rules }, [data], progress);
}

export async function reclassify(tasks: Task[], rules: CustomRule[]) {
  const slim = tasks.map((t) => ({ uid: t.uid, name: t.name, wbs_path: t.wbs_path, duration_days: t.duration_days, milestone: t.milestone }));
  const results = await call<(typeof slim[number] & Pick<Task, "trades" | "primary_trade" | "confidence" | "match_reason" | "activity_type">)[]>(
    { type: "classify", tasks: slim, rules });
  return { results: results.map(({ uid, trades, primary_trade, confidence, match_reason, activity_type }) =>
    ({ uid, trades, primary_trade, confidence, match_reason, activity_type })) };
}

type Downloads = { save(r: { filename: string; data: Blob | ArrayBuffer }): Promise<unknown> };
let downloadsP: Promise<Downloads | null> | null = null;
/** In a claude.ai artifact, files go through the `downloads` capability; elsewhere a plain link. */
export function downloads(): Promise<Downloads | null> {
  const c = (window as unknown as { claude?: { use(n: string): Promise<unknown> } }).claude;
  if (!c?.use) return Promise.resolve(null);
  return (downloadsP ??= c.use("downloads").then((d) => d as Downloads | null).catch(() => null));
}
export const inArtifact = () => !!(window as unknown as { claude?: unknown }).claude;

export async function exportExcel(tasks: Task[], projectName: string, filterSummary: string) {
  const { buildWorkbook } = await import("./engine/export");
  const buf = await buildWorkbook(tasks, projectName, filterSummary);
  const base = (projectName || "schedule").replace(/[\\/:*?"<>|]+/g, " ").replace(/\.\w+$/, "").trim().slice(0, 80) || "schedule";
  const filename = `${base} - filtered tasks.xlsx`;
  const blob = new Blob([buf], { type: "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" });
  if (inArtifact()) {
    const d = await downloads();
    if (!d) throw new Error("Downloads aren't available in this view.");
    try { await d.save({ filename, data: blob }); }
    catch (e) {
      const code = (e as { code?: string }).code;
      if (code === "declined") return;
      throw new Error(code === "rate_limited" ? "A download prompt is already open." : (e as Error).message || "Download failed.");
    }
    return;
  }
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}
