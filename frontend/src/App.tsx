import { useCallback, useDeferredValue, useEffect, useMemo, useState } from "react";
import { exportExcel, getTaxonomy, parseSchedule, reclassify } from "./api";
import { Filters, emptyFilters, type FilterState } from "./Filters";
import { RulesDialog } from "./RulesDialog";
import { TaskTable } from "./TaskTable";
import { Timeline } from "./Timeline";
import { Upload } from "./Upload";
import { statusOf, type CustomRule, type ParseResponse, type Taxonomy, type Task } from "./types";

const RULES_KEY = "stf.customRules";

function loadRules(): CustomRule[] {
  try { return JSON.parse(localStorage.getItem(RULES_KEY) || "[]"); } catch { return []; }
}

export default function App() {
  const [tax, setTax] = useState<Taxonomy | null>(null);
  const [data, setData] = useState<ParseResponse | null>(null);
  const [tasks, setTasks] = useState<Task[]>([]);
  const [overrides, setOverrides] = useState<Map<number, string | null>>(new Map());
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [filters, setFilters] = useState<FilterState>(emptyFilters);
  const [view, setView] = useState<"table" | "timeline">("table");
  const [rules, setRules] = useState<CustomRule[]>(loadRules);
  const [showRules, setShowRules] = useState(false);
  const [exporting, setExporting] = useState(false);
  const [progress, setProgress] = useState<string>("");

  useEffect(() => { getTaxonomy().then(setTax).catch((e) => setError(String(e.message || e))); }, []);

  const tradeById = useMemo(() => new Map((tax?.trades ?? []).map((t) => [t.id, t])), [tax]);

  const onFile = useCallback(async (file: File) => {
    setBusy(file.name);
    setError(null);
    try {
      setProgress("");
      const res = await parseSchedule(file, rules, (d, t) => setProgress(`Page ${d} of ${t}`));
      setData(res);
      setTasks(res.tasks);
      setOverrides(new Map());
      setFilters(emptyFilters());
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  }, [rules]);

  // Manual overrides win over the classifier.
  const effective = useMemo(() => {
    if (!overrides.size) return tasks;
    return tasks.map((t) => {
      if (!overrides.has(t.uid)) return t;
      const tr = overrides.get(t.uid)!;
      return { ...t, trades: tr ? [tr] : [], primary_trade: tr, confidence: tr ? "high" : "none", match_reason: "Set manually", overridden: true } as Task;
    });
  }, [tasks, overrides]);

  const deferredSearch = useDeferredValue(filters.search);

  // Everything except the trade filter (so trade counts reflect the other filters).
  const baseFiltered = useMemo(() => {
    const q = deferredSearch.trim().toLowerCase();
    return effective.filter((t) => {
      if (filters.types.size && !filters.types.has(t.activity_type)) return false;
      if (filters.statuses.size && !filters.statuses.has(statusOf(t))) return false;
      if (filters.from && (t.finish || t.start || "") < filters.from) return false;
      if (filters.to && (t.start || t.finish || "9999") > filters.to) return false;
      if (q && !(t.name.toLowerCase().includes(q) || t.activity_id.toLowerCase().includes(q) ||
        t.wbs_path.some((w) => w.toLowerCase().includes(q)))) return false;
      return true;
    });
  }, [effective, filters.types, filters.statuses, filters.from, filters.to, deferredSearch]);

  const tradesOf = useCallback((t: Task) => {
    if (!filters.includeLow && t.confidence === "low") return [];
    return filters.primaryOnly ? (t.primary_trade ? [t.primary_trade] : []) : t.trades;
  }, [filters.includeLow, filters.primaryOnly]);

  const { counts, unclassified } = useMemo(() => {
    const c = new Map<string, number>();
    let u = 0;
    for (const t of baseFiltered) {
      const tr = tradesOf(t);
      if (!tr.length) u++;
      for (const id of tr) c.set(id, (c.get(id) ?? 0) + 1);
    }
    return { counts: c, unclassified: u };
  }, [baseFiltered, tradesOf]);

  const visible = useMemo(() => {
    if (!filters.trades.size) return baseFiltered;
    return baseFiltered.filter((t) => {
      const tr = tradesOf(t);
      if (!tr.length) return filters.trades.has("__none");
      return tr.some((id) => filters.trades.has(id));
    });
  }, [baseFiltered, filters.trades, tradesOf]);

  const typeCounts = useMemo(() => {
    const m = new Map<string, number>();
    for (const name of tax?.activity_types ?? []) m.set(name, 0);
    for (const t of effective) m.set(t.activity_type, (m.get(t.activity_type) ?? 0) + 1);
    return m;
  }, [effective, tax]);

  const filterSummary = useMemo(() => {
    const parts: string[] = [];
    if (filters.trades.size) parts.push("Trades: " + [...filters.trades].map((id) => id === "__none" ? "Unclassified" : tradeById.get(id)?.label ?? id).join(", "));
    if (filters.types.size) parts.push("Types: " + [...filters.types].join(", "));
    if (filters.statuses.size) parts.push("Status: " + [...filters.statuses].join(", "));
    if (filters.from || filters.to) parts.push(`Dates: ${filters.from || "…"} to ${filters.to || "…"}`);
    if (filters.search) parts.push(`Search: "${filters.search}"`);
    return `${visible.length} of ${tasks.length} activities${parts.length ? " · " + parts.join(" · ") : ""}`;
  }, [filters, visible.length, tasks.length, tradeById]);

  const saveRules = async (r: CustomRule[]) => {
    setRules(r);
    localStorage.setItem(RULES_KEY, JSON.stringify(r));
    setShowRules(false);
    if (!tasks.length) return;
    setBusy("re-classifying");
    try {
      const { results } = await reclassify(tasks, r);
      const byUid = new Map(results.map((x) => [x.uid, x]));
      setTasks(tasks.map((t) => ({ ...t, ...byUid.get(t.uid) })));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(null);
    }
  };

  const doExport = async () => {
    setExporting(true);
    try { await exportExcel(visible, data?.project_name || data?.file_name || "", filterSummary); }
    catch (e) { setError((e as Error).message); }
    finally { setExporting(false); }
  };

  if (!data) {
    return (
      <div className="landing">
        <header className="brand"><h1>Schedule Trade Filter</h1><p>Pull every HVAC, electrical, drywall or other trade activity out of any GC schedule.</p></header>
        <Upload onFile={onFile} busy={busy} error={error} progress={progress} />
      </div>
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div className="title">
          <h1>{data.project_name || data.file_name}</h1>
          <span className="meta">
            {data.file_name} · {data.source_format.toUpperCase()}{data.pages ? ` · ${data.pages} pages` : ""} · {tasks.length.toLocaleString()} activities ·
            read in {((data.timing_ms.parse + data.timing_ms.classify) / 1000).toFixed(1)}s
          </span>
        </div>
        <div className="actions">
          <button className="secondary" onClick={() => setShowRules(true)}>Custom rules{rules.length ? ` (${rules.length})` : ""}</button>
          <label className="secondary button-like">
            New schedule
            <input type="file" hidden accept=".pdf,.xlsx,.xlsm,.csv,.tsv,.txt,.xer,.xml,.pmxml,.mpp" onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
          </label>
          <button onClick={doExport} disabled={exporting || !visible.length}>{exporting ? "Exporting…" : `Export ${visible.length.toLocaleString()} to Excel`}</button>
        </div>
      </header>
      {(error || data.warnings.length > 0 || busy) && (
        <div className="banner">
          {busy && <span>Working: {busy}…{progress ? ` ${progress}` : ""}</span>}
          {error && <span className="error">{error}</span>}
          {data.warnings.map((w) => <span key={w}>{w}</span>)}
        </div>
      )}
      <div className="body">
        {tax && <Filters f={filters} setF={setFilters} trades={tax.trades} counts={counts} unclassified={unclassified} typeCounts={typeCounts} />}
        <main>
          <div className="main-bar">
            <input className="search" type="search" placeholder="Search activity, ID or WBS…" value={filters.search}
              onChange={(e) => setFilters({ ...filters, search: e.target.value })} />
            <span className="result-count" aria-live="polite">{visible.length.toLocaleString()} of {tasks.length.toLocaleString()}</span>
            <div className="seg" role="tablist">
              <button role="tab" aria-selected={view === "table"} className={view === "table" ? "on" : ""} onClick={() => setView("table")}>Table</button>
              <button role="tab" aria-selected={view === "timeline"} className={view === "timeline" ? "on" : ""} onClick={() => setView("timeline")}>Timeline</button>
            </div>
          </div>
          {view === "table" ? (
            <TaskTable tasks={visible} tradeById={tradeById} trades={tax?.trades ?? []}
              onOverride={(uid, tr) => setOverrides(new Map(overrides).set(uid, tr))} />
          ) : (
            <Timeline tasks={visible} tradeById={tradeById} trades={tax?.trades ?? []} focus={filters.trades} />
          )}
        </main>
      </div>
      {showRules && tax && <RulesDialog rules={rules} trades={tax.trades} onSave={saveRules} onClose={() => setShowRules(false)} />}
    </div>
  );
}
