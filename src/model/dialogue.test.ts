import { describe, expect, it } from "vitest";
import {
  autoLinePos, dialogueProblemItems, dialogueProblems, emptyDialogueFlow, FLOW_END_POS, FLOW_START_POS, MAX_DIALOGUE_LINES, MAX_LINE_CHOICES,
  newDialogueLine, normaliseDialogue, openingLines, pickLine, reachedFrom, splitPages, type DialogueFlow, type DialogueLine,
} from "./dialogue";
import { conditionHolds, type DialogueConditionNode } from "./dialogueCondition";
import type { TokenValue } from "../runtime/tokens";

const line = (over: Partial<DialogueLine> = {}): DialogueLine => ({ id: "l1", when: null, pages: "Hi", once: false, choices: [], x: 0, y: 0, opening: true, choicesAt: null, ...over });
const flowOf = (lines: DialogueLine[], nodes: DialogueConditionNode[] = []): DialogueFlow => ({ ...emptyDialogueFlow(), lines, nodes });
const tok = (t: Record<string, TokenValue>) => (k: string) => (Object.prototype.hasOwnProperty.call(t, k) ? t[k] : undefined);

describe("normaliseDialogue: a line's voice", () => {
  it("keeps it trimmed, and drops one that is blank or no text", () => {
    const { lines } = normaliseDialogue({ lines: [{ pages: "Hi", voice: " Bob/hi.ogg " }, { pages: "Hi", voice: "  " }, { pages: "Hi", voice: 3 }, { pages: "Hi" }] });
    expect(lines[0].voice).toBe("Bob/hi.ogg");
    for (const l of lines.slice(1)) expect(l).not.toHaveProperty("voice");
  });
});

