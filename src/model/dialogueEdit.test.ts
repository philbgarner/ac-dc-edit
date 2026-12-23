import { describe, expect, it } from "vitest";
import { emptyDialogueFlow, MAX_DIALOGUE_LINES, type DialogueFlow, type DialogueLine } from "./dialogue";
import { MAX_CONDITION_NODES, MAX_GATE_INPUTS, type DialogueConditionNode, type DialogueGateNode } from "./dialogueCondition";
import {
  addCondition, addLine, connect, disconnectChoice, disconnectInput, disconnectWhen, moveItems, moveLine, removeLine, removeNode,
  updateCondition, updateLine,
} from "./dialogueEdit";

const line = (id: string, over: Partial<DialogueLine> = {}): DialogueLine => ({ id, when: null, pages: "Hi", once: false, choices: [], x: 0, y: 0, ...over });
const choice = (label: string, goto: string | null = null) => ({ label, token: null, goto });
const cmp = (id: string): DialogueConditionNode => ({ id, kind: "compare", key: "k", op: "set", value: null, x: 0, y: 0 });
const gate = (id: string, inputs: string[] = [], kind: DialogueGateNode["kind"] = "and"): DialogueGateNode => ({ id, kind, inputs, x: 0, y: 0 });

function sample(): DialogueFlow {
  return {
    ...emptyDialogueFlow(),
    lines: [
      line("a", { choices: [choice("To b", "b"), choice("Bye")], when: "g" }),
      line("b", { choices: [choice("Back", "a")] }),
      line("c"),
    ],
    nodes: [cmp("x"), cmp("y"), gate("g", ["x"]), gate("h", ["g"], "or")],
  };
}
const gateOf = (f: DialogueFlow, id: string) => f.nodes.find((n) => n.id === id) as DialogueGateNode;

describe("connect", () => {
  it("choice → line enter sets goto; choice → end sets null", () => {
    const f = sample();
    expect(connect(f, { kind: "choice", lineId: "a", index: 1 }, { kind: "line", lineId: "c", pin: "enter" })!.lines[0].choices[1].goto).toBe("c");
    expect(connect(f, { kind: "choice", lineId: "a", index: 0 }, { kind: "end" })!.lines[0].choices[0].goto).toBeNull();
  });
  it("refuses a missing line or choice", () => {
    const f = sample();
    expect(connect(f, { kind: "choice", lineId: "zz", index: 0 }, { kind: "end" })).toBeNull();
    expect(connect(f, { kind: "choice", lineId: "a", index: 2 }, { kind: "end" })).toBeNull();
    expect(connect(f, { kind: "choice", lineId: "a", index: -1 }, { kind: "end" })).toBeNull();
    expect(connect(f, { kind: "choice", lineId: "a", index: 0 }, { kind: "line", lineId: "zz", pin: "enter" })).toBeNull();
  });
  it("cond → line when replaces the earlier one", () => {
    const f = sample();
    expect(connect(f, { kind: "cond", nodeId: "y" }, { kind: "line", lineId: "a", pin: "when" })!.lines[0].when).toBe("y");
    expect(connect(f, { kind: "cond", nodeId: "zz" }, { kind: "line", lineId: "a", pin: "when" })).toBeNull();
    expect(connect(f, { kind: "cond", nodeId: "y" }, { kind: "line", lineId: "zz", pin: "when" })).toBeNull();
  });
  it("cond → gate appends the input", () => {
    expect(gateOf(connect(sample(), { kind: "cond", nodeId: "y" }, { kind: "gate", nodeId: "g" })!, "g").inputs).toEqual(["x", "y"]);
  });
  it("refuses a non-gate target, itself, a duplicate, a full gate and a loop through two gates", () => {
    const f = sample();
    expect(connect(f, { kind: "cond", nodeId: "y" }, { kind: "gate", nodeId: "x" })).toBeNull();
    expect(connect(f, { kind: "cond", nodeId: "g" }, { kind: "gate", nodeId: "g" })).toBeNull();
    expect(connect(f, { kind: "cond", nodeId: "x" }, { kind: "gate", nodeId: "g" })).toBeNull();
    // h depends on g: wiring h into g would loop.
    expect(connect(f, { kind: "cond", nodeId: "h" }, { kind: "gate", nodeId: "g" })).toBeNull();
    const full: DialogueFlow = { ...f, nodes: [...Array.from({ length: MAX_GATE_INPUTS + 1 }, (_, i) => cmp(`c${i}`)), gate("big", Array.from({ length: MAX_GATE_INPUTS }, (_, i) => `c${i}`))] };
    expect(connect(full, { kind: "cond", nodeId: `c${MAX_GATE_INPUTS}` }, { kind: "gate", nodeId: "big" })).toBeNull();
  });
  it("refuses every other pairing", () => {
    const f = sample();
    expect(connect(f, { kind: "choice", lineId: "a", index: 0 }, { kind: "line", lineId: "b", pin: "when" })).toBeNull();
    expect(connect(f, { kind: "choice", lineId: "a", index: 0 }, { kind: "gate", nodeId: "g" })).toBeNull();
    expect(connect(f, { kind: "cond", nodeId: "x" }, { kind: "line", lineId: "b", pin: "enter" })).toBeNull();
    expect(connect(f, { kind: "cond", nodeId: "x" }, { kind: "end" })).toBeNull();
  });
  it("never mutates the input", () => {
    const f = sample();
    const copy = structuredClone(f);
    connect(f, { kind: "cond", nodeId: "y" }, { kind: "gate", nodeId: "g" });
    connect(f, { kind: "choice", lineId: "a", index: 1 }, { kind: "line", lineId: "c", pin: "enter" });
    expect(f).toEqual(copy);
  });
});

