import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createEncounter, type InitiativeEntity } from "./encounter";

/** An rng that makes 1d20 come up with these rolls, in order (then 1s). */
const d20s = (...rolls: number[]) => {
  let i = 0;
  return () => (i < rolls.length ? (rolls[i++] - 1) / 20 + 0.01 : 0);
};
const monster = (id: string, props: Record<string, unknown> = {}): InitiativeEntity =>
  ({ kind: "monster", id, name: id, hitDice: 1, props });
const party: InitiativeEntity = { kind: "party", id: "party" };

describe("encounter", () => {
  it("starts on the first engaged monster; the default score is the roll", () => {
    const enc = createEncounter({}, d20s(12, 7, 15)); // party 12, a 7, b 15
    expect(enc.active).toBe(false);
    expect(enc.update([party, monster("a"), monster("b")])).toEqual({ started: true, ended: false, joined: [], left: [] });
    expect(enc.active).toBe(true);
    expect(enc.order()).toEqual([
      { id: "b", kind: "monster", name: "b", roll: 15, score: 15 },
      { id: "party", kind: "party", name: "party", roll: 12, score: 12 },
      { id: "a", kind: "monster", name: "a", roll: 7, score: 7 },
    ]);
    // The same set again changes nothing.
    expect(enc.update([party, monster("a"), monster("b")])).toEqual({ started: false, ended: false, joined: [], left: [] });
  });

  it("the score callback gets the entity and roll, and its result is used", () => {
    const seen: [string, number][] = [];
    const enc = createEncounter({
      score: (e, roll) => {
        seen.push([e.id, roll]);
        return roll + (e.kind === "party" ? 100 : Number(e.props.agility ?? 0));
      },
    }, d20s(1, 5));
    enc.update([party, monster("a", { agility: 3 })]);
    expect(seen).toEqual([["party", 1], ["a", 5]]);
    expect(enc.order().map((e) => [e.id, e.score])).toEqual([["party", 101], ["a", 8]]);
  });

  it("respects the dice notation", () => {
    const enc = createEncounter({ dice: "1d1+5" }, makeRng(3));
    enc.update([party, monster("a"), monster("b")]);
    expect(enc.order().every((e) => e.roll === 6 && e.score === 6)).toBe(true);
  });

  it("ties: party wins by default, monster on request, reroll breaks it", () => {
    const p = createEncounter({}, d20s(10, 10));
    p.update([party, monster("a")]);
    expect(p.order().map((e) => e.id)).toEqual(["party", "a"]);

    const m = createEncounter({ ties: "monster" }, d20s(10, 10));
    m.update([party, monster("a")]);
    expect(m.order().map((e) => e.id)).toEqual(["a", "party"]);
    expect(m.ahead()).toEqual(["a"]);

    // Tie at 10, reroll ties again at 4–4, then the monster wins 9 vs 3. Scores keep the original rolls.
    const r = createEncounter({ ties: "reroll" }, d20s(10, 10, 4, 4, 3, 9));
    r.update([party, monster("a")]);
    expect(r.order().map((e) => [e.id, e.score])).toEqual([["a", 10], ["party", 10]]);

    // Endless ties: the party wins after 10 rerolls.
    const forever = createEncounter({ ties: "reroll", dice: "1d1" }, makeRng(1));
    forever.update([party, monster("a")]);
    expect(forever.order().map((e) => e.id)).toEqual(["party", "a"]);
  });

  it("monsters tied with each other go in placement order", () => {
    const enc = createEncounter({}, d20s(5, 9, 9));
    enc.update([party, monster("x"), monster("y")]);
    expect(enc.order().map((e) => e.id)).toEqual(["x", "y", "party"]);
  });

  it("ahead() is the opening strike; monsterOrder() rotates: below the party, then above", () => {
    const enc = createEncounter({}, d20s(10, 18, 4, 14, 2)); // party 10; a 18, b 4, c 14, d 2
    enc.update([party, monster("a"), monster("b"), monster("c"), monster("d")]);
    expect(enc.order().map((e) => e.id)).toEqual(["a", "c", "party", "b", "d"]);
    expect(enc.ahead()).toEqual(["a", "c"]);
    expect(enc.monsterOrder()).toEqual(["b", "d", "a", "c"]);
  });

  it("joiners roll and slot in by score, or act last", () => {
    const rolled = createEncounter({}, d20s(10, 5, 15));
    rolled.update([party, monster("a")]);
    expect(rolled.update([party, monster("a"), monster("b")])).toMatchObject({ joined: ["b"], started: false });
    expect(rolled.order().map((e) => e.id)).toEqual(["b", "party", "a"]);

    const last = createEncounter({ joiners: "last" }, d20s(10, 5, 20));
    last.update([party, monster("a")]);
    last.update([party, monster("a"), monster("b")]);
    expect(last.order().map((e) => e.id)).toEqual(["party", "a", "b"]);
    expect(last.ahead()).toEqual([]);
    expect(last.monsterOrder()).toEqual(["a", "b"]);
  });

  it("monsters that leave drop out; an empty set ends and resets the encounter", () => {
    const enc = createEncounter({}, d20s(10, 5, 15, 8, 3));
    enc.update([party, monster("a"), monster("b")]);
    expect(enc.update([party, monster("b")])).toEqual({ started: false, ended: false, joined: [], left: ["a"] });
    expect(enc.order().map((e) => e.id)).toEqual(["b", "party"]);
    expect(enc.update([party])).toEqual({ started: false, ended: true, joined: [], left: ["b"] });
    expect(enc.active).toBe(false);
    expect(enc.order()).toEqual([]);
    expect(enc.update([])).toEqual({ started: false, ended: false, joined: [], left: [] });
    // The next fight rolls fresh: party 8, a 3.
    expect(enc.update([party, monster("a")]).started).toBe(true);
    expect(enc.order().map((e) => [e.id, e.roll])).toEqual([["party", 8], ["a", 3]]);
  });

  it("end() forgets the fight", () => {
    const enc = createEncounter({}, d20s(10, 5));
    enc.update([party, monster("a")]);
    enc.end();
    expect(enc.active).toBe(false);
    expect(enc.ahead()).toEqual([]);
    expect(enc.monsterOrder()).toEqual([]);
  });
});