describe("normaliseDialogue: the old array form", () => {
  it("skips non-object lines and choices; auto positions; default start and end", () => {
    const out = normaliseDialogue([1, "x", null, [], { pages: "Hi", choices: [2, null, { label: "Ok" }] }, { pages: "Two" }]);
    expect(out.lines).toEqual([
      { id: "l1", when: null, pages: "Hi", once: false, choices: [{ label: "Ok", token: null, goto: null }], ...autoLinePos(0), opening: true, choicesAt: null },
      { id: "l2", when: null, pages: "Two", once: false, choices: [], ...autoLinePos(1), opening: true, choicesAt: null },
    ]);
    expect(out.nodes).toEqual([]);
    expect(out.start).toEqual(FLOW_START_POS);
    expect(out.end).toEqual(FLOW_END_POS);
  });

  it("caps lines at 64 and choices at 4", () => {
    const many = Array.from({ length: 70 }, () => ({ pages: "x", choices: Array.from({ length: 6 }, (_, i) => ({ label: `c${i}` })) }));
    const out = normaliseDialogue(many).lines;
    expect(MAX_DIALOGUE_LINES).toBe(64);
    expect(out).toHaveLength(64);
    expect(out[0].choices).toHaveLength(MAX_LINE_CHOICES);
  });

  it("explicit ids win; duplicate or blank ids get the smallest free lN", () => {
    const out = normaliseDialogue([{ id: "" }, { id: "l1" }, { id: "x" }, { id: "x" }, { id: " l3 " }]).lines;
    expect(out.map((l) => l.id)).toEqual(["l2", "l1", "x", "l4", "l3"]);
  });

  it("drops blank labels; a bad op or blank key gives token null; a non-token value gives null", () => {
    const out = normaliseDialogue([{ choices: [
      { label: "  " },
      { label: "A", token: { key: "k", op: "explode", value: 1 } },
      { label: "B", token: { key: "  ", op: "set", value: 1 } },
      { label: "C", token: { key: " k ", op: "increment", value: { no: 1 } } },
      { label: "D", token: "nope" },
    ] }]).lines;
    expect(out[0].choices).toEqual([
      { label: "A", token: null, goto: null },
      { label: "B", token: null, goto: null },
      { label: "C", token: { key: "k", op: "increment", value: null }, goto: null },
      { label: "D", token: null, goto: null },
    ]);
  });

  it("trims goto and turns blank into null (missing targets are kept)", () => {
    const out = normaliseDialogue([{ choices: [{ label: "A", goto: " l9 " }, { label: "B", goto: "  " }, { label: "C", goto: 5 }] }]).lines;
    expect(out[0].choices.map((c) => c.goto)).toEqual(["l9", null, null]);
  });

  it("slices long text, keeps once only when true, and leaves the input untouched", () => {
    const raw = [{ id: "a", condition: "c".repeat(600), pages: "p".repeat(5000), once: "yes", choices: [{ label: "L".repeat(500), token: { key: "k", op: "set", value: "v" } }] }];
    const copy = structuredClone(raw);
    const out = normaliseDialogue(raw);
    // The condition is sliced to 500 characters before conversion: one key of 500 "c"s.
    expect(out.nodes).toEqual([{ id: "n1", kind: "compare", key: "c".repeat(500), op: "set", value: null, x: 200, y: 0 }]);
    expect(out.lines[0].pages).toHaveLength(4000);
    expect(out.lines[0].once).toBe(false);
    expect(out.lines[0].choices[0].label).toHaveLength(400);
    expect(raw).toEqual(copy);
    expect(out.lines[0].choices[0].token).not.toBe(raw[0].choices[0].token);
  });

  it("converts each line's condition text to nodes, with ids unique across lines", () => {
    const out = normaliseDialogue([
      { id: "a", condition: "met, gold>=10 | thief", pages: "A" },
      { id: "b", condition: "", pages: "B" },
      { id: "c", condition: "met", pages: "C" },
      { id: "d", pages: "D" },
    ]);
    expect(out.lines.map((l) => l.when)).toEqual(["n5", null, "n6", null]);
    expect(out.nodes.map((n) => n.id)).toEqual(["n1", "n2", "n3", "n4", "n5", "n6"]);
    // The third line's comparator sits in its row (y = 2 * 200).
    expect(out.nodes[5]).toMatchObject({ kind: "compare", key: "met", op: "set", x: 200, y: 400 });
  });

  it("converted conditions past the editor's 64-node cap survive a save and reload", () => {
    // 32 lines x "a, b, c" = 32 x (3 comparators + 1 AND) = 128 nodes.
    const raw = Array.from({ length: 32 }, (_, i) => ({ id: `l${i}`, condition: "a, b, c", pages: `T${i}` }));
    const first = normaliseDialogue(raw);
    expect(first.nodes).toHaveLength(128);
    const again = normaliseDialogue(JSON.parse(JSON.stringify(first)));
    expect(again.nodes).toHaveLength(128);
    expect(again.lines.map((l) => l.when)).toEqual(first.lines.map((l) => l.when));
    expect(again.lines.every((l) => l.when !== null)).toBe(true);
  });

  it("past the load cap a line gets a never-holding gate rather than no condition", () => {
    // Each condition fills the 500-character text cap (~120 comparators plus an AND), so 32 lines overflow 1024.
    const big = Array.from({ length: 250 }, (_, k) => `k${k}`).join(",");
    const raw = Array.from({ length: 32 }, (_, i) => ({ id: `l${i}`, condition: big, pages: `T${i}` }));
    const out = normaliseDialogue(raw);
    expect(out.nodes.length).toBeLessThanOrEqual(1024);
    expect(out.lines.every((l) => l.when !== null)).toBe(true);
    const last = out.nodes.find((n) => n.id === out.lines[31].when);
    expect(last).toMatchObject({ kind: "or", inputs: [] });
    expect(normaliseDialogue(JSON.parse(JSON.stringify(out))).lines.map((l) => l.when)).toEqual(out.lines.map((l) => l.when));
  });
});

