// Keyword trade classifier (port of backend/app/classify/classifier.py).
// One compiled regex per text, bucketed by first letter, longest phrase first.
import TAX from "./taxonomy.json";

export interface TradeDef { id: string; label: string; group: string; csi: string; kw: Record<string, string[]> }
export interface CustomRule { phrase: string; trade: string }
export interface ClassInput { name: string; wbs_path: string[]; duration_days: number | null; milestone: boolean }
export interface ClassOutput {
  trades: string[]; primary_trade: string | null; confidence: "high" | "medium" | "low" | "none";
  match_reason: string; activity_type: string;
}

export const TRADES = (TAX as { trades: TradeDef[] }).trades;
export const TRADE_BY_ID = new Map(TRADES.map((t) => [t.id, t]));
export const ACTIVITY_TYPE_NAMES = [...(TAX.activity_types as [string, string[]][]).map((x) => x[0]), "Installation / Work"];
const MEP_COMPONENTS = ["hvac", "plumbing", "electrical"];
const GENERIC = new Set(["mep_general", "inspections", "closeout", "commissioning", "precon", "general_conditions"]);
const INCLUDE_RATIO = 0.5;
const WBS_LEVEL_WEIGHTS = [0.8, 0.6, 0.45, 0.35, 0.3];

export function normalize(text: string): string {
  let t = text.toLowerCase();
  t = t.replaceAll("&", " and ").replaceAll("@", " @ ").replaceAll("w/", "with ");
  t = t.replace(/[/\\\-_,;:()[\]{}+|"'.*!?#]+/g, " ");
  return t.replace(/\s+/g, " ").trim();
}

// Python regex → JS: make any bare capturing group non-capturing so group indexes stay ours.
const nonCapturing = (p: string) => p.replace(/(^|[^\\])\((?!\?)/g, "$1(?:");
const wrap = (p: string) => `(?<![a-z0-9])(?:${nonCapturing(p)})(?![a-z0-9])`;
const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

function literalLen(p: string): number {
  let s = p.replace(/\(\?<?[!=]/g, "");
  s = s.replace(/\(\?:/g, "");
  s = s.replace(/\[[^\]]*\]|\\[a-z]|[?*+(){}|^$]/g, "");
  return s.length;
}

interface Rule { trade: string; weight: number; pattern: string }
interface Match { trade: string; weight: number; text: string }

export class Classifier {
  private rules: Rule[] = [];
  private rx: RegExp;
  private bucketGroups = new Map<string, { start: number; idx: number[] }>();
  private locRx: RegExp;
  private typeRx: [string, RegExp][];
  private nameCache = new Map<string, Match[]>();
  private wbsCache = new Map<string, Match[]>();

  constructor(custom: CustomRule[] = []) {
    for (const cr of custom) {
      const words = normalize(String(cr.phrase || ""));
      if (words && TRADE_BY_ID.has(cr.trade)) this.rules.push({ trade: cr.trade, weight: 4, pattern: escapeRe(words) });
    }
    for (const t of TRADES)
      for (const [w, pats] of Object.entries(t.kw))
        for (const p of pats) this.rules.push({ trade: t.id, weight: parseFloat(w), pattern: nonCapturing(p) });

    const order = this.rules.map((_, i) => i);
    const ll = this.rules.map((r) => literalLen(r.pattern));
    order.sort((a, b) => (ll[b] - ll[a]) || (this.rules[b].weight - this.rules[a].weight));
    const rank = new Map(order.map((i, n) => [i, n]));
    const fixed = new Map<string, number[]>();
    const floating: number[] = [];
    for (const i of order) {
      const p = this.rules[i].pattern;
      if (/^[a-z0-9]/i.test(p) && !(p.length > 1 && "?*{".includes(p[1]))) {
        if (!fixed.has(p[0])) fixed.set(p[0], []);
        fixed.get(p[0])!.push(i);
      } else floating.push(i);
    }
    const parts: string[] = [];
    let group = 1;
    for (const ch of "abcdefghijklmnopqrstuvwxyz0123456789@") {
      const idx = [...(fixed.get(ch) ?? []), ...floating].sort((a, b) => rank.get(a)! - rank.get(b)!);
      if (!idx.length) continue;
      this.bucketGroups.set(ch, { start: group, idx });
      group += idx.length;
      parts.push(`(?=${escapeRe(ch)})(?:${idx.map((i) => `(${this.rules[i].pattern})`).join("|")})`);
    }
    this.rx = new RegExp(`(?<![a-z0-9])(?:${parts.join("|")})(?![a-z0-9])`, "g");
    this.locRx = new RegExp((TAX.locations as string[]).map(wrap).join("|"), "g");
    this.typeRx = (TAX.activity_types as [string, string[]][]).map(([n, pats]) => [n, new RegExp(pats.map(wrap).join("|"))]);
  }

  private matches(text: string): Match[] {
    const out: Match[] = [];
    this.rx.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = this.rx.exec(text))) {
      if (!m[0]) { this.rx.lastIndex++; continue; }
      const b = this.bucketGroups.get(m[0][0]);
      if (!b) continue;
      for (let k = 0; k < b.idx.length; k++) {
        if (m[b.start + k] !== undefined) {
          const r = this.rules[b.idx[k]];
          out.push({ trade: r.trade, weight: r.weight, text: m[0] });
          break;
        }
      }
    }
    return out;
  }

  private cached(cache: Map<string, Match[]>, key: string) {
    let v = cache.get(key);
    if (!v) { v = this.matches(key); if (cache.size > 100000) cache.clear(); cache.set(key, v); }
    return v;
  }

  private stripLocations(norm: string) {
    return norm.replace(this.locRx, " | ").replace(/\s+/g, " ").trim();
  }

  activityType(t: ClassInput): string {
    if (t.milestone && (t.duration_days === 0 || t.duration_days == null)) return "Milestone";
    const norm = normalize(t.name);
    for (const [n, rx] of this.typeRx) if (rx.test(norm)) return n;
    return "Installation / Work";
  }

  classify(t: ClassInput): ClassOutput {
    const scores = new Map<string, number>();
    const reasons = new Map<string, string[]>();
    const add = (trade: string, w: number, why: string) => {
      const prev = scores.get(trade);
      scores.set(trade, prev === undefined ? w : Math.max(prev, w) + 0.25 * Math.min(prev, w) / 3);
      if (!reasons.has(trade)) reasons.set(trade, []);
      reasons.get(trade)!.push(why);
    };
    const maxScore = () => { let b = 0; for (const v of scores.values()) b = Math.max(b, v); return b; };

    for (const m of this.cached(this.nameCache, this.stripLocations(normalize(t.name)))) add(m.trade, m.weight, `"${m.text}"`);
    const nameBest = maxScore();
    let source = "name";
    if (nameBest < 2 && t.wbs_path.length) {
      const path = t.wbs_path.length >= 3 ? t.wbs_path.slice(1) : t.wbs_path;
      const rev = [...path].reverse();
      rev.forEach((wbsName, lvl) => {
        const f = WBS_LEVEL_WEIGHTS[Math.min(lvl, WBS_LEVEL_WEIGHTS.length - 1)];
        for (const m of this.cached(this.wbsCache, normalize(wbsName))) add(m.trade, m.weight * f, `WBS "${wbsName}": "${m.text}"`);
      });
      if (maxScore() > nameBest) source = nameBest === 0 ? "wbs" : "name+wbs";
    }
    if (scores.has("mep_general")) {
      const specific = [...scores].some(([id, v]) => !GENERIC.has(id) && v >= 2);
      if (!specific) {
        const g = scores.get("mep_general")!;
        for (const c of MEP_COMPONENTS) {
          scores.set(c, Math.max(scores.get(c) ?? 0, g * 0.95));
          if (!reasons.has(c)) reasons.set(c, []);
          reasons.get(c)!.push(`MEP: ${reasons.get("mep_general")![0]}`);
        }
      }
    }
    const activity_type = this.activityType(t);
    if (!scores.size) return { trades: [], primary_trade: null, confidence: "none", match_reason: "", activity_type };
    const best = maxScore();
    const chosen = [...scores].filter(([, s]) => s >= best * INCLUDE_RATIO).sort((a, b) => b[1] - a[1]).map(([id]) => id);
    const primary = chosen[0];
    let confidence: ClassOutput["confidence"];
    if (source === "name") confidence = best >= 3 ? "high" : best >= 2 ? "medium" : "low";
    else confidence = best >= 2 ? "medium" : "low";
    return { trades: chosen, primary_trade: primary, confidence, match_reason: reasons.get(primary)!.slice(0, 3).join("; "), activity_type };
  }
}
