import { useState } from "react";
import type { CustomRule, Trade } from "./types";

export function RulesDialog({ rules, trades, onSave, onClose }: {
  rules: CustomRule[]; trades: Trade[]; onSave: (r: CustomRule[]) => void; onClose: () => void;
}) {
  const [list, setList] = useState<CustomRule[]>(rules);
  const [phrase, setPhrase] = useState("");
  const [trade, setTrade] = useState(trades[0]?.id ?? "");
  const add = () => {
    if (!phrase.trim()) return;
    setList([...list.filter((r) => r.phrase.toLowerCase() !== phrase.trim().toLowerCase()), { phrase: phrase.trim(), trade }]);
    setPhrase("");
  };
  return (
    <div className="modal-backdrop" onClick={onClose}>
      <div className="modal" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="Custom keyword rules">
        <h2>Custom keyword rules</h2>
        <p className="muted">
          Teach the classifier words it doesn't know, such as subcontractor names ("Manganaro" → Drywall) or
          project shorthand ("SFE" → Electrical). Rules beat the built-in keywords and are saved in this browser.
        </p>
        <div className="rule-add">
          <input placeholder="Word or phrase" value={phrase} onChange={(e) => setPhrase(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && add()} autoFocus />
          <select value={trade} onChange={(e) => setTrade(e.target.value)}>
            {trades.map((t) => <option key={t.id} value={t.id}>{t.label}</option>)}
          </select>
          <button onClick={add}>Add</button>
        </div>
        <ul className="rule-list">
          {list.length === 0 && <li className="muted">No custom rules yet.</li>}
          {list.map((r) => (
            <li key={r.phrase}>
              <span>"{r.phrase}" → {trades.find((t) => t.id === r.trade)?.label ?? r.trade}</span>
              <button className="link" onClick={() => setList(list.filter((x) => x !== r))}>Remove</button>
            </li>
          ))}
        </ul>
        <div className="modal-actions">
          <button className="secondary" onClick={onClose}>Cancel</button>
          <button onClick={() => onSave(list)}>Save and re-classify</button>
        </div>
      </div>
    </div>
  );
}