describe("normaliseDialogue: the object form", () => {
  const nodes = [{ id: "m", kind: "compare", key: "met", op: "set", x: 10.4, y: 20.6 }];
  it("keeps when pointing at a node; a missing node, blank or a non-string gives null; condition text is ignored", () => {
    const out = normaliseDialogue({ nodes, lines: [
      { id: "a", when: " m ", pages: "A" },
      { id: "b", when: "gone", pages: "B" },
      { id: "c", when: 3, condition: "met", pages: "C" },
    ] });
    expect(out.lines.map((l) => l.when)).toEqual(["m", null, null]);
    expect(out.nodes).toEqual([{ id: "m", kind: "compare", key: "met", op: "set", value: null, x: 10, y: 21 }]);
  });
  it("rounds positions, else auto positions; start and end default unless both coordinates are finite", () => {
    const out = normaliseDialogue({
      lines: [{ id: "a", x: 5.5, y: -2.2 }, { id: "b", x: 5 }, { id: "c", x: Infinity, y: 1 }],
      start: { x: 3.6, y: 4 }, end: { x: "1", y: 2 },
    });
    expect(out.lines.map((l) => [l.x, l.y])).toEqual([[6, -2], [autoLinePos(1).x, autoLinePos(1).y], [autoLinePos(2).x, autoLinePos(2).y]]);
    expect(out.start).toEqual({ x: 4, y: 4 });
    expect(out.end).toEqual(FLOW_END_POS);
  });
  it("lines that aren't an array give none; ids and caps follow the array form", () => {
    expect(normaliseDialogue({ lines: "x", nodes }).lines).toEqual([]);
    expect(normaliseDialogue({ lines: [{ id: "x" }, { id: "x" }, {}] }).lines.map((l) => l.id)).toEqual(["x", "l1", "l2"]);
  });
  it("is stable: normalising a flow again changes nothing", () => {
    const once = normaliseDialogue([{ id: "a", condition: "met, gold>=10 | thief", pages: "A", choices: [{ label: "Go", goto: "a" }] }]);
    expect(normaliseDialogue(JSON.parse(JSON.stringify(once)))).toEqual(once);
  });
});

describe("normaliseDialogue: junk", () => {
  it("anything else gives an empty flow", () => {
    for (const v of [undefined, null, "junk", 3, true]) expect(normaliseDialogue(v)).toEqual(emptyDialogueFlow());
    expect(normaliseDialogue({ a: 1 })).toEqual(emptyDialogueFlow());
  });
});

describe("splitPages", () => {
  it("splits on blank lines (CRLF, several, whitespace-only)", () => {
    expect(splitPages("One\r\n\r\nTwo")).toEqual(["One", "Two"]);
    expect(splitPages("One\n\n\n\nTwo")).toEqual(["One", "Two"]);
    expect(splitPages("One\n  \t \nTwo\nstill two")).toEqual(["One", "Two\nstill two"]);
  });
  it("blank text gives no pages", () => {
    expect(splitPages("")).toEqual([]);
    expect(splitPages(" \n\n ")).toEqual([]);
  });
});

describe("pickLine", () => {
  const nodes: DialogueConditionNode[] = [{ id: "m", kind: "compare", key: "met", op: "set", value: null, x: 0, y: 0 }];
  const flow = flowOf([line({ id: "a", when: "m" }), line({ id: "b", once: true }), line({ id: "c" })], nodes);
  it("the first whose condition holds wins", () => {
    expect(pickLine(flow, new Set(), tok({ met: true }))?.id).toBe("a");
    expect(pickLine(flow, new Set(), tok({}))?.id).toBe("b");
  });
  it("skips a once line already seen; an unwired line matches", () => {
    expect(pickLine(flow, new Set(["b"]), tok({}))?.id).toBe("c");
  });
  it("none gives null; a when naming a missing node never holds", () => {
    expect(pickLine(flowOf([line({ when: "m" })], nodes), new Set(), tok({}))).toBeNull();
    expect(pickLine(flowOf([line({ when: "gone" })]), new Set(), tok({ met: true }))).toBeNull();
    expect(pickLine(emptyDialogueFlow(), new Set(), tok({}))).toBeNull();
  });
});

