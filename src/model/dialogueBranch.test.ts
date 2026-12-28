import { describe, expect, it } from "vitest";
import { dialogueProblemItems, emptyDialogueFlow, leadsTo, normaliseDialogue, pickLine, type DialogueFlow, type DialogueLine } from "./dialogue";
import { branchHolds, branchLabel, MAX_DIALOGUE_BRANCHES, normaliseBranches, throughBranches, type DialogueBranch } from "./dialogueBranch";
import { addBranch, addChoice, addLineFromBranch, addNextLine, connect, disconnectBranch, disconnectStartBranch, moveItems, removeBranch, removeLine, updateBranch } from "./dialogueEdit";
import { arrange, BRANCH_H, freeSpot, GAP } from "./dialogueLayout";
import type { TokenValue } from "../runtime/tokens";

const line = (id: string, over: Partial<DialogueLine> = {}): DialogueLine =>
  ({ id, when: null, pages: "Hi", once: false, choices: [], x: 0, y: 0, opening: false, choicesAt: null, ...over });
const branch = (id: string, over: Partial<DialogueBranch> = {}): DialogueBranch =>
  ({ id, value: "{met}", op: "eq", compare: "true", yes: null, no: null, x: 0, y: 0, ...over });
const tokens = (t: Record<string, TokenValue>) => (k: string) => t[k];
/** Two lines that end in one branch, which leads on to a line by each side. */
const sample = (): DialogueFlow => ({
  ...emptyDialogueFlow(),
  lines: [line("a", { opening: true, next: "b1" }), line("b", { opening: true, choices: [{ label: "Go", token: null, goto: "b1" }], choicesAt: { x: 0, y: 0 } }), line("y"), line("n")],
  branches: [branch("b1", { yes: "y", no: "n" })],
});

describe("branchHolds", () => {
  const holds = (value: string, op: DialogueBranch["op"], compare: string, t: Record<string, TokenValue> = {}) => branchHolds(branch("b", { value, op, compare }), tokens(t));
  it("compares filled-in tokens as booleans, numbers or text", () => {
    expect(holds("{met}", "eq", "true", { met: true })).toBe(true);
    expect(holds("{met}", "eq", "true", {})).toBe(false);
    expect(holds("{met}", "ne", "true", {})).toBe(true);
    expect(holds("{gold}", "ge", "10", { gold: 10 })).toBe(true);
    expect(holds("{gold}", "lt", "10", { gold: 10 })).toBe(false);
    expect(holds("{rank}", "eq", "captain", { rank: "captain" })).toBe(true);
    expect(holds("{code}", "eq", "10", { code: "10" })).toBe(true);
  });
  it("either side can hold tokens, and text around them", () => {
    expect(holds("{gold}", "ge", "{price}", { gold: 9, price: 8 })).toBe(true);
    expect(holds("10", "gt", "{gold}", { gold: 9 })).toBe(true);
    expect(holds("{a}-{b}", "eq", "x-2", { a: "x", b: 2 })).toBe(true);
  });
  it("is set and is not set", () => {
    for (const v of [false, 0, ""]) expect(holds("{t}", "set", "", { t: v })).toBe(false);
    expect(holds("{t}", "unset", "", {})).toBe(true);
    expect(holds("{t}", "set", "", { t: "x" })).toBe(true);
  });
  it("no number, or a side left blank, never holds", () => {
    expect(holds("{gold}", "lt", "10", {})).toBe(false);
    for (const op of ["eq", "ne", "ge"] as const) expect(holds("{gold}", op, "", { gold: 1 })).toBe(false);
    expect(holds("", "unset", "")).toBe(false);
  });
});

describe("following branches", () => {
  it("leads on by Yes or No, for a wire from a line and from a choice", () => {
    const f = sample();
    expect(leadsTo(f, "b1", tokens({ met: true }))?.id).toBe("y");
    expect(leadsTo(f, "b1", tokens({}))?.id).toBe("n");
    expect(leadsTo(f, "y", tokens({}))?.id).toBe("y");
    expect(leadsTo(f, null, tokens({}))).toBeNull();
  });
  it("goes through a chain; a circle, a missing target and an output with no wire end the talk", () => {
    const chain = [branch("b1", { no: "b2" }), branch("b2", { value: "{gold}", op: "gt", compare: "5", yes: "y", no: "b1" })];
    expect(throughBranches(chain, "b1", tokens({ gold: 9 }))).toBe("y");
    expect(throughBranches(chain, "b1", tokens({ gold: 1 }))).toBeNull();
    expect(throughBranches(chain, "b1", tokens({ met: true }))).toBeNull();
    expect(leadsTo({ lines: [], branches: chain }, "b1", tokens({ gold: 9 }))).toBeNull();
  });
  it("a branch on Start is asked before the opening lines, which play when it leads to none", () => {
    const f: DialogueFlow = { ...sample(), startBranch: "b1", branches: [branch("b1", { yes: "y" })] };
    expect(pickLine(f, new Set(), tokens({ met: true }))?.id).toBe("y");
    expect(pickLine(f, new Set(), tokens({}))?.id).toBe("a");
  });
});

