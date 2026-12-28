import { describe, expect, it } from "vitest";
import { emptyDialogueFlow, MAX_DIALOGUE_LINES, type DialogueFlow, type DialogueLine } from "../../model/dialogue";
import type { FlowSource } from "../../model/dialogueEdit";
import { dropWire, MIN_DRAG_PX, type DropTarget } from "./flowDrop";

const line = (id: string, over: Partial<DialogueLine> = {}): DialogueLine =>
  ({ id, when: null, pages: "Hi", once: false, choices: [], x: 0, y: 0, opening: true, choicesAt: null, ...over });
const choice = (goto: string | null = null) => ({ label: "x", token: null, goto });
const flow: DialogueFlow = {
  ...emptyDialogueFlow(),
  lines: [line("a", { choices: [choice("b"), choice()], choicesAt: { x: 1, y: 1 } }), line("b", { opening: false, choices: [choice()], choicesAt: { x: 2, y: 2 } }), line("c")],
  nodes: [{ id: "k", kind: "compare", key: "met", op: "set", value: null, x: 0, y: 0 }],
};
const full: DialogueFlow = { ...flow, lines: [...flow.lines, ...Array.from({ length: MAX_DIALOGUE_LINES - 3 }, (_, i) => line(`x${i}`))] };

const pick: FlowSource = { kind: "choice", lineId: "a", index: 1 };
const next = (lineId: string): FlowSource => ({ kind: "next", lineId });
const start: FlowSource = { kind: "start" };
const cond: FlowSource = { kind: "cond", nodeId: "k" };
const empty: DropTarget = { at: "empty", x: 100, y: 200 };
const on = (id: string): DropTarget => ({ at: "block", id });
const drop = (from: FlowSource, target: DropTarget, dragged = 100, f = flow) => dropWire(f, from, target, dragged);
const none = { kind: "none" };
const refused = (message: string) => ({ kind: "refuse", message });
const CAP = refused("A conversation holds at most 64 dialogue blocks.");
const edited = (r: ReturnType<typeof dropWire>) => {
  if (r.kind !== "edit") throw new Error(`expected an edit, got ${r.kind}`);
  return r;
};

describe("dropWire: any wire", () => {
  it("outside the chart does nothing", () => {
    for (const from of [pick, next("c"), start, cond]) expect(drop(from, { at: "outside" })).toEqual(none);
  });
  it("on empty chart next to its pin does nothing", () => {
    for (const from of [pick, next("c"), start]) {
      expect(drop(from, empty, MIN_DRAG_PX - 1)).toEqual(none);
      expect(drop(from, empty, MIN_DRAG_PX).kind).toBe("edit");
    }
  });
});

describe("dropWire: a condition", () => {
  it("is refused on a line that isn't on Start; anything else does nothing", () => {
    expect(drop(cond, on("line:b"))).toEqual(refused("Only blocks on Start check a condition."));
    for (const t of [empty, on("line:a"), on("line:zz"), on("choices:b"), on("start"), on("cond:k")]) expect(drop(cond, t)).toEqual(none);
  });
});

describe("dropWire: a choice", () => {
  it("on empty chart creates the next line, connected, with its pin on the pointer", () => {
    const r = edited(drop(pick, empty));
    expect(r.select).toBe("line:l1");
    expect(r.flow.lines[3]).toMatchObject({ id: "l1", opening: false, x: 100, y: 166 });
    expect(r.flow.lines[0].choices[1].goto).toBe("l1");
  });
  it("on empty chart: refused at the cap, nothing for a missing choice", () => {
    expect(drop(pick, empty, 100, full)).toEqual(CAP);
    expect(drop({ kind: "choice", lineId: "a", index: 9 }, empty)).toEqual(none);
  });
  it("on a line connects to it, its own line too; a missing line does nothing", () => {
    for (const id of ["c", "a"]) {
      const r = edited(drop(pick, on(`line:${id}`)));
      expect(r.select).toBeNull();
      expect(r.flow.lines[0].choices[1].goto).toBe(id);
    }
    expect(drop(pick, on("line:zz"))).toEqual(none);
  });
  it("on its own choices block does nothing; on any other block it is refused", () => {
    expect(drop(pick, on("choices:a"))).toEqual(none);
    for (const id of ["start", "cond:k", "choices:b"]) expect(drop(pick, on(id))).toEqual(refused("Drop a choice on a dialogue block or a branch, or on empty space for a new one."));
  });
});

