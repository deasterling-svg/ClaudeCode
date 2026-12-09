import { useRef, useState, useMemo } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { groupColor } from "./colors";
import { fmtDate } from "./format";
import { statusOf, type Task, type Trade } from "./types";

type SortKey = "activity_id" | "name" | "trade" | "activity_type" | "start" | "finish" | "duration_days" | "wbs";

export function TaskTable({ tasks, tradeById, trades, onOverride }: {
  tasks: Task[]; tradeById: Map<string, Trade>; trades: Trade[]; onOverride: (uid: number, trade: string | null) => void;
}) {
  const [sort, setSort] = useState<{ key: SortKey | null; dir: 1 | -1 }>({ key: null, dir: 1 });
  const [editing, setEditing] = useState<number | null>(null);
  const parent = useRef<HTMLDivElement>(null);

  const rows = useMemo(() => {
    if (!sort.key) return tasks;
    const k = sort.key;
    const val = (t: Task): string | number => {
      switch (k) {
        case "trade": return t.primary_trade ? tradeById.get(t.primary_trade)?.label ?? "" : "~";
        case "wbs": return t.wbs_path.join(" > ");
        case "duration_days": return t.duration_days ?? -1;
        case "start": return t.start ?? "9999";
        case "finish": return t.finish ?? "9999";
        default: return (t[k] as string) ?? "";
      }
    };
    return [...tasks].sort((a, b) => {
      const x = val(a), y = val(b);
      return (x < y ? -1 : x > y ? 1 : 0) * sort.dir;
    });
  }, [tasks, sort, tradeById]);

  const v = useVirtualizer({ count: rows.length, getScrollElement: () => parent.current, estimateSize: () => 34, overscan: 20 });

  const head = (key: SortKey, label: string, cls = "") => (
    <div className={`th ${cls}`} role="columnheader"
      aria-sort={sort.key === key ? (sort.dir === 1 ? "ascending" : "descending") : "none"}
      onClick={() => setSort(sort.key === key ? { key, dir: (sort.dir * -1) as 1 | -1 } : { key, dir: 1 })}>
      {label}{sort.key === key ? (sort.dir === 1 ? " ▲" : " ▼") : ""}
    </div>
  );

  return (
    <div className="table" role="table" aria-rowcount={rows.length}>
      <div className="tr thead" role="row">
        {head("activity_id", "ID", "c-id")}
        {head("name", "Activity", "c-name")}
        {head("trade", "Trade", "c-trade")}
        {head("activity_type", "Type", "c-type")}
        {head("start", "Start", "c-date")}
        {head("finish", "Finish", "c-date")}
        {head("duration_days", "Dur", "c-dur")}
        {head("wbs", "WBS", "c-wbs")}
      </div>
      <div className="tbody" ref={parent}>
        <div style={{ height: v.getTotalSize(), position: "relative" }}>
          {v.getVirtualItems().map((vi) => {
            const t = rows[vi.index];
            const status = statusOf(t);
            return (
              <div key={t.uid} className={`tr${status === "Complete" ? " done" : ""}`} role="row"
                style={{ position: "absolute", top: 0, transform: `translateY(${vi.start}px)`, height: vi.size }}>
                <div className="td c-id" title={t.source_ref}>{t.activity_id}</div>
                <div className="td c-name" title={t.name}>
                  {t.milestone && <span className="ms" aria-label="Milestone">◆</span>}{t.name}
                </div>
                <div className="td c-trade">
                  {editing === t.uid ? (
                    <select autoFocus value={t.primary_trade ?? ""} onBlur={() => setEditing(null)}
                      onChange={(e) => { onOverride(t.uid, e.target.value || null); setEditing(null); }}>
                      <option value="">Unclassified</option>
                      {trades.map((tr) => <option key={tr.id} value={tr.id}>{tr.label}</option>)}
                    </select>
                  ) : (
                    <button className="trade-cell" onClick={() => setEditing(t.uid)}
                      title={`${t.match_reason || "No keyword matched"}${t.overridden ? " (set manually)" : ""}\nClick to change`}>
                      {t.trades.length === 0 ? <span className="muted">Unclassified</span> : t.trades.slice(0, 2).map((id, i) => {
                        const tr = tradeById.get(id);
                        return (
                          <span key={id} className={`tag${i === 0 ? " primary" : ""}`}>
                            <span className="swatch" style={{ background: groupColor(tr?.group) }} />
                            {tr?.label.split(/[,(/]/)[0].trim() ?? id}
                          </span>
                        );
                      })}
                      {t.trades.length > 2 && <span className="muted">+{t.trades.length - 2}</span>}
                      {t.confidence === "low" && <span className="conf" title="Low confidence">?</span>}
                      {t.overridden && <span className="conf" title="Set manually">✎</span>}
                    </button>
                  )}
                </div>
                <div className="td c-type">{t.activity_type}</div>
                <div className="td c-date">{fmtDate(t.start)}{t.start_actual ? " A" : ""}</div>
                <div className="td c-date">{fmtDate(t.finish)}{t.finish_actual ? " A" : ""}</div>
                <div className="td c-dur">{t.duration_days ?? ""}</div>
                <div className="td c-wbs" title={t.wbs_path.join(" > ")}>{t.wbs_path.slice(-2).join(" › ")}</div>
              </div>
            );
          })}
        </div>
      </div>
    </div>
  );
}