describe("disconnect helpers", () => {
  it("a choice ends the talk, a line always matches, a gate loses one input", () => {
    const f = sample();
    expect(disconnectChoice(f, "a", 0).lines[0].choices[0].goto).toBeNull();
    expect(disconnectWhen(f, "a").lines[0].when).toBeNull();
    expect(gateOf(disconnectInput(f, "g", "x"), "g").inputs).toEqual([]);
  });
});

describe("removeLine and removeNode", () => {
  it("removing a line turns jumps to it into end-talk", () => {
    const out = removeLine(sample(), "a");
    expect(out.lines.map((l) => l.id)).toEqual(["b", "c"]);
    expect(out.lines[0].choices[0].goto).toBeNull();
  });
  it("removing a node strips it from inputs and whens", () => {
    const out = removeNode(sample(), "g");
    expect(out.nodes.map((n) => n.id)).toEqual(["x", "y", "h"]);
    expect(gateOf(out, "h").inputs).toEqual([]);
    expect(out.lines[0].when).toBeNull();
  });
});

describe("moveItems and moveLine", () => {
  it("moves each item kind, rounded; unknown ids are ignored", () => {
    const out = moveItems(sample(), [
      { id: "start", x: 1.4, y: 2.6 }, { id: "end", x: 9, y: 9 }, { id: "line:b", x: 10.5, y: -1 }, { id: "cond:y", x: 3, y: 4 }, { id: "line:zz", x: 1, y: 1 }, { id: "x", x: 5, y: 5 },
    ]);
    expect(out.start).toEqual({ x: 1, y: 3 });
    expect(out.end).toEqual({ x: 9, y: 9 });
    expect([out.lines[1].x, out.lines[1].y]).toEqual([11, -1]);
    expect([out.nodes[1].x, out.nodes[1].y]).toEqual([3, 4]);
    expect([out.nodes[0].x, out.nodes[0].y]).toEqual([0, 0]);
  });
  it("swaps priority with a neighbour; null at either end", () => {
    expect(moveLine(sample(), "b", -1)!.lines.map((l) => l.id)).toEqual(["b", "a", "c"]);
    expect(moveLine(sample(), "b", 1)!.lines.map((l) => l.id)).toEqual(["a", "c", "b"]);
    expect(moveLine(sample(), "a", -1)).toBeNull();
    expect(moveLine(sample(), "c", 1)).toBeNull();
    expect(moveLine(sample(), "zz", 1)).toBeNull();
  });
});

describe("addLine and addCondition", () => {
  it("adds a blank line at a rounded position, refused at the cap", () => {
    const out = addLine(sample(), { x: 1.5, y: 2.2 })!;
    expect(out.lines[3]).toEqual({ id: "l1", when: null, pages: "", once: false, choices: [], x: 2, y: 2 });
    const full: DialogueFlow = { ...emptyDialogueFlow(), lines: Array.from({ length: MAX_DIALOGUE_LINES }, (_, i) => line(`l${i + 1}`)) };
    expect(addLine(full, { x: 0, y: 0 })).toBeNull();
  });
  it("adds a blank comparator or an input-less gate with a free id, refused at the cap", () => {
    const f = { ...emptyDialogueFlow(), nodes: [cmp("n1")] };
    expect(addCondition(f, "compare", { x: 0.4, y: 0 })!.nodes[1]).toEqual({ id: "n2", kind: "compare", key: "", op: "set", value: null, x: 0, y: 0 });
    expect(addCondition(f, "not", { x: 5, y: 6 })!.nodes[1]).toEqual({ id: "n2", kind: "not", inputs: [], x: 5, y: 6 });
    const full = { ...emptyDialogueFlow(), nodes: Array.from({ length: MAX_CONDITION_NODES }, (_, i) => cmp(`n${i + 1}`)) };
    expect(addCondition(full, "and", { x: 0, y: 0 })).toBeNull();
  });
});

describe("updateLine and updateCondition", () => {
  it("patches a line's text, once and choices", () => {
    const out = updateLine(sample(), "c", { pages: "New", once: true, choices: [choice("Ok")] });
    expect(out.lines[2]).toMatchObject({ pages: "New", once: true, choices: [choice("Ok")] });
  });
  it("comparator patches; op set or unset clears the value", () => {
    let f: DialogueFlow = sample();
    f = updateCondition(f, "x", { key: " gold ", op: "ge", value: 10 });
    expect(f.nodes[0]).toMatchObject({ key: "gold", op: "ge", value: 10 });
    f = updateCondition(f, "x", { op: "set" });
    expect(f.nodes[0]).toMatchObject({ op: "set", value: null });
    f = updateCondition(f, "x", { op: "unset", value: 3 });
    expect(f.nodes[0]).toMatchObject({ op: "unset", value: null });
  });
  it("gate kind changes keep the inputs; mismatched patches change nothing", () => {
    const f = updateCondition(sample(), "g", { kind: "not" });
    expect(gateOf(f, "g")).toMatchObject({ kind: "not", inputs: ["x"] });
    expect(updateCondition(sample(), "g", { key: "k" }).nodes).toEqual(sample().nodes);
    expect(updateCondition(sample(), "x", { kind: "or" }).nodes).toEqual(sample().nodes);
  });
});