describe("dropWire: a line's output", () => {
  it("on empty chart creates its choices block", () => {
    const r = edited(drop(next("c"), empty));
    expect(r.select).toBe("choices:c");
    expect(r.flow.lines[2]).toMatchObject({ choices: [{ goto: null }], choicesAt: { x: 100, y: 188 } });
  });
  it("on empty chart: refused when it has choices, nothing when the line is missing", () => {
    expect(drop(next("a"), empty)).toEqual(refused("This block already has its choices block."));
    expect(drop(next("zz"), empty)).toEqual(none);
  });
  it("on another line goes straight on to it; refused when it has choices", () => {
    const r = edited(drop(next("c"), on("line:b")));
    expect(r.select).toBeNull();
    expect(r.flow.lines[2].next).toBe("b");
    expect(drop(next("c"), on("line:zz"))).toEqual(none);
    expect(drop(next("a"), on("line:b"))).toEqual(refused("This block has choices, and they lead on from it. Drag from a choice, or delete the choices block first."));
  });
  it("on empty chart the new choice takes over where the line led", () => {
    const f = edited(drop(next("c"), on("line:b"))).flow;
    const c = edited(drop(next("c"), empty, 100, f)).flow.lines[2];
    expect(c.choices).toEqual([{ label: "…", token: null, goto: "b" }]);
    expect(c).not.toHaveProperty("next");
  });
  it("on its own blocks does nothing; on a block that isn't a line it is refused", () => {
    for (const id of ["line:a", "choices:a"]) expect(drop(next("a"), on(id))).toEqual(none);
    for (const id of ["start", "cond:k"])
      expect(drop(next("a"), on(id))).toEqual(refused("Drop on a dialogue block, a branch or a choices block to lead to it, or on empty space for new choices."));
  });
  it("on another line's choices block shares it; refused when it has one to itself", () => {
    const f = edited(drop(next("c"), on("choices:a"))).flow;
    expect(f.lines[2]).toMatchObject({ choicesOf: "a", choices: f.lines[0].choices });
    expect(drop(next("c"), on("choices:a"), 100, f)).toEqual(none); // already on it
    expect(edited(drop(next("c"), on("choices:b"), 100, f)).flow.lines[2].choicesOf).toBe("b"); // re-pointed
    expect(edited(drop(next("c"), on("line:b"), 100, f)).flow.lines[2]).toMatchObject({ next: "b", choices: [] });
    expect(drop(next("a"), on("choices:b"))).toEqual(refused("This block has its own choices block. Delete that first to share another."));
  });
});

describe("dropWire: Start's new opening", () => {
  it("on empty chart adds an opening line; refused at the cap", () => {
    const r = edited(drop(start, empty));
    expect(r.select).toBe("line:l1");
    expect(r.flow.lines[3]).toMatchObject({ id: "l1", opening: true, x: 100, y: 166 });
    expect(drop(start, empty, 100, full)).toEqual(CAP);
  });
  it("on a line puts it on Start, or says it already is", () => {
    const r = edited(drop(start, on("line:b")));
    expect(r.select).toBeNull();
    expect(r.flow.lines.map((l) => [l.id, l.opening])).toEqual([["a", true], ["c", true], ["b", true]]);
    expect(drop(start, on("line:a"))).toEqual(refused("That block is already on Start."));
  });
  it("on Start does nothing; on any other block it is refused", () => {
    expect(drop(start, on("start"))).toEqual(none);
    for (const id of ["choices:a", "cond:k"]) expect(drop(start, on(id))).toEqual(refused("Drop on a dialogue block or a branch, or on empty space for a new opening line."));
  });
});
