import { describe, expect, it } from "vitest";
import {
  compareHolds, conditionFromText, conditionHolds, conditionKeys, conditionNodeProblems, dependsOn, freeNodeId, MAX_CONDITION_NODES, MAX_LOADED_CONDITION_NODES,
  MAX_GATE_INPUTS, nodeLabel, normaliseConditionNodes, tokenIsSet,
  type DialogueCompareNode, type DialogueCompareOp, type DialogueConditionNode, type DialogueGateNode,
} from "./dialogueCondition";
import type { TokenValue } from "../runtime/tokens";

const tok = (t: Record<string, TokenValue>) => (k: string) => (Object.prototype.hasOwnProperty.call(t, k) ? t[k] : undefined);
const cmp = (id: string, key: string, op: DialogueCompareOp, value: TokenValue | null = null): DialogueCompareNode => ({ id, kind: "compare", key, op, value, x: 0, y: 0 });
const gate = (id: string, kind: DialogueGateNode["kind"], inputs: string[]): DialogueGateNode => ({ id, kind, inputs, x: 0, y: 0 });

describe("freeNodeId and tokenIsSet", () => {
  it("the smallest free nN", () => {
    expect(freeNodeId(new Set())).toBe("n1");
    expect(freeNodeId(new Set(["n1", "n3"]))).toBe("n2");
  });
  it("set means present and not false, 0 or empty text", () => {
    for (const v of [undefined, false, 0, ""]) expect(tokenIsSet(v)).toBe(false);
    for (const v of [true, 1, -1, "x", "0"]) expect(tokenIsSet(v)).toBe(true);
  });
});

describe("compareHolds", () => {
  const holds = (n: DialogueCompareNode, t: Record<string, TokenValue>) => compareHolds(n, tok(t));
  it("set / unset over unset, false, 0, \"\" and a truthy value", () => {
    for (const t of [{}, { k: false }, { k: 0 }, { k: "" }] as Record<string, TokenValue>[]) {
      expect(holds(cmp("a", "k", "set"), t)).toBe(false);
      expect(holds(cmp("a", "k", "unset"), t)).toBe(true);
    }
    expect(holds(cmp("a", "k", "set"), { k: "yes" })).toBe(true);
    expect(holds(cmp("a", "k", "unset"), { k: "yes" })).toBe(false);
  });
  it("eq / ne match exactly; an unset token is not equal", () => {
    expect(holds(cmp("a", "k", "eq", 2), { k: 2 })).toBe(true);
    expect(holds(cmp("a", "k", "eq", 2), { k: "2" })).toBe(false);
    expect(holds(cmp("a", "k", "eq", false), { k: false })).toBe(true);
    expect(holds(cmp("a", "k", "ne", 2), { k: 2 })).toBe(false);
    expect(holds(cmp("a", "k", "ne", 2), { k: 3 })).toBe(true);
    expect(holds(cmp("a", "k", "eq", "red"), {})).toBe(false);
    expect(holds(cmp("a", "k", "ne", "red"), {})).toBe(true);
  });
  it("number ops compare numbers; a string token or a string value is false", () => {
    const t = { k: 5 };
    expect(holds(cmp("a", "k", "lt", 6), t)).toBe(true);
    expect(holds(cmp("a", "k", "lt", 5), t)).toBe(false);
    expect(holds(cmp("a", "k", "le", 5), t)).toBe(true);
    expect(holds(cmp("a", "k", "gt", 4), t)).toBe(true);
    expect(holds(cmp("a", "k", "gt", 5), t)).toBe(false);
    expect(holds(cmp("a", "k", "ge", 5), t)).toBe(true);
    expect(holds(cmp("a", "k", "ge", 6), t)).toBe(false);
    for (const op of ["lt", "le", "gt", "ge"] as const) {
      expect(holds(cmp("a", "k", op, 5), { k: "5" })).toBe(false);
      expect(holds(cmp("a", "k", op, "5"), t)).toBe(false);
      expect(holds(cmp("a", "k", op, 5), {})).toBe(false);
    }
  });
  it("an empty key is false; a null value on eq is false", () => {
    expect(holds(cmp("a", "", "unset"), {})).toBe(false);
    expect(holds(cmp("a", "k", "eq", null), {})).toBe(false);
    expect(holds(cmp("a", "k", "ne", null), { k: 1 })).toBe(false);
  });
});

