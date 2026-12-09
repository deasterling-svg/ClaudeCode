// Format detection and the parse → classify pipeline.
import { Classifier, type CustomRule } from "./classifier";
import { ParseError, type ParseResult } from "./common";
import { parseMspdi, parsePmxml, parseXer } from "./native";
import { parseTabular } from "./tabular";

export { ParseError };

export async function parseAny(data: ArrayBuffer, filename: string,
  openPdf: (data: ArrayBuffer) => Promise<ParseResult>): Promise<ParseResult> {
  const ext = filename.toLowerCase().includes(".") ? filename.toLowerCase().split(".").pop()! : "";
  const head = new TextDecoder("latin1").decode(new Uint8Array(data, 0, Math.min(4096, data.byteLength)));
  if (head.startsWith("%PDF") || ext === "pdf") return openPdf(data);
  if (head.startsWith("ERMHDR") || ext === "xer") return parseXer(new TextDecoder(sniffXerEncoding(data)).decode(data));
  if (ext === "mpp" || ext === "mpt") throw new ParseError("MS Project .mpp files can't be read in the browser. In MS Project use File › Save As › XML Format (*.xml), or export to Excel or PDF, then load that file.");
  if (ext === "xls") throw new ParseError("Old .xls files aren't supported; re-save as .xlsx or CSV.");
  if (head.startsWith("PK") || ext === "xlsx" || ext === "xlsm" || ext === "csv" || ext === "tsv" || ext === "txt") return parseTabular(data, filename);
  const text = new TextDecoder().decode(data);
  if (/<APIBusinessObjects[\s>]/.test(text.slice(0, 20000))) return parsePmxml(text);
  if (/<Project[\s>]/.test(text.slice(0, 20000))) return parseMspdi(text);
  throw new ParseError(`Unsupported file type${ext ? ` .${ext}` : ""}. Use PDF, Excel (.xlsx), CSV, Primavera .xer / .xml or MS Project .xml.`);
}

function sniffXerEncoding(data: ArrayBuffer) {
  try { new TextDecoder("utf-8", { fatal: true }).decode(data); return "utf-8"; } catch { return "windows-1252"; }
}

export function classifyAll<T extends { name: string; wbs_path: string[]; duration_days: number | null; milestone: boolean }>(tasks: T[], rules: CustomRule[]) {
  const c = new Classifier(rules);
  return tasks.map((t) => ({ ...t, ...c.classify(t) }));
}