type Raw = Record<string, unknown>;
const to = (...ids: string[]) => ids.map((goto) => ({ label: `To ${goto}`, goto }));
const isMet: DialogueConditionNode[] = [{ id: "m", kind: "compare", key: "met", op: "set", value: null, x: 0, y: 0 }];
const openIds = (lines: Raw[]) => openingLines(normaliseDialogue({ lines, nodes: isMet })).map((l) => l.id);
const again = (f: DialogueFlow) => normaliseDialogue(JSON.parse(JSON.stringify(f)));

describe("charts from before `opening`", () => {
  it("a line that a choice leads to, after a line that always plays, leaves Start (both forms)", () => {
    const lines = [{ id: "a", choices: to("b") }, { id: "b" }];
    expect(openIds(lines)).toEqual(["a"]);
    expect(openingLines(normaliseDialogue(lines)).map((l) => l.id)).toEqual(["a"]);
  });
  it("a line stays when nothing leads to it, or no earlier line always plays", () => {
    expect(openIds([{ id: "a" }, { id: "b" }])).toEqual(["a", "b"]);
    expect(openIds([{ id: "a", when: "m", choices: to("b") }, { id: "b" }])).toEqual(["a", "b"]);
    expect(openIds([{ id: "a", once: true, choices: to("b") }, { id: "b" }])).toEqual(["a", "b"]);
    expect(openIds([{ id: "a" }, { id: "b", choices: to("b") }])).toEqual(["a", "b"]);
    expect(openIds([{ id: "b" }, { id: "a", choices: to("b") }])).toEqual(["b", "a"]);
  });
  it("follows chains and loops", () => {
    expect(openIds([{ id: "a", choices: to("b") }, { id: "b", choices: to("c") }, { id: "c" }])).toEqual(["a"]);
    expect(openIds([{ id: "a", choices: to("b") }, { id: "b", choices: to("a") }])).toEqual(["a"]);
  });
  it("a moved line keeps its condition and Once", () => {
    const out = normaliseDialogue({ nodes: isMet, lines: [{ id: "a", choices: to("b") }, { id: "b", when: "m", once: true }] });
    expect(out.lines[1]).toMatchObject({ opening: false, when: "m", once: true });
  });
  it("doesn't run when any line has the field, so the author's choice stands", () => {
    for (const opening of [true, false]) {
      expect(openIds([{ id: "a", choices: to("b", "c") }, { id: "b" }, { id: "c", opening }])).toEqual(opening ? ["a", "b", "c"] : ["a", "b"]);
    }
    const first = normaliseDialogue([{ id: "a", choices: to("b") }, { id: "b" }]);
    expect(again(first)).toEqual(first);
    const back: DialogueFlow = { ...first, lines: first.lines.map((l) => ({ ...l, opening: true })) };
    expect(again(back)).toEqual(back);
  });
  it("ids like __proto__ and constructor are ordinary ids", () => {
    expect(openIds([{ id: "__proto__", choices: to("constructor", "toString") }, { id: "constructor" }])).toEqual(["__proto__"]);
  });
  it("picks the same line as the old rule, whatever has played and whatever the tokens", () => {
    const flows: Raw[][] = [];
    // Every mix of plain, conditional and Once lines, over several wirings.
    const kinds: Raw[] = [{}, { when: "m" }, { once: true }, { when: "m", once: true }];
    const wirings: string[][][] = [
      [[], [], []], [["b"], ["c"], []], [["b", "c"], [], []], [["a"], ["b"], ["c"]], [["b"], ["a"], ["b"]],
      [["c"], [], ["a"]], [["gone", "b"], ["gone"], []], [[], ["a", "c"], ["b"]],
    ];
    for (const w of wirings) for (const a of kinds) for (const b of kinds) for (const c of kinds)
      flows.push([a, b, c].map((k, i) => ({ id: "abc"[i], ...k, choices: to(...w[i]) })));
    let moved = 0;
    for (const lines of flows) {
      const flow = normaliseDialogue({ lines, nodes: isMet });
      moved += flow.lines.filter((l) => !l.opening).length;
      for (let mask = 0; mask < 8; mask++) for (const tokens of [{}, { met: true }] as Record<string, TokenValue>[]) {
        const seen = new Set(["a", "b", "c"].filter((_, i) => mask & (1 << i)));
        const old = flow.lines.find((l) => !(l.once && seen.has(l.id)) && (l.when === null || conditionHolds(flow.nodes, l.when, tok(tokens))));
        expect(pickLine(flow, seen, tok(tokens))?.id).toBe(old?.id);
      }
    }
    expect(moved).toBeGreaterThan(0);
  });
});