describe("conditionHolds", () => {
  const yes = cmp("y", "on", "set");
  const no = cmp("n", "off", "set");
  const at = (nodes: DialogueConditionNode[], id: string) => conditionHolds(nodes, id, tok({ on: true }));
  it("AND / OR / NOT over 0, 1 and 2 inputs", () => {
    for (const k of ["and", "or", "not"] as const) expect(at([gate("g", k, [])], "g")).toBe(false);
    expect(at([yes, gate("g", "and", ["y"])], "g")).toBe(true);
    expect(at([no, gate("g", "and", ["n"])], "g")).toBe(false);
    expect(at([yes, no, gate("g", "and", ["y", "n"])], "g")).toBe(false);
    expect(at([yes, gate("g", "or", ["y"])], "g")).toBe(true);
    expect(at([yes, no, gate("g", "or", ["y", "n"])], "g")).toBe(true);
    expect(at([no, gate("g", "or", ["n"])], "g")).toBe(false);
    expect(at([yes, gate("g", "not", ["y"])], "g")).toBe(false);
    expect(at([no, gate("g", "not", ["n"])], "g")).toBe(true);
  });
  it("NOT with two inputs is NOR", () => {
    const n2 = cmp("n2", "off2", "set");
    expect(at([no, n2, gate("g", "not", ["n", "n2"])], "g")).toBe(true);
    expect(at([yes, no, gate("g", "not", ["y", "n"])], "g")).toBe(false);
  });
  it("a shared input feeding two branches is not a loop", () => {
    const nodes = [yes, gate("a", "or", ["y"]), gate("b", "or", ["y"]), gate("top", "and", ["a", "b"])];
    expect(at(nodes, "top")).toBe(true);
  });
  it("a two-gate loop gives false; an unknown id gives false", () => {
    const nodes = [yes, gate("a", "or", ["y", "b"]), gate("b", "or", ["a"])];
    expect(at([gate("a", "and", ["b"]), gate("b", "and", ["a"])], "a")).toBe(false);
    // The loop edge reads false: b = NOT(false) = true, so a = NOT(true) = false.
    expect(at([gate("a", "not", ["b"]), gate("b", "not", ["a"])], "a")).toBe(false);
    // An OR with a holding input still holds even though another input loops back.
    expect(at(nodes, "a")).toBe(true);
    expect(at([yes], "missing")).toBe(false);
    expect(at([gate("s", "or", ["s"])], "s")).toBe(false);
  });
});

describe("normaliseConditionNodes", () => {
  it("junk gives [] or is skipped", () => {
    for (const v of [undefined, null, "x", 3, { a: 1 }]) expect(normaliseConditionNodes(v)).toEqual([]);
    expect(normaliseConditionNodes([1, null, [], "x", { kind: "xor" }, { id: "a" }, { kind: "or", id: "g" }])).toEqual([gate("g", "or", [])]);
  });
  it("keeps more than the editor's Add cap, up to the load cap", () => {
    expect(normaliseConditionNodes(Array.from({ length: 70 }, () => ({ kind: "and" })))).toHaveLength(70);
    expect(MAX_LOADED_CONDITION_NODES).toBeGreaterThan(MAX_CONDITION_NODES);
    expect(normaliseConditionNodes(Array.from({ length: MAX_LOADED_CONDITION_NODES + 5 }, () => ({ kind: "and" })))).toHaveLength(MAX_LOADED_CONDITION_NODES);
  });
  it("explicit ids win; blank and duplicate ids get nN", () => {
    const out = normaliseConditionNodes([{ kind: "and", id: "" }, { kind: "and", id: "n1" }, { kind: "or", id: " x " }, { kind: "or", id: "x" }]);
    expect(out.map((n) => n.id)).toEqual(["n2", "n1", "x", "n3"]);
  });
  it("cleans gate inputs: unknown, self and duplicate ids dropped, at most 16, trimmed", () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ kind: "compare", id: `c${i}`, key: "k", op: "set" }));
    const out = normaliseConditionNodes([
      ...many,
      { kind: "and", id: "g", inputs: [" c0 ", "g", "c0", "nope", 4, ...many.map((m) => m.id)] },
    ]);
    const g = out.find((n) => n.id === "g") as DialogueGateNode;
    expect(g.inputs).toHaveLength(MAX_GATE_INPUTS);
    expect(g.inputs.slice(0, 3)).toEqual(["c0", "c1", "c2"]);
    expect(new Set(g.inputs).size).toBe(MAX_GATE_INPUTS);
  });
  it("set forces value null; a bad op falls back to set; a bad value is null; key trimmed", () => {
    const out = normaliseConditionNodes([
      { kind: "compare", id: "a", key: " k ", op: "set", value: 3 },
      { kind: "compare", id: "b", key: "k", op: "bogus", value: 3 },
      { kind: "compare", id: "c", key: 5, op: "eq", value: { no: 1 } },
      { kind: "compare", id: "d", key: "k", op: "ge", value: 10 },
    ]);
    expect(out.map((n) => n.kind === "compare" && [n.key, n.op, n.value])).toEqual([["k", "set", null], ["k", "set", null], ["", "eq", null], ["k", "ge", 10]]);
  });
  it("rounds positions; non-finite ones are 0; the input is untouched", () => {
    const raw = [{ kind: "or", id: "g", x: 1.6, y: -2.5 }, { kind: "or", id: "h", x: NaN, y: "3" }];
    const copy = structuredClone(raw);
    const out = normaliseConditionNodes(raw);
    expect(out.map((n) => [n.x, n.y])).toEqual([[2, -2], [0, 0]]);
    expect(raw).toEqual(copy);
  });
  it("keeps loops (they evaluate false)", () => {
    const out = normaliseConditionNodes([{ kind: "and", id: "a", inputs: ["b"] }, { kind: "and", id: "b", inputs: ["a"] }]);
    expect(out.map((n) => n.kind !== "compare" && n.inputs)).toEqual([["b"], ["a"]]);
  });
});

