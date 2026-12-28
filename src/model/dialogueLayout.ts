/**
 * Where the dialogue flow chart's blocks go: a free spot for a new block, places for choices blocks that have none yet
 * (older charts), and Arrange, which lays the conversation out as a tree from left to right. Pure.
 */
import type { DialogueFlow, DialogueLine } from "./dialogue";
import type { DialogueBranch } from "./dialogueBranch";

/** Column pitch, and the drawn block sizes (estimates; blocks are at most 280 wide in dialogue.module.css). */
export const COL = 340;
export const BLOCK_W = 280;
export const GAP = 16;
export const LINE_H = 60;
export const COND_H = 32;
export const BRANCH_H = 76;
export const choicesHeight = (n: number): number => 28 + 24 * n;
export const startHeight = (openings: number): number => 28 + 24 * (openings + 1); // + the "new opening" row, and one for a branch

interface Box { x: number; y: number; w: number; h: number }

/** Every drawn block: Start, the lines, the placed choices blocks, the branches and the condition nodes. */
function boxesOf(flow: DialogueFlow): Box[] {
  const out: Box[] = [{ ...flow.start, w: BLOCK_W, h: startHeight(flow.lines.filter((l) => l.opening).length + (flow.startBranch === undefined ? 0 : 1)) }];
  for (const l of flow.lines) {
    out.push({ x: l.x, y: l.y, w: BLOCK_W, h: LINE_H });
    if (l.choices.length > 0 && l.choicesAt) out.push({ ...l.choicesAt, w: BLOCK_W, h: choicesHeight(l.choices.length) });
  }
  for (const b of flow.branches ?? []) out.push({ x: b.x, y: b.y, w: BLOCK_W, h: BRANCH_H });
  for (const n of flow.nodes) out.push({ x: n.x, y: n.y, w: BLOCK_W, h: COND_H });
  return out;
}

/** The first free place for a block `h` high at `at` or straight below it, at least GAP from every other block. */
export function freeSpot(flow: DialogueFlow, at: { x: number; y: number }, h: number): { x: number; y: number } {
  const boxes = boxesOf(flow);
  const x = Math.round(at.x);
  let y = Math.round(at.y);
  // Always ends: y only grows, and a box that was passed never clashes again.
  for (;;) {
    const hit = boxes.find((b) => x < b.x + b.w + GAP && b.x < x + BLOCK_W + GAP && y < b.y + b.h + GAP && b.y < y + h + GAP);
    if (!hit) return { x, y };
    y = hit.y + hit.h + GAP;
  }
}

/** Place each choices block that has no position yet, to the right of its line. The same reference when there is none. */
export function placeChoices(flow: DialogueFlow): DialogueFlow {
  let current = flow;
  for (const line of flow.lines) {
    if (line.choices.length === 0 || line.choicesAt || line.choicesOf !== undefined) continue;
    const choicesAt = freeSpot(current, { x: line.x + COL, y: line.y }, choicesHeight(line.choices.length));
    current = { ...current, lines: current.lines.map((l) => (l.id === line.id ? { ...l, choicesAt } : l)) };
  }
  return current;
}

/** Each condition node's column, counted leftwards from the lines: 1 when wired into a line, else one past the deepest gate it feeds. */
function conditionLevels(flow: DialogueFlow): Map<string, number> {
  const wired = new Set(flow.lines.map((l) => l.when));
  const feeds = new Map<string, string[]>();
  for (const n of flow.nodes) {
    if (n.kind === "compare") continue;
    for (const i of n.inputs) {
      const gates = feeds.get(i);
      if (gates) gates.push(n.id);
      else feeds.set(i, [n.id]);
    }
  }
  const levels = new Map<string, number>();
  const visiting = new Set<string>();
  const level = (id: string): number => {
    const known = levels.get(id);
    if (known !== undefined) return known;
    // A loop in hand-made data counts as 1 instead of recursing.
    if (visiting.has(id)) return 1;
    visiting.add(id);
    const gates = wired.has(id) ? [] : feeds.get(id) ?? [];
    const own = gates.reduce((deepest, g) => Math.max(deepest, level(g) + 1), 1);
    visiting.delete(id);
    levels.set(id, own);
    return own;
  };
  for (const n of flow.nodes) level(n.id);
  return levels;
}

/** The whole conversation as a tree, left to right: conditions, then each opening with what it and its choices lead to. */
export function arrange(flow: DialogueFlow): DialogueFlow {
  const levels = conditionLevels(flow);
  const firstX = COL * (Math.max(0, ...levels.values()) + 1);

  const columnY = new Map<number, number>();
  const nodes = flow.nodes.map((n) => {
    const level = levels.get(n.id) ?? 1;
    const y = columnY.get(level) ?? 0;
    columnY.set(level, y + COND_H + GAP);
    return { ...n, x: firstX - COL * level, y };
  });

  const byId = new Map(flow.lines.map((l) => [l.id, l] as const));
  const openings = flow.lines.filter((l) => l.opening);
  const branches = new Map((flow.branches ?? []).map((b) => [b.id, b] as const));
  const placedBranches = new Map<string, DialogueBranch>();
  const seen = new Set(openings.map((l) => l.id));
  const placed = new Map<string, DialogueLine>();
  /** Put what a wire leads to, a line or a branch, unless it is placed already; returns the first free y below it. */
  const follow = (id: string | null | undefined, depth: number, top: number): number => {
    const line = id ? byId.get(id) : undefined;
    const branch = id ? branches.get(id) : undefined;
    if (!id || seen.has(id) || (!line && !branch)) return top;
    seen.add(id);
    if (line) return put(line, depth, top);
    placedBranches.set(id, { ...branch!, x: firstX + depth * 2 * COL, y: top });
    const below = follow(branch!.no, depth + 0.5, follow(branch!.yes, depth + 0.5, top));
    return Math.max(top + BRANCH_H + 2 * GAP, below);
  };
  /** Put `line` and everything new it leads to; returns the first free y below them. */
  const put = (line: DialogueLine, depth: number, top: number): number => {
    const x = firstX + depth * 2 * COL;
    const n = line.choicesOf === undefined ? line.choices.length : 0; // a shared choices block is drawn beside its own line
    placed.set(line.id, { ...line, x, y: top, choicesAt: n > 0 ? { x: x + COL, y: top } : null });
    let childTop = follow(line.next, depth + 0.5, top); // where its choices block would be
    for (const c of line.choices) childTop = follow(c.goto, depth + 1, childTop);
    const ownHeight = Math.max(LINE_H, n > 0 ? choicesHeight(n) : 0);
    return Math.max(top + ownHeight + 2 * GAP, childTop);
  };
  let top = follow(flow.startBranch, 0, 0);
  for (const l of openings) top = put(l, 0, top);
  for (const l of flow.lines) {
    if (seen.has(l.id)) continue;
    seen.add(l.id);
    top = put(l, 0, top);
  }
  for (const b of branches.values()) top = follow(b.id, 0, top);
  return {
    ...flow, start: { x: 0, y: 0 }, nodes,
    ...(flow.branches ? { branches: flow.branches.map((b) => placedBranches.get(b.id) ?? b) } : {}),
    lines: flow.lines.map((l) => placed.get(l.id) ?? l),
  };
}
