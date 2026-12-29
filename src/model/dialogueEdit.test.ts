import { describe, expect, it } from "vitest";
import { emptyDialogueFlow, MAX_DIALOGUE_LINES, MAX_LINE_CHOICES, normaliseDialogue, type DialogueFlow, type DialogueLine } from "./dialogue";
import { MAX_CONDITION_NODES, MAX_GATE_INPUTS, type DialogueConditionNode, type DialogueGateNode } from "./dialogueCondition";
import {
  addChoice, addCondition, addLine, addLineFromChoice, addNextLine, clearChoices, connect, disconnectChoice, disconnectChoices, disconnectInput, disconnectNext, disconnectWhen,
  moveItems, moveLine, removeChoice, removeLine, removeNode, setOpening, updateCondition, updateLine,
} from "./dialogueEdit";

const line = (id: string, over: Partial<DialogueLine> = {}): DialogueLine => ({ id, when: null, pages: "Hi", once: false, choices: [], x: 0, y: 0, opening: true, choicesAt: null, ...over });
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
  it("choice → line enter sets goto", () => {
    const f = sample();
    expect(connect(f, { kind: "choice", lineId: "a", index: 1 }, { kind: "line", lineId: "c", pin: "enter" })!.lines[0].choices[1].goto).toBe("c");
  });
  it("refuses a missing line or choice", () => {
    const f = sample();
    expect(connect(f, { kind: "choice", lineId: "zz", index: 0 }, { kind: "line", lineId: "c", pin: "enter" })).toBeNull();
    expect(connect(f, { kind: "choice", lineId: "a", index: 2 }, { kind: "line", lineId: "c", pin: "enter" })).toBeNull();
    expect(connect(f, { kind: "choice", lineId: "a", index: -1 }, { kind: "line", lineId: "c", pin: "enter" })).toBeNull();
    expect(connect(f, { kind: "choice", lineId: "a", index: 0 }, { kind: "line", lineId: "zz", pin: "enter" })).toBeNull();
  });
  it("start → line enter puts it on Start; null when it already is, or for anything else", () => {
    const f = setOpening(sample(), "a", false)!;
    expect(connect(f, { kind: "start" }, { kind: "line", lineId: "a", pin: "enter" })).toEqual(setOpening(f, "a", true));
    expect(connect(f, { kind: "start" }, { kind: "line", lineId: "b", pin: "enter" })).toBeNull();
    expect(connect(f, { kind: "start" }, { kind: "line", lineId: "a", pin: "when" })).toBeNull();
    expect(connect(f, { kind: "start" }, { kind: "choices", lineId: "a" })).toBeNull();
    expect(connect(f, { kind: "start" }, { kind: "gate", nodeId: "g" })).toBeNull();
  });
  it("a line's output connects to nothing; a condition doesn't go into a line that isn't on Start", () => {
    const f = setOpening(sample(), "b", false)!;
    for (const to of [{ kind: "line", lineId: "b", pin: "enter" }, { kind: "choices", lineId: "a" }, { kind: "gate", nodeId: "g" }] as const)
      expect(connect(f, { kind: "next", lineId: "a" }, to)).toBeNull();
    expect(connect(f, { kind: "cond", nodeId: "y" }, { kind: "line", lineId: "b", pin: "when" })).toBeNull();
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
    expect(connect(f, { kind: "cond", nodeId: "x" }, { kind: "choices", lineId: "a" })).toBeNull();
    expect(connect(f, { kind: "choice", lineId: "a", index: 0 }, { kind: "choices", lineId: "b" })).toBeNull();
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
      { id: "start", x: 1.4, y: 2.6 }, { id: "choices:b", x: 7.6, y: 8 }, { id: "choices:c", x: 9, y: 9 }, { id: "line:b", x: 10.5, y: -1 }, { id: "cond:y", x: 3, y: 4 }, { id: "line:zz", x: 1, y: 1 }, { id: "x", x: 5, y: 5 },
    ]);
    expect(out.start).toEqual({ x: 1, y: 3 });
    expect(out.lines.map((l) => l.choicesAt)).toEqual([null, { x: 8, y: 8 }, null]);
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
  it("skips the lines that aren't on Start", () => {
    const f = setOpening(sample(), "b", false)!;
    expect(moveLine(f, "a", 1)!.lines.map((l) => l.id)).toEqual(["c", "b", "a"]);
    expect(moveLine(f, "c", -1)!.lines.map((l) => l.id)).toEqual(["c", "b", "a"]);
    expect(moveLine(f, "b", 1)).toBeNull();
    expect(moveLine(setOpening(f, "c", false)!, "a", 1)).toBeNull();
  });
});

