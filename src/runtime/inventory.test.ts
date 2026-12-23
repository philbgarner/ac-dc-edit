import { describe, expect, it } from "vitest";
import type { ItemFound } from "../traps/simulate";
import { coinSprite } from "../model/items";
import { createInventory, diffInventory, inventoryOptions, itemThrowEffect, itemUseEffect, rowOf, sideOf, itemUseOf } from "./inventory";

const thing = (uid: string, over: Partial<ItemFound> = {}): ItemFound =>
  ({ uid, defId: null, name: uid, sprite: "", kind: "treasure", valueTier: 1, value: 5, slots: 1, ...over });
const coins = (uid: string, gp: number): ItemFound =>
  ({ uid, defId: null, name: `${gp} gp`, sprite: "", kind: "coins", valueTier: 1, value: gp, slots: 1, amount: gp });
const pool = (hp: number, maxHp: number) => ({ hp, maxHp });

describe("slot layout", () => {
  it("even slots are left, odd right; row = slot / 2", () => {
    expect([0, 1, 2, 3, 14, 15].map(sideOf)).toEqual(["left", "right", "left", "right", "left", "right"]);
    expect([0, 1, 2, 3, 14, 15].map(rowOf)).toEqual([0, 0, 1, 1, 7, 7]);
  });

  it("new items take the lowest free slot, alternating left and right", () => {
    const inv = createInventory();
    const placed = ["a", "b", "c", "d"].map((u) => inv.add(thing(u)).added[0]!);
    expect(placed.map((e) => [e.slot, e.side, e.row])).toEqual([[0, "left", 0], [1, "right", 0], [2, "left", 1], [3, "right", 1]]);
    expect(inv.entries().map((e) => e.uid)).toEqual(["a", "b", "c", "d"]);
  });

  it("a hole is refilled lowest first; the others keep their slots", () => {
    const inv = createInventory();
    for (const u of ["a", "b", "c", "d"]) inv.add(thing(u));
    expect(inv.remove("b")).toMatchObject({ uid: "b", slot: 1 });
    expect(inv.remove("b")).toBeNull();
    expect(inv.entries().map((e) => [e.uid, e.slot])).toEqual([["a", 0], ["c", 2], ["d", 3]]);
    expect(inv.add(thing("e")).added[0]!.slot).toBe(1);
  });

  it("holds 16 by default: the 17th is refused, and freeSlots counts down", () => {
    const inv = createInventory();
    expect(inv.size).toBe(16);
    for (let i = 0; i < 16; i++) {
      expect(inv.freeSlots()).toBe(16 - i);
      inv.add(thing(`t${i}`));
    }
    expect(inv.freeSlots()).toBe(0);
    expect(inv.canFit(thing("x"))).toBe(false);
    expect(inv.add(thing("x"))).toEqual({ added: [], changed: [], leftover: 0 });
    expect(inv.entries()).toHaveLength(16);
  });

  it("slotsPerSide sets the size; bad options throw readable errors", () => {
    expect(createInventory({ slotsPerSide: 4 }).size).toBe(8);
    expect(() => createInventory({ slotsPerSide: 0 })).toThrow(/slotsPerSide/);
    expect(() => createInventory({ slotsPerSide: 2.5 })).toThrow(/whole number/);
    expect(() => createInventory({ slotsPerSide: 33 })).toThrow(/slotsPerSide/);
    expect(() => createInventory({ coinSlotMax: 0 })).toThrow(/coinSlotMax/);
    expect(() => createInventory({ bogus: 1 } as never)).toThrow(/no option "bogus"/);
    expect(() => inventoryOptions([] as never)).toThrow(/must be an object/);
    expect(inventoryOptions(undefined)).toEqual({ slotsPerSide: 8, coinSlotMax: 1000 });
  });

  it("entries and get are copies", () => {
    const inv = createInventory();
    inv.add(thing("a"));
    inv.entries()[0]!.name = "changed";
    inv.get("a")!.name = "changed";
    expect(inv.get("a")!.name).toBe("a");
    expect(inv.get("nope")).toBeUndefined();
  });
});

