import { useRef, useState } from "react";

const ACCEPT = ".pdf,.xlsx,.xlsm,.csv,.xer,.xml,.mpp,.mpx,.pmxml,.pp";

export function Upload({ onFile, busy, error }: { onFile: (f: File) => void; busy: string | null; error: string | null }) {
  const input = useRef<HTMLInputElement>(null);
  const [over, setOver] = useState(false);
  return (
    <div
      className={`dropzone${over ? " over" : ""}`}
      onDragOver={(e) => { e.preventDefault(); setOver(true); }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        const f = e.dataTransfer.files[0];
        if (f) onFile(f);
      }}
      onClick={() => !busy && input.current?.click()}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => e.key === "Enter" && input.current?.click()}
    >
      <input ref={input} type="file" accept={ACCEPT} hidden onChange={(e) => e.target.files?.[0] && onFile(e.target.files[0])} />
      {busy ? (
        <>
          <div className="spinner" />
          <p className="dz-title">Reading {busy}…</p>
        </>
      ) : (
        <>
          <p className="dz-title">Drop a GC schedule here, or click to choose a file</p>
          <p className="dz-sub">PDF (P6, MS Project, Procore and other exports) · Excel / CSV · MS Project (.mpp, .xml) · Primavera P6 (.xer, .xml)</p>
        </>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  );
}
