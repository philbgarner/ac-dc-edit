import { describe, expect, it } from "vitest";
import type { TokenValue } from "../runtime/tokens";
import { encodeSeenToken, hasTokenCondition, initialTokenSeen, isTokenTrigger, readTokenTrigger, tokenConditionText } from "./tokenTrigger";

const tt = (props: Record<string, unknown> = {}) => ({ kind: "trap", trapType: "tokenTrigger", props });
const from = (...entries: [string, TokenValue][]) => { const m = new Map(entries); return (k: string) => m.get(k); };
const none = from();

describe("quest token triggers", () => {
  it("knows its own type and its condition", () => {
    expect(isTokenTrigger(tt())).toBe(true);
    expect(isTokenTrigger({ kind: "decoration", trapType: "tokenTrigger" })).toBe(false);
    expect(isTokenTrigger({ kind: "trap", trapType: "lever" })).toBe(false);
    expect(isTokenTrigger(null)).toBe(false);
    expect(isTokenTrigger(undefined)).toBe(false);
    expect(tokenConditionText(tt({ condition: "  gems>=3 " }))).toBe("gems>=3");
    expect(tokenConditionText(tt({ condition: 3 }))).toBe("");
    expect(hasTokenCondition(tt({ condition: "a" }))).toBe(true);
    expect(hasTokenCondition(tt({ condition: "  " }))).toBe(false);
    expect(hasTokenCondition({ kind: "trap", trapType: "lever", props: { condition: "a" } })).toBe(false);
  });

  it("encodeSeenToken tells apart missing, empty, 1, \"1\" and true", () => {
    const all = [undefined, "", 1, "1", true].map(encodeSeenToken);
    expect(new Set(all).size).toBe(5);
    expect(all[0]).toBe("");
  });

  it("initialTokenSeen: the starting value, \"0\" with a condition, \"\" for anything else", () => {
    const start = from(["quest", 2], ["gems", 5]);
    expect(initialTokenSeen(tt({ key: " quest " }), start)).toBe("2");
    expect(initialTokenSeen(tt({ key: "missing" }), start)).toBe("");
    expect(initialTokenSeen(tt({ key: " " }), start)).toBe("");
    expect(initialTokenSeen(tt({ key: "quest", condition: "gems>=3" }), start)).toBe("0"); // even when already met
    expect(initialTokenSeen({ kind: "trap", trapType: "lever", props: { key: "quest" } }, start)).toBe("");
  });

  it("readTokenTrigger without a condition: the value and no event; null when it watches nothing", () => {
    expect(readTokenTrigger(tt({ key: "quest" }), from(["quest", "1"]))).toEqual({ seen: '"1"', event: undefined });
    expect(readTokenTrigger(tt({ key: "quest" }), none)).toEqual({ seen: "", event: undefined });
    expect(readTokenTrigger(tt({ key: " ", condition: " " }), none)).toBeNull();
    expect(readTokenTrigger(tt({}), none)).toBeNull();
    expect(readTokenTrigger({ kind: "trap", trapType: "questToken", props: { key: "quest" } }, none)).toBeNull();
  });

  it("readTokenTrigger with a condition: on when met, off when not, any one of a list", () => {
    const o = tt({ key: "ignored", condition: "gems>=3" });
    expect(readTokenTrigger(o, from(["gems", 3]))).toEqual({ seen: "1", event: "on" });
    expect(readTokenTrigger(o, from(["gems", 2], ["ignored", 1]))).toEqual({ seen: "0", event: "off" });
    const list = tt({ condition: "red_key, stage=2" });
    expect(readTokenTrigger(list, from(["stage", 2]))!.event).toBe("on");
    expect(readTokenTrigger(list, from(["red_key", true]))!.event).toBe("on");
    expect(readTokenTrigger(list, none)!.event).toBe("off");
  });

  it("an unreadable condition is never met and doesn't fall back to any change", () => {
    const o = tt({ key: "quest", condition: "quest>=x" });
    expect(readTokenTrigger(o, from(["quest", 9]))).toEqual({ seen: "0", event: "off" });
  });

  it("__proto__ is an ordinary token name", () => {
    expect(readTokenTrigger(tt({ key: "__proto__" }), none)!.seen).toBe("");
    expect(readTokenTrigger(tt({ key: "__proto__" }), from(["__proto__", 1]))!.seen).toBe("1");
    expect(readTokenTrigger(tt({ condition: "__proto__" }), none)!.event).toBe("off");
    expect(readTokenTrigger(tt({ condition: "__proto__" }), from(["__proto__", true]))!.event).toBe("on");
  });
});