describe("coins", () => {
  it("merge into one coin slot that keeps its uid, with amount, value, name, tier and sprite following", () => {
    const inv = createInventory();
    const first = inv.add(coins("p1", 20));
    expect(first.added).toHaveLength(1);
    const slot = first.added[0]!;
    expect(slot).toMatchObject({ slot: 0, kind: "coins", defId: null, amount: 20, value: 20, name: "20 gp", valueTier: 1, sprite: coinSprite(20), slots: 1 });
    expect(slot.uid).toMatch(/^coins_/);
    const more = inv.add(coins("p2", 70));
    expect(more.added).toEqual([]);
    expect(more.changed).toEqual([expect.objectContaining({ uid: slot.uid, slot: 0, amount: 90, name: "90 gp", sprite: "items/0080 some gold coins" })]);
    inv.add(coins("p3", 500));
    expect(inv.entries()).toEqual([expect.objectContaining({ uid: slot.uid, amount: 590, valueTier: 3, sprite: "items/0250 lots of gold coins" })]);
    inv.add(coins("p4", 10));
    expect(inv.get(slot.uid)!.sprite).toBe("items/0600 pile of gold coins");
  });

  it("over the cap, a coin slot opens on the other side at its lowest free slot; beyond both, a leftover", () => {
    const inv = createInventory({ coinSlotMax: 100 });
    inv.add(thing("a")); // slot 0 (left)
    inv.add(thing("b")); // slot 1 (right)
    const r1 = inv.add(coins("p", 80)); // left: slot 2
    expect(r1.added.map((e) => [e.slot, e.amount])).toEqual([[2, 80]]);
    const r2 = inv.add(coins("q", 150)); // tops left up to 100, opens right (slot 3) with 100, 30 left over
    expect(r2.changed.map((e) => [e.slot, e.amount])).toEqual([[2, 100]]);
    expect(r2.added.map((e) => [e.slot, e.amount])).toEqual([[3, 100]]);
    expect(r2.leftover).toBe(30);
    expect(inv.canFit(coins("r", 1))).toBe(false);
    expect(inv.add(coins("r", 5))).toEqual({ added: [], changed: [], leftover: 5 });
  });

  it("the first coin slot goes on the left even when the right has the lower free slot", () => {
    const inv = createInventory();
    inv.add(thing("a")); // 0
    const r = inv.add(coins("p", 5));
    expect(r.added[0]!.slot).toBe(2);
  });

  it("with no free slot, coins still merge into a coin slot with room", () => {
    const inv = createInventory({ slotsPerSide: 1 });
    inv.add(coins("p", 5)); // slot 0
    inv.add(thing("a")); // slot 1
    expect(inv.freeSlots()).toBe(0);
    expect(inv.canFit(coins("q", 5))).toBe(true);
    expect(inv.canFit(thing("b"))).toBe(false);
    expect(inv.add(coins("q", 5)).changed[0]!.amount).toBe(10);
  });

  it("takeCoins splits off a pile: partial keeps the slot, all empties it, too much is clamped", () => {
    const inv = createInventory();
    const uid = inv.add(coins("p", 100)).added[0]!.uid;
    const part = inv.takeCoins(uid, 30)!;
    expect(part.pile).toMatchObject({ kind: "coins", amount: 30, value: 30, name: "30 gp", defId: null, sprite: coinSprite(30) });
    expect(part.pile.uid).toMatch(/^coins_drop_/);
    expect(part.pile.uid).not.toBe(uid);
    expect(part.entry).toMatchObject({ uid, amount: 70 });
    const rest = inv.takeCoins(uid, 500)!;
    expect(rest.pile.amount).toBe(70);
    expect(rest.entry).toBeNull();
    expect(inv.entries()).toEqual([]);
    const all = inv.add(coins("q", 9)).added[0]!.uid;
    expect(inv.takeCoins(all)!.pile.amount).toBe(9);
    expect(inv.takeCoins("nope")).toBeNull();
    inv.add(thing("a"));
    expect(inv.takeCoins("a")).toBeNull();
  });
});

describe("holds and clear", () => {
  it("holds a carried key's defId until it's removed", () => {
    const inv = createInventory();
    inv.add(thing("k1", { defId: "item_rusty_key", kind: "key" }));
    expect(inv.holds("item_rusty_key")).toBe(true);
    expect(inv.holds("item_other")).toBe(false);
    inv.remove("k1");
    expect(inv.holds("item_rusty_key")).toBe(false);
  });

  it("clear empties the pack and restarts the coin uids", () => {
    const inv = createInventory();
    const uid = inv.add(coins("p", 5)).added[0]!.uid;
    inv.add(thing("a"));
    inv.clear();
    expect(inv.entries()).toEqual([]);
    expect(inv.freeSlots()).toBe(16);
    expect(inv.add(coins("q", 5)).added[0]!.uid).toBe(uid);
  });
});

