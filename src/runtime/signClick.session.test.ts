/**
 * Clicking a sign reads it exactly as interact does: faced, from a
 * distance within the click range, and for signs drawn on a wall, floor or ceiling surface.
 */
import { describe, expect, it, vi } from "vitest";
import type { Level, PlacedObject } from "../model/types";
import { createLevel } from "../model/ops";
import { OBJECT_PARAMS, SIGN_CHANNEL, defaultProps, getTrapType } from "../traps/registry";
import { makeSession } from "./testing/fakeLive";

vi.mock("../engine/liveLevel", async (orig) => (await import("./testing/fakeLive")).fakeLiveFactory(await orig()));

const open = (w = 8, h = 8): Level => {
  const lv = createLevel("A", w, h);
  lv.cells.solid.fill(0);
  return lv;
};
const settle = () => new Promise<void>((r) => setTimeout(r, 0));
const trap = (id: string, trapType: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
  ({ id, kind: "trap", trapType, x, z, props: { ...defaultProps(getTrapType(trapType)!.params), hidden: false, ...props } });

/** A sign as the editor places it (every decoration default), with `props` on top. */
const sign = (id: string, x: number, z: number, props: Record<string, unknown> = {}, facing?: 0 | 1 | 2 | 3, more: Partial<PlacedObject> = {}): PlacedObject => ({
  id, kind: "decoration", x, z, ...(facing === undefined ? {} : { facing }), ...more,
  props: { ...defaultProps(OBJECT_PARAMS.decoration), type: "sign", name: "Plaque", notes: "Turn back", ...props },
});

/** Start a session on `level` (party at `start`, facing north unless given) and record sign reads and log lines. */
async function setup(level: Level, start: { x: number; z: number; facing?: 0 | 1 | 2 | 3 } = { x: 2, z: 2 }) {
  const { s, fake } = await makeSession({ levels: [level], start });
  await s.ready;
  const reads: string[] = [];
  const lines: string[] = [];
  s.on("broadcast", (e) => { if (e.channel === SIGN_CHANNEL) reads.push(e.message ?? ""); });
  s.on("log", (l) => lines.push(l.text));
  /** Click with the pick returning `hit`; waits for the action to settle. */
  const click = async (hit: { cx: number; cz: number; entityId?: string }) => {
    fake.pick = () => hit;
    const r = s.clickAt(1, 1);
    await settle();
    await settle();
    return r;
  };
  return { s, fake, reads, lines, click };
}

describe("clicking a sign", () => {
  for (const readOn of ["interact", "both"]) {
    it(`reads a faced sign (Read on ${readOn})`, async () => {
      const a = open();
      a.objects.push(sign("sg", 2, 1, { readOn }));
      const { s, reads, click } = await setup(a);
      expect(await click({ cx: 2, cz: 1, entityId: "sg" })).toBe(true);
      expect(reads).toEqual(["Turn back"]);
      s.destroy();
    });
  }

  it("reads a sign two and three cells away within the click range; the party stays put", async () => {
    for (const z of [0, 5]) {
      const a = open();
      a.objects.push(sign("sg", 2, z));
      const { s, fake, reads, click } = await setup(a);
      const before = fake.player();
      expect(await click({ cx: 2, cz: z, entityId: "sg" })).toBe(true);
      expect(reads).toEqual(["Turn back"]);
      expect(fake.player()).toEqual(before);
      s.destroy();
    }
  });

  it("says 'Out of reach' beyond the click range and does not read", async () => {
    const a = open();
    a.objects.push(sign("sg", 2, 6));
    const { s, reads, lines, click } = await setup(a);
    s.setClickRange(2);
    await click({ cx: 2, cz: 6, entityId: "sg" });
    expect(reads).toEqual([]);
    expect(lines).toContain("Out of reach");
    s.destroy();
  });

  it("does not read a sign out of sight (behind a wall)", async () => {
    const a = open();
    a.cells.solid[3 * a.width + 2] = 1; // a wall between (2,2) and (2,4)
    a.cells.solid[3 * a.width + 1] = 1;
    a.cells.solid[3 * a.width + 3] = 1;
    a.objects.push(sign("sg", 2, 4));
    const { s, reads, click } = await setup(a, { x: 2, z: 2, facing: 2 });
    await click({ cx: 2, cz: 4, entityId: "sg" });
    expect(reads).toEqual([]);
    s.destroy();
  });

  describe("on a wall (Display wall)", () => {
    /** A sign in (2,3) facing south, drawn on the solid wall (2,2) north of it. */
    const wallSign = (extra: PlacedObject[] = []) => {
      const a = open();
      a.cells.solid[2 * a.width + 2] = 1;
      a.objects.push(sign("sg", 2, 3, { display: "wall" }, 2), ...extra);
      return a;
    };

    it("reads when the pick lands on the solid mount cell (the sign's cell faced, no entity)", async () => {
      const { s, reads, click } = await setup(wallSign(), { x: 2, z: 4 });
      expect(await click({ cx: 2.5, cz: 2.5 })).toBe(true);
      expect(reads).toEqual(["Turn back"]);
      s.destroy();
    });

    it("reads from a distance on its open side", async () => {
      const { s, fake, reads, click } = await setup(wallSign(), { x: 2, z: 5 });
      const before = fake.player();
      expect(await click({ cx: 2.5, cz: 2.5 })).toBe(true);
      expect(reads).toEqual(["Turn back"]);
      expect(fake.player()).toEqual(before);
      s.destroy();
    });

    it("reads from its own cell (a walk-over sign), like interact there", async () => {
      // a Display wall sign with Blocks movement off, the party standing in its cell facing the wall.
      const a = wallSign();
      a.objects[0]!.props.blocksMove = false;
      for (const how of ["click", "interact"]) {
        const { s, reads, click } = await setup(a, { x: 2, z: 3 });
        if (how === "click") expect(await click({ cx: 2.5, cz: 2.5 })).toBe(true);
        else await s.act("interact");
        expect(reads).toEqual(["Turn back"]);
        s.destroy();
      }
    });

    it("hover over its wall reports the sign at its own cell", async () => {
      const { s, fake } = await setup(wallSign(), { x: 2, z: 5 });
      fake.pick = () => ({ cx: 2.5, cz: 2.5 });
      expect(s.hoverAt(1, 1)).toMatchObject({ kind: "object", id: "sg", what: "sign", x: 2, z: 3, text: "Turn back", canRead: true, reachable: true });
      s.destroy();
    });

    it("paused, a click on its wall inspects the sign", async () => {
      const { s, click } = await setup(wallSign(), { x: 2, z: 5 });
      const inspected: unknown[] = [];
      s.on("inspect", (e) => { if (e.reason === "click") inspected.push(e.id); });
      s.pause();
      await click({ cx: 2.5, cz: 2.5 });
      expect(inspected).toEqual(["sg"]);
      s.destroy();
    });

    it("a destroyed wall sign is a plain wall again", async () => {
      const a = wallSign();
      a.objects[0]!.props.destructible = true;
      const { s, reads, click } = await setup(a, { x: 2, z: 5 });
      expect(await s.applyDamage("sg", 99)).toMatchObject({ destroyed: true });
      expect(await click({ cx: 2.5, cz: 2.5 })).toBe(false);
      expect(reads).toEqual([]);
      s.destroy();
    });

    it("a lever on the same wall keeps the click (the sign is not read)", async () => {
      const lever: PlacedObject = { id: "lv", kind: "trap", trapType: "lever", x: 2, z: 3, facing: 2, props: { ...defaultProps(getTrapType("lever")!.params) } };
      const { s, reads, click } = await setup(wallSign([lever]), { x: 2, z: 5 });
      const fired: string[] = [];
      s.on("sim", (e) => { if (e.event.sourceId === "lv") fired.push(e.event.kind); });
      expect(await click({ cx: 2.5, cz: 2.5 })).toBe(true);
      expect(fired.length).toBeGreaterThan(0);
      expect(reads).toEqual([]);
      s.destroy();
    });
  });

  for (const display of ["floor", "ceiling"]) {
    it(`reads a ${display}-display sign when the pick lands on its cell`, async () => {
      const a = open();
      a.objects.push(sign("sg", 2, 0, { display }));
      const { s, reads, click } = await setup(a);
      expect(await click({ cx: 2.5, cz: 0.5 })).toBe(true);
      expect(reads).toEqual(["Turn back"]);
      s.destroy();
    });
  }

  it("a floor sign underfoot reads on a click on the party's own floor (not the faced cell)", async () => {
    const a = open();
    a.objects.push(sign("sg", 2, 2, { display: "floor", blocksMove: false }));
    a.objects.push(trap("door", "door", 2, 1));
    const { s, reads, click } = await setup(a);
    await click({ cx: 2.5, cz: 2.5 });
    expect(reads).toEqual(["Turn back"]);
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "sign" });
    s.destroy();
  });

  it("a plain floor decoration underfoot doesn't claim the click: nothing happens, no turn passes", async () => {
    const a = open();
    a.objects.push({ id: "rug", kind: "decoration", x: 2, z: 2, props: { ...defaultProps(OBJECT_PARAMS.decoration), type: "rug", display: "floor", blocksMove: false } });
    a.objects.push(sign("ahead", 2, 1));
    const { s, reads, click } = await setup(a);
    const t0 = s.getState().turn;
    expect(await click({ cx: 2.5, cz: 2.5 })).toBe(false);
    // Before the fix this interacted with the faced cell (reading the sign ahead) and passed a turn.
    expect(reads).toEqual([]);
    expect(s.getState().turn).toBe(t0);
    s.destroy();
  });

  describe("fixed facing at a cell edge", () => {
    /** A fixed-facing sign in (2,0) pushed to its south edge, facing south. */
    const edgeSign = () => {
      const a = open();
      a.objects.push(sign("sg", 2, 0, { fixedFacing: true }, 2, { offsetZ: 0.5 }));
      return a;
    };

    it("reads when the pick returns its own entity", async () => {
      const { s, reads, click } = await setup(edgeSign());
      expect(await click({ cx: 2, cz: 0, entityId: "sg" })).toBe(true);
      expect(reads).toEqual(["Turn back"]);
      s.destroy();
    });

    it("is judged from the object's cell, not the picked position", async () => {
      const { s, reads, click } = await setup(edgeSign());
      // A fractional pick position over the neighbouring cell still means the sign's own cell.
      expect(await click({ cx: 2.5, cz: 1.2, entityId: "sg" })).toBe(true);
      expect(reads).toEqual(["Turn back"]);
      s.destroy();
    });
  });

  it("does not read an adjacent-only sign; hover says it can't be read", async () => {
    const a = open();
    a.objects.push(sign("sg", 2, 1, { readOn: "adjacent" }));
    const { s, fake, reads, click } = await setup(a);
    fake.pick = () => ({ cx: 2, cz: 1, entityId: "sg" });
    expect(s.hoverAt(1, 1)).toMatchObject({ what: "sign", canRead: false });
    await click({ cx: 2, cz: 1, entityId: "sg" });
    expect(reads).toEqual([]);
    s.destroy();
  });

  it("respects Repeats off and Max reads", async () => {
    for (const props of [{ repeat: false }, { maxReads: 1 }]) {
      const a = open();
      a.objects.push(sign("sg", 2, 1, props));
      const { s, reads, click } = await setup(a);
      await click({ cx: 2, cz: 1, entityId: "sg" });
      await click({ cx: 2, cz: 1, entityId: "sg" });
      expect(reads).toEqual(["Turn back"]);
      s.destroy();
    }
  });

  it("paused, a click inspects the sign and does not read it", async () => {
    const a = open();
    a.objects.push(sign("sg", 2, 1));
    const { s, reads, click } = await setup(a);
    const inspected: unknown[] = [];
    s.on("inspect", (e) => { if (e.reason === "click") inspected.push(e.id); });
    s.pause();
    await click({ cx: 2, cz: 1, entityId: "sg" });
    expect(reads).toEqual([]);
    expect(inspected).toEqual(["sg"]);
    s.destroy();
  });
});
