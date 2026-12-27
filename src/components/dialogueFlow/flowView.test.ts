import { arrange, placeChoices } from "../../model/dialogueLayout";
import { describe, expect, it } from "vitest";
import { emptyDialogueFlow, type DialogueFlow, type DialogueLine } from "../../model/dialogue";
import { edgeToDisconnect, lineTitle, parseSource, parseTarget, toEdges, toNodes } from "./flowView";

const line = (id: string, over: Partial<DialogueLine> = {}): DialogueLine => ({ id, when: null, pages: "Hi", once: false, choices: [], x: 0, y: 0, opening: true, choicesAt: null, ...over });
const flow: DialogueFlow = {
  ...emptyDialogueFlow(),
  lines: [
    line("a", { when: "g", choices: [{ label: "Go", token: null, goto: "b" }, { label: "Bye", token: null, goto: null }, { label: "Lost", token: null, goto: "gone" }], choicesAt: { x: 5, y: 6 } }),
    line("b", { pages: "", opening: false }),
    line("c"),
  ],
  nodes: [
    { id: "k", kind: "compare", key: "met", op: "set", value: null, x: 1, y: 2 },
    { id: "g", kind: "not", inputs: ["k"], x: 3, y: 4 },
  ],
};
const pick = <T extends object>(o: T, keys: (keyof T)[]) => Object.fromEntries(keys.map((k) => [k, o[k]]));

describe("toEdges", () => {
  it("draws start pins for openings, the wire to a choices block, choice wires (none for ends and missing), condition and gate input wires", () => {
    const keys = ["id", "source", "sourceHandle", "target", "targetHandle"] as const;
    const edges = toEdges(flow);
    expect(edges.map((e) => pick(e, [...keys]))).toEqual([
      { id: "s:a", source: "start", sourceHandle: "p:a", target: "line:a", targetHandle: "enter" },
      { id: "s:c", source: "start", sourceHandle: "p:c", target: "line:c", targetHandle: "enter" },
      { id: "n:a", source: "line:a", sourceHandle: "next", target: "choices:a", targetHandle: "in" },
      { id: "c:a:0", source: "choices:a", sourceHandle: "c:0", target: "line:b", targetHandle: "enter" },
      { id: "w:a", source: "cond:g", sourceHandle: "out", target: "line:a", targetHandle: "when" },
      { id: "i:g:k", source: "cond:k", sourceHandle: "out", target: "cond:g", targetHandle: "in" },
    ]);
    expect(edges[0].reconnectable).toBe(false);
    expect(edges[0].deletable).toBeUndefined();
    expect(edges[2]).toMatchObject({ deletable: false, selectable: false, reconnectable: false });
  });
  it("every wire is routed and has an arrowhead", () => {
    const edges = toEdges(flow);
    expect(edges.length).toBeGreaterThan(0);
    for (const e of edges) expect(e).toMatchObject({ type: "routed", markerEnd: { type: "arrowclosed" } });
  });
});

describe("toNodes", () => {
  it("one node per item, with priority, titles, selection and problem flags", () => {
    const nodes = toNodes({ flow, selected: "cond:k", problemsById: new Set(["line:b", "choices:a", "start"]) });
    expect(nodes.map((n) => [n.id, n.type])).toEqual([["start", "start"], ["line:a", "line"], ["choices:a", "choices"], ["line:b", "line"], ["line:c", "line"], ["cond:k", "compare"], ["cond:g", "gate"]]);
    expect(nodes[0]).toMatchObject({ deletable: false, data: { lines: [{ id: "a", title: "Hi" }, { id: "c", title: "Hi" }], problem: true } });
    expect(nodes[1].data).toMatchObject({ priority: 1, problem: false });
    expect(nodes[2]).toMatchObject({ position: { x: 5, y: 6 }, data: { problem: true, rows: [{ label: "Go", end: null }, { label: "Bye", end: "ends" }, { label: "Lost", end: "missing" }] } });
    expect(nodes[3].data).toMatchObject({ priority: null, title: "(no text)", problem: true });
    expect(nodes[4].data.priority).toBe(2);
    expect(nodes[5]).toMatchObject({ selected: true, position: { x: 1, y: 2 }, data: { label: "met is set" } });
    expect(nodes[6].selected).toBe(false);
  });
  it("cuts long titles to 40 characters", () => {
    expect(lineTitle(line("x", { pages: "y".repeat(50) }))).toBe(`${"y".repeat(40)}…`);
  });
});

describe("a choice's action", () => {
  it("is on its row", () => {
    const l = line("a", { choices: [{ label: "Shop", token: null, goto: null, action: "buy" }], choicesAt: { x: 1, y: 1 } });
    const node = toNodes({ flow: { ...emptyDialogueFlow(), lines: [l] }, selected: null, problemsById: new Set() }).find((n) => n.id === "choices:a");
    expect(node?.data.rows).toEqual([{ label: "Shop", action: "buy", end: "ends" }]);
  });
});

