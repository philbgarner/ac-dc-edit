// The rows the barrow screens (Furnish, Decorate, From prompt, the Proposal) repeat.
import type { Density } from "../../llm/briefFit";
import { randomSeed } from "../../ui/labels";
import { Select } from "../controls/Select";
import { Row } from "../controls/Panel";
import { IntInput } from "../controls/Inputs";
import base from "../../styles/base.module.css";

const DENSITIES: readonly { value: Density; label: string }[] = [
  { value: "sparse", label: "sparse" },
  { value: "moderate", label: "moderate" },
  { value: "rich", label: "rich" },
];

export function DensityRow({ value, onChange, title }: { value: Density; onChange: (v: Density) => void; title?: string }) {
  return <Row label="Density" title={title}><Select value={value} options={DENSITIES} onChange={onChange} /></Row>;
}

export function SeedRow({ value, onChange, title }: { value: number; onChange: (v: number) => void; title?: string }) {
  return (
    <Row label="Seed" title={title}>
      <IntInput value={value} min={0} max={999999} onChange={onChange} />
      <button onClick={() => onChange(randomSeed())}>New seed</button>
    </Row>
  );
}

/** The folded list of what was dropped or changed; nothing when there is none. */
export function Warnings({ items }: { items: readonly string[] }) {
  if (!items.length) return null;
  return (
    <details className={base.muted}>
      <summary>Warnings ({items.length})</summary>
      <ul>{items.map((w, i) => <li key={i}>{w}</li>)}</ul>
    </details>
  );
}

/** Shown while another level is open: which one this is for, and a button to it. */
export function OtherLevelRow({ text, onGo }: { text: string; onGo: () => void }) {
  return (
    <div className={base.row}>
      <span className={`${base.grow} ${base.muted}`}>{text}</span>
      <button onClick={onGo}>Go there</button>
    </div>
  );
}
