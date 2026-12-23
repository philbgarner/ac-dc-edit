import { useEffect, useRef, useState } from "react";
import { Checkbox } from "../controls/Checkbox";
import base from "../../styles/base.module.css";
import styles from "../../styles/preview.module.css";

/** Lines the debugger's event log keeps (each of the log and raw-sim buffers). */
export const LOG_CAP = 500;

export interface DebugLogEntry {
  /** Shared, increasing across both buffers, so they merge in order. */
  id: number;
  turn: number;
  kind: string;
  text: string;
  /** The object behind it (from the matching "sim" event), if any. */
  sourceId?: string;
  /** A raw "sim" event rather than a log line. */
  raw: boolean;
}

/** Append to a ring buffer of LOG_CAP entries (a new array). */
export const pushCapped = <T,>(buf: T[], item: T): T[] => (buf.length >= LOG_CAP ? [...buf.slice(buf.length - LOG_CAP + 1), item] : [...buf, item]);

export default function LogSection({ log, raw, onSelect }: { log: DebugLogEntry[]; raw: DebugLogEntry[]; onSelect: (id: string) => void }) {
  const [kind, setKind] = useState("all");
  const [showRaw, setShowRaw] = useState(false);
  const [query, setQuery] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const atBottom = useRef(true);

  const all = showRaw ? [...log, ...raw].sort((a, b) => a.id - b.id) : log;
  const kinds = [...new Set(all.map((e) => e.kind))].sort();
  const q = query.trim().toLowerCase();
  const shown = all.filter((e) => (kind === "all" || e.kind === kind) && (!q || e.text.toLowerCase().includes(q)));
  const last = shown[shown.length - 1]?.id;

  // Follow new lines unless the user has scrolled up to read.
  useEffect(() => {
    const el = box.current;
    if (el && atBottom.current) el.scrollTop = el.scrollHeight;
  }, [last]);

  return (
    <>
      <div className={base.row}>
        <select value={kind} onChange={(e) => setKind(e.target.value)} title="Show one kind of line">
          <option value="all">all kinds</option>
          {kinds.map((k) => <option key={k} value={k}>{k}</option>)}
        </select>
        <input className={base.grow} value={query} placeholder="filter text" onChange={(e) => setQuery(e.target.value)} />
        <Checkbox title="Also list every raw simulator event (the sim event)" checked={showRaw} onChange={setShowRaw} label="raw" />
      </div>
      <div
        ref={box}
        className={styles.debugLog}
        onScroll={(e) => {
          const el = e.currentTarget;
          atBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8;
        }}
      >
        {shown.length === 0 && <div className={base.muted}>Nothing yet.</div>}
        {shown.map((e) => (
          <div
            key={e.id}
            className={`${styles.debugLogLine} ${e.raw ? base.muted : ""} ${e.sourceId ? styles.debugLink : ""}`}
            title={e.sourceId ? `${e.kind} · click to select ${e.sourceId}` : e.kind}
            onClick={e.sourceId ? () => onSelect(e.sourceId!) : undefined}
          >
            <span className={base.muted}>T{e.turn} </span>
            {e.raw ? `[${e.kind}] ` : ""}{e.text}
          </div>
        ))}
      </div>
    </>
  );
}
