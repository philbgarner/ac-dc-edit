import { describe, expect, it } from "vitest";
import type { Level } from "../model/types";
import {
  applyTokenOp, createTokens, parseTokenRequirements, parseTokenValue, setTokenKeys, startingTokens,
  tokensSatisfy, usedTokenKeys, type TokenChange, type TokenValue,
} from "./tokens";

function store(initial: Record<string, TokenValue> = {}) {
  const changes: TokenChange[] = [];
  return { t: createTokens(initial, (c) => changes.push(c)), changes };
}

describe("token store", () => {
  it("get of a missing key is undefined; set stores; all() is a copy", () => {
    const { t } = store();
    expect(t.get("a")).toBeUndefined();
    t.set("a", 1);
    expect(t.get("a")).toBe(1);
    const all = t.all();
    all.a = 99;
    expect(t.get("a")).toBe(1);
  });

  it("fires changes with prev, op and sourceId; equal values fire nothing", () => {
    const { t, changes } = store();
    t.set("a", 1, "src");
    t.set("a", 1);
    t.set("a", 2);
    expect(changes).toEqual([
      { key: "a", value: 1, prev: undefined, op: "set", sourceId: "src" },
      { key: "a", value: 2, prev: 1, op: "set" },
    ]);
  });

  it("deleting fires op clear; deleting a missing key fires nothing", () => {
    const { t, changes } = store({ a: true });
    t.set("b", undefined);
    expect(changes).toEqual([]);
    t.set("a", undefined);
    expect(changes).toEqual([{ key: "a", value: undefined, prev: true, op: "clear" }]);
    expect(t.get("a")).toBeUndefined();
  });

  it("validates keys and values, trims keys, and changes nothing on a throw", () => {
    const { t, changes } = store();
    expect(() => t.set("  ", 1)).toThrow();
    t.set(" k ", 1);
    expect(t.get("k")).toBe(1);
    expect(Object.keys(t.all())).toEqual(["k"]);
    for (const bad of [NaN, Infinity, {}, null]) expect(() => t.set("k", bad as unknown as TokenValue)).toThrow();
    expect(t.get("k")).toBe(1);
    expect(changes).toHaveLength(1);
  });

  it("copies initial and reset() restores it silently", () => {
    const initial = { a: 1 };
    const { t, changes } = store(initial);
    initial.a = 5;
    expect(t.get("a")).toBe(1);
    t.set("a", 2);
    t.set("b", "x");
    changes.length = 0;
    t.reset();
    expect(t.all()).toEqual({ a: 1 });
    expect(changes).toEqual([]);
  });

  it("rejects bad initial values", () => {
    expect(() => createTokens({ a: NaN })).toThrow();
  });

  it("apply() fires the right op", () => {
    const { t, changes } = store();
    t.apply("gems", "increment", 3, "s");
    t.apply("gems", "decrement");
    t.apply("gems", "clear");
    expect(changes.map((c) => [c.op, c.value])).toEqual([["increment", 3], ["decrement", 2], ["clear", undefined]]);
    expect(changes[0].sourceId).toBe("s");
  });
});

describe("applyTokenOp", () => {
  it("set and clear", () => {
    expect(applyTokenOp(1, "set", "x")).toBe("x");
    expect(applyTokenOp(1, "clear")).toBeUndefined();
  });
  it("increment and decrement", () => {
    expect(applyTokenOp(undefined, "increment")).toBe(1);
    expect(applyTokenOp(2, "increment", 3)).toBe(5);
    expect(applyTokenOp(0, "decrement")).toBe(-1);
    expect(applyTokenOp(2, "increment", "lots")).toBe(3);
    expect(applyTokenOp("str", "increment", 2)).toBe(2);
    expect(applyTokenOp(true, "decrement", 2)).toBe(-2);
  });
});

describe("parseTokenValue", () => {
  it("parses booleans and numbers", () => {
    expect(parseTokenValue("true")).toBe(true);
    expect(parseTokenValue(" FALSE ")).toBe(false);
    expect(parseTokenValue("3")).toBe(3);
    expect(parseTokenValue("-2")).toBe(-2);
    expect(parseTokenValue("1.5")).toBe(1.5);
  });
  it("leaves the rest as strings", () => {
    for (const s of ["3 keys", "", "1e3", "0x10"]) expect(parseTokenValue(s)).toBe(s);
  });
});