describe("conditionFromText", () => {
  const at = { x: 100, y: 50 };
  it("blank gives no nodes", () => {
    expect(conditionFromText("  ", new Set(), at)).toEqual({ nodes: [], root: null });
  });
  it("one entry is one comparator as the root", () => {
    expect(conditionFromText("met", new Set(), at)).toEqual({ nodes: [cmpAt("n1", "met", "set", null, 100, 50)], root: "n1" });
  });
  it("a group of two is an AND of two comparators", () => {
    expect(conditionFromText("met, gold>=10", new Set(), at)).toEqual({
      nodes: [cmpAt("n1", "met", "set", null, 100, 50), cmpAt("n2", "gold", "ge", 10, 100, 110), { id: "n3", kind: "and", inputs: ["n1", "n2"], x: 320, y: 50 }],
      root: "n3",
    });
  });
  it("two groups are an OR over (AND, comparator)", () => {
    const r = conditionFromText("met, gold>=10 | thief, stage=2 | x", new Set(), at);
    expect(r.root).toBe("n8");
    expect(r.nodes.find((n) => n.id === "n8")).toEqual({ id: "n8", kind: "or", inputs: ["n3", "n6", "n7"], x: 540, y: 50 });
    expect(r.nodes.find((n) => n.id === "n6")).toEqual({ id: "n6", kind: "and", inputs: ["n4", "n5"], x: 320, y: 110 });
    expect(r.nodes.find((n) => n.id === "n5")).toEqual(cmpAt("n5", "stage", "eq", 2, 100, 50 + 3 * 60));
  });
  it("\"<x | >y\" is an input-less OR (never holds)", () => {
    expect(conditionFromText("<x | >y", new Set(), at)).toEqual({ nodes: [{ id: "n1", kind: "or", inputs: [], x: 540, y: 50 }], root: "n1" });
  });
  it("malformed entries are dropped and the rest kept; empty groups vanish", () => {
    const r = conditionFromText("a, b<3 || c", new Set(), at);
    expect(r.nodes.filter((n) => n.kind === "compare").map((n) => (n as DialogueCompareNode).key)).toEqual(["a", "c"]);
    expect(r.nodes.find((n) => n.id === r.root)).toMatchObject({ kind: "or", inputs: ["n1", "n2"] });
  });
  it("new ids are added to used and avoid it", () => {
    const used = new Set(["n1"]);
    const r = conditionFromText("a, b", used, at);
    expect(r.nodes.map((n) => n.id)).toEqual(["n2", "n3", "n4"]);
    expect([...used].sort()).toEqual(["n1", "n2", "n3", "n4"]);
  });
});

function cmpAt(id: string, key: string, op: DialogueCompareOp, value: TokenValue | null, x: number, y: number): DialogueCompareNode {
  return { id, kind: "compare", key, op, value, x, y };
}