describe("parseSource and parseTarget", () => {
  it("invert the handle ids", () => {
    expect(parseSource("start", "new")).toEqual({ kind: "start" });
    expect(parseSource("line:a", "next")).toEqual({ kind: "next", lineId: "a" });
    expect(parseSource("choices:a", "c:2")).toEqual({ kind: "choice", lineId: "a", index: 2 });
    expect(parseSource("cond:g", "out")).toEqual({ kind: "cond", nodeId: "g" });
    expect(parseTarget("line:a", "enter")).toEqual({ kind: "line", lineId: "a", pin: "enter" });
    expect(parseTarget("line:a", "when")).toEqual({ kind: "line", lineId: "a", pin: "when" });
    expect(parseTarget("choices:a", "in")).toEqual({ kind: "choices", lineId: "a" });
    expect(parseTarget("cond:g", "in")).toEqual({ kind: "gate", nodeId: "g" });
  });
  it("junk gives null", () => {
    for (const [n, h] of [["start", "p:a"], ["line:a", "c:0"], ["line:a", "enter"], ["choices:a", "c:x"], ["choices:a", "in"], ["choices:a", null], ["choices:", "c:0"], ["line:", "next"], ["cond:g", "in"], ["x", "out"]] as const) expect(parseSource(n, h)).toBeNull();
    for (const [n, h] of [["end", "in"], ["line:a", "next"], ["choices:a", "c:0"], ["cond:g", "out"], ["start", "p:a"], ["cond:", "in"]] as const) expect(parseTarget(n, h)).toBeNull();
  });
});

describe("edgeToDisconnect", () => {
  it("c: ends the talk, w: unwires the condition, i: drops a gate input, s: takes the line off Start, n: is refused", () => {
    expect(edgeToDisconnect(flow, "c:a:0")!.lines[0].choices[0].goto).toBeNull();
    expect(edgeToDisconnect(flow, "w:a")!.lines[0].when).toBeNull();
    const g = edgeToDisconnect(flow, "i:g:k")!.nodes[1];
    expect(g.kind !== "compare" && g.inputs).toEqual([]);
    expect(edgeToDisconnect(flow, "s:a")!.lines[0].opening).toBe(false);
    expect(edgeToDisconnect(flow, "n:a")).toBeNull();
    expect(edgeToDisconnect(flow, "junk")).toBeNull();
    expect(edgeToDisconnect(flow, "c:a:x")).toBeNull();
  });
  it("every drawn edge id round-trips through edgeToDisconnect (except the wire to a choices block)", () => {
    for (const e of toEdges(flow)) {
      expect(parseTarget(e.target, e.targetHandle!)).not.toBeNull();
      if (e.source !== "start") expect(parseSource(e.source, e.sourceHandle!)).not.toBeNull();
    }
    for (const e of toEdges(flow)) expect(edgeToDisconnect(flow, e.id) === null).toBe(e.id.startsWith("n:"));
  });
});

describe("a line that leads straight to another", () => {
  const chained: DialogueFlow = { ...emptyDialogueFlow(), lines: [line("a", { next: "b" }), line("b", { opening: false }), line("c", { next: "gone" })] };
  it("draws a wire from its output (none to a missing line), and cutting it ends the talk there", () => {
    const wires = toEdges(chained).filter((e) => e.id.startsWith("f:"));
    expect(wires).toHaveLength(1);
    expect(wires[0]).toMatchObject({ id: "f:a", source: "line:a", sourceHandle: "next", target: "line:b", targetHandle: "enter" });
    expect(wires[0].deletable).toBeUndefined();
    expect(edgeToDisconnect(chained, "f:a")!.lines[0]).not.toHaveProperty("next");
  });
});

describe("a shared choices block", () => {
  const c = [{ label: "Go", token: null, goto: "b" }];
  const f: DialogueFlow = { ...emptyDialogueFlow(), lines: [line("a", { choices: c, choicesAt: { x: 5, y: 6 } }), line("b", { choices: c, choicesOf: "a" })] };

  it("is one node with a wire from each line, each of which can be deleted", () => {
    expect(toNodes({ flow: f, selected: null, problemsById: new Set() }).filter((n) => n.type === "choices").map((n) => n.id)).toEqual(["choices:a"]);
    const edges = toEdges(f);
    expect(edges.filter((e) => e.id.startsWith("n:"))).toMatchObject([
      { id: "n:a", target: "choices:a", deletable: true, selectable: true }, { id: "n:b", source: "line:b", target: "choices:a", deletable: true, selectable: true },
    ]);
    expect(edges.filter((e) => e.id.startsWith("c:")).map((e) => e.id)).toEqual(["c:a:0"]);
    const cut = edgeToDisconnect(f, "n:b")!;
    expect(cut.lines[1].choices).toEqual([]);
    expect(edgeToDisconnect(cut, "n:a")).toBeNull();
  });

  it("is placed and arranged once, beside the line it belongs to", () => {
    expect(placeChoices(f)).toBe(f);
    expect(arrange(f).lines.map((l) => l.choicesAt === null)).toEqual([false, true]);
  });
});
