/**
 * What dropping a wire on the dialogue chart does: connect to the block under the pointer, create the next block on
 * empty chart, or refuse with a message. Pure; DialogueFlowModal finds the target and commits the result.
 */
import { MAX_DIALOGUE_LINES, type DialogueFlow } from "../../model/dialogue";
import { addChoice, addLine, addLineFromChoice, choicesOwner, connect, type FlowSource } from "../../model/dialogueEdit";

/** Where the wire was dropped; x, y: chart position. A block is named by its item id (flowView.ts). */
export type DropTarget = { at: "empty"; x: number; y: number } | { at: "block"; id: string } | { at: "outside" };
export type DropResult = { kind: "edit"; flow: DialogueFlow; select: string | null } | { kind: "refuse"; message: string } | { kind: "none" };

export const MIN_DRAG_PX = 24;
/** How far below a new block's top its input pin sits, so the pin lands on the pointer. */
const LINE_PIN_Y = 34;
const CHOICES_PIN_Y = 12;

const NONE: DropResult = { kind: "none" };
const refuse = (message: string): DropResult => ({ kind: "refuse", message });
const edit = (flow: DialogueFlow | null, select: (f: DialogueFlow) => string | null = () => null): DropResult =>
  (flow ? { kind: "edit", flow, select: select(flow) } : NONE);
const lastLine = (f: DialogueFlow) => `line:${f.lines[f.lines.length - 1].id}`;
const CAP = `A conversation holds at most ${MAX_DIALOGUE_LINES} dialogue blocks.`;

/** What dropping a wire does. `dragged` = screen pixels from the pin, so a slip next to it creates nothing. */
export function dropWire(flow: DialogueFlow, from: FlowSource, target: DropTarget, dragged: number): DropResult {
  if (target.at === "outside") return NONE;
  const lineId = target.at === "block" && target.id.startsWith("line:") ? target.id.slice(5) : null;

  if (from.kind === "cond") {
    const line = lineId === null ? undefined : flow.lines.find((l) => l.id === lineId);
    return line && !line.opening ? refuse("Only blocks on Start check a condition.") : NONE;
  }
  if (target.at === "empty" && dragged < MIN_DRAG_PX) return NONE;
  const full = flow.lines.length >= MAX_DIALOGUE_LINES;

  if (from.kind === "choice") {
    if (target.at === "empty") {
      if (full) return refuse(CAP);
      return edit(addLineFromChoice(flow, from.lineId, from.index, { x: target.x, y: target.y - LINE_PIN_Y }), lastLine);
    }
    if (lineId !== null) return edit(connect(flow, from, { kind: "line", lineId, pin: "enter" }));
    if (target.id === `choices:${from.lineId}`) return NONE;
    return refuse("Drop a choice on a dialogue block, or on empty space for a new one.");
  }

  if (from.kind === "next") {
    const line = flow.lines.find((l) => l.id === from.lineId);
    if (!line) return NONE;
    if (target.at === "block") {
      if (lineId === from.lineId || target.id === `choices:${choicesOwner(line)}`) return NONE;
      if (target.id.startsWith("choices:")) {
        const shared = connect(flow, from, { kind: "choices", lineId: target.id.slice("choices:".length) });
        return shared ? edit(shared) : refuse("This block has its own choices block. Delete that first to share another.");
      }
      if (lineId === null) return refuse("Drop on a dialogue block or a choices block to lead to it, or on empty space for new choices.");
      const next = connect(flow, from, { kind: "line", lineId, pin: "enter" });
      if (!next && line.choices.length > 0) return refuse("This block has choices, and they lead on from it. Drag from a choice, or delete the choices block first.");
      return edit(next);
    }
    if (line.choices.length > 0) return refuse("This block already has its choices block.");
    return edit(addChoice(flow, from.lineId, { x: target.x, y: target.y - CHOICES_PIN_Y }), () => `choices:${from.lineId}`);
  }

  if (target.at === "empty") {
    if (full) return refuse(CAP);
    return edit(addLine(flow, { x: target.x, y: target.y - LINE_PIN_Y }), lastLine);
  }
  if (target.id === "start") return NONE;
  if (lineId === null) return refuse("Drop on a dialogue block, or on empty space for a new opening line.");
  const next = connect(flow, from, { kind: "line", lineId, pin: "enter" });
  return next ? edit(next) : refuse("That block is already on Start.");
}