describe("itemUseEffect", () => {
  const potion = { kind: "consumable", name: "Potion of healing" };
  const use = { heal: 2, text: "You drink the potion." };

  it("treasure, and a consumable with no heal, can't be used", () => {
    expect(itemUseEffect({ kind: "treasure", name: "Goblet" }, use, pool(1, 8))).toEqual({ ok: false, reason: "notUsable" });
    expect(itemUseEffect(potion, undefined, pool(1, 8))).toEqual({ ok: false, reason: "notUsable" });
    expect(itemUseEffect(potion, { text: "Nothing" }, pool(1, 8))).toEqual({ ok: false, reason: "notUsable" });
  });

  it("is refused when the party is at max HP or down", () => {
    expect(itemUseEffect(potion, use, pool(8, 8))).toEqual({ ok: false, reason: "unhurt" });
    expect(itemUseEffect(potion, use, pool(0, 8))).toEqual({ ok: false, reason: "unhurt" });
  });

  it("adds the points to the pool, capped at max HP", () => {
    expect(itemUseEffect(potion, use, pool(3, 8))).toEqual({ ok: true, text: "You drink the potion.", heal: 2, detectMagic: false });
    expect(itemUseEffect(potion, use, pool(7, 8))).toMatchObject({ ok: true, heal: 1 });
  });

  it("carries use.empty", () => {
    expect(itemUseEffect(potion, { ...use, empty: "item_empty" }, pool(1, 4))).toMatchObject({ ok: true, empty: "item_empty" });
    expect(itemUseEffect(potion, use, pool(1, 4))).not.toHaveProperty("empty");
  });

  describe("Detect magic", () => {
    const scroll = { kind: "consumable", name: "Scroll of detect magic" };
    it("a detect-only consumable is usable with nobody hurt (no heal)", () => {
      expect(itemUseEffect(scroll, { detectMagic: true }, pool(8, 8))).toEqual({ ok: true, text: "You use the Scroll of detect magic.", heal: 0, detectMagic: true });
    });
    it("heal + detect unhurt or down is ok with no heal", () => {
      expect(itemUseEffect(potion, { heal: 2, detectMagic: true }, pool(8, 8))).toMatchObject({ ok: true, heal: 0, detectMagic: true });
      expect(itemUseEffect(potion, { heal: 2, detectMagic: true }, pool(0, 8))).toMatchObject({ ok: true, heal: 0, detectMagic: true });
    });
    it("heal + detect heals a hurt party", () => {
      expect(itemUseEffect(potion, { heal: 2, detectMagic: true }, pool(5, 8))).toMatchObject({ ok: true, heal: 2, detectMagic: true });
    });
    it("heal-only with nobody hurt is still unhurt; non-consumables are still notUsable", () => {
      expect(itemUseEffect(potion, { heal: 2 }, pool(8, 8))).toEqual({ ok: false, reason: "unhurt" });
      expect(itemUseEffect({ kind: "treasure", name: "Orb" }, { detectMagic: true }, pool(8, 8))).toEqual({ ok: false, reason: "notUsable" });
      expect(itemUseEffect(scroll, { detectMagic: false }, pool(1, 8))).toEqual({ ok: false, reason: "notUsable" });
    });
  });

  it("the text falls back to \"You use the X.\"", () => {
    expect(itemUseEffect(potion, { heal: 1 }, pool(1, 8))).toMatchObject({ ok: true, text: "You use the Potion of healing." });
  });

  it("the fallback uses the name without its article", () => {
    const named = { kind: "consumable", name: "a small healing potion", baseName: "small healing potion" };
    expect(itemUseEffect(named, { heal: 1 }, pool(1, 8))).toMatchObject({ ok: true, text: "You use the small healing potion." });
  });

  it("itemUseOf reads the catalogue use by defId", () => {
    const byId = new Map([["item_healing_potion", { id: "item_healing_potion", name: "P", sprite: "", kind: "consumable" as const, valueTier: 2 as const, slots: 1, use }]]);
    expect(itemUseOf({ defId: "item_healing_potion" }, byId)).toEqual(use);
    expect(itemUseOf({ defId: null }, byId)).toBeUndefined();
  });
});