describe("loading", () => {
  it("keeps a clean flow as it is; one without branches gets no new fields", () => {
    const f = { ...sample(), startBranch: "b1" };
    expect(normaliseDialogue(JSON.parse(JSON.stringify(f)))).toEqual(f);
    const old = normaliseDialogue({ lines: [line("a")] });
    expect(old).not.toHaveProperty("branches");
    expect(old).not.toHaveProperty("startBranch");
  });
  it("drops what is malformed, renames an id a line or another branch has, and caps the list", () => {
    const out = normaliseBranches([null, 3, { id: "l1", op: "??", value: 5, yes: " y ", x: 1.6 }, { id: "q", op: "set", compare: "left over" }, { id: "q" }], new Set(["l1"]));
    expect(out).toEqual([
      { id: "b1", value: "", op: "eq", compare: "", yes: "y", no: null, x: 2, y: 0 },
      { id: "q", value: "", op: "set", compare: "", yes: null, no: null, x: 0, y: 0 },
      { id: "b2", value: "", op: "eq", compare: "", yes: null, no: null, x: 0, y: 0 },
    ]);
    expect(normaliseBranches(Array.from({ length: 99 }, () => ({})), new Set())).toHaveLength(MAX_DIALOGUE_BRANCHES);
    expect(normaliseDialogue({ ...sample(), startBranch: "zz" })).not.toHaveProperty("startBranch");
  });
});

describe("edits", () => {
  const bare = (): DialogueFlow => ({ ...emptyDialogueFlow(), lines: [line("a", { opening: true }), line("b", { choices: [{ label: "Go", token: null, goto: null }], choicesAt: { x: 0, y: 0 } }), line("c")] });
  it("several lines, choices and branches wire into one branch, and its sides lead on", () => {
    let f = addBranch(addBranch(bare(), { x: 1.4, y: 2 })!, { x: 0, y: 0 })!;
    expect(f.branches!.map((b) => [b.id, b.x])).toEqual([["b1", 1], ["b2", 0]]);
    const to = { kind: "branch", branchId: "b1" } as const;
    f = connect(f, { kind: "next", lineId: "a" }, to)!;
    f = connect(f, { kind: "next", lineId: "c" }, to)!;
    f = connect(f, { kind: "choice", lineId: "b", index: 0 }, to)!;
    f = connect(f, { kind: "branch", branchId: "b2", side: "no" }, to)!;
    f = connect(f, { kind: "branch", branchId: "b1", side: "yes" }, { kind: "line", lineId: "c", pin: "enter" })!;
    f = connect(f, { kind: "start" }, to)!;
    expect(f.lines.map((l) => l.next)).toEqual(["b1", undefined, "b1"]);
    expect(f.lines[1].choices[0].goto).toBe("b1");
    expect(f.branches).toMatchObject([{ yes: "c", no: null }, { yes: null, no: "b1" }]);
    expect(f.startBranch).toBe("b1");
    // Removing the branch cuts every wire to it; the last branch takes the field along.
    const gone = removeBranch(f, "b1");
    expect(gone.lines.every((l) => l.next === undefined && l.choices.every((c) => c.goto === null))).toBe(true);
    expect(gone.branches).toMatchObject([{ id: "b2", no: null }]);
    expect(gone).not.toHaveProperty("startBranch");
    expect(removeBranch(gone, "b2")).not.toHaveProperty("branches");
  });
  it("refuses itself, a missing branch or target, a condition, and a line that has choices", () => {
    const f = addBranch(bare(), { x: 0, y: 0 })!;
    const yes = { kind: "branch", branchId: "b1", side: "yes" } as const;
    expect(connect(f, yes, { kind: "branch", branchId: "b1" })).toBeNull();
    expect(connect(f, yes, { kind: "line", lineId: "zz", pin: "enter" })).toBeNull();
    expect(connect(f, yes, { kind: "line", lineId: "a", pin: "when" })).toBeNull();
    expect(connect(f, { ...yes, branchId: "zz" }, { kind: "line", lineId: "a", pin: "enter" })).toBeNull();
    expect(connect(f, { kind: "next", lineId: "a" }, { kind: "branch", branchId: "zz" })).toBeNull();
    expect(connect(f, { kind: "next", lineId: "b" }, { kind: "branch", branchId: "b1" })).toBeNull();
    const cond: DialogueFlow = { ...f, nodes: [{ id: "n1", kind: "and", inputs: [], x: 0, y: 0 }] };
    expect(connect(cond, { kind: "cond", nodeId: "n1" }, { kind: "branch", branchId: "b1" })).toBeNull();
  });
  it("new lines, cut wires, moves and patches; giving a wired line choices keeps its wire", () => {
    let f = sample();
    f = addLineFromBranch(f, "b1", "no", { x: 5, y: 6 })!;
    expect(f.branches![0].no).toBe("l1");
    expect(f.lines[4]).toMatchObject({ id: "l1", opening: false });
    expect(addLineFromBranch(f, "zz", "no", { x: 5, y: 6 })).toBeNull();
    expect(removeLine(f, "l1").branches![0]).toMatchObject({ yes: "y", no: null });
    expect(disconnectBranch(f, "b1", "yes").branches![0]).toMatchObject({ yes: null, no: "l1" });
    expect(disconnectStartBranch({ ...f, startBranch: "b1" })).not.toHaveProperty("startBranch");
    expect(moveItems(f, [{ id: "branch:b1", x: 7.2, y: 8 }]).branches![0]).toMatchObject({ x: 7, y: 8 });
    expect(updateBranch(f, "b1", { value: " {gold} ", op: "set" }).branches![0]).toMatchObject({ value: "{gold}", op: "set", compare: "" });
    expect(addChoice(f, "a")!.lines[0].choices[0].goto).toBe("b1");
  });
  it("a new line never takes a branch's id", () => {
    const f: DialogueFlow = { ...sample(), branches: [branch("l1")] };
    expect(addNextLine(f, "y", { x: 0, y: 0 })!.lines[4].id).toBe("l2");
  });
});

