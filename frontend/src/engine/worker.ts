// Runs parsing and classification off the UI thread. pdf.js runs inside this worker too
// (importing its worker module makes pdf.js use it in-thread, no nested worker needed).
import "pdfjs-dist/build/pdf.worker.min.mjs";
import { getDocument } from "pdfjs-dist";
import { classifyAll, parseAny } from "./index";
import { parsePdf } from "./pdf";
import type { CustomRule } from "./classifier";

type Msg =
  | { id: number; type: "parse"; data: ArrayBuffer; name: string; rules: CustomRule[] }
  | { id: number; type: "classify"; tasks: Parameters<typeof classifyAll>[0]; rules: CustomRule[] };

self.onmessage = async (ev: MessageEvent<Msg>) => {
  const m = ev.data;
  try {
    if (m.type === "parse") {
      const t0 = performance.now();
      const r = await parseAny(m.data, m.name, async (buf) => {
        const task = getDocument({ data: new Uint8Array(buf), verbosity: 0, fontExtraProperties: true,
          useSystemFonts: false, disableFontFace: true });
        let doc;
        try { doc = await task.promise; } catch (e) { throw new Error(`Could not open PDF: ${(e as Error).message}`); }
        try {
          return await parsePdf(doc, (done, total) => (self as unknown as Worker).postMessage({ id: m.id, type: "progress", done, total }));
        } finally { task.destroy(); }
      });
      const t1 = performance.now();
      const tasks = classifyAll(r.tasks, m.rules).map((t, i) => ({ uid: i + 1, ...t }));
      const t2 = performance.now();
      postMessage({ id: m.id, type: "done", result: { ...r, file_name: m.name, tasks, timing_ms: { parse: t1 - t0, classify: t2 - t1 } } });
    } else {
      postMessage({ id: m.id, type: "done", result: classifyAll(m.tasks, m.rules) });
    }
  } catch (e) {
    postMessage({ id: m.id, type: "error", message: (e as Error).message || String(e) });
  }
};