describe("diffInventory", () => {
  it("reports added, removed and changed entries by uid", () => {
    const inv = createInventory();
    inv.add(thing("a"));
    const coinUid = inv.add(coins("p", 5)).added[0]!.uid;
    const before = inv.entries();
    inv.remove("a");
    inv.add(coins("q", 5));
    inv.add(thing("b"));
    const d = diffInventory(before, inv.entries());
    expect(d.removed.map((e) => e.uid)).toEqual(["a"]);
    expect(d.added.map((e) => e.uid)).toEqual(["b"]);
    expect(d.changed.map((e) => [e.uid, e.amount])).toEqual([[coinUid, 10]]);
    expect(diffInventory(before, before)).toEqual({ added: [], removed: [], changed: [] });
  });

  it("a different quality counts as a change", () => {
    const inv = createInventory();
    inv.add(thing("a"));
    const before = inv.entries();
    const after = before.map((e) => ({ ...e, quality: "masterful" as const }));
    expect(diffInventory(before, after).changed.map((e) => e.uid)).toEqual(["a"]);
  });
});

describe("equipped entries", () => {
  it("setEquipped turns it on and off; null for an unknown uid", () => {
    const inv = createInventory();
    inv.add(thing("a"));
    expect(inv.setEquipped("a", true)).toMatchObject({ uid: "a", equipped: true });
    expect(inv.setEquipped("a", false)).not.toHaveProperty("equipped");
    expect(inv.setEquipped("nope", true)).toBeNull();
  });

  it("remove, replace and clear forget it, and add ignores stray pack fields", () => {
    const inv = createInventory();
    const again = () => inv.add({ ...thing("a"), equipped: true, slot: 9 } as never).added[0]!;
    expect(again()).toMatchObject({ slot: 0 });
    expect(again()).not.toHaveProperty("equipped");
    inv.clear();
    again();
    inv.setEquipped("a", true);
    inv.remove("a");
    expect(again()).not.toHaveProperty("equipped");
    inv.setEquipped("a", true);
    expect(inv.replace("a", thing("a"))).not.toHaveProperty("equipped");
    inv.setEquipped("a", true);
    inv.clear();
    expect(again()).not.toHaveProperty("equipped");
  });

  it("snapshot and restore keep it, a bad value changes nothing, and the diff reports it", () => {
    const inv = createInventory();
    inv.add(thing("a"));
    const before = inv.entries();
    inv.setEquipped("a", true);
    expect(diffInventory(before, inv.entries()).changed.map((e) => e.uid)).toEqual(["a"]);
    const snap = JSON.parse(JSON.stringify(inv.snapshot()));
    const other = createInventory();
    other.restore(snap);
    expect(other.get("a")!.equipped).toBe(true);
    const bad = structuredClone(snap);
    bad.entries[0].equipped = "yes";
    expect(() => other.restore(bad)).toThrow(/equipped must be true or absent/);
    expect(other.get("a")!.equipped).toBe(true);
    delete snap.entries[0].equipped;
    other.restore(snap);
    expect(other.get("a")).not.toHaveProperty("equipped");
  });
});

describe("pack look in snapshot / restore", () => {
  const rope = { uid: "u1", defId: "rope", name: "a rope", sprite: "", kind: "junk", valueTier: 0, value: 1, slots: 1 } as ItemFound;
  it("round trips an item's look, cleans a hand-edited one, and old entries restore with none", () => {
    const inv = createInventory({ slotsPerSide: 2 });
    inv.add({ ...rope, tint: "#ff0000", tintStrength: 0.5, effects: [{ id: "fx1", type: "glow", enabled: true, params: {} }] });
    const snap = JSON.parse(JSON.stringify(inv.snapshot()));
    const other = createInventory({ slotsPerSide: 2 });
    other.restore(snap);
    expect(other.entries()[0]).toMatchObject({ tint: "#ff0000", tintStrength: 0.5 });
    expect(other.entries()[0]!.effects).toHaveLength(1);
    snap.entries[0].tint = "red";
    snap.entries[0].effects = [{ type: "boom" }];
    other.restore(snap);
    expect(other.entries()[0]).not.toHaveProperty("tint");
    expect(other.entries()[0]).not.toHaveProperty("effects");
    const old = createInventory({ slotsPerSide: 2 });
    old.add(rope);
    other.restore(JSON.parse(JSON.stringify(old.snapshot())));
    expect(other.entries()[0]).not.toHaveProperty("tint");
  });
});

