import { describe, expect, it } from "vitest";
import { emptyDialogueFlow, type DialogueFlow, type DialogueLine } from "../../model/dialogue";
import { edgeToDisconnect, lineTitle, parseSource, parseTarget, toEdges, toNodes } from "./flowView";

const line = (id: string, over: Partial<DialogueLine> = {}): DialogueLine => ({ id, when: null, pages: "Hi", once: false, choices: [], x: 0, y: 0, ...over });
const flow: DialogueFlow = {
  ...emptyDialogueFlow(),
  lines: [
    line("a", { when: "g", choices: [{ label: "Go", token: null, goto: "b" }, { label: "Bye", token: null, goto: null }, { label: "Lost", token: null, goto: "gone" }] }),
    line("b", { pages: "" }),
  ],
  nodes: [
    { id: "k", kind: "compare", key: "met", op: "set", value: null, x: 1, y: 2 },
    { id: "g", kind: "not", inputs: ["k"], x: 3, y: 4 },
  ],
};
const pick = <T extends object>(o: T, keys: (keyof T)[]) => Object.fromEntries(keys.map((k) => [k, o[k]]));

describe("toEdges", () => {
  it("draws start pins, choice wires (unwired and missing ones into End), condition and gate input wires", () => {
    const keys = ["id", "source", "sourceHandle", "target", "targetHandle"] as const;
    const edges = toEdges(flow);
    expect(edges.map((e) => pick(e, [...keys]))).toEqual([
      { id: "s:a", source: "start", sourceHandle: "p:a", target: "line:a", targetHandle: "enter" },
      { id: "s:b", source: "start", sourceHandle: "p:b", target: "line:b", targetHandle: "enter" },
      { id: "c:a:0", source: "line:a", sourceHandle: "c:0", target: "line:b", targetHandle: "enter" },
      { id: "c:a:1", source: "line:a", sourceHandle: "c:1", target: "end", targetHandle: "in" },
      { id: "c:a:2", source: "line:a", sourceHandle: "c:2", target: "end", targetHandle: "in" },
      { id: "w:a", source: "cond:g", sourceHandle: "out", target: "line:a", targetHandle: "when" },
      { id: "i:g:k", source: "cond:k", sourceHandle: "out", target: "cond:g", targetHandle: "in" },
    ]);
    expect(edges[0]).toMatchObject({ deletable: false, reconnectable: false });
    expect(edges[3].className).toBeUndefined();
    expect(edges[4].className).toBe("missing");
  });
});

describe("toNodes", () => {
  it("one node per item, with priority, titles, selection and problem flags", () => {
    const nodes = toNodes({ flow, selected: "cond:k", problemsById: new Set(["line:b"]) });
    expect(nodes.map((n) => [n.id, n.type])).toEqual([["start", "start"], ["end", "end"], ["line:a", "line"], ["line:b", "line"], ["cond:k", "compare"], ["cond:g", "gate"]]);
    expect(nodes[0]).toMatchObject({ deletable: false, data: { lines: [{ id: "a", title: "Hi" }, { id: "b", title: "(no text)" }] } });
    expect(nodes[1].deletable).toBe(false);
    expect(nodes[3].data).toMatchObject({ priority: 2, title: "(no text)", problem: true });
    expect(nodes[2].data.problem).toBe(false);
    expect(nodes[4]).toMatchObject({ selected: true, position: { x: 1, y: 2 }, data: { label: "met is set" } });
    expect(nodes[5].selected).toBe(false);
  });
  it("cuts long titles to 40 characters", () => {
    expect(lineTitle(line("x", { pages: "y".repeat(50) }))).toBe(`${"y".repeat(40)}…`);
  });
});

describe("parseSource and parseTarget", () => {
  it("invert the handle ids", () => {
    expect(parseSource("line:a", "c:2")).toEqual({ kind: "choice", lineId: "a", index: 2 });
    expect(parseSource("cond:g", "out")).toEqual({ kind: "cond", nodeId: "g" });
    expect(parseTarget("line:a", "enter")).toEqual({ kind: "line", lineId: "a", pin: "enter" });
    expect(parseTarget("line:a", "when")).toEqual({ kind: "line", lineId: "a", pin: "when" });
    expect(parseTarget("end", "in")).toEqual({ kind: "end" });
    expect(parseTarget("cond:g", "in")).toEqual({ kind: "gate", nodeId: "g" });
  });
  it("junk gives null", () => {
    for (const [n, h] of [["start", "p:a"], ["line:a", "c:x"], ["line:a", null], ["line:", "c:0"], ["cond:g", "in"], ["x", "out"]] as const) expect(parseSource(n, h)).toBeNull();
    for (const [n, h] of [["end", null], ["line:a", "c:0"], ["cond:g", "out"], ["start", "p:a"], ["cond:", "in"]] as const) expect(parseTarget(n, h)).toBeNull();
  });
});

describe("edgeToDisconnect", () => {
  it("c: ends the talk, w: unwires the condition, i: drops a gate input, s: is refused", () => {
    expect(edgeToDisconnect(flow, "c:a:0")!.lines[0].choices[0].goto).toBeNull();
    expect(edgeToDisconnect(flow, "w:a")!.lines[0].when).toBeNull();
    const g = edgeToDisconnect(flow, "i:g:k")!.nodes[1];
    expect(g.kind !== "compare" && g.inputs).toEqual([]);
    expect(edgeToDisconnect(flow, "s:a")).toBeNull();
    expect(edgeToDisconnect(flow, "junk")).toBeNull();
    expect(edgeToDisconnect(flow, "c:a:x")).toBeNull();
  });
  it("every drawn edge id round-trips through edgeToDisconnect (except start pins)", () => {
    for (const e of toEdges(flow)) expect(edgeToDisconnect(flow, e.id) === null).toBe(e.id.startsWith("s:"));
  });
});