describe("token requirements", () => {
  const sat = (text: string, tokens: Record<string, TokenValue>) =>
    tokensSatisfy(parseTokenRequirements(text).requirements, (k) => tokens[k]);

  it("a bare name needs a truthy value", () => {
    expect(sat("k", { k: true })).toBe(true);
    expect(sat("k", { k: "x" })).toBe(true);
    expect(sat("k", { k: 2 })).toBe(true);
    for (const v of [false, 0, ""]) expect(sat("k", { k: v })).toBe(false);
    expect(sat("k", {})).toBe(false);
  });
  it("name=value matches by type", () => {
    expect(sat("n=2", { n: 2 })).toBe(true);
    expect(sat("n=2", { n: "2" })).toBe(false);
    expect(sat("b=true", { b: true })).toBe(true);
    expect(sat("b=true", { b: "true" })).toBe(false);
  });
  it("name>=n needs a number", () => {
    expect(sat("gems>=3", { gems: 3 })).toBe(true);
    expect(sat("gems>=3", { gems: 4 })).toBe(true);
    expect(sat("gems>=3", { gems: 2 })).toBe(false);
    expect(sat("gems>=3", { gems: "3" })).toBe(false);
  });
  it("any one is enough; empty is false", () => {
    expect(sat("a, gems>=3", { gems: 3 })).toBe(true);
    expect(sat("", { a: true })).toBe(false);
    expect(parseTokenRequirements("").requirements).toEqual([]);
  });
  it("reports malformed entries", () => {
    const r = parseTokenRequirements(">=3, a>=x, ok, a=");
    expect(r.errors).toEqual([">=3", "a>=x", "a="]);
    expect(r.requirements.map((q) => q.key)).toEqual(["ok"]);
  });
});

describe("startingTokens", () => {
  const level = (props?: Record<string, unknown>): Level =>
    ({ objects: props ? [{ id: "p", kind: "playerStart", x: 0, z: 0, props }] : [] }) as unknown as Level;

  it("no player start gives {}", () => {
    expect(startingTokens([level()])).toEqual({});
  });
  it("returns a validated copy", () => {
    const tokens = { a: 1, b: "x", c: true, bad: NaN, worse: { n: 1 } };
    const out = startingTokens([level({ tokens })]);
    expect(out).toEqual({ a: 1, b: "x", c: true });
    expect(out).not.toBe(tokens);
  });
  it("keeps keys named like Object.prototype members as ordinary tokens, without touching prototypes", () => {
    const tokens = JSON.parse('{"__proto__": true, "constructor": 2, "toString": "x"}') as Record<string, unknown>;
    const out = startingTokens([level({ tokens })]);
    expect(Object.keys(out).sort()).toEqual(["__proto__", "constructor", "toString"]);
    expect(Object.getPrototypeOf(out)).toBe(Object.prototype);
    expect(({} as Record<string, unknown>).constructor).toBe(Object);
    const store = createTokens(out);
    expect(store.get("__proto__")).toBe(true);
    expect(store.get("constructor")).toBe(2);
    expect(store.all()).toEqual(out);
  });
  it("a non-object prop gives {}", () => {
    expect(startingTokens([level({ tokens: "no" })])).toEqual({});
    expect(startingTokens([level({ tokens: [1] })])).toEqual({});
  });
});

