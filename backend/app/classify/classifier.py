"""Keyword-based trade classifier.

Fast (one compiled regex per text) and explainable: each task records which
phrase matched. The WBS path is only used when the task name itself is
inconclusive. Custom user rules (e.g. a subcontractor's company name -> trade)
are checked first and win ties.
"""
from __future__ import annotations

import re
from dataclasses import dataclass
from functools import lru_cache
from typing import Iterable, Optional

from ..models import Task
from .taxonomy import ACTIVITY_TYPES, LOCATION_PATTERNS, TRADES

TRADE_BY_ID = {t["id"]: t for t in TRADES}
MEP_COMPONENTS = ("hvac", "plumbing", "electrical")
GENERIC_TRADES = {"mep_general", "inspections", "closeout", "commissioning", "precon", "general_conditions"}
INCLUDE_RATIO = 0.5             # secondary trades must reach this share of the top score
WBS_LEVEL_WEIGHTS = (0.8, 0.6, 0.45, 0.35, 0.3)  # nearest WBS level first


def normalize(text: str) -> str:
    t = text.lower()
    t = t.replace("&", " and ").replace("@", " @ ").replace("w/", "with ")
    t = re.sub(r"[/\\\-_,;:()\[\]{}+|\"'.*!?#]+", " ", t)
    return re.sub(r"\s+", " ", t).strip()


def _wrap(p: str) -> str:
    return rf"(?<![a-z0-9])(?:{p})(?![a-z0-9])"


@dataclass(frozen=True)
class Rule:
    trade: str          # trade id, or "" for a location mask
    weight: float
    pattern: str


@dataclass
class Match:
    trade: str
    weight: float
    text: str