describe("Start and choices block fields", () => {
  it("pickLine skips lines that aren't on Start", () => {
    const flow = flowOf([line({ id: "a", opening: false }), line({ id: "b" })]);
    expect(pickLine(flow, new Set(), tok({}))?.id).toBe("b");
    expect(pickLine(flowOf([line({ opening: false })]), new Set(), tok({}))).toBeNull();
  });
  it("choicesAt is rounded; null when malformed or with no choices", () => {
    const at = (choicesAt: unknown, choices: unknown = to("x")) => normaliseDialogue({ lines: [{ id: "a", choices, choicesAt }] }).lines[0].choicesAt;
    expect(at({ x: 1.6, y: -2.2 })).toEqual({ x: 2, y: -2 });
    for (const v of [undefined, null, "x", [1, 2], { x: 1 }, { x: NaN, y: 1 }]) expect(at(v)).toBeNull();
    expect(at({ x: 1, y: 2 }, [])).toBeNull();
  });
  it("end survives a round trip", () => {
    expect(again(normaliseDialogue({ lines: [], end: { x: 7, y: 8 } })).end).toEqual({ x: 7, y: 8 });
  });
  it("reachedFrom gives the starting lines and all they lead to", () => {
    const lines = normaliseDialogue([{ id: "a", choices: to("b", "gone") }, { id: "b", choices: to("a") }, { id: "c" }]).lines;
    expect([...reachedFrom({ lines }, [lines[0]])].sort()).toEqual(["a", "b"]);
    expect(reachedFrom({ lines }, []).size).toBe(0);
  });
});

describe("dialogueProblems", () => {
  it("a line nothing on Start leads to; with nothing on Start, one message only", () => {
    expect(dialogueProblemItems(flowOf([line({ id: "a" }), line({ id: "b", opening: false })]))).toEqual([
      { itemId: "line:b", message: "Line b never plays: it isn't on Start and nothing on Start leads to it" },
    ]);
    expect(dialogueProblemItems(flowOf([line({ id: "a", opening: false }), line({ id: "b", opening: false })]))).toEqual([
      { itemId: "start", message: "No line is on Start: the NPC has nothing to say" },
    ]);
    expect(dialogueProblemItems(emptyDialogueFlow())).toEqual([]);
  });
  it("lines first (no text, a missing jump), then condition nodes, with their item ids", () => {
    const flow = flowOf([
      line({ id: "l1", when: "c" }),
      line({ id: "l3", pages: " \n " }),
      line({ id: "l4", choices: [{ label: "Go", token: null, goto: "l1" }, { label: "Lost", token: null, goto: "gone" }] }),
    ], [
      { id: "c", kind: "compare", key: "", op: "set", value: null, x: 0, y: 0 },
      { id: "g", kind: "or", inputs: [], x: 0, y: 0 },
    ]);
    expect(dialogueProblemItems(flow)).toEqual([
      { itemId: "line:l3", message: "Line l3 has no text" },
      { itemId: "choices:l4", message: "Line l4, choice 2 leads to a missing line" },
      { itemId: "cond:c", message: "Comparator c: no token key" },
      { itemId: "cond:g", message: "OR gate g has no inputs (it never holds)" },
      { itemId: "cond:g", message: "OR (g) is not connected to any line" },
    ]);
    expect(dialogueProblems(flow)).toEqual(dialogueProblemItems(flow).map((p) => p.message));
  });
});

