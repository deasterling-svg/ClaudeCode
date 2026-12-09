import { useMemo, useState } from "react";
import { GROUP_ORDER, groupColor } from "./colors";
import type { Status, Trade } from "./types";

export interface FilterState {
  trades: Set<string>;        // empty = all; "__none" = unclassified
  primaryOnly: boolean;
  includeLow: boolean;
  types: Set<string>;
  statuses: Set<Status>;
  from: string;
  to: string;
  search: string;
}

export const emptyFilters = (): FilterState => ({
  trades: new Set(), primaryOnly: false, includeLow: true, types: new Set(), statuses: new Set(),
  from: "", to: "", search: "",
});

const STATUSES: Status[] = ["Not started", "In progress", "Complete"];

function toggle<T>(set: Set<T>, v: T): Set<T> {
  const n = new Set(set);
  n.has(v) ? n.delete(v) : n.add(v);
  return n;
}

export function Filters({ f, setF, trades, counts, unclassified, typeCounts }: {
  f: FilterState; setF: (f: FilterState) => void; trades: Trade[];
  counts: Map<string, number>; unclassified: number; typeCounts: Map<string, number>;
}) {
  const [q, setQ] = useState("");
  const groups = useMemo(() => {
    const g = new Map<string, Trade[]>();
    for (const name of GROUP_ORDER) g.set(name, []);
    for (const t of trades) {
      if (!g.has(t.group)) g.set(t.group, []);
      g.get(t.group)!.push(t);
    }
    return g;
  }, [trades]);
  const match = (t: Trade) => !q || t.label.toLowerCase().includes(q.toLowerCase());

  return (
    <aside className="filters">
      <section>
        <div className="sec-head">
          <h3>Trades</h3>
          {f.trades.size > 0 && <button className="link" onClick={() => setF({ ...f, trades: new Set() })}>Clear ({f.trades.size})</button>}
        </div>
        <input className="trade-search" placeholder="Find a trade…" value={q} onChange={(e) => setQ(e.target.value)} />
        {[...groups.entries()].map(([group, list]) => {
          const visible = list.filter(match);
          if (!visible.length) return null;
          const allOn = visible.every((t) => f.trades.has(t.id));
          return (
            <div key={group} className="trade-group">
              <button className="group-head" title={allOn ? "Deselect group" : "Select whole group"}
                onClick={() => {
                  const n = new Set(f.trades);
                  visible.forEach((t) => (allOn ? n.delete(t.id) : n.add(t.id)));
                  setF({ ...f, trades: n });
                }}>
                <span className="swatch" style={{ background: groupColor(group) }} />
                {group}
              </button>
              {visible.map((t) => {
                const n = counts.get(t.id) ?? 0;
                return (
                  <label key={t.id} className={`trade-row${n === 0 ? " zero" : ""}`} title={`CSI ${t.csi}`}>
                    <input type="checkbox" checked={f.trades.has(t.id)} onChange={() => setF({ ...f, trades: toggle(f.trades, t.id) })} />
                    <span className="trade-label">{t.label}</span>
                    <span className="count">{n.toLocaleString()}</span>
                  </label>
                );
              })}
            </div>
          );
        })}
        <label className="trade-row">
          <input type="checkbox" checked={f.trades.has("__none")} onChange={() => setF({ ...f, trades: toggle(f.trades, "__none") })} />
          <span className="trade-label"><em>Unclassified</em></span>
          <span className="count">{unclassified.toLocaleString()}</span>
        </label>
        <label className="opt">
          <input type="checkbox" checked={f.primaryOnly} onChange={(e) => setF({ ...f, primaryOnly: e.target.checked })} />
          Primary trade only (skip shared tasks such as "MEP rough-in")
        </label>
        <label className="opt">
          <input type="checkbox" checked={f.includeLow} onChange={(e) => setF({ ...f, includeLow: e.target.checked })} />
          Include low-confidence matches
        </label>
      </section>

      <section>
        <div className="sec-head"><h3>Activity type</h3></div>
        <div className="chips">
          {[...typeCounts.entries()].map(([type, n]) => (
            <button key={type} className={`chip${f.types.has(type) ? " on" : ""}`} aria-pressed={f.types.has(type)}
              onClick={() => setF({ ...f, types: toggle(f.types, type) })}>
              {type} <span className="count">{n}</span>
            </button>
          ))}
        </div>
      </section>

      <section>
        <div className="sec-head"><h3>Status</h3></div>
        <div className="chips">
          {STATUSES.map((s) => (
            <button key={s} className={`chip${f.statuses.has(s) ? " on" : ""}`} aria-pressed={f.statuses.has(s)}
              onClick={() => setF({ ...f, statuses: toggle(f.statuses, s) })}>{s}</button>
          ))}
        </div>
      </section>

      <section>
        <div className="sec-head"><h3>Dates (overlapping)</h3></div>
        <div className="dates">
          <label>From <input type="date" value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} /></label>
          <label>To <input type="date" value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} /></label>
        </div>
      </section>
    </aside>
  );
}