describe("setOpening", () => {
  it("off keeps the line's place, condition and Once; on makes it last in priority", () => {
    const f = { ...sample(), lines: sample().lines.map((l) => (l.id === "a" ? { ...l, once: true } : l)) };
    const off = setOpening(f, "a", false)!;
    expect(off.lines.map((l) => [l.id, l.opening])).toEqual([["a", false], ["b", true], ["c", true]]);
    expect(off.lines[0]).toMatchObject({ when: "g", once: true });
    const on = setOpening(off, "a", true)!;
    expect(on.lines.map((l) => [l.id, l.opening])).toEqual([["b", true], ["c", true], ["a", true]]);
    expect(on.lines[2]).toMatchObject({ when: "g", once: true });
  });
  it("null when already so or missing", () => {
    expect(setOpening(sample(), "a", true)).toBeNull();
    expect(setOpening(setOpening(sample(), "a", false)!, "a", false)).toBeNull();
    expect(setOpening(sample(), "zz", true)).toBeNull();
  });
});

describe("choices", () => {
  it("addLineFromChoice adds a line that isn't on Start and points the choice at it, whatever it led to", () => {
    const f = sample();
    const out = addLineFromChoice(f, "a", 0, { x: 1.6, y: 2 })!;
    expect(out.lines[3]).toMatchObject({ id: "l1", opening: false, x: 2, y: 2 });
    expect(out.lines[0].choices.map((c) => c.goto)).toEqual(["l1", null]);
    expect(out.lines.map((l) => l.id)).toContain("b");
    expect(f).toEqual(sample());
  });
  it("addLineFromChoice is refused for a missing choice or line, and at the cap", () => {
    const at = { x: 0, y: 0 };
    for (const i of [-1, 2, 0.5, NaN]) expect(addLineFromChoice(sample(), "a", i, at)).toBeNull();
    expect(addLineFromChoice(sample(), "zz", 0, at)).toBeNull();
    const full: DialogueFlow = { ...emptyDialogueFlow(), lines: Array.from({ length: MAX_DIALOGUE_LINES }, (_, i) => line(`l${i + 1}`, { choices: [choice("Go")] })) };
    expect(addLineFromChoice(full, "l1", 0, at)).toBeNull();
  });
  it("addChoice appends one that ends the talk and places a new block only", () => {
    const first = addChoice(sample(), "c", { x: 1.4, y: 2.6 })!;
    expect(first.lines[2]).toMatchObject({ choices: [{ label: "…", token: null, goto: null }], choicesAt: { x: 1, y: 3 } });
    expect(addChoice(first, "c", { x: 9, y: 9 })!.lines[2].choicesAt).toEqual({ x: 1, y: 3 });
    expect(addChoice(sample(), "c")!.lines[2].choicesAt).toBeNull();
    expect(addChoice(sample(), "zz")).toBeNull();
    const full = { ...emptyDialogueFlow(), lines: [line("a", { choices: Array.from({ length: MAX_LINE_CHOICES }, () => choice("x")) })] };
    expect(addChoice(full, "a")).toBeNull();
  });
  it("removeChoice and clearChoices: the block goes with the last choice", () => {
    const f = moveItems(sample(), [{ id: "choices:a", x: 5, y: 6 }]);
    const one = removeChoice(f, "a", 0);
    expect(one.lines[0]).toMatchObject({ choices: [choice("Bye")], choicesAt: { x: 5, y: 6 } });
    expect(removeChoice(one, "a", 0).lines[0]).toMatchObject({ choices: [], choicesAt: null });
    expect(removeChoice(f, "a", 7)).toEqual(f);
    expect(clearChoices(f, "a").lines[0]).toMatchObject({ choices: [], choicesAt: null });
    expect(clearChoices(f, "a").lines.slice(1)).toEqual(f.lines.slice(1));
  });
});

