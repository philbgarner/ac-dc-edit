/** Branches on the chart: their node, wires and pins, and what dropping a wire on or from them does. */
import { describe, expect, it } from "vitest";
import { emptyDialogueFlow, type DialogueFlow, type DialogueLine } from "../../model/dialogue";
import type { FlowSource } from "../../model/dialogueEdit";
import { dropWire, type DropTarget } from "./flowDrop";
import { edgeToDisconnect, parseSource, parseTarget, toEdges, toNodes } from "./flowView";

const line = (id: string, over: Partial<DialogueLine> = {}): DialogueLine =>
  ({ id, when: null, pages: "Hi", once: false, choices: [], x: 0, y: 0, opening: false, choicesAt: null, ...over });
const flow: DialogueFlow = {
  ...emptyDialogueFlow(),
  lines: [line("a", { opening: true, next: "b1" }), line("b", { choices: [{ label: "x", token: null, goto: "b1" }], choicesAt: { x: 1, y: 1 } }), line("c")],
  branches: [
    { id: "b1", value: "{met}", op: "eq", compare: "true", yes: "c", no: "b2", x: 3, y: 4 },
    { id: "b2", value: "{met}", op: "set", compare: "", yes: "gone", no: null, x: 0, y: 0 },
  ],
  startBranch: "b1",
  nodes: [{ id: "k", kind: "compare", key: "met", op: "set", value: null, x: 0, y: 0 }],
};
const yes: FlowSource = { kind: "branch", branchId: "b2", side: "yes" };
const on = (id: string): DropTarget => ({ at: "block", id });
const drop = (from: FlowSource, target: DropTarget) => dropWire(flow, from, target, 100);

describe("the chart", () => {
  it("draws a branch with its comparison and what each side does", () => {
    const nodes = toNodes({ flow, selected: "branch:b1", problemsById: new Set(["branch:b2"]) });
    expect(nodes.find((n) => n.id === "branch:b1")).toMatchObject({ type: "branch", position: { x: 3, y: 4 }, selected: true, data: { label: "{met} = true", yes: null, no: null, problem: false } });
    expect(nodes.find((n) => n.id === "branch:b2")!.data).toMatchObject({ yes: "missing", no: "ends", problem: true });
    expect(nodes[0].data).toMatchObject({ branch: { id: "b1", title: "{met} = true" } });
  });
  it("draws its wires, and each reads back to the edit that cuts it", () => {
    const edges = toEdges(flow);
    expect(edges.map((e) => [e.id, e.source, e.sourceHandle, e.target, e.targetHandle])).toEqual([
      ["s:b1", "start", "p:b1", "branch:b1", "in"], ["s:a", "start", "p:a", "line:a", "enter"], ["f:a", "line:a", "next", "branch:b1", "in"],
      ["n:b", "line:b", "next", "choices:b", "in"], ["c:b:0", "choices:b", "c:0", "branch:b1", "in"],
      ["y:b1", "branch:b1", "yes", "line:c", "enter"], ["z:b1", "branch:b1", "no", "branch:b2", "in"],
    ]);
    expect(edgeToDisconnect(flow, "y:b1")!.branches![0]).toMatchObject({ yes: null, no: "b2" });
    expect(edgeToDisconnect(flow, "z:b1")!.branches![0]).toMatchObject({ yes: "c", no: null });
    expect(edgeToDisconnect(flow, "s:b1")).not.toHaveProperty("startBranch");
    expect(edgeToDisconnect(flow, "f:a")!.lines[0]).not.toHaveProperty("next");
  });
  it("reads its pins", () => {
    expect(parseSource("branch:b2", "yes")).toEqual(yes);
    expect(parseSource("branch:b2", "in")).toBeNull();
    expect(parseTarget("branch:b2", "in")).toEqual({ kind: "branch", branchId: "b2" });
    expect(parseTarget("branch:b2", "yes")).toBeNull();
  });
});

describe("dropping a wire", () => {
  it("a line's output, a choice, Start and a branch connect to a branch's body", () => {
    const sources: FlowSource[] = [{ kind: "next", lineId: "c" }, { kind: "choice", lineId: "b", index: 0 }, { kind: "start" }, { kind: "branch", branchId: "b1", side: "yes" }];
    for (const from of sources) expect(drop(from, on("branch:b2")).kind).toBe("edit");
    expect(drop({ kind: "next", lineId: "b" }, on("branch:b2")).kind).toBe("refuse"); // it has choices
    expect(drop({ kind: "cond", nodeId: "k" }, on("branch:b2")).kind).toBe("refuse");
    expect(drop({ kind: "start" }, on("branch:b1"))).toEqual({ kind: "refuse", message: "That block is already on Start." });
  });
  it("a side goes to a line, or to a new one on empty chart; nothing else takes it", () => {
    const r = drop(yes, on("line:a"));
    expect(r.kind === "edit" && r.flow.branches![1].yes).toBe("a");
    const made = drop(yes, { at: "empty", x: 100, y: 200 });
    expect(made.kind === "edit" && [made.select, made.flow.branches![1].yes, made.flow.lines[3].y]).toEqual(["line:l1", "l1", 166]);
    for (const id of ["choices:b", "start", "cond:k"]) expect(drop(yes, on(id)).kind).toBe("refuse");
    expect(drop(yes, on("branch:b2"))).toEqual({ kind: "none" });
  });
});
