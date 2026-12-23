/**
 * The Inspector's dialogue field: a summary of the NPC's dialogue (lines, conditions, problems) and an
 * "Edit dialogue…" button that opens the flow chart modal. The modal is lazy-loaded, so React Flow only
 * downloads on first open.
 */
import { lazy, Suspense, useState } from "react";
import type { EditorStore } from "../../model/store";
import { dialogueProblems, normaliseDialogue, type DialogueFlow } from "../../model/dialogue";
import { Row } from "../controls/Panel";
import base from "../../styles/base.module.css";

const DialogueFlowModal = lazy(() => import("./DialogueFlowModal"));

export function DialogueField({ store, objectId, value, onChange }: { store: EditorStore; objectId: string; value: unknown; onChange: (v: DialogueFlow) => void }) {
  const [open, setOpen] = useState(false);
  const previewing = !!store.preview;
  // The modal can't stay open while the preview runs.
  if (open && previewing) setOpen(false);
  const flow = normaliseDialogue(value);
  const problems = dialogueProblems(flow).length;
  return (
    <>
      <Row label="Dialogue" title="What it says when talked to: the first line (in Start order) whose condition holds plays">
        <span className={base.grow}>
          {flow.lines.length} lines, {flow.nodes.length} conditions
          {problems > 0 && <span className={base.warn} title={`${problems} problem${problems === 1 ? "" : "s"}: open the editor to see them`}> ⚠ {problems}</span>}
        </span>
        <button disabled={previewing} onClick={() => setOpen(true)}>Edit dialogue…</button>
      </Row>
      {open && !previewing && (
        <Suspense fallback={null}>
          <DialogueFlowModal store={store} objectId={objectId} value={value} onChange={onChange} onClose={() => setOpen(false)} />
        </Suspense>
      )}
    </>
  );
}
