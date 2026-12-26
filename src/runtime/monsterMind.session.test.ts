/** What the host hears of monsters that shoot and cast: events, the fight, checkpoints. */
import { describe, expect, it, vi } from "vitest";
import { createLevel } from "../model/ops";
import type { ItemDef, PlacedObject } from "../model/types";
import type { SessionEvents } from "./session";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const items: ItemDef[] = [
  { id: "frost", name: "staff of frost", sprite: "", kind: "treasure", valueTier: 0, slots: 1, spell: { effect: "damage", name: "ice lance", dice: "5", damageType: "cold", range: 6 } },
  { id: "mend", name: "mend", sprite: "", kind: "treasure", valueTier: 0, slots: 1, spell: { effect: "heal", dice: "4" } },
];
const monster = (props: Record<string, unknown>): PlacedObject =>
  ({ id: "m", kind: "monster", x: 5, z: 1, props: { type: "goblin", name: "archer", hitDice: "30", damage: "1", armourClass: 7, sightRange: 9, leash: 0, behaviour: "guard", ...props } });

async function setup(props: Record<string, unknown>) {
  const level = createLevel("A", 12, 12);
  level.cells.solid.fill(0);
  level.objects.push(monster(props));
  const r = await makeSession({ levels: [level], start: { x: 5, z: 5 }, items, party: { maxHp: 60, stats: { ac: 30 } } });
  await r.s.ready;
  const seen: string[] = [];
  const on = <K extends keyof SessionEvents>(k: K) => {
    const out: SessionEvents[K][] = [];
    r.s.on(k, (e) => { out.push(e); seen.push(k); });
    return out;
  };
  return { ...r, on, seen };
}

describe("a monster that shoots", () => {
  it("starts the fight before the first shot, and shoots without a lunge", async () => {
    const { s, on, seen, fake } = await setup({ rangedDamage: "3" });
    on("encounter");
    const hit = on("damage"), combat = on("combat"), attack = on("monsterattack");
    for (let i = 0; i < 4 && !hit.length; i++) await s.act("wait");
    expect(seen[0]).toBe("encounter");
    expect(combat[0]).toMatchObject({ by: "monster", ranged: true });
    expect(hit[0]).toMatchObject({ amount: 3, damageType: "piercing", sourceId: "m" });
    expect(attack[0]).toMatchObject({ id: "m" });
    expect(fake.calls.lungeAttack[0]).toEqual(["m", undefined, { still: true }]);
    s.destroy();
  });
});

describe("a monster that casts", () => {
  it("fires monstercast for the warning and the spell, then damage", async () => {
    const { s, on, seen } = await setup({ castItemId: "frost" });
    const cast = on("monstercast"), hit = on("damage");
    for (let i = 0; i < 5 && !hit.length; i++) await s.act("wait");
    expect(cast.map((c) => c.phase)).toEqual(["begin", "cast"]);
    expect(cast[0]).toMatchObject({ id: "m", spell: "ice lance", itemId: "frost", effect: "damage", x: 5, z: 1 });
    expect(hit[0]).toMatchObject({ amount: 5, damageType: "cold", sourceId: "m" });
    expect(seen).toEqual(["monstercast", "monstercast", "damage"]);
    s.destroy();
  });
  it("shows a heal's number and its casting state", async () => {
    const { s, on, fake } = await setup({ castItemId: "mend" });
    s.patchMonster("m", { hp: 5 });
    const cast = on("monstercast");
    for (let i = 0; i < 3 && !cast.length; i++) await s.act("wait");
    expect(s.inspect().monsters[0].state.casting).toBe(true);
    await s.act("wait");
    expect(cast[1]).toMatchObject({ phase: "cast", effect: "heal", healed: 4 });
    const numbers = fake.calls.showFloatingText;
    expect(numbers[numbers.length - 1].slice(0, 2)).toEqual(["m", "4"]);
    s.destroy();
  });
});