describe("equivalence with the old grouped condition parser", () => {
  // Expected values are what the removed parseTokenCondition + tokenConditionMet gave for each case.
  const cases: [string, Record<string, TokenValue>, boolean][] = [
    ["", {}, true],
    ["  ", { a: 1 }, true],
    ["<x", { x: 1 }, false],
    ["a, b", { a: true }, false],
    ["a, b", { a: true, b: 1 }, true],
    ["a, b | c", { c: "yes" }, true],
    ["a, b | c", { a: true }, false],
    ["a", { a: 0 }, false],
    ["a", { a: false }, false],
    ["a", { a: "" }, false],
    ["a", {}, false],
    ["a", { a: "x" }, true],
    ["s=red", { s: "red" }, true],
    ["s=red", { s: "blue" }, false],
    ["n=2", { n: 2 }, true],
    ["n=2", { n: "2" }, false],
    ["b=false", { b: false }, true],
    ["b=false", {}, false],
    ["g>=3", { g: 3 }, true],
    ["g>=3", { g: 2 }, false],
    ["g>=3", { g: "5" }, false],
    ["a || b", { b: 1 }, true],
    ["a || b", {}, false],
    ["a |", { a: 1 }, true],
    ["a, b<3", { a: 1 }, true],
    ["a, b<3", {}, false],
    ["<x | >y", { x: 1, y: 1 }, false],
    ["stage=2, gems>=3 | is_thief", { stage: 2, gems: 4 }, true],
    ["stage=2, gems>=3 | is_thief", { stage: 2, gems: 2 }, false],
    ["stage=2, gems>=3 | is_thief", { is_thief: true }, true],
    ["stage=2, gems>=3 | is_thief", { stage: "2", gems: 5 }, false],
    ["met_smith, gold>=10 | is_thief", { met_smith: true, gold: 10 }, true],
    ["met_smith, gold>=10 | is_thief", { met_smith: true, gold: 9.5 }, false],
  ];
  it.each(cases)("%j with %j holds: %s", (text, tokens, expected) => {
    const { nodes, root } = conditionFromText(text, new Set(), { x: 0, y: 0 });
    expect(root === null ? true : conditionHolds(nodes, root, tok(tokens))).toBe(expected);
  });
});

describe("conditionNodeProblems", () => {
  it("one message each, in node order", () => {
    const nodes = [
      cmp("a", "", "set"),
      cmp("b", "gold", "eq"),
      cmp("c", "gold", "lt", "lots"),
      gate("d", "and", []),
      gate("e", "or", ["f"]),
      gate("f", "not", ["e"]),
      cmp("z", "met", "set"),
    ];
    expect(conditionNodeProblems(nodes, new Set(["a", "b", "c", "d", "e"]))).toEqual([
      { nodeId: "a", message: "Comparator a: no token key" },
      { nodeId: "b", message: "Comparator b (gold): needs a value" },
      { nodeId: "c", message: "Comparator c (gold): < needs a number" },
      { nodeId: "d", message: "AND gate d has no inputs (it never holds)" },
      { nodeId: "e", message: "OR gate e is part of a loop (it never holds)" },
      { nodeId: "f", message: "NOT gate f is part of a loop (it never holds)" },
      { nodeId: "z", message: "met is set (z) is not connected to any line" },
    ]);
  });
  it("a node reachable through a gate is connected", () => {
    const nodes = [cmp("a", "k", "set"), gate("g", "and", ["a"])];
    expect(conditionNodeProblems(nodes, new Set(["g"]))).toEqual([]);
    expect(conditionNodeProblems(nodes, new Set())).toEqual([
      { nodeId: "a", message: "k is set (a) is not connected to any line" },
      { nodeId: "g", message: "AND (g) is not connected to any line" },
    ]);
  });
});

describe("dependsOn, conditionKeys and nodeLabel", () => {
  const nodes = [cmp("a", "k", "set"), cmp("b", "j", "eq", 1), cmp("c", "k", "unset"), gate("g", "and", ["a"]), gate("h", "or", ["g", "b"])];
  it("dependsOn follows gate inputs", () => {
    expect(dependsOn(nodes, "h", "a")).toBe(true);
    expect(dependsOn(nodes, "h", "h")).toBe(true);
    expect(dependsOn(nodes, "a", "h")).toBe(false);
    expect(dependsOn(nodes, "g", "b")).toBe(false);
    expect(dependsOn([gate("x", "or", ["y"]), gate("y", "or", ["x"])], "x", "z")).toBe(false);
  });
  it("conditionKeys dedupes in first-seen order, skipping blanks", () => {
    expect(conditionKeys([...nodes, cmp("d", "", "set")])).toEqual(["k", "j"]);
  });
  it("labels", () => {
    expect(nodeLabel(cmp("a", "gold", "ge", 10))).toBe("gold ≥ 10");
    expect(nodeLabel(cmp("a", "met", "set"))).toBe("met is set");
    expect(nodeLabel(cmp("a", "", "unset"))).toBe("(no key) is not set");
    expect(nodeLabel(cmp("a", "s", "ne", "red"))).toBe("s ≠ red");
    expect(nodeLabel(gate("g", "and", []))).toBe("AND");
    expect(nodeLabel(gate("g", "or", []))).toBe("OR");
    expect(nodeLabel(gate("g", "not", []))).toBe("NOT");
  });
});