describe("pack snapshot / restore", () => {
  it("round-trips entries, slots and the coin counter", () => {
    const inv = createInventory();
    inv.add(thing("a"));
    inv.add(thing("b"));
    inv.add(coins("c", 30));
    inv.remove("a");
    const snap = JSON.parse(JSON.stringify(inv.snapshot()));
    const other = createInventory();
    other.add(thing("zzz"));
    other.restore(snap);
    expect(other.entries()).toEqual(inv.entries());
    expect(other.snapshot()).toEqual(inv.snapshot());
    // the coin counter came back: the next pile's uid doesn't clash
    expect(other.takeCoins(other.entries().find((e) => e.kind === "coins")!.uid, 5)!.pile.uid).toBe(inv.takeCoins(inv.entries().find((e) => e.kind === "coins")!.uid, 5)!.pile.uid);
  });

  it("rejects a save from a bigger pack, clashing slots or uids and bad fields (changing nothing)", () => {
    const big = createInventory({ slotsPerSide: 8 });
    for (let i = 0; i < 6; i++) big.add(thing(`i${i}`));
    const small = createInventory({ slotsPerSide: 2 });
    small.add(thing("keep"));
    expect(() => small.restore(big.snapshot())).toThrow(/slot 4, but this pack has only 4 slots/);
    const snap = small.snapshot();
    expect(() => small.restore({ ...snap, entries: [snap.entries[0]!, { ...snap.entries[0]!, uid: "x" }] })).toThrow(/two items in slot 0/);
    expect(() => small.restore({ ...snap, entries: [snap.entries[0]!, { ...snap.entries[0]!, slot: 1 }] })).toThrow(/twice/);
    expect(() => small.restore({ ...snap, entries: [{ ...snap.entries[0]!, value: "5" as unknown as number }] })).toThrow(/value must be a finite number/);
    expect(() => small.restore({ ...snap, coinSeq: -1 })).toThrow(/coinSeq/);
    expect(() => small.restore(null as unknown as typeof snap)).toThrow(/saved pack/);
    expect(small.entries().map((e) => e.uid)).toEqual(["keep"]);
  });
});

describe("Inventory.replace", () => {
  it("swaps in the same slot with a new uid, and shows as removed plus added", () => {
    const inv = createInventory();
    inv.add(thing("a"));
    inv.add(thing("p"));
    inv.add(thing("c"));
    const before = inv.entries();
    const e = inv.replace("p", thing("p_empty", { kind: "junk" }));
    expect(e).toMatchObject({ uid: "p_empty", slot: 1, kind: "junk" });
    expect(inv.entries().map((x) => [x.slot, x.uid])).toEqual([[0, "a"], [1, "p_empty"], [2, "c"]]);
    expect(inv.get("p")).toBeUndefined();
    const d = diffInventory(before, inv.entries());
    expect(d.removed.map((x) => x.uid)).toEqual(["p"]);
    expect(d.added.map((x) => x.uid)).toEqual(["p_empty"]);
  });
  it("is null for an unknown uid and changes nothing", () => {
    const inv = createInventory();
    inv.add(thing("a"));
    expect(inv.replace("zz", thing("n"))).toBeNull();
    expect(inv.entries().map((x) => x.uid)).toEqual(["a"]);
  });
  it("round-trips through snapshot and restore", () => {
    const inv = createInventory();
    inv.add(thing("a"));
    inv.replace("a", thing("b"));
    const other = createInventory();
    other.restore(JSON.parse(JSON.stringify(inv.snapshot())));
    expect(other.entries()).toEqual(inv.entries());
  });
  it("falls back to remove then add for a coin entry", () => {
    const inv = createInventory();
    inv.add(thing("a"));
    inv.add(thing("b"));
    expect(inv.replace("a", coins("c", 10))).toMatchObject({ kind: "coins", slot: 0 });
    expect(inv.entries()).toHaveLength(2);
  });
});

describe("itemThrowEffect", () => {
  const potion = { kind: "consumable", name: "a bottle of poison", baseName: "bottle of poison" };
  it("a consumable with thrown is ok, with the default text from its base name", () => {
    expect(itemThrowEffect(potion, { effect: "poison" })).toEqual({ ok: true, effect: "poison", text: "You throw the bottle of poison." });
    expect(itemThrowEffect(potion, { effect: "charm", text: "Catch!" })).toEqual({ ok: true, effect: "charm", text: "Catch!" });
  });
  it("no thrown, or not a consumable, is notThrowable", () => {
    expect(itemThrowEffect(potion, undefined)).toEqual({ ok: false, reason: "notThrowable" });
    expect(itemThrowEffect({ ...potion, kind: "junk" }, { effect: "poison" })).toEqual({ ok: false, reason: "notThrowable" });
    expect(itemThrowEffect({ ...potion, kind: "coins" }, { effect: "poison" })).toEqual({ ok: false, reason: "notThrowable" });
  });
});
