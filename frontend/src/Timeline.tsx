import { useEffect, useMemo, useRef, useState } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { GROUP_ORDER, groupColor } from "./colors";
import { fmtDate, fromDay, monthLabel, toDay } from "./format";
import { statusOf, type Task, type Trade } from "./types";

const ROW = 26;
const HEAD = 44;
const LABEL_W = 340;

type Item = { kind: "group"; key: string; label: string; group?: string; count: number } | { kind: "task"; task: Task };
type Zoom = "fit" | "month" | "week";

export function Timeline({ tasks, tradeById, trades, focus }: { tasks: Task[]; tradeById: Map<string, Trade>; trades: Trade[]; focus: Set<string> }) {
  const scroller = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1000);
  const [zoom, setZoom] = useState<Zoom>("fit");
  const [groupBy, setGroupBy] = useState<"trade" | "none">("trade");
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<{ t: Task; x: number; y: number } | null>(null);

  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const dated = useMemo(() => tasks.filter((t) => t.start || t.finish), [tasks]);
  const [minDay, maxDay] = useMemo(() => {
    let lo = Infinity, hi = -Infinity;
    for (const t of dated) {
      const s = toDay((t.start || t.finish)!), f = toDay((t.finish || t.start)!);
      if (s < lo) lo = s;
      if (f > hi) hi = f;
    }
    if (!isFinite(lo)) { lo = toDay(new Date().toISOString().slice(0, 10)); hi = lo + 30; }
    return [lo - 7, hi + 14];
  }, [dated]);

  const span = maxDay - minDay + 1;
  const ppd = zoom === "fit" ? Math.max(0.2, (width - LABEL_W - 16) / span) : zoom === "month" ? 3 : 14;
  const chartW = Math.ceil(span * ppd);
  const x = (day: number) => (day - minDay) * ppd;

  const items: Item[] = useMemo(() => {
    const byStart = (a: Task, b: Task) => ((a.start || a.finish || "") < (b.start || b.finish || "") ? -1 : 1);
    if (groupBy === "none") return [...dated].sort(byStart).map((t) => ({ kind: "task" as const, task: t }));
    const order = [...trades].sort((a, b) => GROUP_ORDER.indexOf(a.group) - GROUP_ORDER.indexOf(b.group));
    const buckets = new Map<string, Task[]>();
    for (const t of dated) {
      // With a trade filter on, file shared tasks (e.g. "MEP rough-in") under the trade being viewed.
      const k = (focus.size ? t.trades.find((id) => focus.has(id)) : undefined) ?? t.primary_trade ?? "__none";
      if (!buckets.has(k)) buckets.set(k, []);
      buckets.get(k)!.push(t);
    }
    const out: Item[] = [];
    for (const k of [...order.map((t) => t.id), "__none"]) {
      const list = buckets.get(k);
      if (!list?.length) continue;
      const tr = tradeById.get(k);
      out.push({ kind: "group", key: k, label: tr?.label ?? "Unclassified", group: tr?.group, count: list.length });
      if (!collapsed.has(k)) list.sort(byStart).forEach((t) => out.push({ kind: "task", task: t }));
    }
    return out;
  }, [dated, groupBy, trades, tradeById, collapsed, focus]);

  const v = useVirtualizer({ count: items.length, getScrollElement: () => scroller.current, estimateSize: () => ROW, overscan: 30 });

  const months = useMemo(() => {
    const out: { day: number; label: string }[] = [];
    const d = fromDay(minDay);
    let cur = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 1));
    const stepMonths = ppd * 30 < 34 ? (ppd * 30 < 12 ? 6 : 3) : 1;
    while (cur.getTime() / 86400000 <= maxDay) {
      out.push({ day: Math.floor(cur.getTime() / 86400000), label: monthLabel(cur) });
      cur = new Date(Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + stepMonths, 1));
    }
    return out;
  }, [minDay, maxDay, ppd]);
  const today = toDay(new Date().toISOString().slice(0, 10));
  const totalH = v.getTotalSize();
  const groupsShown = [...new Set(items.filter((i) => i.kind === "group").map((i) => (i as { group?: string }).group ?? ""))];

  return (
    <div className="timeline-wrap">
      <div className="tl-toolbar">
        <div className="seg" role="group" aria-label="Zoom">
          {(["fit", "month", "week"] as Zoom[]).map((z) => (
            <button key={z} className={zoom === z ? "on" : ""} aria-pressed={zoom === z} onClick={() => setZoom(z)}>
              {z === "fit" ? "Fit" : z === "month" ? "Months" : "Weeks"}
            </button>
          ))}
        </div>
        <div className="seg" role="group" aria-label="Group by">
          <button className={groupBy === "trade" ? "on" : ""} onClick={() => setGroupBy("trade")}>By trade</button>
          <button className={groupBy === "none" ? "on" : ""} onClick={() => setGroupBy("none")}>By start date</button>
        </div>
        {groupBy === "trade" && (
          <button className="link" onClick={() => setCollapsed(collapsed.size ? new Set() : new Set(items.filter((i) => i.kind === "group").map((i) => (i as { key: string }).key)))}>
            {collapsed.size ? "Expand all" : "Collapse all"}
          </button>
        )}
        <div className="legend" aria-label="Legend">
          {groupsShown.map((g) => (
            <span key={g} className="legend-item"><span className="swatch" style={{ background: groupColor(g || undefined) }} />{g || "Unclassified"}</span>
          ))}
          <span className="legend-item"><span className="swatch faded" />Complete</span>
          <span className="legend-item"><span className="ms-key">◆</span>Milestone</span>
        </div>
      </div>

      <div className="tl-scroll" ref={scroller} onMouseLeave={() => setHover(null)}>
        <div style={{ width: LABEL_W + chartW, height: totalH + HEAD, position: "relative" }}>
          {/* Header */}
          <div className="tl-head" style={{ width: LABEL_W + chartW, height: HEAD }}>
            <div className="tl-corner" style={{ width: LABEL_W }}>{dated.length.toLocaleString()} activities</div>
            <div style={{ position: "relative", width: chartW, height: HEAD }}>
              {months.map((m) => (
                <div key={m.day} className="tl-month" style={{ left: x(m.day) }}>{m.label}</div>
              ))}
            </div>
          </div>
          {/* Grid + today line */}
          <div className="tl-grid" style={{ left: LABEL_W, top: HEAD, width: chartW, height: totalH }}>
            {months.map((m) => <div key={m.day} className="tl-gridline" style={{ left: x(m.day) }} />)}
            {today >= minDay && today <= maxDay && <div className="tl-today" style={{ left: x(today) }} title="Today" />}
          </div>
          {/* Rows */}
          {v.getVirtualItems().map((vi) => {
            const it = items[vi.index];
            const top = HEAD + vi.start;
            if (it.kind === "group") {
              const open = !collapsed.has(it.key);
              return (
                <div key={`g-${it.key}`} className="tl-row tl-grouprow" style={{ top, width: LABEL_W + chartW }}>
                  <button className="tl-label tl-glabel" style={{ width: LABEL_W }} aria-expanded={open}
                    onClick={() => { const n = new Set(collapsed); open ? n.add(it.key) : n.delete(it.key); setCollapsed(n); }}>
                    <span className="caret">{open ? "▾" : "▸"}</span>
                    <span className="swatch" style={{ background: groupColor(it.group) }} />
                    {it.label} <span className="count">{it.count}</span>
                  </button>
                </div>
              );
            }
            const t = it.task;
            const s = toDay((t.start || t.finish)!), f = toDay((t.finish || t.start)!);
            const color = groupColor(t.primary_trade ? tradeById.get(t.primary_trade)?.group : undefined);
            const done = statusOf(t) === "Complete";
            const isMs = t.milestone || s === f && (t.duration_days ?? 1) === 0;
            const show = (e: React.MouseEvent) => setHover({ t, x: e.clientX, y: e.clientY });
            return (
              <div key={t.uid} className="tl-row" style={{ top, width: LABEL_W + chartW }}>
                <div className="tl-label" style={{ width: LABEL_W }} title={t.name}>
                  <span className="tl-id">{t.activity_id}</span>{t.name}
                </div>
                {isMs ? (
                  <div className={`tl-ms${done ? " faded" : ""}`} style={{ left: LABEL_W + x(s) - 6, color }}
                    onMouseMove={show} onMouseLeave={() => setHover(null)}>◆</div>
                ) : (
                  <div className={`tl-bar${done ? " faded" : ""}`} onMouseMove={show} onMouseLeave={() => setHover(null)}
                    style={{ left: LABEL_W + x(s), width: Math.max(3, (f - s + 1) * ppd - 1), background: color }} />
                )}
              </div>
            );
          })}
        </div>
      </div>

      {hover && (
        <div className="tooltip" style={{ left: Math.min(hover.x + 14, window.innerWidth - 340), top: hover.y + 14 }}>
          <div className="tt-title">{hover.t.activity_id && <b>{hover.t.activity_id} · </b>}{hover.t.name}</div>
          <div>{hover.t.trades.map((id) => tradeById.get(id)?.label ?? id).join(", ") || "Unclassified"}</div>
          <div>{fmtDate(hover.t.start)} → {fmtDate(hover.t.finish)}{hover.t.duration_days != null ? ` · ${hover.t.duration_days}d` : ""} · {statusOf(hover.t)}</div>
          {hover.t.wbs_path.length > 0 && <div className="muted">{hover.t.wbs_path.slice(-3).join(" › ")}</div>}
        </div>
      )}
    </div>
  );
}