describe("addLine and addCondition", () => {
  it("adds a blank line at a rounded position, refused at the cap", () => {
    const out = addLine(sample(), { x: 1.5, y: 2.2 })!;
    expect(out.lines[3]).toEqual({ id: "l1", when: null, pages: "", once: false, choices: [], x: 2, y: 2, opening: true, choicesAt: null });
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
  it("sets a trimmed voice, keeps it through other edits, and takes a blank one off", () => {
    const voiced = updateLine(sample(), "c", { voice: " Bob/hi.ogg " });
    expect(voiced.lines[2].voice).toBe("Bob/hi.ogg");
    expect(updateLine(voiced, "c", { pages: "New" }).lines[2].voice).toBe("Bob/hi.ogg");
    expect(updateLine(voiced, "c", { voice: "  " }).lines[2]).not.toHaveProperty("voice");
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

describe("a line that leads straight to another", () => {
  const f0 = normaliseDialogue({ lines: [{ id: "a", pages: "1" }, { id: "b", pages: "2", opening: false }, { id: "c", pages: "3", choices: [{ label: "x" }] }] });
  const to = (lineId: string, pin: "enter" | "when" = "enter") => ({ kind: "line", lineId, pin }) as const;
  it("connect wires it; not to itself, a missing line, an if pin, or from a line with choices", () => {
    expect(connect(f0, { kind: "next", lineId: "a" }, to("b"))!.lines[0].next).toBe("b");
    for (const t of [to("a"), to("zz"), to("c", "when")]) expect(connect(f0, { kind: "next", lineId: "a" }, t)).toBeNull();
    expect(connect(f0, { kind: "next", lineId: "c" }, to("b"))).toBeNull();
  });
  it("addNextLine adds a reply after the line; deleting it ends the talk there", () => {
    const f = addNextLine(f0, "a", { x: 9, y: 8 })!;
    expect(f.lines[3]).toMatchObject({ opening: false, x: 9, y: 8 });
    expect(f.lines[0].next).toBe(f.lines[3].id);
    expect(removeLine(f, f.lines[3].id)).toEqual(f0);
    expect(disconnectNext(f, "a").lines[0]).toEqual(f0.lines[0]);
    expect(addNextLine(f0, "c", { x: 0, y: 0 })).toBeNull();
    expect(addNextLine(f0, "zz", { x: 0, y: 0 })).toBeNull();
  });
});

describe("lines sharing a choices block", () => {
  const to = (lineId: string) => ({ kind: "choices", lineId }) as const;
  const join = (f: DialogueFlow, lineId: string, owner: string) => connect(f, { kind: "next", lineId }, to(owner));
  /** a owns the block; b and c share it. */
  const shared = (): DialogueFlow => {
    const f: DialogueFlow = { ...emptyDialogueFlow(), lines: [line("a", { choices: [choice("Yes", "d"), choice("No")], choicesAt: { x: 5, y: 6 } }), line("b", { next: "d" }), line("c"), line("d")] };
    return join(join(f, "b", "a")!, "c", "a")!;
  };
  const at = (f: DialogueFlow, id: string) => f.lines.find((l) => l.id === id)!;

  it("each gets a copy of the choices, and its straight wire goes", () => {
    const f = shared();
    for (const id of ["b", "c"]) expect(at(f, id)).toMatchObject({ choicesOf: "a", choicesAt: null, choices: at(f, "a").choices });
    expect(at(f, "b")).not.toHaveProperty("next");
    expect(normaliseDialogue(JSON.parse(JSON.stringify(f)))).toEqual(f);
  });

  it("refused twice, onto a line without choices, or from a line with a block to itself", () => {
    const f = shared();
    expect(join(f, "b", "a")).toBeNull();
    expect(join(f, "a", "a")).toBeNull();
    expect(join(f, "d", "zz")).toBeNull();
    expect(join(shared(), "b", "d")).toBeNull();
    const own = addChoice(f, "d", { x: 1, y: 1 })!;
    expect(join(own, "d", "a")).toBeNull();
    expect(at(join(own, "b", "d")!, "b").choicesOf).toBe("d");
  });

  it("joining by a line that shares it is joining the block's own line", () => {
    const f = { ...shared(), lines: [...shared().lines, line("e")] };
    expect(at(join(f, "e", "b")!, "e").choicesOf).toBe("a");
  });

  it("every edit reaches all of them", () => {
    const edits: DialogueFlow[] = [
      addChoice(shared(), "a")!, removeChoice(shared(), "a", 0), disconnectChoice(shared(), "a", 0), addLineFromChoice(shared(), "a", 1, { x: 0, y: 0 })!,
      updateLine(shared(), "a", { choices: [choice("Maybe")] }), connect(shared(), { kind: "choice", lineId: "a", index: 1 }, { kind: "line", lineId: "b", pin: "enter" })!, removeLine(shared(), "d"),
    ];
    for (const f of edits) {
      expect(at(f, "a").choices).not.toEqual(at(shared(), "a").choices);
      for (const id of ["b", "c"]) expect(at(f, id).choices).toEqual(at(f, "a").choices);
    }
    const gone = clearChoices(shared(), "a");
    for (const id of ["a", "b", "c"]) {
      expect(at(gone, id).choices).toEqual([]);
      expect(at(gone, id)).not.toHaveProperty("choicesOf");
    }
  });

  it("the block stays, in place, when the line it belongs to is deleted or unwired", () => {
    for (const f of [removeLine(shared(), "a"), disconnectChoices(shared(), "a")!]) {
      expect(at(f, "b")).toMatchObject({ choicesAt: { x: 5, y: 6 }, choices: [choice("Yes", "d"), choice("No")] });
      expect(at(f, "b")).not.toHaveProperty("choicesOf");
      expect(at(f, "c").choicesOf).toBe("b");
    }
    expect(at(disconnectChoices(shared(), "a")!, "a").choices).toEqual([]);
  });

  it("unwiring one leaves the rest; the last wire can't go", () => {
    const one = disconnectChoices(disconnectChoices(shared(), "b")!, "c")!;
    expect(at(one, "b").choices).toEqual([]);
    expect(at(one, "a").choices).toHaveLength(2);
    expect(disconnectChoices(one, "a")).toBeNull();
    expect(disconnectChoices(one, "d")).toBeNull();
  });

  it("on load: copies are refreshed, and a choicesOf that names no block is dropped", () => {
    const load = (over: Record<string, unknown>) => normaliseDialogue({ lines: [{ id: "a", pages: "1", choices: [{ label: "New" }] }, { id: "b", pages: "2", choices: [{ label: "Old" }], ...over }] }).lines[1];
    expect(load({ choicesOf: "a", next: "a" })).toMatchObject({ choicesOf: "a", choices: [choice("New")] });
    for (const bad of ["zz", "b", 3]) {
      expect(load({ choicesOf: bad }).choices).toEqual([choice("Old")]);
      expect(load({ choicesOf: bad })).not.toHaveProperty("choicesOf");
    }
  });
});
