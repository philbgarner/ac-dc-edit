import { describe, expect, it } from "vitest";
import { makeRng } from "atomic-core";
import { createLevel } from "../model/ops";
import type { Facing, Level, PlacedObject } from "../model/types";
import { createSimulator } from "../traps/simulate";
import { checkpointsInSight, CHECKPOINT_VERSION, enteredCheckpoints, parseCheckpointState, type CheckpointLevelState, type CheckpointState } from "./checkpoint";
import { createInventory } from "./inventory";
import { createParty } from "./party";
import { encode, toBase64 } from "./snapshotCodec";
import { floatsToBase64, type FluidSave } from "./fluidSave";
import type { GasSave } from "./gasSave";

const cp = (id: string, x: number, z: number, range = 2, name = ""): PlacedObject => ({ id, kind: "trap", trapType: "checkpoint", x, z, props: { name, range } });

/** A 12x12 level: open except where `walls` says. */
function levelWith(objects: PlacedObject[], walls: [number, number][] = []): Level {
  const l = createLevel("Hall", 12, 12);
  l.id = "L1";
  l.cells.solid.fill(0);
  for (const [x, z] of walls) l.cells.solid[z * l.width + x] = 1;
  l.objects = objects;
  return l;
}
const opaqueOf = (l: Level, closedDoors: [number, number][] = []) => (x: number, z: number) =>
  x < 0 || z < 0 || x >= l.width || z >= l.height || !!l.cells.solid[z * l.width + x] || closedDoors.some(([dx, dz]) => dx === x && dz === z);

describe("checkpointsInSight", () => {
  it("is within range (a square), in placement order", () => {
    const l = levelWith([cp("a", 5, 5, 2), cp("b", 9, 9, 1), cp("c", 7, 7, 0)]);
    expect(checkpointsInSight(l, { x: 7, z: 7 }, opaqueOf(l))).toEqual(["a", "c"]); // a at the corner of its square; c underfoot
    expect(checkpointsInSight(l, { x: 8, z: 8 }, opaqueOf(l))).toEqual(["b"]);
    expect(checkpointsInSight(l, { x: 1, z: 1 }, opaqueOf(l))).toEqual([]);
  });
  it("a wall or a closed door blocks sight", () => {
    const l = levelWith([cp("a", 5, 5, 3)], [[5, 4], [4, 4], [6, 4]]);
    expect(checkpointsInSight(l, { x: 5, z: 3 }, opaqueOf(l))).toEqual([]);
    expect(checkpointsInSight(l, { x: 5, z: 7 }, opaqueOf(l))).toEqual(["a"]);
    expect(checkpointsInSight(l, { x: 5, z: 7 }, opaqueOf(l, [[5, 6]]))).toEqual([]);
  });
});

describe("enteredCheckpoints", () => {
  it("enter, stay, leave and re-enter", () => {
    expect(enteredCheckpoints(new Set(), ["a"])).toEqual(["a"]);
    expect(enteredCheckpoints(new Set(["a"]), ["a"])).toEqual([]);
    expect(enteredCheckpoints(new Set(["a"]), [])).toEqual([]);
    expect(enteredCheckpoints(new Set(), ["a", "b"])).toEqual(["a", "b"]);
    expect(enteredCheckpoints(new Set(["a"]), ["a", "b"])).toEqual(["b"]);
  });
});