describe("usedTokenKeys", () => {
  it("lists setter keys and door requirement keys across levels, sorted and unique", () => {
    const o = (trapType: string, props: Record<string, unknown>) => ({ id: trapType + String(props.key ?? props.keyTokens), kind: "trap", trapType, x: 0, z: 0, props });
    const a = { objects: [o("questToken", { key: " red_key " }), o("questToken", { key: "" }), o("door", { keyTokens: "gems>=3, stage=2, bad>=x" })] } as unknown as Level;
    const b = { objects: [o("questToken", { key: "gems" }), o("lever", { key: "no" })] } as unknown as Level;
    expect(usedTokenKeys([a, b])).toEqual(["gems", "red_key", "stage"]);
  });
  it("includes token triggers: the condition's keys when there is one, else the watched token", () => {
    const o = (id: string, props: Record<string, unknown>) => ({ id, kind: "trap", trapType: "tokenTrigger", x: 0, z: 0, props });
    const l = { objects: [
      o("a", { key: " red_key ", condition: " " }), o("b", { key: "ignored", condition: "gems>=3, stage=2, bad>=x" }), o("c", { key: " " }), o("d", {}),
    ] } as unknown as Level;
    expect(usedTokenKeys([l])).toEqual(["gems", "red_key", "stage"]);
  });
  it("includes NPC dialogue condition and choice keys", () => {
    const n = { id: "n", kind: "npc", x: 0, z: 0, props: { dialogue: [
      { condition: "met_smith, gold>=10 | is_thief", pages: "Hi", choices: [{ label: "Go", token: { key: "quest", op: "set", value: 1 }, goto: null }] },
      { condition: "bad<3", pages: "x" },
    ] } };
    expect(usedTokenKeys([{ objects: [n] } as unknown as Level])).toEqual(["gold", "is_thief", "met_smith", "quest"]);
  });
  it("includes the tokens NPC lines and choice labels show or test", () => {
    const n = { id: "n", kind: "npc", x: 0, z: 0, props: { dialogue: { lines: [
      { id: "a", pages: "Hi {hero ? {hero} : you}", choices: [{ label: "Pay {price}", token: null, goto: null }] },
    ] } } };
    expect(usedTokenKeys([{ objects: [n] } as unknown as Level])).toEqual(["hero", "price"]);
  });
  it("includes comparator keys from the flow (object) form, skipping blank keys", () => {
    const n = { id: "n", kind: "npc", x: 0, z: 0, props: { dialogue: {
      lines: [{ id: "a", when: "g", pages: "Hi", choices: [{ label: "Go", token: { key: "paid", op: "set", value: true }, goto: null }] }],
      nodes: [
        { id: "c1", kind: "compare", key: "stage", op: "eq", value: 2 },
        { id: "c2", kind: "compare", key: "", op: "set" },
        { id: "c3", kind: "compare", key: "alarm", op: "unset" },
        { id: "g", kind: "not", inputs: ["c1", "c3"] },
      ],
    } } };
    expect(usedTokenKeys([{ objects: [n] } as unknown as Level])).toEqual(["alarm", "paid", "stage"]);
  });
});

describe("token restore", () => {
  it("replaces the dictionary without firing changes", () => {
    const { t, changes } = store({ a: 1 });
    t.set("b", "x");
    const saved = t.all();
    t.set("a", 5);
    t.set("c", true);
    changes.length = 0;
    t.restore(JSON.parse(JSON.stringify(saved)));
    expect(t.all()).toEqual({ a: 1, b: "x" });
    expect(changes).toEqual([]);
  });
  it("rejects bad records, changing nothing", () => {
    const { t } = store({ a: 1 });
    expect(() => t.restore({ a: NaN })).toThrow(/token "a"/);
    expect(() => t.restore({ a: { x: 1 } as unknown as TokenValue })).toThrow(/token "a"/);
    expect(() => t.restore({ " ": 1 })).toThrow(/non-empty/);
    expect(() => t.restore([] as unknown as Record<string, TokenValue>)).toThrow(/object/);
    expect(t.all()).toEqual({ a: 1 });
  });
});

describe("setTokenKeys", () => {
  it("lists what sets tokens, not what reads them", () => {
    const objects = [
      { id: "p", kind: "playerStart", x: 0, z: 0, props: { tokens: { hero: "Mira" } } },
      { id: "t", kind: "trap", trapType: "questToken", x: 0, z: 0, props: { key: " gems " } },
      { id: "d", kind: "trap", trapType: "door", x: 0, z: 0, props: { keyTokens: "red_key" } },
      { id: "n", kind: "npc", x: 0, z: 0, props: { dialogue: { lines: [{ id: "a", pages: "{rank}", choices: [{ label: "Go", token: { key: "met", op: "set", value: null }, goto: null }] }] } } },
    ];
    expect([...setTokenKeys([{ objects } as unknown as Level])].sort()).toEqual(["gems", "hero", "met"]);
  });
});

describe("the tide's token", () => {
  const sea = (props: Record<string, unknown>) => [{ objects: [{ id: "s", kind: "trap", trapType: "sea", x: 0, z: 0, props }] }] as unknown as Level[];
  it("counts as used and as set while the Sea has a tide", () => {
    expect(usedTokenKeys(sea({ tide: true }))).toEqual(["tide"]);
    expect([...setTokenKeys(sea({ tide: true, tideToken: "moon" }))]).toEqual(["moon"]);
    expect(usedTokenKeys(sea({ tide: false }))).toEqual([]);
    expect([...setTokenKeys(sea({ tide: true, tideToken: "" }))]).toEqual([]);
  });
});