describe("newDialogueLine", () => {
  it("picks a free id, at the next auto position or a rounded given one", () => {
    expect(newDialogueLine([])).toEqual({ id: "l1", when: null, pages: "", once: false, choices: [], ...autoLinePos(0), opening: true, choicesAt: null });
    expect(newDialogueLine([line({ id: "l1" }), line({ id: "l3" })])).toMatchObject({ id: "l2", ...autoLinePos(2) });
    expect(newDialogueLine([], { x: 1.6, y: -3.4 })).toMatchObject({ x: 2, y: -3 });
    expect(newDialogueLine([], undefined, false).opening).toBe(false);
  });
  it("lists braces that can't be read, in lines and choices", () => {
    const flow = normaliseDialogue({ lines: [{ id: "a", pages: "Hi {name", choices: [{ label: "{gold > 3}", token: null, goto: null }] }] });
    expect(dialogueProblemItems(flow)).toEqual([
      { itemId: "line:a", message: "Line a: a { is never closed" },
      { itemId: "choices:a", message: "Line a, choice 1: {gold > 3}: a test needs ? and a text after it" },
    ]);
  });
  it("keeps a choice's action, trimmed and capped; blank or not text = none", () => {
    const choice = (action: unknown) => normaliseDialogue({ lines: [{ id: "a", pages: "Hi", choices: [{ label: "Go", token: null, goto: null, action }] }] }).lines[0].choices[0];
    expect(choice(" buy ")).toEqual({ label: "Go", token: null, goto: null, action: "buy" });
    expect(choice("x".repeat(60)).action).toHaveLength(40);
    for (const none of ["  ", 3, null, undefined]) expect(choice(none)).toEqual({ label: "Go", token: null, goto: null });
  });
});

describe("a line that leads straight to another (next)", () => {
  const flow = (lines: Record<string, unknown>[]) => normaliseDialogue({ lines: lines.map((l) => ({ pages: "Hi", opening: false, ...l })) });
  it("is kept trimmed, and dropped when blank, malformed or beside choices", () => {
    const f = flow([{ id: "a", opening: true, next: " b " }, { id: "b", next: " " }, { id: "c", next: 3 }, { id: "d", next: "a", choices: [{ label: "x" }] }]);
    expect(f.lines[0].next).toBe("b");
    for (const l of f.lines.slice(1)) expect(l).not.toHaveProperty("next");
    expect(normaliseDialogue(f)).toEqual(f);
  });
  it("counts as reached, and a missing target is a problem", () => {
    expect(dialogueProblems(flow([{ id: "a", opening: true, next: "b" }, { id: "b", next: "c" }, { id: "c" }]))).toEqual([]);
    expect(dialogueProblems(flow([{ id: "a", opening: true, next: "zz" }]))).toEqual(["Line a leads to a missing line"]);
  });
  it("a circle with no choice is a problem, told once; one with a choice isn't", () => {
    expect(dialogueProblems(flow([{ id: "a", opening: true, next: "b" }, { id: "b", next: "c" }, { id: "c", next: "b" }]))).toEqual(["Lines b, c lead round in a circle with no choice: the talk never ends by itself"]);
    expect(dialogueProblems(flow([{ id: "a", opening: true, next: "a" }]))).toEqual(["Line a leads to itself: the talk never ends by itself"]);
    expect(dialogueProblems(flow([{ id: "a", opening: true, next: "b" }, { id: "b", choices: [{ label: "Again", goto: "a" }] }]))).toEqual([]);
  });
});