class Classifier:
    def __init__(self, custom_rules: Optional[Iterable[dict]] = None):
        rules: list[Rule] = []
        for cr in custom_rules or []:
            words = normalize(str(cr.get("phrase", "")))
            trade = cr.get("trade")
            if words and trade in TRADE_BY_ID:
                rules.append(Rule(trade, 4.0, re.escape(words).replace(r"\ ", " ")))
        for t in TRADES:
            for w, pats in t["kw"].items():
                for p in pats:
                    rules.append(Rule(t["id"], float(w), p))
        self._rules = rules
        self._rx = self._compile(rules)
        self._loc_rx = re.compile("|".join(_wrap(p) for p in LOCATION_PATTERNS))
        self._type_rx = [(name, re.compile("|".join(_wrap(p) for p in pats))) for name, pats in ACTIVITY_TYPES]

    @staticmethod
    def _compile(rules: list[Rule]):
        """One alternation per first letter, longest literal first.

        Patterns that start with a group (e.g. "(?:wall|cove) base") are copied
        into every letter bucket so they still compete on length.
        """
        order = sorted(range(len(rules)), key=lambda i: (-_literal_len(rules[i].pattern), -rules[i].weight))
        fixed: dict[str, list[int]] = {}
        floating: list[int] = []
        for i in order:
            p = rules[i].pattern
            if p[0].isalnum() and not (len(p) > 1 and p[1] in "?*{"):
                fixed.setdefault(p[0], []).append(i)
            else:
                floating.append(i)
        rank = {i: n for n, i in enumerate(order)}
        parts = []
        for ch in "abcdefghijklmnopqrstuvwxyz0123456789@":
            idx = sorted(fixed.get(ch, []) + floating, key=rank.get)
            if not idx:
                continue
            alts = "|".join(f"(?P<R{i}_{ord(ch)}>{rules[i].pattern})" for i in idx)
            parts.append(f"(?={re.escape(ch)})(?:{alts})")
        return re.compile(rf"(?<![a-z0-9])(?:{'|'.join(parts)})(?![a-z0-9])")

    def _matches(self, text: str) -> list[Match]:
        out = []
        for m in self._rx.finditer(text):
            r = self._rules[int(m.lastgroup[1:].split('_')[0])]
            out.append(Match(r.trade, r.weight, m.group(0)))
        return out

    def _strip_locations(self, norm: str) -> str:
        return re.sub(r"\s+", " ", self._loc_rx.sub(" | ", norm)).strip()

    @lru_cache(maxsize=100000)
    def _score_name(self, stripped: str) -> tuple:
        return tuple(self._matches(stripped))

    @lru_cache(maxsize=20000)
    def _score_wbs(self, norm: str) -> tuple:
        return tuple(self._matches(norm))

    def activity_type(self, task: Task) -> str:
        norm = normalize(task.name)
        if task.milestone and (task.duration_days in (0, None)):
            return "Milestone"
        for name, rx in self._type_rx:
            if rx.search(norm):
                return name
        return "Installation / Work"

    def classify(self, task: Task) -> None:
        scores: dict[str, float] = {}
        reasons: dict[str, list[str]] = {}

        def add(trade: str, w: float, why: str):
            # Strongest phrase counts fully; each extra phrase adds a small bonus.
            prev = scores.get(trade)
            scores[trade] = w if prev is None else max(prev, w) + 0.25 * min(prev, w) / 3
            reasons.setdefault(trade, []).append(why)

        for m in self._score_name(self._strip_locations(normalize(task.name))):
            add(m.trade, m.weight, f'"{m.text}"')
        name_best = max(scores.values(), default=0.0)
        source = "name"

        if name_best < 2.0 and task.wbs_path:
            # Name is inconclusive: borrow context from the WBS, nearest level first.
            path = task.wbs_path[1:] if len(task.wbs_path) >= 3 else task.wbs_path  # skip project-title level
            for lvl, wbs_name in enumerate(reversed(path)):
                factor = WBS_LEVEL_WEIGHTS[min(lvl, len(WBS_LEVEL_WEIGHTS) - 1)]
                for m in self._score_wbs(normalize(wbs_name)):
                    add(m.trade, m.weight * factor, f'WBS "{wbs_name}": "{m.text}"')
            if max(scores.values(), default=0.0) > name_best:
                source = "wbs" if name_best == 0 else "name+wbs"

        # A generic "MEP" phrase applies to every discipline, unless the task names a specific one
        # ("Low Voltage OH Rough" is low voltage, not HVAC).
        if "mep_general" in scores:
            specific = [t for t, v in scores.items() if t not in GENERIC_TRADES and v >= 2]
            if not specific:
                for c in MEP_COMPONENTS:
                    scores[c] = max(scores.get(c, 0.0), scores["mep_general"] * 0.95)
                    reasons.setdefault(c, []).append(f"MEP: {reasons['mep_general'][0]}")

        if not scores:
            task.trades, task.primary_trade, task.confidence, task.match_reason = [], None, "none", ""
            task.activity_type = self.activity_type(task)
            return

        best = max(scores.values())
        chosen = sorted((t for t, s in scores.items() if s >= best * INCLUDE_RATIO), key=lambda t: -scores[t])
        # The generic "inspections"/"closeout" buckets should not ride along with a real trade.
        primary = chosen[0]
        task.trades = chosen
        task.primary_trade = primary
        if source == "name":
            task.confidence = "high" if best >= 3 else "medium" if best >= 2 else "low"
        elif source == "name+wbs":
            task.confidence = "medium" if best >= 2 else "low"
        else:
            task.confidence = "medium" if best >= 2.0 else "low"
        task.match_reason = "; ".join(reasons[primary][:3])
        task.activity_type = self.activity_type(task)

    def classify_all(self, tasks: list[Task]) -> None:
        for t in tasks:
            self.classify(t)


def _literal_len(p: str) -> int:
    """Rough length of the literal text a pattern matches (for ordering)."""
    s = re.sub(r"\(\?<?[!=]", "", p)          # lookarounds markers
    s = re.sub(r"\(\?:", "", s)
    s = re.sub(r"\[[^\]]*\]|\\[a-z]|[?*+(){}|^$]", "", s)
    return len(s)


def taxonomy_json() -> list[dict]:
    return [{"id": t["id"], "label": t["label"], "group": t["group"], "csi": t["csi"]} for t in TRADES]
