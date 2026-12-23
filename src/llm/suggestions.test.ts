import { describe, expect, it } from "vitest";
import { CHANGE, LEVEL_PLACE, TWIST, WHO, buildSuggestRequest, builtInSuggestion, drawIngredients, freshBuiltIns, parseSuggestions } from "./suggestions";

describe("drawIngredients", () => {
  it("draws distinct ingredients of the kind, the same for the same seed", () => {
    const theme = drawIngredients("theme", 6, 3, []);
    expect(new Set(theme.map((i) => i.who)).size).toBe(6);
    expect(new Set(theme.map((i) => i.twist)).size).toBe(6);
    expect(theme.every((i) => WHO.includes(i.who) && TWIST.includes(i.twist))).toBe(true);
    expect(drawIngredients("theme", 6, 3, [])).toEqual(theme);
    expect(drawIngredients("change", 3, 1, []).every((i) => i.who === "" && CHANGE.includes(i.twist))).toBe(true);
    expect(drawIngredients("level", 3, 1, []).every((i) => LEVEL_PLACE.includes(i.twist))).toBe(true);
    expect(drawIngredients("change", 99, 1, [])).toHaveLength(CHANGE.length);
  });
  it("never draws an avoided word", () => {
    for (let seed = 0; seed < 20; seed++)
      for (const i of drawIngredients("theme", 40, seed, ["goblin", "no salt"])) expect(`${i.who} ${i.twist}`).not.toMatch(/goblin|salt/);
  });
});

describe("built-in suggestions", () => {
  it("read well alone", () => {
    expect(builtInSuggestion("theme", { who: "salt miners", twist: "left in a hurry" })).toBe("salt miners' rooms, left in a hurry");
    expect(builtInSuggestion("theme", { who: "a hill tribe", twist: "looted twice" })).toBe("a hill tribe's rooms, looted twice");
    expect(builtInSuggestion("level", { who: "monks", twist: "a dry cistern" })).toBe("a dry cistern, now home to monks");
  });
  it("don't repeat what was shown until they run out, and never what is there now", () => {
    let shown: string[] = [];
    for (let i = 0; i < 5; i++) {
      const next = freshBuiltIns("change", 3, i, [], shown);
      expect(next).toHaveLength(3);
      expect(next.some((s) => shown.includes(s))).toBe(false);
      shown = [...shown, ...next];
    }
    const now = CHANGE.slice(0, 2);
    const again = freshBuiltIns("change", 3, 9, [], CHANGE, now);
    expect(again).toHaveLength(3);
    expect(again.some((s) => now.includes(s))).toBe(false);
  });
});

describe("parseSuggestions", () => {
  it("cleans the good ones and drops cut-off, repeated, shown and avoided ones", () => {
    expect(parseSuggestions([
      '1. "Monks who fled a plague."', "salt miners who drowned in the", "MONKS who fled a plague", "already seen", "", 7, "x".repeat(141), "goblin cooks at war", "a camp of deserters",
    ], ["Already seen"], ["goblin"])).toEqual(["Monks who fled a plague", "a camp of deserters"]);
    expect(parseSuggestions({ a: 1 }, [])).toEqual([]);
  });
});

it("buildSuggestRequest keeps to barrow's limits", () => {
  const r = buildSuggestRequest("theme", { level: "Keep", rooms: Array.from({ length: 20 }, () => ({ name: "n".repeat(60), type: "none" })), theme: " t ", items: [] }, drawIngredients("theme", 9, 1, []), Array.from({ length: 50 }, (_, i) => `s${i}`), 7, "");
  expect(r.context.rooms).toHaveLength(12);
  expect(r.context.rooms[0].name).toHaveLength(40);
  expect(r.ingredients).toHaveLength(6);
  expect(r.shown).toHaveLength(30);
  expect(r.shown[29]).toBe("s49");
  expect(r).not.toHaveProperty("model");
});