describe("parseCheckpointState", () => {
  const l = levelWith([
    cp("cp1", 2, 2), { id: "crate", kind: "decoration", x: 4, z: 4, props: { type: "crate" } },
    { id: "blk", kind: "trap", trapType: "fallingBlock", x: 6, z: 6, props: { furniture: { name: "Crate", blocksMove: false } } },
    { id: "bare", kind: "trap", trapType: "fallingBlock", x: 7, z: 6, props: { furniture: null } },
    { id: "rp", kind: "trap", trapType: "restPoint", x: 8, z: 8, props: {} },
    { id: "gob", kind: "monster", x: 10, z: 10, props: { type: "goblin", dormant: "absent" } },
    { id: "g", kind: "trap", trapType: "gas", x: 9, z: 2, props: {} },
    { id: "m1", kind: "monster", x: 10, z: 1, props: { type: "goblin" } },
    { id: "m2", kind: "monster", x: 10, z: 2, props: { type: "goblin" } },
    { id: "barrel", kind: "decoration", x: 1, z: 9, props: { type: "barrel" } },
  ]);
  const party = createParty({ maxHp: 14, hp: 9, stats: { ac: 4 } });
  const pack = createInventory({ slotsPerSide: 2 });
  pack.add({ uid: "u1", defId: null, name: "a rope", sprite: "", kind: "junk", valueTier: 0, value: 1, slots: 1 });
  const ctx = { levels: (id: string) => (id === "L1" ? l : undefined), packSize: pack.size };
  const valid = (): CheckpointState => JSON.parse(JSON.stringify({
    version: CHECKPOINT_VERSION,
    checkpoint: { id: "cp1", levelId: "L1", name: "Checkpoint" },
    at: { levelId: "L1", x: 2, z: 3, facing: 1 },
    turn: 12,
    rng: 123456,
    party: party.snapshot(),
    pack: pack.snapshot(),
    tokens: { red_key: true, stage: 2 },
    inside: ["cp1"],
    levels: {
      L1: {
        sim: createSimulator(l, makeRng(1)).snapshot(),
        moved: [["crate", 5, 4]],
        doors: [],
        explored: toBase64(new Uint8Array(l.width * l.height).fill(1)),
        seen: encode(new Map()),
      },
    },
  }));

  it("accepts a valid state and decodes its levels", () => {
    const p = parseCheckpointState(valid(), ctx);
    expect(p.state).toEqual(valid());
    const lv = p.levels.get("L1")!;
    expect(lv.moved.get("crate")).toEqual({ x: 5, z: 4 });
    expect(lv.explored!.length).toBe(144);
    expect(lv.seen).toBeInstanceOf(Map);
  });

  it("keeps pushed falling-block pieces; forgets those of a block that no longer drops furniture", () => {
    const s = valid();
    s.levels.L1!.moved = [["blk~seal", 5, 6], ["blk~seal2", 6, 7], ["bare~seal", 1, 1], ["gone~seal3", 1, 2]];
    const moved = parseCheckpointState(s, ctx).levels.get("L1")!.moved;
    expect([...moved.keys()]).toEqual(["blk~seal", "blk~seal2"]);
    expect(moved.get("blk~seal")).toEqual({ x: 5, z: 6 });
  });

  const rejects = (mutate: (s: CheckpointState) => void, msg: RegExp) => {
    const s = valid();
    mutate(s);
    expect(() => parseCheckpointState(s, ctx)).toThrow(msg);
  };

  it("a level palette is optional; a valid one is read back lowercased, a malformed one is rejected", () => {
    expect(parseCheckpointState(valid(), ctx).levels.get("L1")).not.toHaveProperty("palette");
    const st = valid();
    st.levels.L1!.palette = ["#ABCDEF", "#000"];
    expect(parseCheckpointState(st, ctx).levels.get("L1")!.palette).toEqual(["#abcdef", "#000000"]);
    rejects((s) => { s.levels.L1!.palette = []; }, /palette must be a list of 1 to 255/);
    rejects((s) => { s.levels.L1!.palette = ["#000000", "red"]; }, /palette must be a list/);
    rejects((s) => { s.levels.L1!.palette = "#000000" as unknown as string[]; }, /palette must be a list/);
    rejects((s) => { s.levels.L1!.palette = Array.from({ length: 256 }, () => "#000000"); }, /palette must be a list/);
  });

  it("effect stacks are optional; good entries are cleaned, bad entries dropped", () => {
    expect(parseCheckpointState(valid(), ctx).levels.get("L1")).not.toHaveProperty("effects");
    const st = valid();
    st.levels.L1!.effects = [
      ["m1", [{ id: "fx1", type: "outline", enabled: true, params: { width: 9, colour: "#ABCDEF" } }]],
      ["item:u1", []],
      ["bad", "nope"],
      [42, []],
      "junk",
    ] as unknown as [string, never[]][];
    const fx = parseCheckpointState(st, ctx).levels.get("L1")!.effects!;
    expect([...fx.keys()]).toEqual(["m1", "item:u1"]);
    expect(fx.get("m1")).toEqual([{ id: "fx1", type: "outline", enabled: true, params: { width: 4, colour: "#abcdef" } }]);
    expect(fx.get("item:u1")).toEqual([]);
    const junk = valid();
    junk.levels.L1!.effects = "x" as never;
    expect(parseCheckpointState(junk, ctx).levels.get("L1")).not.toHaveProperty("effects");
  });

  it("death effects are optional; good entries are cleaned, none is kept, bad entries dropped", () => {
    expect(parseCheckpointState(valid(), ctx).levels.get("L1")).not.toHaveProperty("deathEffects");
    const st = valid();
    st.levels.L1!.deathEffects = [
      ["m1", { type: "slice", durationMs: 99999, params: { gap: 50, edgeColour: "#ABCDEF", evil: 1 } }],
      ["m2", { type: "none" }],
      ["m3", { type: "laser" }],
      ["m4", "slice"],
      [42, { type: "sink" }],
      ["", { type: "sink" }],
      ["m5", { type: "sink" }, "extra"],
      "junk",
    ] as unknown as [string, never][];
    const de = parseCheckpointState(st, ctx).levels.get("L1")!.deathEffects!;
    expect([...de.keys()]).toEqual(["m1", "m2"]);
    expect(de.get("m1")).toEqual({ type: "slice", durationMs: 5000, params: { angle: 30, gap: 16, edgeColour: "#abcdef" } });
    expect(de.get("m2")).toBe("none");
    const junk = valid();
    junk.levels.L1!.deathEffects = { m1: { type: "sink" } } as never;
    expect(parseCheckpointState(junk, ctx).levels.get("L1")).not.toHaveProperty("deathEffects");
    const empty = valid();
    empty.levels.L1!.deathEffects = [["m3", { type: "laser" }]] as never;
    expect(parseCheckpointState(empty, ctx).levels.get("L1")).not.toHaveProperty("deathEffects");
  });

  it("death effect overrides on furniture, falling-block piece and block ids parse like monster ones", () => {
    const st = valid();
    st.levels.L1!.deathEffects = [["barrel", { type: "shatter" }], ["blk~seal2", { type: "none" }], ["blk", { type: "sink", durationMs: 300 }]] as never;
    const de = parseCheckpointState(JSON.parse(JSON.stringify(st)), ctx).levels.get("L1")!.deathEffects!;
    expect([...de.keys()]).toEqual(["barrel", "blk~seal2", "blk"]);
    expect(de.get("barrel")).toMatchObject({ type: "shatter", durationMs: 800 });
    expect(de.get("blk~seal2")).toBe("none");
    expect(de.get("blk")).toEqual({ type: "sink", durationMs: 300, params: { shake: 1 } });
  });

  it("is version 6, with the party as one { hp, maxHp, stats } pool", () => {
    expect(CHECKPOINT_VERSION).toBe(6);
    expect(parseCheckpointState(valid(), ctx).state.party).toEqual({ hp: 9, maxHp: 14, stats: { ac: 4 } });
  });
  it("rejects every version 1 checkpoint with a readable error", () => {
    const old = { ...valid(), version: 1, party: [{ id: "warrior", name: "Logun", hp: 3, maxHp: 8, stats: {} }] };
    expect(() => parseCheckpointState(old, ctx)).toThrow(
      "Roguelike: checkpoint version 1 is from before the single-party combat and can't be restored (start again or use a newer save)",
    );
    rejects((s) => { s.version = 1; }, /version 1 is from before the single-party combat/);
  });
  it("rejects a newer or missing version", () => {
    rejects((s) => { s.version = CHECKPOINT_VERSION + 1; }, /version 7 is newer than this runtime supports/);
    rejects((s) => { delete (s as Partial<CheckpointState>).version; }, /no valid version/);
  });
  it("version 3 still loads (no rest point uses)", () => {
    const p = parseCheckpointState({ ...valid(), version: 3 }, ctx);
    expect(p.levels.get("L1")).not.toHaveProperty("rests");
  });
  it("keeps rest point uses for rest points on the level as whole numbers from 1; drops anything else", () => {
    const s = valid();
    s.levels.L1!.rests = [["rp", 2], ["cp1", 1], ["gone", 3], ["rp", 0], ["rp", 1.5], "junk", [5, 1], ["rp", 3]] as never;
    expect([...parseCheckpointState(s, ctx).levels.get("L1")!.rests!]).toEqual([["rp", 3]]);
    const none = valid();
    none.levels.L1!.rests = [["gone", 1]];
    expect(parseCheckpointState(none, ctx).levels.get("L1")).not.toHaveProperty("rests");
  });
  it("remembered ambush copies are kept while their template is on the level; other unknown ids are dropped", () => {
    const s = valid();
    s.levels.L1!.seen = encode(new Map([["gob~spawn2", { x: 3, z: 3, hostile: true }], ["ghost~spawn1", { x: 1, z: 1, hostile: true }], ["ghost", { x: 1, z: 1, hostile: true }], ["m1", { x: 2, z: 1, hostile: false }]]));
    expect([...parseCheckpointState(s, ctx).levels.get("L1")!.seen.keys()]).toEqual(["gob~spawn2", "m1"]);
  });
  it("drops doors, effects, tints and death effects of objects the level no longer has", () => {
    const s = valid();
    s.levels.L1!.doors = [["crate", true, false], ["ghost", true, true]];
    const targets = ["ghost", "m1", "item:u7", "blk~seal2", "gob~spawn1", "ghost~spawn1", "start"];
    s.levels.L1!.effects = targets.map((id) => [id, []]) as never;
    s.levels.L1!.tints = targets.map((id) => [id, "#00ff00", 1]) as never;
    s.levels.L1!.deathEffects = targets.map((id) => [id, { type: "none" }]) as never;
    const kept = ["m1", "item:u7", "blk~seal2", "gob~spawn1", "start"];
    const partyCtx = { ...ctx, isPartyTarget: (_l: Level, id: string) => id === "start" };
    const lv = parseCheckpointState(JSON.parse(JSON.stringify(s)), partyCtx).levels.get("L1")!;
    expect([...lv.doors.keys()]).toEqual(["crate"]);
    expect([...lv.effects!.keys()]).toEqual(kept);
    expect([...lv.tints!.keys()]).toEqual(kept);
    expect([...lv.deathEffects!.keys()]).toEqual(kept);
    // Without isPartyTarget a player start id on another level is dropped too.
    expect(parseCheckpointState(JSON.parse(JSON.stringify(s)), ctx).levels.get("L1")!.tints!.has("start")).toBe(false);
  });
  describe("gas", () => {
    const gas = (n = 144): GasSave => {
      const cells = new Uint8Array(n);
      const mass = new Float32Array(n);
      cells[5] = 1; mass[5] = 0.123456789;
      return { clouds: [{ id: "g", turnsLeft: 3 }], cells: toBase64(cells), mass: floatsToBase64(mass), acc: [0.1, 0] };
    };
    it("version 5 round-trips a level's gas", () => {
      const s = valid();
      s.levels.L1!.gas = gas();
      const g = parseCheckpointState(JSON.parse(JSON.stringify(s)), ctx).levels.get("L1")!.gas!;
      expect(g.clouds).toEqual([{ id: "g", turnsLeft: 3 }]);
      expect(g.cells[5]).toBe(1);
      expect(g.mass[5]).toBe(new Float32Array([0.123456789])[0]);
      expect(g.save).toEqual(gas());
    });
    it("a version 4 save ignores a gas field", () => {
      const s = { ...valid(), version: 4 };
      s.levels.L1!.gas = gas();
      expect(parseCheckpointState(s, ctx).levels.get("L1")).not.toHaveProperty("gas");
    });
    it("garbage gas restores with no gas and no throw", () => {
      for (const junk of ["smoke", 5, [], { clouds: "x" }, { ...gas(), cells: "!!" }]) {
        const s = valid();
        s.levels.L1!.gas = junk as never;
        expect(parseCheckpointState(s, ctx).levels.get("L1"), JSON.stringify(junk)).not.toHaveProperty("gas");
      }
    });
    it("a cloud whose gas trap was deleted is dropped; none left means no gas", () => {
      const cells = new Uint8Array(144);
      const mass = new Float32Array(144);
      cells[5] = 1; mass[5] = 0.5;
      cells[6] = 2; mass[6] = 0.25;
      const s = valid();
      s.levels.L1!.gas = { clouds: [{ id: "g", turnsLeft: 3 }, { id: "gone", turnsLeft: 2 }], cells: toBase64(cells), mass: floatsToBase64(mass) };
      const g = parseCheckpointState(JSON.parse(JSON.stringify(s)), ctx).levels.get("L1")!.gas!;
      expect(g.clouds).toEqual([{ id: "g", turnsLeft: 3 }, null]);
      expect([g.cells[5], g.cells[6], g.mass[6]]).toEqual([1, 0, 0]);
      const only = valid();
      only.levels.L1!.gas = { clouds: [{ id: "gone", turnsLeft: 2 }], cells: toBase64(cells), mass: floatsToBase64(mass) };
      expect(parseCheckpointState(JSON.parse(JSON.stringify(only)), ctx).levels.get("L1")).not.toHaveProperty("gas");
    });
    it("a resized level drops the gas", () => {
      const s = valid();
      s.levels.L1!.gas = gas(13 * 12);
      expect(parseCheckpointState(s, ctx).levels.get("L1")).not.toHaveProperty("gas");
    });
  });
  describe("fluid", () => {
    const fluid = (): FluidSave => {
      const cells = new Uint8Array(144);
      const mass = new Float32Array(144);
      cells[5] = 1; mass[5] = 0.123456789;
      return { types: ["", "water"], cells: toBase64(cells), mass: floatsToBase64(mass), sources: [{ id: "f", type: "water", cells: [[1, 1]], turnsLeft: 2, turns: 3 }], drowns: [["water", "2d4", "f"]], settled: false, acc: [0.25, 0] };
    };
    it("version 3 decodes a level's fluid exactly", () => {
      const s = valid();
      s.levels.L1!.fluid = fluid();
      const f = parseCheckpointState(s, ctx).levels.get("L1")!.fluid!;
      expect(f.cells[5]).toBe(1);
      expect(f.mass[5]).toBe(Math.fround(0.123456789));
      expect(f.acc).toEqual([0.25, 0]);
      expect(f.save).toEqual(fluid());
    });
    it("a level without fluid is dry", () => {
      expect(parseCheckpointState(valid(), ctx).levels.get("L1")).not.toHaveProperty("fluid");
    });
    it("version 2 loads, without fluid", () => {
      const s = { ...valid(), version: 2 };
      s.levels.L1!.fluid = { nonsense: true } as never; // a v2 save never has it; ignored if present
      const p = parseCheckpointState(s, ctx);
      expect(p.levels.get("L1")).not.toHaveProperty("fluid");
    });
    it("rejects malformed fluid, naming the level", () => {
      rejects((s) => { s.levels.L1!.fluid = { ...fluid(), cells: toBase64(new Uint8Array(3)) }; }, /level "Hall" fluid cells has 3 entries/);
      rejects((s) => { s.levels.L1!.fluid = { ...fluid(), types: [] }; }, /level "Hall" fluid types/);
      rejects((s) => { s.levels.L1!.fluid = { ...fluid(), mass: floatsToBase64(new Float32Array(144).fill(-1)) }; }, /level "Hall" fluid mass at cell 0/);
      rejects((s) => { s.levels.L1!.fluid = "wet" as never; }, /level "Hall" fluid must be an object/);
    });
  });
  it("rejects an unknown level", () => {
    rejects((s) => { s.at.levelId = "L9"; }, /level "L9", which this game doesn't have/);
    rejects((s) => { s.levels.L9 = s.levels.L1; }, /level "L9"/);
  });
  it("rejects a position outside the level or a bad facing", () => {
    rejects((s) => { s.at.x = 12; }, /outside level "Hall"/);
    rejects((s) => { s.at.facing = 5 as Facing; }, /facing/);
  });
  it("rejects a malformed party", () => {
    rejects((s) => { s.party = [{ id: "warrior", name: "w", hp: 1, maxHp: 4, stats: {} }] as never; }, /saved party must be an object/);
    rejects((s) => { s.party.maxHp = 0; }, /maxHp must be at least 1/);
    rejects((s) => { s.party.hp = "3" as never; }, /saved party hp must be a finite number/);
    rejects((s) => { s.party.stats = { hp: 1 }; }, /stat named "hp"/);
  });
  it("rejects a bad token or a pack that doesn't fit", () => {
    rejects((s) => { s.tokens = { key: [1] } as unknown as CheckpointState["tokens"]; }, /token "key"/);
    rejects((s) => { s.pack.entries[0]!.slot = 9; }, /only 4 slots/);
  });
  it("rejects malformed shapes; drops pushed furniture the level doesn't have", () => {
    expect(() => parseCheckpointState(null, ctx)).toThrow(/must be an object/);
    expect(() => parseCheckpointState("save", ctx)).toThrow(/must be an object/);
    rejects((s) => { s.turn = -1; }, /turn/);
    rejects((s) => { s.rng = 1.5; }, /rng/);
    rejects((s) => { s.inside = "cp1" as unknown as string[]; }, /inside/);
    rejects((s) => { s.levels.L1!.moved = [["crate", 40, 1]]; }, /outside level/);
    rejects((s) => { s.levels.L1!.moved = [["blk~seal", 40, 1]]; }, /outside level/);
    const gone = valid();
    gone.levels.L1!.moved = [["ghost", 1, 1], ["ghost~sealx", 1, 1], ["crate", 5, 4]];
    expect([...parseCheckpointState(gone, ctx).levels.get("L1")!.moved.keys()]).toEqual(["crate"]);
    rejects((s) => { s.levels.L1!.doors = [["crate", "yes", false]] as unknown as [string, boolean, boolean][]; }, /bad door entry/);
    rejects((s) => { s.levels.L1!.explored = toBase64(new Uint8Array(3)); }, /wrong size/);
    rejects((s) => { delete (s.levels.L1 as Partial<CheckpointLevelState>).sim; }, /no simulator state/);
    rejects((s) => { s.levels = {}; }, /no data for its own level/);
  });
});
