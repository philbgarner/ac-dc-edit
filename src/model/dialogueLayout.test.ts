import { describe, expect, it } from "vitest";
import { emptyDialogueFlow, normaliseDialogue, type DialogueFlow, type DialogueLine } from "./dialogue";
import { arrange, BLOCK_W, choicesHeight, COL, COND_H, freeSpot, GAP, LINE_H, placeChoices, startHeight } from "./dialogueLayout";

const line = (id: string, goto: (string | null)[] = [], over: Partial<DialogueLine> = {}): DialogueLine =>
  ({ id, when: null, pages: "Hi", once: false, choices: goto.map((g) => ({ label: "x", token: null, goto: g })), x: 0, y: 0, opening: true, choicesAt: null, ...over });
const flowOf = (lines: DialogueLine[], over: Partial<DialogueFlow> = {}): DialogueFlow => ({ ...emptyDialogueFlow(), start: { x: -2000, y: 0 }, lines, ...over });
const reply = { opening: false };

/** The ids of every pair of blocks that overlap. */
function overlaps(flow: DialogueFlow): string[] {
  const boxes = [{ id: "start", ...flow.start, h: startHeight(flow.lines.filter((l) => l.opening).length) }];
  for (const l of flow.lines) {
    boxes.push({ id: l.id, x: l.x, y: l.y, h: LINE_H });
    if (l.choices.length > 0) boxes.push({ id: `choices:${l.id}`, ...l.choicesAt!, h: choicesHeight(l.choices.length) });
  }
  for (const n of flow.nodes) boxes.push({ id: n.id, x: n.x, y: n.y, h: COND_H });
  return boxes.flatMap((a, i) => boxes.slice(i + 1)
    .filter((b) => a.x < b.x + BLOCK_W && b.x < a.x + BLOCK_W && a.y < b.y + b.h && b.y < a.y + a.h)
    .map((b) => `${a.id}/${b.id}`));
}

describe("freeSpot", () => {
  it("a free place comes back unchanged (rounded)", () => {
    expect(freeSpot(flowOf([line("a")]), { x: 400.4, y: 3 }, 50)).toEqual({ x: 400, y: 3 });
    expect(freeSpot(flowOf([line("a")]), { x: 0, y: LINE_H + GAP }, 50)).toEqual({ x: 0, y: LINE_H + GAP });
  });
  it("steps below one block, and below two", () => {
    expect(freeSpot(flowOf([line("a")]), { x: 10, y: 5 }, 50)).toEqual({ x: 10, y: LINE_H + GAP });
    const two = flowOf([line("b", [], { y: 90 }), line("a")]);
    expect(freeSpot(two, { x: 10, y: 5 }, 50)).toEqual({ x: 10, y: 90 + LINE_H + GAP });
  });
});

describe("placeChoices", () => {
  it("an old chart of 32 lines with 4 choices each: nothing overlaps", () => {
    const old = normaliseDialogue(Array.from({ length: 32 }, (_, i) => ({ id: `l${i}`, pages: "x", choices: Array.from({ length: 4 }, (_, j) => ({ label: `c${j}` })) })));
    const copy = structuredClone(old);
    const out = placeChoices(old);
    expect(out.lines.every((l) => l.choicesAt !== null)).toBe(true);
    expect(overlaps({ ...out, start: { x: -2000, y: 0 } })).toEqual([]);
    expect(old).toEqual(copy);
    expect(placeChoices(out)).toBe(out);
  });
  it("lines close together: later blocks move down, placed ones stay", () => {
    const f = flowOf([line("a", [null, null]), line("b", [null], { y: 70 }), line("c", [null], { y: 140, choicesAt: { x: COL, y: 0 } })]);
    const out = placeChoices(f);
    expect(out.lines[2].choicesAt).toEqual({ x: COL, y: 0 });
    expect(overlaps(out)).toEqual([]);
  });
  it("the same reference when there is nothing to place", () => {
    const f = flowOf([line("a")]);
    expect(placeChoices(f)).toBe(f);
  });
});

describe("arrange", () => {
  const cases: Record<string, DialogueFlow> = {
    tree: flowOf([line("a", ["b", "c", null]), line("b", ["d", "e"], reply), line("c", ["f"], reply), line("d", [], reply), line("e", [null, null, null, null], reply), line("f", [], reply), line("g", ["h"]), line("h", [], reply)]),
    loop: flowOf([line("a", ["b"]), line("b", ["a", "b"], reply)]),
    merging: flowOf([line("a", ["b", "c"]), line("b", ["d"], reply), line("c", ["d"], reply), line("d", [], reply)]),
    unreachable: flowOf([line("a", ["gone"]), line("b", ["c"], reply), line("c", ["b"], reply)]),
    "condition loop": flowOf([line("a", [], { when: "g" }), line("b")], { nodes: [
      { id: "k", kind: "compare", key: "x", op: "set", value: null, x: 0, y: 0 },
      { id: "g", kind: "and", inputs: ["k", "h"], x: 0, y: 0 },
      { id: "h", kind: "or", inputs: ["i"], x: 0, y: 0 },
      { id: "i", kind: "or", inputs: ["h"], x: 0, y: 0 },
    ] }),
    empty: flowOf([]),
  };
  for (const [name, flow] of Object.entries(cases)) {
    it(`${name}: no overlaps, the same result twice, the input untouched`, () => {
      const copy = structuredClone(flow);
      const out = arrange(flow);
      expect(overlaps(out)).toEqual([]);
      expect(arrange(out)).toEqual(out);
      expect(out.end).toEqual(flow.end);
      expect(flow).toEqual(copy);
    });
  }
  it("children are to the right of their choices block; conditions sit left of the lines, inputs left of their gate", () => {
    const out = arrange(cases.tree);
    const at = (id: string) => out.lines.find((l) => l.id === id)!;
    for (const [parent, child] of [["a", "b"], ["a", "c"], ["b", "d"], ["b", "e"], ["c", "f"], ["g", "h"]]) expect(at(child).x).toBeGreaterThan(at(parent).choicesAt!.x);
    const cond = arrange(cases["condition loop"]);
    const x = (id: string) => cond.nodes.find((n) => n.id === id)!.x;
    expect(x("g")).toBeLessThan(cond.lines[0].x);
    expect(x("k")).toBeLessThan(x("g"));
    expect(x("k")).toBeGreaterThan(cond.start.x);
  });
  it("a long ladder of gates that share inputs finishes", () => {
    const nodes = Array.from({ length: 60 }, (_, i) => ({ id: `g${i}`, kind: "and" as const, inputs: [`g${i + 1}`, `g${i + 2}`], x: 0, y: 0 }));
    expect(arrange(flowOf([line("a", [], { when: "g0" })], { nodes })).nodes[59].x).toBe(COL);
  });
});

describe("arrange: a line that leads straight to another", () => {
  it("puts it in the next column, and nothing overlaps", () => {
    const f = flowOf([line("a", [], { next: "b" }), line("b", ["c", null], reply), line("c", [], { ...reply, next: "a" }), line("d")]);
    const out = arrange(f);
    const [a, b, c] = out.lines;
    expect([b.x - a.x, b.y]).toEqual([COL, a.y]);
    expect(c.x - b.x).toBe(2 * COL);
    expect(overlaps(out)).toEqual([]);
  });
});
