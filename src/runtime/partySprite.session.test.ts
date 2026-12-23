import { describe, expect, it, vi } from "vitest";
import type { Level, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";
import type { PartyDef } from "./party";
import type { PartySpriteConfig } from "../model/partySprite";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });
const settle = () => new Promise<void>((r) => setTimeout(r, 0));

const duo = (): PartyDef => ({ maxHp: 10 });
const sprite: PartySpriteConfig = { normal: "hero", hurt: "hero_hurt", dead: "hero_dead", hurtThreshold: 0.5 };

/** Open 8x8, the party at 2,2 facing north: a 3-damage needle on the party's cell, a checkpoint one step ahead. */
function trapLevel(): Level {
  const l = createLevel("A", 8, 8);
  l.cells.solid.fill(0);
  l.objects.push(
    trap("t", "needle", 2, 2, { damage: "3", saveVs: "none", lethal: false, rearm: "always" }),
    trap("cp", "checkpoint", 2, 1, { range: 0 }),
  );
  return l;
}

type Fake = Awaited<ReturnType<typeof makeSession>>["fake"];
/** The last look the session set: [state, before]. */
const lastLook = (fake: Fake) => fake.calls.setPartyLook[fake.calls.setPartyLook.length - 1];

describe("party sprite (session)", () => {
  it("passes the config into every level build and sets the look on build", async () => {
    const { s, fake } = await makeSession({ levels: [trapLevel()], party: duo(), partySprite: sprite });
    await s.ready;
    expect(fake.built[0]!.partySprite).toEqual(sprite);
    expect(lastLook(fake)).toEqual(["normal", "normal"]);
    await s.rebuild();
    expect(fake.built).toHaveLength(2);
    expect(fake.built[1]!.partySprite).toEqual(sprite);
    expect(lastLook(fake)).toEqual(["normal", "normal"]);
    s.destroy();
  });

  it("goes normal → hurt at the threshold → normal on heal → dead on death", async () => {
    const { s, fake } = await makeSession({ levels: [trapLevel()], party: duo(), partySprite: sprite });
    await s.ready;
    s.setHp(6);
    await settle();
    expect(lastLook(fake)).toEqual(["normal", "normal"]);
    s.setHp(5); // exactly half
    await settle();
    expect(lastLook(fake)).toEqual(["hurt", "hurt"]);
    s.setHp(10);
    await settle();
    expect(lastLook(fake)).toEqual(["normal", "normal"]);
    s.setHp(0);
    await settle();
    expect(s.getState().dead).toBe(true);
    // Killed from full HP: a blank dead sprite would keep the normal look.
    expect(lastLook(fake)).toEqual(["dead", "normal"]);
    s.destroy();
  });

  it("several HP changes in one go make one look update, from the final HP; a kill keeps the look from before it", async () => {
    const { s, fake } = await makeSession({ levels: [trapLevel()], party: duo(), partySprite: sprite });
    await s.ready;
    s.setHp(1);
    await settle();
    expect(lastLook(fake)).toEqual(["hurt", "hurt"]);
    s.setHp(10);
    await settle();
    const before = fake.calls.setPartyLook.length;
    // Two changes in one go (no await between): one look update, from the final HP.
    s.setHp(4);
    s.setHp(0);
    await settle();
    expect(fake.calls.setPartyLook.length).toBe(before + 1);
    expect(lastLook(fake)).toEqual(["dead", "normal"]);
    s.destroy();
  });

  it("requests a flash on party damage", async () => {
    const { s, fake } = await makeSession({ levels: [trapLevel()], party: duo(), partySprite: sprite });
    await s.ready;
    expect(fake.calls.flashParty).toHaveLength(0);
    s.fire("t");
    expect(fake.calls.flashParty).toHaveLength(1);
    await settle();
    expect(s.getState().hp).toBe(7);
    s.destroy();
  });

  it("respawn and checkpoint restore recompute the look from the restored HP", async () => {
    const { s, fake } = await makeSession({ levels: [trapLevel()], party: duo(), partySprite: sprite });
    await s.ready;
    s.setHp(4); // hurt when the checkpoint is taken
    expect(await s.act("moveForward")).toBe(true); // onto the checkpoint
    await settle();
    expect(s.getLastCheckpoint()).not.toBeNull();
    s.setHp(10);
    await settle();
    expect(lastLook(fake)).toEqual(["normal", "normal"]);
    s.setHp(0);
    await settle();
    expect(lastLook(fake)).toEqual(["dead", "normal"]);
    expect(await s.respawn()).toBe("checkpoint");
    await settle();
    expect(lastLook(fake)).toEqual(["hurt", "hurt"]);
    // A restore with the party healthy goes back to normal.
    s.setHp(10);
    await settle();
    await s.restoreCheckpoint();
    await settle();
    expect(lastLook(fake)).toEqual(["hurt", "hurt"]);
    s.destroy();
  });

  it("restart goes back to the full-HP look", async () => {
    const { s, fake } = await makeSession({ levels: [trapLevel()], party: duo(), partySprite: sprite });
    await s.ready;
    s.setHp(0);
    await settle();
    expect(lastLook(fake)![0]).toBe("dead");
    expect(await s.respawn()).toBe("restart");
    await settle();
    expect(lastLook(fake)).toEqual(["normal", "normal"]);
    s.destroy();
  });

  it("without a party sprite nothing is passed or set (the flash request is harmless)", async () => {
    const { s, fake } = await makeSession({ levels: [trapLevel()], party: duo() });
    await s.ready;
    expect(fake.built[0]).not.toHaveProperty("partySprite");
    s.setHp(1);
    await settle();
    expect(fake.calls.setPartyLook).toHaveLength(0);
    s.destroy();
  });

  it("re-checks the config: a junk threshold falls back to 0.5 and non-string names are dropped", async () => {
    const junk = { normal: "hero", hurt: 5, dead: "", hurtThreshold: NaN } as unknown as PartySpriteConfig;
    const { s, fake } = await makeSession({ levels: [trapLevel()], party: duo(), partySprite: junk });
    await s.ready;
    expect(fake.built[0]!.partySprite).toEqual({ normal: "hero", hurtThreshold: 0.5 });
    s.destroy();
  });
});
