// The LLM proposal (store.llmProposal): a checkbox list grouped by room, with Apply (one undo step) and
// Discard. The checked rows also show as ghosts on the editor map (EditorViewport).
import type { EditorStore } from "../../model/store";
import { Checkbox } from "../controls/Checkbox";
import { Panel } from "../controls/Panel";
import { ghostGlyph, proposalCounts, type ProposalRow } from "../../llm/proposal";
import { OtherLevelRow, Warnings } from "./BarrowFields";
import base from "../../styles/base.module.css";
import styles from "../../styles/barrow.module.css";

export default function ProposalPanel({ store }: { store: EditorStore }) {
  const p = store.llmProposal;
  if (!p || p.source === "furnish") return null; // FurnishPanel shows those
  const counts = proposalCounts(p);
  const anyChecked = counts.checked > 0 || p.roomText.some((t) => t.checked);
  const roomName = (id: number) => {
    const l = store.levelById(p.levelId);
    return l && Object.prototype.hasOwnProperty.call(l.rooms, id) ? l.rooms[id].name : `Room ${id}`;
  };
  const groups = new Map<number, ProposalRow[]>();
  for (const r of p.rows) {
    const g = groups.get(r.roomId);
    if (g) g.push(r);
    else groups.set(r.roomId, [r]);
  }
  const roomIds = [...groups.keys()].sort((a, b) => a - b);
  const otherLevel = store.level.id !== p.levelId;

  return (
    <Panel
      title={`Proposal: ${p.title}`}
      extra={
        <>
          <button disabled={!anyChecked} title="Add the checked rows (one undo step)" onClick={() => store.applyProposal()}>Apply</button>
          <button title="Drop the proposal (the level stays)" onClick={() => store.discardProposal()}>Discard</button>
        </>
      }
    >
      {otherLevel && <OtherLevelRow text={`This proposal is for level ${store.levelById(p.levelId)?.name ?? "(deleted)"}`} onGo={() => store.setActiveLevel(p.levelId)} />}
      <div className={`${base.list} ${styles.proposalList}`}>
        {p.roomText.length > 0 && (
          <div className={styles.proposalGroup}>
            <div className={base.muted}>Room names and descriptions</div>
            {p.roomText.map((t) => (
              <label key={`text${t.roomId}`} className={base.row} title={t.description || undefined}>
                <Checkbox checked={t.checked} onChange={(on) => store.toggleProposalRoomText(t.roomId, on)} />
                <span className={base.grow}>
                  {roomName(t.roomId)} → {[t.name, t.type].filter(Boolean).join(" · ") || "(description)"}
                  {t.description && <span className={base.muted}> — {t.description}</span>}
                </span>
              </label>
            ))}
          </div>
        )}
        {roomIds.map((id) => {
          const rows = groups.get(id)!;
          const all = rows.every((r) => r.checked);
          return (
            <div key={id} className={styles.proposalGroup}>
              <label className={base.row}>
                <Checkbox checked={all} onChange={(on) => store.setProposalRoom(id, on)} />
                <strong className={base.grow}>{roomName(id)}</strong>
              </label>
              {rows.map((r) => (
                <label key={r.key} className={`${base.row} ${styles.proposalRow}`}>
                  <Checkbox checked={r.checked} onChange={(on) => store.toggleProposalRow(r.key, on)} />
                  <span className={styles.proposalGlyph}>{r.objects[0] ? ghostGlyph(r.objects[0]) : "?"}</span>
                  <span className={base.grow}>{r.label}</span>
                </label>
              ))}
            </div>
          );
        })}
        {p.rows.length === 0 && p.roomText.length === 0 && <div className={base.muted}>Nothing to add.</div>}
      </div>
      {p.notes && <div className={base.muted}>{p.notes}</div>}
      <Warnings items={p.warnings} />
      <div className={base.muted}>{counts.checked} of {counts.rows} rows checked</div>
    </Panel>
  );
}