describe("problems, labels and layout", () => {
  const messages = (f: DialogueFlow) => dialogueProblemItems(f).map((p) => `${p.itemId}: ${p.message}`);
  it("a wired branch has none, and lines behind it count as reached", () => {
    expect(messages(sample())).toEqual([]);
    expect(messages({ ...sample(), lines: sample().lines.map((l) => ({ ...l, opening: false })), startBranch: "b1" }).some((m) => /never plays|No line/.test(m) && /line:(y|n)|start/.test(m))).toBe(false);
  });
  it("names what is wrong with a branch", () => {
    const of = (over: Partial<DialogueBranch>) => messages({ ...sample(), branches: [branch("b1", { yes: "y", no: "n", ...over })] }).join("\n");
    expect(of({ value: "" })).toMatch(/^branch:b1: Branch b1 needs a value to check/);
    expect(of({ compare: "" })).toMatch(/needs a value to compare with/);
    expect(of({ value: "met" })).toMatch(/always goes the same way/);
    expect(of({ op: "gt", compare: "many" })).toMatch(/> needs a number/);
    expect(of({ value: "{met" })).toMatch(/never closed/);
    expect(of({ yes: "zz" })).toMatch(/missing line by Yes/);
    expect(of({ yes: null, no: null })).toMatch(/leads nowhere/);
    expect(of({ no: "b1" })).toMatch(/back to itself/);
    expect(messages({ ...sample(), branches: [...sample().branches!, branch("b2", { yes: "y" })] })).toEqual([expect.stringMatching(/^branch:b2: .*never asked/)]);
  });
  it("reads as its comparison", () => {
    expect(branchLabel(branch("b", { value: "{gold}", op: "ge", compare: "10" }))).toBe("{gold} ≥ 10");
    expect(branchLabel(branch("b", { op: "set", compare: "" }))).toBe("{met} is set");
  });
  it("Arrange puts it right of what leads to it and left of what follows; new blocks keep clear of it", () => {
    const f = arrange(sample());
    const x = (id: string) => f.lines.find((l) => l.id === id)!.x;
    expect(f.branches![0].x).toBeGreaterThan(x("a"));
    expect(x("y")).toBeGreaterThan(f.branches![0].x);
    expect(f.lines.find((l) => l.id === "n")!.y).toBeGreaterThan(f.lines.find((l) => l.id === "y")!.y);
    expect(freeSpot({ ...emptyDialogueFlow(), start: { x: -2000, y: 0 }, branches: [branch("b1")] }, { x: 0, y: 0 }, 50)).toEqual({ x: 0, y: BRANCH_H + GAP });
  });
});
