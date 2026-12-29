import { describe, expect, it, vi } from "vitest";
import * as THREE from "three";
import { computeLightLevels, createGame, importDungeonMap, isWalkableCell } from "atomic-core";
import { IS_BLOCKED, IS_LIGHT_PASSABLE, IS_WALKABLE } from "atomic-core";
import { applyBrush, cellIndex, createProject, defaultBrush, rectCells } from "../model/ops";
import { DEFAULT_GRAPHICS } from "../model/ops";
import type { GraphicsSettings, Level, PlacedObject } from "../model/types";
import { createDeathDriver, createFloatingTextDriver, FLOATING_ID_PREFIX, FLOAT_CEILING_MARGIN, FLOAT_GAP_CELLS, FLOAT_GLYPH_SCALE, FLOAT_MIN_RISE_CELLS, FLOAT_NUDGE_CELLS, setPlacementFx, type FxPlacement } from "./liveLevel";
import { FLOAT_MS, FLOAT_RISE_CELLS, STAGGER_MS } from "./floatingText";
import { createFreezableClock } from "./freezeClock";
import { defaultDeathEffect, normaliseDeathEffect } from "../model/deathEffects";
import { defaultEffect } from "../model/spriteEffects";
import type { ObjectPlacement } from "atomic-core";
import { baseTint, itemLook, placedItemEffects, placedItemTint, setPlacementTint, retilePlacement, uprightSignature, usablePartySprite as usableParty, type PinnedPlacement } from "./liveLevel";
import { applyPreviewRules, firstPersonView, hasScale, scaleOf, withoutObjects, ceilingOffsetY, facingToYaw, pinnedYaw, revealHidden, samePaint, CEILING_CELLS, decalFaces, doorHasOpenSprite, doorPaneTile, doorRecordsFor, doorStateChanged, doorYaw, syncBillboardAtlas, syncBillboardPicks, syncDetachedOverlays, syncDoorPicks, groundOffsetY, PARTY_SPRITE_ID, partyFlashBlank, partyPose, usablePartySprite, objectsToPlacements, middleOffsetY, setCellBlocked, setIllusion, sinkPitFloors, slideVector, slotFace, surfacePaintFor, surfaceRotation, writeLevelToOutputs } from "./liveLevel";
import { DEFAULT_BACKGROUND, PALETTE } from "../palette";
import { capCells, capSides } from "atomic-core";
import { CAP_CEILING_HEIGHT, CAP_STEP, capY, topHeightAt } from "../model/cellTops";
import { CEILING_HEIGHT, OFFSET_FACTOR, TILE_SIZE } from "./liveLevel";
import { BLANK_SPRITE, spriteForObject, type AtlasBundle } from "./placeholderAtlas";
import { exportGame } from "../export/exportGame";
import { DEFAULT_DROPPED_FURNITURE } from "../traps/registry";

const stub = {} as HTMLElement;

function carved(level: Level) {
  applyBrush(level, rectCells({ x: 2, z: 2 }, { x: 6, z: 5 }), { ...defaultBrush(), room: { enabled: true, value: 3 } });
  applyBrush(level, [{ x: 4, z: 3 }], { ...defaultBrush(), mode: "floor", floorH: { enabled: true, value: 2 }, ceilH: { enabled: true, value: -1 } });
  level.rooms[3] = { id: 3, name: "Crypt", type: "crypt", color: "#ffffff" };
}

async function gameFor(level: Level, x: number, z: number) {
  const g = createGame(stub, { dungeon: { width: level.width, height: level.height, seed: 1 }, player: { x, z } });
  await g.generate();
  writeLevelToOutputs(g.dungeon.outputs!, level);
  return g;
}

describe("writeLevelToOutputs", () => {
  it("drives atomic-core's own cell data and movement from the editor model", async () => {
    const p = createProject();
    const level = p.levels[0];
    carved(level);
    const g = await gameFor(level, 2, 2);
    expect(g.dungeon.getCell(0, 0)!.solid).toBe(true);
    const c = g.dungeon.getCell(4, 3)!;
    expect(c.solid).toBe(false);
    expect(c.regionId).toBe(3);
    expect(c.floorHeightOffset).toBe(2);
    expect(c.ceilingHeightOffset).toBe(-1);
    expect(g.dungeon.rooms[3]).toMatchObject({ x: 2, z: 2, w: 5, h: 4 });

    // Walking into rock is refused, walking into the dug room works.
    await g.turns.commit(g.player.move(-1, 0));
    expect([g.player.x, g.player.z]).toEqual([2, 2]);
    await g.turns.commit(g.player.move(1, 0));
    expect([g.player.x, g.player.z]).toEqual([3, 2]);
    g.destroy();
  });

  it("preview rules block furniture and make illusory walls passable", async () => {
    const p = createProject();
    const level = p.levels[0];
    carved(level);
    level.objects.push(
      { id: "t", kind: "decoration", x: 3, z: 2, props: { blocksMove: true } },
      { id: "w", kind: "trap", trapType: "illusoryWall", x: 2, z: 3, props: { blocksMovement: false } },
    );
    const g = await gameFor(level, 2, 2);
    const o = g.dungeon.outputs!;
    applyPreviewRules(o, level);
    const flags = o.textures.colliderFlags.image.data as Uint8Array;
    expect(isWalkableCell(flags[cellIndex(level, 3, 2)])).toBe(false);
    expect(isWalkableCell(flags[cellIndex(level, 2, 3)])).toBe(true);
    expect((o.textures.solid.image.data as Uint8Array)[cellIndex(level, 2, 3)]).toBe(255);
    await g.turns.commit(g.player.move(1, 0));
    expect(g.player.x).toBe(2); // table in the way
    await g.turns.commit(g.player.move(0, 1));
    expect(g.player.z).toBe(3); // walked through the illusion
    g.destroy();
  });

  it("disabled illusory walls start dispelled, and setIllusion toggles them", async () => {
    const level = createProject().levels[0];
    carved(level);
    level.objects.push({ id: "w", kind: "trap", trapType: "illusoryWall", x: 2, z: 3, props: { startsEnabled: false } });
    const g = await gameFor(level, 2, 2);
    const o = g.dungeon.outputs!;
    const solid = o.textures.solid.image.data as Uint8Array;
    applyPreviewRules(o, level);
    expect(solid[cellIndex(level, 2, 3)]).toBe(0);
    setIllusion(o, level, 2, 3, "wall");
    expect(solid[cellIndex(level, 2, 3)]).toBe(255);
    setIllusion(o, level, 2, 3, "open");
    expect(solid[cellIndex(level, 2, 3)]).toBe(0);
    setIllusion(o, level, 0, 0, "open"); // real rock is never dispelled
    expect(solid[0]).toBe(255);
    g.destroy();
  });
});

describe("furniture that blocks vision", () => {
  const bookcase = (id: string, x: number, z: number, props: Record<string, unknown> = {}): PlacedObject =>
    ({ id, kind: "decoration", x, z, props: { blocksVision: true, ...props } });
  /** The collider flags of cells (3,2) blocks-move+vision, (4,2) vision only, (5,2) movement only, (6,2) neither. */
  async function flagsOf(extra: PlacedObject[] = []) {
    const level = createProject().levels[0];
    carved(level);
    level.objects.push(
      bookcase("a", 3, 2, { blocksMove: true }), bookcase("b", 4, 2, { blocksMove: false }),
      { id: "c", kind: "decoration", x: 5, z: 2, props: { blocksMove: true } }, { id: "d", kind: "decoration", x: 6, z: 2, props: { blocksMove: false } },
      ...extra,
    );
    const g = await gameFor(level, 2, 4);
    const o = g.dungeon.outputs!;
    applyPreviewRules(o, level);
    const flags = o.textures.colliderFlags.image.data as Uint8Array;
    const at = (x: number, z: number) => flags[cellIndex(level, x, z)];
    return { g, o, level, at };
  }

  it("applyPreviewRules: sight stops on both vision cells; only the movement cell is light-passable and blocked", async () => {
    const { g, at } = await flagsOf();
    expect(at(3, 2)).toBe(IS_BLOCKED);
    expect(at(4, 2)).toBe(IS_WALKABLE);
    expect(at(5, 2)).toBe(IS_BLOCKED | IS_LIGHT_PASSABLE);
    expect(at(6, 2)).toBe(IS_WALKABLE | IS_LIGHT_PASSABLE);
    g.destroy();
  });

  it("a destroyed piece does not block sight, and an illusion earlier in the list can't hand the light back", async () => {
    const { g, at } = await flagsOf([
      bookcase("x", 4, 3, { blocksMove: false, destroyed: true }),
      { id: "w", kind: "trap", trapType: "illusoryWall", x: 5, z: 3, props: { blocksMovement: false } },
      bookcase("y", 5, 3, { blocksMove: false }),
    ]);
    expect(at(4, 3)).toBe(IS_WALKABLE | IS_LIGHT_PASSABLE);
    expect(at(5, 3)).toBe(IS_WALKABLE);
    g.destroy();
  });

  it("setCellBlocked 'sight' is walkable and opaque; setIllusion keeps vision furniture opaque and the party's cell open", async () => {
    const { g, o, level, at } = await flagsOf();
    setCellBlocked(o, level, 6, 2, "sight");
    expect(at(6, 2)).toBe(IS_WALKABLE);
    setCellBlocked(o, level, 6, 2, "open");
    expect(at(6, 2)).toBe(IS_WALKABLE | IS_LIGHT_PASSABLE);
    setIllusion(o, level, 4, 2, "open");
    expect(at(4, 2)).toBe(IS_WALKABLE);
    setIllusion(o, level, 3, 2, "open");
    expect(at(3, 2)).toBe(IS_BLOCKED);
    setIllusion(o, level, 4, 2, "open", "party");
    expect(at(4, 2)).toBe(IS_WALKABLE | IS_LIGHT_PASSABLE);
    g.destroy();
  });
});

describe("blocking illusory walls", () => {
  it("applyPreviewRules blocks a shown blocking wall (the default) and not a non-blocking one; setIllusion opens and closes it", async () => {
    const level = createProject().levels[0];
    carved(level);
    level.objects.push(
      { id: "b", kind: "trap", trapType: "illusoryWall", x: 2, z: 3, props: {} },
      { id: "n", kind: "trap", trapType: "illusoryWall", x: 3, z: 3, props: { blocksMovement: false } },
    );
    const g = await gameFor(level, 2, 2);
    const o = g.dungeon.outputs!;
    const flags = o.textures.colliderFlags.image.data as Uint8Array;
    const solid = o.textures.solid.image.data as Uint8Array;
    applyPreviewRules(o, level);
    const b = cellIndex(level, 2, 3), n = cellIndex(level, 3, 3);
    expect(flags[b]).toBe(IS_BLOCKED);
    expect(isWalkableCell(flags[n])).toBe(true);
    setIllusion(o, level, 2, 3, "open");
    expect(solid[b]).toBe(0);
    expect(isWalkableCell(flags[b])).toBe(true);
    setIllusion(o, level, 2, 3, "wall");
    expect(flags[b]).toBe(IS_BLOCKED);
    setIllusion(o, level, 2, 3, "open", "party"); // dispel, then a link re-enable under the party: not walled in
    setIllusion(o, level, 2, 3, "wall", "party");
    expect(isWalkableCell(flags[b])).toBe(true);
    setIllusion(o, level, 2, 3, "open", "monster"); // a live monster keeps its cell blocked (light passes)
    expect(flags[b]).toBe(IS_BLOCKED | IS_LIGHT_PASSABLE);
    expect(solid[b]).toBe(0);
    g.destroy();
  });

  it("a blocking solid wall is opaque whether blocking furniture comes before or after it in the list", async () => {
    for (const furnitureFirst of [true, false]) {
      const level = createProject().levels[0];
      carved(level);
      const crate = { id: "c", kind: "decoration" as const, x: 2, z: 3, props: { blocksMove: true } };
      const wall = { id: "w", kind: "trap" as const, trapType: "illusoryWall", x: 2, z: 3, props: {} };
      level.objects.push(...(furnitureFirst ? [crate, wall] : [wall, crate]));
      const g = await gameFor(level, 2, 2);
      const o = g.dungeon.outputs!;
      applyPreviewRules(o, level);
      expect((o.textures.colliderFlags.image.data as Uint8Array)[cellIndex(level, 2, 3)], `furnitureFirst ${furnitureFirst}`).toBe(IS_BLOCKED);
      g.destroy();
    }
  });
});

describe("illusory wall looks", () => {
  /** Four walls: Starts revealed × Blocks movement, on (2,3) (3,3) (4,3) (5,3). */
  async function setup() {
    const level = createProject().levels[0];
    carved(level);
    const w = (id: string, x: number, props: Record<string, unknown>) => ({ id, kind: "trap" as const, trapType: "illusoryWall", x, z: 3, props });
    level.objects.push(
      w("wallBlocks", 2, { startsRevealed: false, blocksMovement: true }),
      w("wallWalk", 3, { startsRevealed: false, blocksMovement: false }),
      w("barrier", 4, { startsRevealed: true, blocksMovement: true }),
      w("open", 5, { startsRevealed: true, blocksMovement: false }),
    );
    const g = await gameFor(level, 2, 2);
    const o = g.dungeon.outputs!;
    return { level, g, o, flags: o.textures.colliderFlags.image.data as Uint8Array, solid: o.textures.solid.image.data as Uint8Array };
  }

  it("applyPreviewRules and setIllusion give each look its solid and flags", async () => {
    const { level, g, o, flags, solid } = await setup();
    applyPreviewRules(o, level);
    const at = (x: number) => [solid[cellIndex(level, x, 3)], flags[cellIndex(level, x, 3)]];
    const WALK = IS_WALKABLE | IS_LIGHT_PASSABLE, BARRIER = IS_BLOCKED | IS_LIGHT_PASSABLE;
    expect([at(2), at(3), at(4), at(5)]).toEqual([[255, IS_BLOCKED], [255, WALK], [0, BARRIER], [0, WALK]]);
    // The same looks through setIllusion (as the session draws them), on other walls' cells.
    setIllusion(o, level, 2, 3, "barrier");
    setIllusion(o, level, 3, 3, "open");
    setIllusion(o, level, 4, 3, "wall");
    setIllusion(o, level, 5, 3, "wall");
    expect([at(2), at(3), at(4), at(5)]).toEqual([[0, BARRIER], [0, WALK], [255, IS_BLOCKED], [255, WALK]]);
    setIllusion(o, level, 4, 3, "open");
    expect(at(4)).toEqual([0, WALK]);
    g.destroy();
  });

  it("a barrier with a monster stays blocked; a party on a re-hidden blocking wall isn't walled in", async () => {
    const { level, g, o, flags, solid } = await setup();
    applyPreviewRules(o, level);
    const b = cellIndex(level, 4, 3);
    setIllusion(o, level, 4, 3, "barrier", "monster");
    expect(flags[b]).toBe(IS_BLOCKED | IS_LIGHT_PASSABLE);
    setIllusion(o, level, 4, 3, "barrier", "party");
    expect(isWalkableCell(flags[b])).toBe(true);
    const w = cellIndex(level, 2, 3);
    setIllusion(o, level, 2, 3, "wall", "party");
    expect(isWalkableCell(flags[w])).toBe(true);
    expect(solid[w]).toBe(255);
    g.destroy();
  });

  it("blocking furniture on a barrier keeps it blocked with light passing; on open floor it still blocks", async () => {
    const { level, g, o, flags } = await setup();
    level.objects.push({ id: "crate", kind: "decoration", x: 4, z: 3, props: { blocksMove: true } }, { id: "crate2", kind: "decoration", x: 5, z: 3, props: { blocksMove: true } });
    applyPreviewRules(o, level);
    expect(flags[cellIndex(level, 4, 3)]).toBe(IS_BLOCKED | IS_LIGHT_PASSABLE);
    setIllusion(o, level, 5, 3, "open");
    expect(flags[cellIndex(level, 5, 3)]).toBe(IS_BLOCKED | IS_LIGHT_PASSABLE);
    g.destroy();
  });

  it("the preview paint map carries each wall's texture (Sprite, else the level default); the edit one doesn't", () => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, rectCells({ x: 2, z: 2 }, { x: 4, z: 2 }), { ...defaultBrush(), mode: "dig" }, p.tiles);
    l.defaultTextures = { wallTile: "brick", floorTile: "flag" };
    l.objects.push(
      { id: "a", kind: "trap", trapType: "illusoryWall", x: 2, z: 2, props: { sprite: "moss" } },
      { id: "b", kind: "trap", trapType: "illusoryWall", x: 3, z: 2, props: { sprite: "" } },
    );
    const atlas = { wallTile: "pw", floorTile: "pf", ceilTile: "pc", packed: { getByName: (n: string) => (["brick", "flag", "moss"].includes(n) ? {} : undefined) } } as unknown as AtlasBundle;
    const preview = surfacePaintFor(l, p.tiles, atlas, { illusions: true });
    expect(preview.get("2,2")).toEqual({ floor: ["flag"], wall: ["moss"] });
    expect(preview.get("3,2")).toEqual({ floor: ["flag"], wall: ["brick"] });
    expect(preview.get("4,2")).toEqual({ floor: ["flag"], wall: ["brick"] });
    const edit = surfacePaintFor(l, p.tiles, atlas);
    expect(edit.get("2,2")).toEqual({ floor: ["flag"], wall: ["brick"] });
    expect(edit.get("3,2")).toEqual({ floor: ["flag"], wall: ["brick"] });
  });

  it("the preview never draws an illusory wall's sprite; the editor marker is the placeholder icon", () => {
    const l = createProject().levels[0];
    carved(l);
    l.objects.push({ id: "w", kind: "trap", trapType: "illusoryWall", x: 2, z: 3, props: { sprite: "moss", display: "billboard" } });
    expect(objectsToPlacements(l, "preview").some((p) => p.id === "w")).toBe(false);
    const d = decalFaces(l, "preview");
    expect(d.floor.size + d.ceil.size + d.wall.size).toBe(0);
    expect(spriteForObject(l.objects[0], undefined, undefined, { editor: true })).toBe("SB_TRAP_illusoryWall");
  });
});

describe("destroyed furniture", () => {
  it("applyPreviewRules ignores a destroyed piece; setCellBlocked opens a cell, blocks it like furniture (light passes) or opaquely, and leaves rock alone", async () => {
    const level = createProject().levels[0];
    carved(level);
    level.objects.push(
      { id: "crate", kind: "decoration", x: 3, z: 3, props: { blocksMove: true } },
      { id: "debris", kind: "decoration", x: 4, z: 4, props: { blocksMove: false, destroyed: true } },
      { id: "wreck", kind: "decoration", x: 5, z: 4, props: { blocksMove: true, destroyed: true } },
    );
    const g = await gameFor(level, 2, 2);
    const o = g.dungeon.outputs!;
    const flags = o.textures.colliderFlags.image.data as Uint8Array;
    applyPreviewRules(o, level);
    const crate = cellIndex(level, 3, 3);
    expect(flags[crate] & IS_BLOCKED).toBeTruthy();
    expect(isWalkableCell(flags[cellIndex(level, 4, 4)])).toBe(true);
    expect(isWalkableCell(flags[cellIndex(level, 5, 4)])).toBe(true);
    const built = flags[crate];
    setCellBlocked(o, level, 3, 3, "open");
    expect(flags[crate]).toBe(IS_WALKABLE | IS_LIGHT_PASSABLE);
    setCellBlocked(o, level, 3, 3, "object"); // blocked by furniture: light still passes, as applyPreviewRules builds it
    expect(flags[crate]).toBe(IS_BLOCKED | IS_LIGHT_PASSABLE);
    expect(flags[crate]).toBe(built);
    setCellBlocked(o, level, 3, 3, "opaque"); // a blocking illusion
    expect(flags[crate]).toBe(IS_BLOCKED);
    const rock = flags[0];
    setCellBlocked(o, level, 0, 0, "open");
    expect(flags[0]).toBe(rock);
    g.destroy();
  });
});

describe("exportGame", () => {
  it("produces atomic-core map files that re-import with our cells, plus the Roguelike block", async () => {
    const p = createProject();
    const level = p.levels[0];
    carved(level);
    level.objects.push(
      { id: "ps", kind: "playerStart", x: 3, z: 3, facing: 1, props: {} },
      { id: "pp", kind: "trap", trapType: "pressurePlate", x: 5, z: 4, props: { hidden: true } },
      { id: "dd", kind: "trap", trapType: "darts", x: 6, z: 4, props: { hidden: false, display: "billboard" } },
    );
    level.links.push({ id: "l", from: "pp", to: "dd", action: "activate" });
    const bundle = await exportGame(p);
    expect(bundle.format).toBe("Roguelike-game");
    expect(bundle.playerStart).toEqual({ levelId: level.id, x: 3, z: 3, facing: 1 });
    expect(bundle.levels).toHaveLength(1);
    const file = JSON.parse(JSON.stringify(bundle.levels[0]));
    expect(file.Roguelike.links).toHaveLength(1);
    expect(file.Roguelike.rooms[3].name).toBe("Crypt");

    const imported = importDungeonMap(file);
    const t = imported.dungeon.textures;
    const solid = t.solid.image.data as Uint8Array;
    for (let i = 0; i < level.cells.solid.length; i++) expect(solid[i] > 0 ? 1 : 0).toBe(level.cells.solid[i]);
    expect((t.floorHeightOffset!.image.data as Uint8Array)[cellIndex(level, 4, 3)]).toBe(130);
    expect((t.regionId.image.data as Uint8Array)[cellIndex(level, 2, 2)]).toBe(3);
    // Hidden traps and the player start aren't game-visible billboards.
    expect(imported.objectPlacements?.map((o) => o.id).sort()).toEqual(["dd"]);
  });

  it("embeds the project's fog distances (cells → world units) in the renderer options", async () => {
    const p = createProject();
    p.graphics = { fogNear: 2, fogFar: 10, cameraPitch: 0, wallLightOffset: 0.3 };
    const bundle = await exportGame(p);
    expect(bundle.levels[0].rendererOptions).toMatchObject({ lightingMode: "shaded", fogNear: 6, fogFar: 30 });
    expect(bundle.levels[0].rendererOptions.paletteBands).toMatchObject({ wallDistanceOffset: 0.3 });
  });

  it("lights walls the wall offset further away than the floor in front of them", () => {
    // Player at (0,0) on a 5×1 strip, default bands (1, 3, 5, 7).
    const cells = new Uint8Array(5);
    const walls = new Uint8Array(5);
    computeLightLevels(cells, 5, 1, [{ x: 0, z: 0 }], [1, 3, 5, 7], "euclidean", undefined, walls, 0.5);
    expect([...cells]).toEqual([0, 0, 1, 1, 2]);
    expect([...walls]).toEqual([0, 1, 1, 2, 2]); // 1.5 > 1, 3.5 > 3
    computeLightLevels(cells, 5, 1, [{ x: 0, z: 0 }], [1, 3, 5, 7], "euclidean", undefined, walls, 0);
    expect([...walls]).toEqual([...cells]);
  });

  it("exports the camera pitch in radians (degrees down → negative rotation)", async () => {
    const p = createProject();
    p.graphics = { ...p.graphics, cameraPitch: 18 };
    const bundle = await exportGame(p);
    expect(bundle.levels[0].rendererOptions.cameraPitch).toBeCloseTo((-18 * Math.PI) / 180);
    expect(bundle.graphics.cameraPitch).toBe(18);
  });
});

describe("doors", () => {
  const door = (x: number, z: number, props: Record<string, unknown> = {}, facing: 0 | 1 = 0) =>
    ({ id: `door${x},${z}`, kind: "trap" as const, trapType: "door", x, z, facing, props });

  it("orients doors from the walls either side", () => {
    const l = createProject().levels[0];
    applyBrush(l, rectCells({ x: 4, z: 2 }, { x: 4, z: 6 }), defaultBrush()); // north–south corridor
    applyBrush(l, rectCells({ x: 8, z: 4 }, { x: 12, z: 4 }), defaultBrush()); // east–west corridor
    expect(doorYaw(l, door(4, 4))).toEqual({ yaw: 0, valid: true });
    expect(doorYaw(l, door(10, 4))).toEqual({ yaw: Math.PI / 2, valid: true });
    applyBrush(l, rectCells({ x: 20, z: 20 }, { x: 22, z: 22 }), defaultBrush()); // open room
    expect(doorYaw(l, door(21, 21, {}, 1))).toEqual({ yaw: Math.PI / 2, valid: false });
  });

  it("builds atomic-core door records, skipping doors in rock", () => {
    const l = createProject().levels[0];
    applyBrush(l, rectCells({ x: 4, z: 2 }, { x: 4, z: 6 }), defaultBrush());
    l.objects = [
      door(4, 3),
      door(4, 5, { startsOpen: true, startsLocked: true, pane: "P", slide: "horizontal" }),
      door(9, 9),
      { id: "lock", kind: "trap", trapType: "doorLock", x: 4, z: 3, props: { startsLocked: true } },
    ];
    const recs = doorRecordsFor(l);
    expect(recs.map((r) => r.id)).toEqual(["door4,3", "door4,5"]);
    expect(recs[0]).toMatchObject({ locked: true, open: false, visual: { frameTile: "tiles/light0/arch_stone_brick" } });
    expect(recs[1]).toMatchObject({ locked: true, open: false, visual: { paneTile: "P", paneTileLocked: "P", axis: "horizontal" } });
  });

  it("remembered door states override the level's; unknown ids are ignored; locked wins over open", () => {
    const l = createProject().levels[0];
    applyBrush(l, rectCells({ x: 4, z: 2 }, { x: 4, z: 8 }), defaultBrush());
    l.objects = [door(4, 3, { startsLocked: true }), door(4, 5), door(4, 7, { startsOpen: true })];
    const memory = new Map([
      ["door4,3", { open: true, locked: false }],
      ["door4,5", { open: true, locked: true }],
      ["gone", { open: true, locked: false }],
    ]);
    const recs = doorRecordsFor(l, memory);
    expect(recs.map((r) => [r.id, r.open, r.locked])).toEqual([
      ["door4,3", true, false],
      ["door4,5", false, true],
      ["door4,7", true, false], // not remembered: the level's own state
    ]);
    expect(doorRecordsFor(l).map((r) => [r.open, r.locked])).toEqual([[false, true], [false, false], [true, false]]);
  });

  it("doorPaneTile: open sprite only when open and unlocked; locked wins; empty and null mean none", () => {
    const p = { pane: "P", lockedPane: "L", openPane: "O" };
    expect(doorPaneTile(p, true, false)).toBe("O");
    expect(doorPaneTile(p, false, false)).toBe("P");
    expect(doorPaneTile(p, true, true)).toBe("L");
    expect(doorPaneTile({ pane: "P", openPane: "O" }, false, true)).toBe("P");
    for (const none of ["", null, undefined]) {
      expect(doorHasOpenSprite({ openPane: none })).toBe(false);
      expect(doorPaneTile({ pane: "P", openPane: none }, true, false)).toBe("P");
    }
    expect(doorHasOpenSprite(p)).toBe(true);
  });

  it("doorStateChanged compares open and locked", () => {
    expect(doorStateChanged({ open: false, locked: true }, { open: false, locked: true })).toBe(false);
    expect(doorStateChanged({ open: false, locked: true }, { open: true, locked: false })).toBe(true);
    expect(doorStateChanged({ open: false, locked: false }, { open: false, locked: true })).toBe(true);
  });

  it("doors with openPane don't slide and start on the right sprite; others are unchanged", () => {
    const l = createProject().levels[0];
    applyBrush(l, rectCells({ x: 4, z: 2 }, { x: 4, z: 8 }), defaultBrush());
    l.objects = [
      door(4, 3, { pane: "P", openPane: "O", startsOpen: true }),
      door(4, 5, { pane: "P", openPane: "O" }),
      door(4, 7, { pane: "P", openPane: null, startsOpen: true }),
    ];
    const recs = doorRecordsFor(l);
    expect(recs[0].visual).toMatchObject({ paneTile: "O", slideDistance: 0, duration: 0 });
    expect(recs[1].visual).toMatchObject({ paneTile: "P", slideDistance: 0, duration: 0 });
    expect(recs[2].visual).not.toHaveProperty("slideDistance");
    expect(recs[2].visual).not.toHaveProperty("duration");
    expect(recs[2].visual.paneTile).toBe("P");
    expect(recs[0].visual).not.toBe(recs[1].visual);
    const mem = new Map([
      ["door4,3", { open: false, locked: false }],
      ["door4,5", { open: true, locked: false }],
    ]);
    const m = doorRecordsFor(l, mem);
    expect([m[0].visual.paneTile, m[1].visual.paneTile]).toEqual(["P", "O"]);
    const locked = doorRecordsFor(l, new Map([["door4,5", { open: true, locked: true }]]));
    expect(locked[1]).toMatchObject({ open: false, locked: true, visual: { paneTile: "P" } });
  });
});

describe("surfacePaintFor", () => {
  it("emits every layer of a cell's texture stack, bottom first", () => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, [{ x: 2, z: 2 }], { ...defaultBrush(), size: 1, floorTile: { enabled: true, value: ["flag", "moss", "blood"] } }, p.tiles);
    expect(surfacePaintFor(l, p.tiles).get("2,2")).toEqual({ floor: ["flag", "moss", "blood"] });
  });
});

describe("surfacePaintFor cell rotation", () => {
  const setup = () => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, rectCells({ x: 2, z: 2 }, { x: 4, z: 2 }), { ...defaultBrush(), mode: "dig" }, p.tiles);
    return { p, l };
  };
  it("a solid cell gets wallRotation in atomic-core's counter-clockwise steps", () => {
    const { p, l } = setup();
    l.cells.wallRot[cellIndex(l, 0, 0)] = 1;
    l.cells.wallTile[cellIndex(l, 1, 0)] = 0;
    l.cells.wallRot[cellIndex(l, 1, 0)] = 3;
    const m = surfacePaintFor(l, p.tiles);
    expect(m.get("0,0")).toEqual({ wallRotation: 3 });
    expect(m.get("1,0")).toEqual({ wallRotation: 1 });
  });
  it("an open cell gets floorRotation and ceilRotation, never wallRotation", () => {
    const { p, l } = setup();
    const i = cellIndex(l, 2, 2);
    l.cells.floorRot[i] = 1;
    l.cells.ceilRot[i] = 2;
    l.cells.wallRot[i] = 1; // left over from when it was rock
    applyBrush(l, [{ x: 2, z: 2 }], { ...defaultBrush(), floorTile: { enabled: true, value: ["flag"] } }, p.tiles);
    expect(surfacePaintFor(l, p.tiles).get("2,2")).toEqual({ floor: ["flag"], floorRotation: 3, ceilRotation: 2 });
  });
  it("a rotation-only cell still gets an entry; zero turns add no keys", () => {
    const { p, l } = setup();
    l.cells.floorRot[cellIndex(l, 3, 2)] = 2;
    const m = surfacePaintFor(l, p.tiles);
    expect(m.get("3,2")).toEqual({ floorRotation: 2 });
    expect(m.has("4,2")).toBe(false);
    expect(m.has("0,0")).toBe(false);
    applyBrush(l, [{ x: 4, z: 2 }], { ...defaultBrush(), floorTile: { enabled: true, value: ["flag"] } }, p.tiles);
    const entry = surfacePaintFor(l, p.tiles).get("4,2")!;
    expect(entry).toEqual({ floor: ["flag"] });
    expect(Object.keys(entry)).toEqual(["floor"]); // no undefined rotation keys either
  });
  it("an illusory wall in the preview carries no wallRotation", () => {
    const { p, l } = setup();
    const i = cellIndex(l, 2, 2);
    l.cells.wallRot[i] = 1;
    l.cells.floorRot[i] = 1;
    l.objects.push({ id: "w", kind: "trap", trapType: "illusoryWall", x: 2, z: 2, props: { sprite: "moss" } });
    const atlas = { wallTile: "pw", floorTile: "pf", ceilTile: "pc", packed: { getByName: (n: string) => (n === "moss" ? {} : undefined) } } as unknown as AtlasBundle;
    expect(surfacePaintFor(l, p.tiles, atlas, { illusions: true }).get("2,2")).toEqual({ floorRotation: 3, wall: ["moss"] });
  });
  it("samePaint tells cells apart by rotation alone; an absent turn equals 0", () => {
    expect(samePaint({ floor: ["a"] }, { floor: ["a"], floorRotation: 1 })).toBe(false);
    expect(samePaint({ wall: ["a"], wallRotation: 1 }, { wall: ["a"], wallRotation: 2 })).toBe(false);
    expect(samePaint({ ceilRotation: 3 }, {})).toBe(false);
    expect(samePaint({ floor: ["a"] }, { floor: ["a"], floorRotation: 0 })).toBe(true);
    expect(samePaint({ wallRotation: 2 }, { wallRotation: 2 })).toBe(true);
  });
});

describe("surfacePaintFor cell tops", () => {
  const setup = () => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, rectCells({ x: 2, z: 2 }, { x: 4, z: 2 }), { ...defaultBrush(), mode: "dig" }, p.tiles);
    return { p, l };
  };
  it("an old level (no layer, default or role) gets no top anywhere", () => {
    const { p, l } = setup();
    for (const paint of surfacePaintFor(l, p.tiles).values()) expect(paint).not.toHaveProperty("top");
    expect(surfacePaintFor(l, p.tiles).size).toBe(0);
  });
  it("solid and open cells get the resolved top with topRotation; None cells get none", () => {
    const { p, l } = setup();
    l.defaultTextures = { topTile: "lid" };
    applyBrush(l, [{ x: 0, z: 0 }, { x: 2, z: 2 }], { ...defaultBrush(), mode: "floor", topTile: { enabled: true, value: ["moss"] }, topRot: { enabled: true, value: 1 } }, p.tiles);
    l.cells.topTile[cellIndex(l, 1, 0)] = 255;
    const m = surfacePaintFor(l, p.tiles);
    expect(m.get("0,0")).toEqual({ top: ["lid", "moss"], topRotation: 3 });
    expect(m.get("2,2")).toEqual({ top: ["lid", "moss"], topRotation: 3 });
    expect(m.get("3,2")).toEqual({ top: ["lid"] });
    expect(m.has("1,0")).toBe(false);
  });
  it("the pack role comes from the atlas, or packTop without one", () => {
    const { p, l } = setup();
    expect(surfacePaintFor(l, p.tiles, undefined, { packTop: "pt" }).get("0,0")).toEqual({ top: ["pt"] });
    const atlas = { wallTile: "pw", floorTile: "pf", ceilTile: "pc", topTile: "pt", packed: { getByName: (n: string) => (n === "pt" ? {} : undefined) } } as unknown as AtlasBundle;
    expect(surfacePaintFor(l, p.tiles, atlas).get("3,2")).toEqual({ top: ["pt"] });
    const noRole = { ...atlas, topTile: undefined } as unknown as AtlasBundle;
    expect(surfacePaintFor(l, p.tiles, noRole, { packTop: "pt" }).has("3,2")).toBe(false); // the atlas decides
  });
  it("a top turn without a top adds nothing", () => {
    const { p, l } = setup();
    l.cells.topRot[cellIndex(l, 0, 0)] = 2;
    expect(surfacePaintFor(l, p.tiles).has("0,0")).toBe(false);
  });
  it("samePaint sees a top or top turn change", () => {
    expect(samePaint({ top: ["a"] }, {})).toBe(false);
    expect(samePaint({ top: ["a"] }, { top: ["b"] })).toBe(false);
    expect(samePaint({ top: ["a"], topRotation: 1 }, { top: ["a"] })).toBe(false);
    expect(samePaint({ top: ["a"], topRotation: 0 }, { top: ["a"] })).toBe(true);
  });
  it("cellTops mirrors the renderer's world constants", () => {
    expect(CAP_CEILING_HEIGHT).toBe(CEILING_HEIGHT);
    expect(CAP_STEP).toBe(TILE_SIZE * OFFSET_FACTOR);
  });
  it("capY matches atomic-core's capCells for the bytes writeLevelToOutputs writes", () => {
    const { l } = setup();
    l.cells.ceilH[cellIndex(l, 2, 2)] = -3;
    l.cells.ceilH[cellIndex(l, 3, 2)] = 2;
    const ceilOff = new Uint8Array(l.width * l.height);
    for (let i = 0; i < ceilOff.length; i++) ceilOff[i] = l.cells.solid[i] ? 128 : Math.max(1, Math.min(255, 128 + l.cells.ceilH[i]));
    const caps = capCells(l.width, l.height, l.cells.solid, ceilOff, () => true, CEILING_HEIGHT, TILE_SIZE * OFFSET_FACTOR);
    for (const c of [...caps.solid, ...caps.open]) expect(capY(l, c.cx, c.cz), `${c.cx},${c.cz}`).toBeCloseTo(c.y, 6);
    expect(caps.solid.length + caps.open.length).toBe(l.width * l.height);
  });
  it("capY matches capCells for rock with its own height too", () => {
    const { l } = setup();
    l.cells.ceilH[cellIndex(l, 2, 2)] = -3;
    l.cells.topH[cellIndex(l, 2, 1)] = 128 + 2;
    l.cells.topH[cellIndex(l, 0, 0)] = 128 - 6;
    const ceilOff = Uint8Array.from(l.cells.ceilH, (v, i) => (l.cells.solid[i] ? 128 : 128 + v));
    const caps = capCells(l.width, l.height, l.cells.solid, ceilOff, () => true, CEILING_HEIGHT, TILE_SIZE * OFFSET_FACTOR, (x, z) => topHeightAt(l, cellIndex(l, x, z)));
    for (const c of [...caps.solid, ...caps.open]) expect(capY(l, c.cx, c.cz), `${c.cx},${c.cz}`).toBeCloseTo(c.y, 6);
  });
  it("rock with a height gets topHeight paint, 0 included, with or without a top; samePaint sees it", () => {
    const { p, l } = setup();
    const i = cellIndex(l, 0, 0);
    l.cells.topH[i] = 128;
    expect(surfacePaintFor(l, p.tiles).get("0,0")).toMatchObject({ topHeight: 0 });
    l.cells.topH[i] = 0;
    expect(surfacePaintFor(l, p.tiles).get("0,0") ?? {}).not.toHaveProperty("topHeight");
    expect(samePaint({ topHeight: 0 }, {})).toBe(false);
    expect(samePaint({ topHeight: -2 }, { topHeight: -2 })).toBe(true);
  });
  it("atomic-core draws sides only down to lower neighbours", () => {
    // Rock, rock, open; the middle rock stands at 5, the others at 3; the open cell's walls end at 4.
    const y = [3, 5, 3];
    const sides = capSides(3, 1, [1, 1, 0], (x) => y[x], () => 4, () => true, 3);
    expect(sides.open).toEqual([]);
    expect(sides.solid.filter((s) => s.cx === 1).map((s) => [s.dir, s.y0, s.y1])).toEqual([["north", 3, 5], ["south", 3, 5], ["west", 3, 5], ["east", 4, 5]]);
    expect(sides.solid.filter((s) => s.cx === 0)).toEqual([]);
    // An open cell's raised roof beside lower rock has one as well.
    expect(capSides(2, 1, [1, 0], (x) => [2, 4][x], () => 4, () => true, 4).open.map((s) => [s.cx, s.dir, s.y0, s.y1])).toEqual([[1, "west", 2, 4]]);
  });
});

describe("preview object placements", () => {
  it("onPlace billboards keep our ids, so dungeon.moveObject() can push them", async () => {
    const p = createProject();
    const level = p.levels[0];
    level.objects.push({ id: "urn1", kind: "decoration", x: 4, z: 4, offsetX: 0.25, offsetY: 0.3, props: { type: "urn", blocksMove: false } });
    const placements = objectsToPlacements(level, "preview");
    const game = createGame({} as HTMLElement, {
      dungeon: {
        width: level.width, height: level.height, seed: 1,
        onPlace: ({ place }) => {
          for (const { x, z, type, spriteMap, id, offsetX, offsetY } of placements) place.billboard(x, z, type, spriteMap!, { id, offsetX, offsetY });
        },
      },
    });
    await game.generate();
    expect(game.dungeon.objects.map((o) => o.id)).toEqual(["urn1"]);
    expect(game.dungeon.moveObject("urn1", 5, 4)).toBe(true);
    expect(game.dungeon.objects[0]).toMatchObject({ x: 5, z: 4, offsetX: 0.25, offsetY: 0.3 }); // offsets travel with pushes
    game.destroy();
  });
});

describe("groundOffsetY", () => {
  // A 4x4 atlas holding one sprite; `alpha[row]` is the alpha of every pixel in that row.
  const atlasWith = (h: number, pivotY: number | undefined, alpha?: number[]) => {
    const texture = alpha
      ? {
          width: 4, height: h,
          getContext: () => ({
            getImageData: () => ({ data: Uint8ClampedArray.from(alpha.flatMap((a) => [0, 0, 0, a, 0, 0, 0, a, 0, 0, 0, a, 0, 0, 0, a])) }),
          }),
        }
      : { width: 4, height: h };
    const sprite = { uvX: 0, uvY: 0, uvW: 1, uvH: 1, ...(pivotY === undefined ? {} : { pivot: { x: 0.5, y: pivotY } }) };
    return { packed: { texture, getByName: () => sprite }, spriteSize: () => ({ w: 4, h }) } as unknown as AtlasBundle;
  };
  // atomic-core: bottom (cells) = 1 - pivotY + offsetY - (h/64)/2, plus the transparent rows.
  const bottom = (h: number, pivotY: number, oy: number, pad = 0) => 1 - pivotY + oy - h / 128 + (pad * h) / 64;

  it("a 64 px sprite with pivot 0.5 already stands on the floor", () => {
    expect(groundOffsetY(atlasWith(64, 0.5), "t")).toBeCloseTo(0);
  });

  it("smaller sprites and other pivots are brought down to the floor", () => {
    for (const [h, p] of [[16, 0.5], [16, 0], [32, 0], [48, 1]] as const)
      expect(bottom(h, p, groundOffsetY(atlasWith(h, p), "t"))).toBeCloseTo(0);
    expect(groundOffsetY(atlasWith(16, undefined), "t")).toBeCloseTo(-1 + 0.125); // missing pivot = 0, as in atomic-core
  });

  it("scale grows the sprite up from a fixed bottom edge, so only the padding scales", () => {
    // atomic-core: bottom = group - (h/64)/2 at any scale; opaque bottom adds padding * h/64 * scale.
    const alpha = [255, 255, 255, 0];
    for (const scale of [0.6, 1, 2]) {
      const oy = groundOffsetY(atlasWith(4, 0.5, alpha), "t", scale);
      expect(1 - 0.5 + oy - 4 / 128 + (1 / 4) * (4 / 64) * scale).toBeCloseTo(0);
    }
    expect(groundOffsetY(atlasWith(32, 0), "t", 0.6)).toBeCloseTo(groundOffsetY(atlasWith(32, 0), "t", 1)); // no padding: scale-free
  });

  it("objectsToPlacements grounds billboards and adds the object's own offsetY on top", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "m", kind: "monster", x: 1, z: 1, props: {} },
      { id: "d", kind: "decoration", x: 2, z: 1, offsetY: 0.25, props: {} },
    ];
    const atlas = atlasWith(16, 0.5);
    const [m, d] = objectsToPlacements(lv, "preview", false, atlas);
    expect(m.offsetY).toBeCloseTo(groundOffsetY(atlas, "t"));
    expect(d.offsetY).toBeCloseTo(groundOffsetY(atlas, "t") + 0.25);
    expect(d.meta).toMatchObject({ offsetY: 0.25 });
    // Without an atlas (tests, decal checks) offsets pass through unchanged.
    expect(objectsToPlacements(lv, "preview").map((p) => p.offsetY)).toEqual([undefined, 0.25]);
  });

  it("rests the lowest opaque row on the floor, not the frame's edge", () => {
    const alpha = [0, 255, 255, 0]; // a 4 px sprite with one empty row at the bottom
    const oy = groundOffsetY(atlasWith(4, 0.5, alpha), "t");
    expect(bottom(4, 0.5, oy, 1 / 4)).toBeCloseTo(0);
  });
});

describe("ceilingOffsetY", () => {
  const atlasWith = (h: number, pivotY: number, alpha?: number[]) => {
    const texture = alpha
      ? { width: 4, height: h, getContext: () => ({ getImageData: () => ({ data: Uint8ClampedArray.from(alpha.flatMap((a) => [0, 0, 0, a, 0, 0, 0, a, 0, 0, 0, a, 0, 0, 0, a])) }) }) }
      : { width: 4, height: h };
    const sprite = { uvX: 0, uvY: 0, uvW: 1, uvH: 1, pivot: { x: 0.5, y: pivotY } };
    return { packed: { texture, getByName: () => sprite }, spriteSize: () => ({ w: 4, h }) } as unknown as AtlasBundle;
  };
  // atomic-core: top (cells) = 1 - pivotY + offsetY - (h/64)/2 + (h/64) * scale * (1 - topPad).
  const top = (h: number, pivotY: number, oy: number, scale: number, pad = 0) => 1 - pivotY + oy - h / 128 + (h / 64) * scale * (1 - pad);

  it("measures the ceiling in cells, not world units", () => {
    expect(CEILING_CELLS).toBe(1);
  });

  it("puts the opaque top at the ceiling for several heights, pivots and scales", () => {
    for (const h of [16, 32, 64, 96])
      for (const p of [0, 0.5, 1])
        for (const scale of [0.6, 1, 2])
          expect(top(h, p, ceilingOffsetY(atlasWith(h, p), "t", scale), scale)).toBeCloseTo(CEILING_CELLS);
  });

  it("skips transparent rows at the top", () => {
    const alpha = [0, 255, 255, 255]; // one empty row on top of a 4 px sprite
    for (const scale of [0.6, 1])
      expect(top(4, 0.5, ceilingOffsetY(atlasWith(4, 0.5, alpha), "t", scale), scale, 1 / 4)).toBeCloseTo(CEILING_CELLS);
  });

  it("objectsToPlacements hangs only anchor: ceiling axes (the default), the rest rest on the floor", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "a", kind: "trap", trapType: "axeBlade", x: 1, z: 1, offsetY: 0.1, props: { display: "billboard", anchor: "ceiling" } },
      { id: "f", kind: "trap", trapType: "axeBlade", x: 2, z: 1, props: { display: "billboard", anchor: "floor" } },
      { id: "m", kind: "trap", trapType: "axeBlade", x: 3, z: 1, props: { display: "billboard" } }, // migrated: no anchor prop
      { id: "d", kind: "decoration", x: 4, z: 1, props: {} },
    ];
    const atlas = atlasWith(32, 0.5);
    const [a, f, m, d] = objectsToPlacements(lv, "preview", false, atlas);
    expect(a.offsetY).toBeCloseTo(ceilingOffsetY(atlas, "t", 1) + 0.1);
    expect(a.scale).toBe(1); // blades default to scale 1
    expect(a.meta).toMatchObject({ anchor: "ceiling", offsetY: 0.1 });
    expect(f.offsetY).toBeCloseTo(groundOffsetY(atlas, "t", 1));
    expect(m.offsetY).toBeCloseTo(a.offsetY! - 0.1);
    expect(d.offsetY).toBeCloseTo(groundOffsetY(atlas, "t", 1));
    expect(d.meta).toMatchObject({ anchor: "floor" });
  });
});

describe("blank blade placements", () => {
  it("uses SB_BLANK in preview and the placeholder in edit; others are unaffected; offsets stay finite", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "a", kind: "trap", trapType: "axeBlade", x: 1, z: 1, props: { display: "billboard" } },
      { id: "s", kind: "trap", trapType: "serratedDisc", x: 2, z: 1, props: { display: "billboard" } },
      { id: "d", kind: "decoration", x: 3, z: 1, props: {} },
    ];
    const tiles = (mode: "preview" | "edit") => objectsToPlacements(lv, mode, true).map((p) => p.spriteMap?.layers[0].tile);
    expect(tiles("preview")).toEqual(["SB_BLANK", "SB_BLANK", "SB_DECOR"]);
    // Blades' billboards show them extended in the editor; their untriggered look is the slot decal.
    expect(tiles("edit")).toEqual(["tiles/light0/axe_mid", "SB_TRAP_serratedDisc_full", "SB_DECOR"]);
    // A fully transparent 32 px sprite: padding is 100% of the sprite, offsets must still be finite.
    const sprite = { uvX: 0, uvY: 0, uvW: 1, uvH: 1, pivot: { x: 0.5, y: 0.5 } };
    const texture = { width: 4, height: 32, getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray(4 * 32 * 4) }) }) };
    const atlas = { packed: { texture, getByName: () => sprite }, spriteSize: () => ({ w: 4, h: 32 }) } as unknown as AtlasBundle;
    for (const p of objectsToPlacements(lv, "preview", true, atlas)) expect(Number.isFinite(p.offsetY)).toBe(true);
  });
});

describe("wall-mounted billboards", () => {
  it("the disc is a billboard centred in its cell (on its own offsets), like the spikes; wall traps stay decals", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "d", kind: "trap", trapType: "serratedDisc", x: 5, z: 5, facing: 1, offsetX: 0.05, offsetZ: 0.1, props: {} },
      { id: "l", kind: "trap", trapType: "lever", x: 7, z: 5, facing: 1, props: {} },
      { id: "t", kind: "trap", trapType: "darts", x: 8, z: 5, facing: 0, props: {} },
    ];
    const ps = objectsToPlacements(lv, "edit");
    expect(ps.map((p) => p.id)).toEqual(["d"]); // lever and darts stay decals
    expect(ps[0].offsetX).toBeCloseTo(0.05);
    expect(ps[0].offsetZ).toBeCloseTo(0.1);
    const wall = decalFaces(lv, "preview").wall;
    expect([...wall.keys()].sort()).toEqual(["7,5,west", "8,5,south"]);
  });

  it("the disc slides its own size: up from the floor, down from the ceiling, else along its compass Slide direction", () => {
    const disc = (props: Record<string, unknown>, scale?: number) =>
      slideVector({ id: "d", kind: "trap", trapType: "serratedDisc", x: 5, z: 5, facing: 3, ...(scale ? { scale } : {}), props });
    const v = (o: { x: number; y: number; z: number }) => [o.x, o.y, o.z].map((n) => n + 0);
    expect(v(disc({ slideDirection: "north" }))).toEqual([0, 0, -1]);
    expect(v(disc({ anchor: "wall", slideDirection: "south" }))).toEqual([0, 0, 1]);
    expect(v(disc({ slideDirection: "east" }, 0.5))).toEqual([0.5, 0, 0]);
    expect(v(disc({ slideDirection: "west" }))).toEqual([-1, 0, 0]);
    // A floor or ceiling anchor ignores the Slide direction.
    expect(v(disc({ anchor: "floor", slideDirection: "east" }))).toEqual([0, 1, 0]);
    expect(v(disc({ anchor: "ceiling" }))).toEqual([0, -1, 0]);
  });

  it("in play the disc rests recessed, one travel back from where it was placed (its fully-out spot)", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "w", kind: "trap", trapType: "serratedDisc", x: 5, z: 5, facing: 3, props: { slideDirection: "north" } },
      { id: "f", kind: "trap", trapType: "serratedDisc", x: 6, z: 5, facing: 3, offsetY: 0.2, props: { anchor: "floor" } },
    ];
    const [w, f] = objectsToPlacements(lv, "preview");
    // Centred in its cell; hidden in the wall to the south (+1 z) until it slides north.
    expect([w.offsetX, w.offsetZ]).toEqual([0, 1]);
    expect(w.meta?.recess).toEqual({ x: 0, y: 0, z: -1 });
    expect(f.offsetY).toBeCloseTo(0.2 - 1); // under the floor
    const [we] = objectsToPlacements(lv, "edit");
    expect([we.offsetX ?? 0, we.offsetZ ?? 0]).toEqual([0, 0]);
    expect(we.meta?.recess).toBeUndefined();
  });

  it("a sliding blade's untriggered look is painted on its slot: floor, ceiling, or the wall it hides in", () => {
    const t = (trapType: string, props: Record<string, unknown>, facing: 0 | 1 | 2 | 3 = 3) => ({ id: "s", kind: "trap" as const, trapType, x: 4, z: 6, facing, props });
    expect(slotFace(t("spikes", {}))).toEqual({ surface: "floor", key: "4,6" });
    expect(slotFace(t("spikes", { anchor: "ceiling" }))).toEqual({ surface: "ceil", key: "4,6" });
    // Sliding north, both hide in the wall to the south (the disc's Facing doesn't matter).
    expect(slotFace(t("spikes", { anchor: "wall", slideDirection: "north" }))).toEqual({ surface: "wall", key: "4,6,south" });
    expect(slotFace(t("serratedDisc", { slideDirection: "north" }))).toEqual({ surface: "wall", key: "4,6,south" });
    // The axe's slot is its anchor: the ceiling by default, or the floor.
    expect(slotFace(t("axeBlade", {}))).toEqual({ surface: "ceil", key: "4,6" });
    expect(slotFace(t("axeBlade", { anchor: "floor" }))).toEqual({ surface: "floor", key: "4,6" });
    expect(slotFace(t("darts", {}))).toBeUndefined();
  });

  it("the slot decal turns with Facing plus its own rotation (the axe's defaults to 90°)", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "a", kind: "trap", trapType: "axeBlade", x: 4, z: 6, facing: 1, props: { sprite: "art/slot" } },
      { id: "b", kind: "trap", trapType: "axeBlade", x: 5, z: 6, facing: 3, props: { sprite: "art/slot", slotRotate: "180" } },
      { id: "s", kind: "trap", trapType: "spikes", x: 6, z: 6, facing: 2, props: { sprite: "art/hole" } },
    ];
    const ceil = decalFaces(lv, "preview").ceil;
    expect(ceil.get("4,6")![0].rotation).toBe(2); // facing 1 + 90°
    expect(ceil.get("5,6")![0].rotation).toBe(1); // facing 3 + 180°, wrapped
    expect(decalFaces(lv, "preview").floor.get("6,6")![0].rotation).toBe(2); // spikes: no extra turn by default
  });

  it("the slot decal shows the untriggered sprite when set, respects Hidden, and the blade itself is blank in play", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "h", kind: "trap", trapType: "spikes", x: 4, z: 6, props: { sprite: "art/hole", hidden: false } },
      { id: "x", kind: "trap", trapType: "spikes", x: 5, z: 6, props: { sprite: "art/hole", hidden: true } },
      { id: "n", kind: "trap", trapType: "spikes", x: 6, z: 6, props: { hidden: false } },
    ];
    const floor = decalFaces(lv, "preview").floor;
    expect([...floor.keys()]).toEqual(["4,6"]); // hidden one isn't drawn, no sprite = nothing in play
    expect(floor.get("4,6")![0].tile).toBe("art/hole");
    expect(objectsToPlacements(lv, "preview").map((p) => p.spriteMap?.layers[0].tile)).toEqual(["SB_BLANK", "SB_BLANK"]);
    expect(decalFaces(lv, "edit").floor.get("6,6")![0].tile).toBe("SB_TRAP_spikes"); // editor marker
  });

  it("a ceiling-anchored disc hangs from the ceiling, a floor one rests on the floor, a wall one sits mid-wall", () => {
    const lv = createProject().levels[0];
    lv.objects = (["ceiling", "floor", "wall"] as const).map((anchor, i) => ({ id: anchor, kind: "trap" as const, trapType: "serratedDisc", x: 5 + i, z: 5, facing: 3 as const, props: { anchor } }));
    expect(objectsToPlacements(lv, "preview").map((p) => p.meta?.anchor)).toEqual(["ceiling", "floor", "middle"]);
  });

  it("middleOffsetY centres the sprite's frame halfway up the wall", () => {
    const atlas = (h: number, pivotY: number) => ({ packed: { getByName: () => ({ pivot: { x: 0.5, y: pivotY } }) }, spriteSize: () => ({ w: 16, h }) }) as unknown as AtlasBundle;
    // Frame centre height = 1 - pivot.y + offsetY - c/2 + c * scale / 2 (see groundOffsetY's geometry).
    for (const [h, pivotY, scale] of [[64, 0.5, 1], [32, 0.5, 1], [64, 0, 0.5], [16, 1, 2]] as const) {
      const c = h / 64;
      const centre = 1 - pivotY + middleOffsetY(atlas(h, pivotY), "t", scale) - c / 2 + (c * scale) / 2;
      expect(centre).toBeCloseTo(CEILING_CELLS / 2);
    }
  });

  it("a disc set to display wall by hand is a plain wall decal with no offset", () => {
    const lv = createProject().levels[0];
    lv.objects = [{ id: "d", kind: "trap", trapType: "serratedDisc", x: 5, z: 5, facing: 2, props: { display: "wall" } }];
    expect(objectsToPlacements(lv, "preview")).toEqual([]);
    expect([...decalFaces(lv, "preview").wall.keys()]).toEqual(["5,5,north"]);
  });

  it("a blank-at-rest disc wall decal is invisible in preview but keeps its marker in the editor", () => {
    const lv = createProject().levels[0];
    lv.objects = [{ id: "d", kind: "trap", trapType: "serratedDisc", x: 5, z: 5, facing: 2, props: { display: "wall" } }];
    expect(decalFaces(lv, "preview").wall.get("5,5,north")?.[0].tile).toBe(BLANK_SPRITE);
    expect(decalFaces(lv, "edit").wall.get("5,5,north")?.[0].tile).not.toBe(BLANK_SPRITE);
  });

  it("an axe saved with display wall is still a billboard (no decal)", () => {
    const lv = createProject().levels[0];
    lv.objects = [{ id: "a", kind: "trap", trapType: "axeBlade", x: 5, z: 5, facing: 3, props: { display: "wall" } }];
    expect(objectsToPlacements(lv, "preview").map((p) => p.id)).toEqual(["a"]);
    expect(decalFaces(lv, "preview").wall.size).toBe(0);
  });
});

describe("surface decal rotation (Rotate)", () => {
  const DEGS = [0, 90, 180, 270] as const;

  it("surfaceRotation: a wall decal ignores facing and uses Rotate alone (clockwise degrees to atomic-core's counter-clockwise index)", () => {
    for (const facing of [0, 1, 2, 3]) expect(DEGS.map((d) => surfaceRotation("wall", facing, d))).toEqual([0, 3, 2, 1]);
  });

  it("surfaceRotation: floor and ceiling add Rotate on top of facing, wrapping", () => {
    for (const surface of ["floor", "ceil"] as const)
      for (const facing of [0, 1, 2, 3]) expect(DEGS.map((d) => surfaceRotation(surface, facing, d))).toEqual(DEGS.map((d) => (facing + (4 - d / 90) % 4) % 4));
  });

  const wallObj = (facing: 0 | 1 | 2 | 3, rotate?: string): Level["objects"][number] => ({ id: "s", kind: "decoration", x: 5, z: 5, facing, props: { type: "sign", display: "wall", sprite: "art/sign", ...(rotate ? { rotate } : {}) } });

  it("a wall decal at any facing is upright at Rotate 0 (the sign-on-an-east-wall bug), on the wall opposite its facing", () => {
    const keys = ["5,5,south", "5,5,west", "5,5,north", "5,5,east"]; // the wall opposite the facing
    [0, 1, 2, 3].forEach((f) => {
      const lv = createProject().levels[0];
      lv.objects = [wallObj(f as 0 | 1 | 2 | 3)];
      const wall = decalFaces(lv, "preview").wall;
      expect([...wall.keys()]).toEqual([keys[f]]);
      expect(wall.get(keys[f])![0].rotation).toBe(0);
    });
  });

  it("a wall decal with Rotate 90 / 180 / 270 is turned 3 / 2 / 1 on every facing", () => {
    for (const f of [0, 1, 2, 3] as const) {
      const got = (["90", "180", "270"] as const).map((r) => {
        const lv = createProject().levels[0];
        lv.objects = [wallObj(f, r)];
        return [...decalFaces(lv, "preview").wall.values()][0][0].rotation;
      });
      expect(got).toEqual([3, 2, 1]);
    }
  });

  it("floor and ceiling decals turn by facing plus Rotate, and Rotate 0 is just facing as before", () => {
    for (const display of ["floor", "ceiling"] as const)
      for (const f of [0, 1, 2, 3] as const)
        for (const r of ["0", "90", "180", "270"] as const) {
          const lv = createProject().levels[0];
          lv.objects = [{ id: "o", kind: "decoration", x: 5, z: 5, facing: f, props: { display, sprite: "art/rug", rotate: r } }];
          const faces = decalFaces(lv, "preview")[display === "floor" ? "floor" : "ceil"];
          expect(faces.get("5,5")![0].rotation).toBe((f + (4 - Number(r) / 90) % 4) % 4);
        }
  });

  it("a blade's slot decal is unchanged by Rotate (facing plus its own slot rotation)", () => {
    const lv = createProject().levels[0];
    lv.objects = [{ id: "s", kind: "trap", trapType: "spikes", x: 6, z: 6, facing: 2, props: { sprite: "art/hole", rotate: "90" } }];
    expect(decalFaces(lv, "preview").floor.get("6,6")![0].rotation).toBe(2);
  });

  it("a billboard with Rotate uses the baked rotated copy when the atlas has it, never rotating a no-sprite blank", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "m", kind: "monster", x: 4, z: 4, props: { sprite: "art/orc", rotate: "90" } },
      { id: "n", kind: "monster", x: 5, z: 4, props: { sprite: null, rotate: "90" } },
    ];
    const atlas = { packed: { texture: {}, getByName: (n: string) => (n === "art/orc~rot90" || n === `${BLANK_SPRITE}~rot90` ? {} : undefined) }, spriteSize: () => ({ w: 16, h: 16 }) } as unknown as AtlasBundle;
    expect(objectsToPlacements(lv, "preview", false, atlas).map((p) => p.spriteMap?.layers[0].tile)).toEqual(["art/orc~rot90", BLANK_SPRITE]);
  });
});

describe("revealHidden", () => {
  const lv = () => {
    const l = createProject().levels[0];
    l.objects = [
      { id: "a", kind: "trap", trapType: "axeBlade", x: 5, z: 5, props: { hidden: true } },
      { id: "p", kind: "trap", trapType: "pit", x: 6, z: 5, props: { hidden: true } },
    ];
    return l;
  };

  it("clears hidden on the revealed ids only, without touching the original", () => {
    const l = lv();
    const out = revealHidden(l, new Set(["a"]));
    expect(out.objects.find((o) => o.id === "a")!.props.hidden).toBe(false);
    expect(out.objects.find((o) => o.id === "p")!.props.hidden).toBe(true);
    expect(l.objects[0].props.hidden).toBe(true);
  });

  it("returns the same level when there's nothing to reveal", () => {
    const l = lv();
    expect(revealHidden(l, new Set())).toBe(l);
    expect(revealHidden(l, new Set(["zzz"]))).toBe(l);
  });

  it("a revealed hidden axe gets a billboard placement in preview", () => {
    const l = lv();
    expect(objectsToPlacements(l, "preview").map((p) => p.id)).toEqual([]);
    expect(objectsToPlacements(revealHidden(l, new Set(["a"])), "preview").map((p) => p.id)).toEqual(["a"]);
  });
});

describe("pinned axe blades", () => {
  it("the axe keeps its facing's angle; other billboards face the camera", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "a", kind: "trap", trapType: "axeBlade", x: 5, z: 5, facing: 1, props: {} },
      { id: "d", kind: "trap", trapType: "serratedDisc", x: 7, z: 5, facing: 1, props: {} },
      { id: "m", kind: "monster", x: 8, z: 5, props: {} },
    ];
    const byId = new Map(objectsToPlacements(lv, "preview").map((p) => [p.id, p]));
    expect(byId.get("a")!.forcedYaw).toBeCloseTo(facingToYaw(1));
    expect(byId.get("d")).not.toHaveProperty("forcedYaw");
    expect(byId.get("m")).not.toHaveProperty("forcedYaw");
  });

  it("each facing gives the matching camera yaw (a facing-less axe is north)", () => {
    for (const f of [0, 1, 2, 3] as const)
      expect(pinnedYaw({ id: "a", kind: "trap", trapType: "axeBlade", x: 0, z: 0, facing: f, props: {} })).toBeCloseTo(facingToYaw(f));
    expect(pinnedYaw({ id: "a", kind: "trap", trapType: "axeBlade", x: 0, z: 0, props: {} })).toBeCloseTo(0);
  });
});

describe("tripwire placements", () => {
  const wire = (props: Record<string, unknown>, extra: Record<string, unknown> = {}) =>
    ({ id: "w", kind: "trap", trapType: "tripwire", x: 2, z: 5, to: { x: 5, z: 5 }, facing: 1, props, ...extra }) as Level["objects"][number];
  const at = (objects: Level["objects"]) => ({ ...createProject().levels[0], objects });

  it("pins every facing", () => {
    for (const f of [0, 1, 2, 3] as const) expect(pinnedYaw(wire({}, { facing: f }))).toBeCloseTo(facingToYaw(f));
  });
  it("a sprite is repeated in every covered cell, pinned, each with its own id", () => {
    const ps = objectsToPlacements(at([wire({ sprite: "wire", hidden: false })]), "preview");
    expect(ps.map((p) => [p.x, p.z])).toEqual([[2, 5], [3, 5], [4, 5], [5, 5]]);
    expect(new Set(ps.map((p) => p.id)).size).toBe(4);
    for (const p of ps) expect(p.forcedYaw).toBeCloseTo(facingToYaw(1));
    expect(ps[0].spriteMap?.layers[0].tile).toBe("wire");
  });
  it("a blank or null sprite has no billboard (it is a line), in play and in the editor", () => {
    for (const sprite of ["", null]) {
      expect(objectsToPlacements(at([wire({ sprite, hidden: false })]), "preview")).toEqual([]);
      expect(objectsToPlacements(at([wire({ sprite, hidden: false })]), "edit")).toEqual([]);
    }
  });
  it("a hidden tripwire is left out unless showHidden or revealed; the editor draws it", () => {
    const lv = at([wire({ sprite: "wire", hidden: true })]);
    expect(objectsToPlacements(lv, "preview")).toHaveLength(0);
    expect(objectsToPlacements(lv, "preview", true)).toHaveLength(4);
    expect(objectsToPlacements(revealHidden(lv, new Set(["w"])), "preview")).toHaveLength(4);
    expect(objectsToPlacements(lv, "edit")).toHaveLength(4);
  });
  it("is not a floor decal any more, whatever display an old save carries", () => {
    const lv = at([wire({ sprite: "wire", hidden: false, display: "floor" })]);
    const f = decalFaces(lv, "preview");
    expect(f.floor.size + f.ceil.size + f.wall.size).toBe(0);
  });
  it("withoutObjects drops the named objects and shares the rest", () => {
    const lv = at([wire({}), { ...wire({}), id: "v" }]);
    expect(withoutObjects(lv, new Set(["w"])).objects.map((o) => o.id)).toEqual(["v"]);
    expect(withoutObjects(lv, new Set())).toBe(lv);
  });
});

describe("no sprite (null)", () => {
  it("a null-sprite decoration keeps an invisible (blank-frame) billboard in preview and the placeholder in edit", () => {
    const lv = createProject().levels[0];
    lv.objects = [{ id: "d", kind: "decoration", x: 3, z: 1, props: { sprite: null, display: "billboard" } }];
    const tiles = (mode: "preview" | "edit") => objectsToPlacements(lv, mode, true).map((p) => p.spriteMap?.layers[0].tile);
    expect(tiles("preview")).toEqual([BLANK_SPRITE]);
    expect(tiles("edit")).toEqual(["SB_DECOR"]);
  });

  it("a null-sprite wall decal and slot decal are skipped in preview, drawn as placeholders in edit", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "l", kind: "trap", trapType: "lever", x: 4, z: 4, facing: 0, props: { sprite: null } },
      { id: "a", kind: "trap", trapType: "axeBlade", x: 6, z: 6, props: { sprite: null, display: "billboard" } },
    ];
    const count = (mode: "preview" | "edit") => [...decalFaces(lv, mode).wall.values(), ...decalFaces(lv, mode).ceil.values()].flat().length;
    expect(count("preview")).toBe(0);
    expect(count("edit")).toBeGreaterThan(0);
  });

  it("a looks override re-shows a hidden decal, and null hides it again", () => {
    const lv = createProject().levels[0];
    lv.objects = [{ id: "l", kind: "trap", trapType: "lever", x: 4, z: 4, facing: 0, props: { sprite: null } }];
    const n = (looks: Map<string, string | null>) => [...decalFaces(lv, "preview", false, looks).wall.values()].flat().length;
    expect(n(new Map())).toBe(0);
    expect(n(new Map([["l", "SB_TRAP_lever_on"]]))).toBe(1);
    expect(n(new Map([["l", null]]))).toBe(0);
  });
});

describe("sprite scale", () => {
  const O = (o: Partial<Level["objects"][number]> & { id: string; kind: Level["objects"][number]["kind"] }): Level["objects"][number] => ({ x: 3, z: 3, props: {}, ...o });
  const trap = (trapType: string, extra: Partial<Level["objects"][number]> = {}) => O({ id: trapType, kind: "trap", trapType, ...extra });

  it("scaleOf defaults to 1 for every kind and clamps to 0.1..4", () => {
    for (const o of [trap("spikes"), O({ id: "s", kind: "stairs" }), O({ id: "i", kind: "item" }), O({ id: "d", kind: "decoration", props: { type: "urn" } })]) expect(scaleOf(o)).toBe(1);
    expect(scaleOf(trap("spikes", { scale: 0 }))).toBe(0.1);
    expect(scaleOf(trap("spikes", { scale: 99 }))).toBe(4);
    expect(scaleOf(trap("spikes", { scale: 0.6 }))).toBe(0.6);
  });

  it("objectsToPlacements uses the scale: 1 by default, an explicit scale as stored", () => {
    const level = createProject().levels[0];
    level.objects.push(trap("spikes", { id: "a" }), trap("spikes", { id: "b", x: 4, scale: 0.6 }), O({ id: "st", kind: "stairs", x: 5 }));
    const by = Object.fromEntries(objectsToPlacements(level, "edit").map((p) => [p.id, p.scale]));
    expect(by).toMatchObject({ a: 1, b: 0.6, st: 1 });
  });

  it("a monster always draws at 100%: a saved scale is ignored and there is no scale control", () => {
    const level = createProject().levels[0];
    const m = O({ id: "m", kind: "monster", x: 3, scale: 2.5 });
    level.objects.push(m);
    expect(scaleOf(m)).toBe(1);
    expect(hasScale(m)).toBe(false);
    expect(objectsToPlacements(level, "preview").find((p) => p.id === "m")?.scale).toBe(1);
  });

  it("a wall- or floor-displayed trap is not a placement and has no scale control", () => {
    const level = createProject().levels[0];
    const wall = trap("darts", { id: "w", props: { display: "wall" } });
    const floor = trap("spikes", { id: "f", props: { display: "floor" } });
    level.objects.push(wall, floor);
    expect(objectsToPlacements(level, "edit").map((p) => p.id)).toEqual([]);
    expect(hasScale(wall)).toBe(false);
    expect(hasScale(floor)).toBe(false);
  });

  it("hasScale is true for billboards, false for a player start, a door and a monster", () => {
    expect(hasScale(trap("spikes", { props: { display: "billboard" } }))).toBe(true);
    expect(hasScale(O({ id: "f", kind: "decoration", props: { type: "urn" } }))).toBe(true);
    expect(hasScale(O({ id: "m", kind: "monster" }))).toBe(false);
    expect(hasScale(O({ id: "p", kind: "playerStart" }))).toBe(false);
    expect(hasScale(trap("door"))).toBe(false);
  });

  it("a tripwire's per-cell placements share the scale", () => {
    const level = createProject().levels[0];
    level.objects.push({ id: "w", kind: "trap", trapType: "tripwire", x: 2, z: 5, to: { x: 5, z: 5 }, facing: 1, scale: 0.5, props: { sprite: "rope" } } as Level["objects"][number]);
    const ps = objectsToPlacements(level, "edit");
    for (const p of ps) expect(p.scale).toBe(0.5);
  });
});

describe("surfacePaintFor level defaults", () => {
  const atlasOf = (names: string[]) => ({ wallTile: "pw", floorTile: "pf", ceilTile: "pc", packed: { getByName: (n: string) => (names.includes(n) ? {} : undefined) } }) as unknown as AtlasBundle;
  const setup = () => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, [{ x: 2, z: 2 }], { ...defaultBrush(), mode: "dig", size: 1 }, p.tiles);
    return { p, l };
  };
  it("a level with no defaults paints exactly as before", () => {
    const { p, l } = setup();
    expect(surfacePaintFor(l, p.tiles, atlasOf(["a"])).size).toBe(0);
  });
  it("paints unpainted solid cells with the wall default and open cells with floor and ceiling", () => {
    const { p, l } = setup();
    l.defaultTextures = { wallTile: "w", floorTile: "f", ceilTile: "c" };
    const m = surfacePaintFor(l, p.tiles, atlasOf(["w", "f", "c"]));
    expect(m.get("0,0")).toEqual({ wall: ["w"] });
    expect(m.get("2,2")).toEqual({ floor: ["f"], ceil: ["c"], wall: ["w"], ceilSkirtBase: ["c"] });
  });
  it("a falling block with dropped furniture paints its cell as open floor (its piece is furniture, not rock)", () => {
    const { p, l } = setup();
    l.defaultTextures = { wallTile: "w", floorTile: "f", ceilTile: "c" };
    l.objects.push({ id: "blk", kind: "trap", trapType: "fallingBlock", x: 2, z: 2, props: { furniture: { ...DEFAULT_DROPPED_FURNITURE } } } as Level["objects"][number]);
    expect(surfacePaintFor(l, p.tiles, atlasOf(["w", "f", "c"])).get("2,2")).toEqual({ floor: ["f"], ceil: ["c"], wall: ["w"], ceilSkirtBase: ["c"] });
  });
  it("a painted cell keeps [default, ...stack]", () => {
    const { p, l } = setup();
    l.defaultTextures = { floorTile: "f" };
    applyBrush(l, [{ x: 2, z: 2 }], { ...defaultBrush(), size: 1, floorTile: { enabled: true, value: ["moss"] } }, p.tiles);
    expect(surfacePaintFor(l, p.tiles, atlasOf(["f", "moss"])).get("2,2")).toEqual({ floor: ["f", "moss"] });
  });
  it("skips a default missing from the atlas, or equal to the pack role with an empty stack", () => {
    const { p, l } = setup();
    l.defaultTextures = { wallTile: "gone", floorTile: "pf" };
    expect(surfacePaintFor(l, p.tiles, atlasOf(["pf"])).size).toBe(0);
  });
  it("keeps at most 4 layers, dropping the default first", () => {
    const { p, l } = setup();
    l.defaultTextures = { floorTile: "f" };
    applyBrush(l, [{ x: 2, z: 2 }], { ...defaultBrush(), size: 1, floorTile: { enabled: true, value: ["a", "b", "c", "d"] } }, p.tiles);
    expect(surfacePaintFor(l, p.tiles, atlasOf(["f", "a", "b", "c", "d"])).get("2,2")?.floor).toEqual(["a", "b", "c", "d"]);
  });
});

describe("surfacePaintFor skirts", () => {
  const atlasOf = (names: string[]) => ({ wallTile: "pw", floorTile: "pf", ceilTile: "pc", packed: { getByName: (n: string) => (names.includes(n) ? {} : undefined) } }) as unknown as AtlasBundle;
  const setup = () => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, [{ x: 2, z: 2 }], { ...defaultBrush(), mode: "dig", size: 1 }, p.tiles);
    return { p, l };
  };
  it("ceilSkirtBase equals the ceiling stack, default first, capped at 4", () => {
    const { p, l } = setup();
    l.defaultTextures = { ceilTile: "c" };
    applyBrush(l, [{ x: 2, z: 2 }], { ...defaultBrush(), size: 1, ceilTile: { enabled: true, value: ["a", "b"] } }, p.tiles);
    let c = surfacePaintFor(l, p.tiles, atlasOf(["c", "a", "b", "d", "e"])).get("2,2");
    expect(c?.ceil).toEqual(["c", "a", "b"]);
    expect(c?.ceilSkirtBase).toEqual(["c", "a", "b"]);
    applyBrush(l, [{ x: 2, z: 2 }], { ...defaultBrush(), size: 1, ceilTile: { enabled: true, value: ["a", "b", "d", "e"] } }, p.tiles);
    c = surfacePaintFor(l, p.tiles, atlasOf(["c", "a", "b", "d", "e"])).get("2,2");
    expect(c?.ceilSkirtBase).toEqual(["a", "b", "d", "e"]);
  });
  it("a default equal to the pack role or missing from the atlas adds no ceilSkirtBase or wall", () => {
    const { p, l } = setup();
    l.defaultTextures = { wallTile: "pw", ceilTile: "pc" };
    expect(surfacePaintFor(l, p.tiles, atlasOf(["pw", "pc"])).has("2,2")).toBe(false);
    l.defaultTextures = { wallTile: "gone", ceilTile: "gone" };
    expect(surfacePaintFor(l, p.tiles, atlasOf([])).has("2,2")).toBe(false);
  });
  it("solid cells carry only wall", () => {
    const { p, l } = setup();
    l.defaultTextures = { wallTile: "w", ceilTile: "c" };
    expect(surfacePaintFor(l, p.tiles, atlasOf(["w", "c"])).get("0,0")).toEqual({ wall: ["w"] });
  });
  it("illusion texture beats the default wall; first illusion wins; edit view keeps the default wall", () => {
    const { p, l } = setup();
    l.defaultTextures = { wallTile: "w" };
    l.objects.push(
      { id: "a", kind: "trap", trapType: "illusoryWall", x: 2, z: 2, props: { sprite: "moss" } },
      { id: "b", kind: "trap", trapType: "illusoryWall", x: 2, z: 2, props: { sprite: "brick" } },
    );
    const atlas = atlasOf(["w", "moss", "brick"]);
    expect(surfacePaintFor(l, p.tiles, atlas, { illusions: true }).get("2,2")?.wall).toEqual(["moss"]);
    expect(surfacePaintFor(l, p.tiles, atlas).get("2,2")?.wall).toEqual(["w"]);
  });
  it("samePaint compares floor, wall, ceil and ceilSkirtBase", () => {
    const a = { floor: ["f"], ceil: ["c"], ceilSkirtBase: ["c"] };
    expect(samePaint(a, { ...a })).toBe(true);
    expect(samePaint(a, { ...a, ceilSkirtBase: ["d"] })).toBe(false);
    expect(samePaint(a, { floor: ["f"], ceil: ["c"] })).toBe(false);
    expect(samePaint({}, {})).toBe(true);
  });
});

describe("firstPersonView background", () => {
  it("defaults fogColor to DEFAULT_BACKGROUND (#000000) and follows the argument", () => {
    expect(firstPersonView().fogColor).toBe(DEFAULT_BACKGROUND);
    expect(firstPersonView(undefined, undefined, PALETTE[1]).fogColor).toBe(PALETTE[1]);
  });
});

describe("firstPersonView camera offset", () => {
  it("default graphics give a zero offset", () => {
    expect(firstPersonView().firstPersonOffset).toEqual({ x: 0, y: 0, z: 0 });
  });
  it("converts cells to world units (tile size 3)", () => {
    const o = firstPersonView({ ...DEFAULT_GRAPHICS, cameraOffsetY: 0.3, cameraOffsetZ: 0.5 }).firstPersonOffset;
    expect(o.x).toBe(0);
    expect(o.y).toBeCloseTo(0.9);
    expect(o.z).toBeCloseTo(1.5);
  });
  it("clamps out-of-range values", () => {
    const o = firstPersonView({ ...DEFAULT_GRAPHICS, cameraOffsetX: 400, cameraOffsetY: 400, cameraOffsetZ: -400 }).firstPersonOffset;
    expect(o.x).toBeCloseTo(30);
    expect(o.z).toBeCloseTo(-30);
    expect(0.66 * 3 + o.y).toBeLessThanOrEqual(10 * 3);
  });
  it("turns NaN and non-number host values into 0", () => {
    const g = { ...DEFAULT_GRAPHICS, cameraOffsetX: NaN, cameraOffsetY: "x", cameraOffsetZ: Infinity } as unknown as GraphicsSettings;
    expect(firstPersonView(g).firstPersonOffset).toEqual({ x: 0, y: 0, z: 0 });
  });
  it("an old save without the fields gives zeros", () => {
    const old: GraphicsSettings = { fogNear: 1, fogFar: 7, cameraPitch: 12, wallLightOffset: 0.5 };
    expect(firstPersonView(old).firstPersonOffset).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe("sinkPitFloors", () => {
  it("lowers only the given open cells by PIT_SINK_STEPS, from their authored height", async () => {
    const p = createProject();
    const level = p.levels[0];
    carved(level); // (4,3) is raised 2 steps
    const g = await gameFor(level, 2, 2);
    const o = g.dungeon.outputs!;
    o.textures.floorHeightOffset!.needsUpdate = false;
    sinkPitFloors(o, level, [{ x: 3, z: 3 }, { x: 4, z: 3 }, { x: 0, z: 0 }, { x: 99, z: 0 }]);
    expect(g.dungeon.getCell(3, 3)!.floorHeightOffset).toBe(-2);
    expect(g.dungeon.getCell(4, 3)!.floorHeightOffset).toBe(0);
    expect(g.dungeon.getCell(5, 3)!.floorHeightOffset).toBe(0); // not a pit cell
    expect((o.textures.floorHeightOffset!.image.data as Uint8Array)[0]).toBe(128); // solid rock untouched
    expect(o.textures.floorHeightOffset!.version).toBeGreaterThan(0);
    // The saved heights don't change.
    expect(level.cells.floorH[3 * level.width + 3]).toBe(0);
    g.destroy();
  });
});

describe("fixed-facing furniture", () => {
  const deco = (props: Record<string, unknown>, facing = 0): PlacedObject => ({ id: "d", kind: "decoration", x: 2, z: 1, facing: facing as 0, props });

  it("pinnedYaw follows Facing for a fixed-facing billboard decoration", () => {
    for (const f of [0, 1, 2, 3]) expect(pinnedYaw(deco({ fixedFacing: true }, f))).toBe(facingToYaw(f as 0));
  });

  it("pinnedYaw is undefined with it off or absent, or for wall and floor display", () => {
    expect(pinnedYaw(deco({ fixedFacing: false }, 1))).toBeUndefined();
    expect(pinnedYaw(deco({}, 1))).toBeUndefined();
    expect(pinnedYaw(deco({ fixedFacing: true, display: "wall" }, 1))).toBeUndefined();
    expect(pinnedYaw(deco({ fixedFacing: true, display: "floor" }, 1))).toBeUndefined();
  });

  it("objectsToPlacements carries forcedYaw only for a fixed-facing decoration", () => {
    const lv = createProject().levels[0];
    lv.objects = [{ ...deco({ fixedFacing: true }, 2), id: "fx" }, { ...deco({}, 2), id: "plain", x: 3 }];
    const ps = objectsToPlacements(lv, "preview");
    expect(ps.find((p) => p.id === "fx")!.forcedYaw).toBe(facingToYaw(2));
    expect(ps.find((p) => p.id === "plain")!.forcedYaw).toBeUndefined();
  });
});

describe("syncBillboardAtlas", () => {
  it("gives billboards this level's atlas and leaves other materials alone (the new-sprite-shows-a-wall bug)", () => {
    const old = new THREE.Texture(), mine = new THREE.Texture();
    const mesh = (uniforms: Record<string, THREE.IUniform>) => new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ uniforms }));
    const billboard = mesh({ uAtlas: { value: old }, uUvX: { value: 0 } });
    const wall = mesh({ uAtlas: { value: old } });
    const plain = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
    const scene = new THREE.Group();
    const group = new THREE.Group();
    group.add(billboard);
    scene.add(group, wall, plain);
    syncBillboardAtlas(scene, mine);
    expect((billboard.material as THREE.ShaderMaterial).uniforms.uAtlas.value).toBe(mine);
    expect((wall.material as THREE.ShaderMaterial).uniforms.uAtlas.value).toBe(old);
  });
});

describe("syncDetachedOverlays", () => {
  it("takes the floor's paint off doors and decals, not off the level's own surfaces (the door-shows-the-floor bug)", () => {
    const floorPaint = new THREE.Texture(), blank = new THREE.Texture();
    const mesh = (uniforms: Record<string, THREE.IUniform>) => new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.ShaderMaterial({ uniforms }));
    const door = mesh({ uOverlayLookup: { value: floorPaint }, uDungeonSize: { value: new THREE.Vector2(1, 1) } });
    const floor = mesh({ uOverlayLookup: { value: floorPaint }, uDungeonSize: { value: new THREE.Vector2(64, 64) } });
    const plain = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
    const scene = new THREE.Group();
    scene.add(door, floor, plain);
    syncDetachedOverlays(scene, blank);
    expect((door.material as THREE.ShaderMaterial).uniforms.uOverlayLookup.value).toBe(blank);
    expect((floor.material as THREE.ShaderMaterial).uniforms.uOverlayLookup.value).toBe(floorPaint);
  });
});

describe("syncBillboardPicks", () => {
  /** A billboard as atomic-core builds it: a group turned to the sprite's yaw holding an invisible, one-sided pick plane. */
  function billboard(id: string, yaw: number) {
    const group = new THREE.Group();
    group.rotation.set(0, yaw, 0, "YXZ");
    const pick = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
    pick.visible = false;
    pick.userData.entity = { id };
    group.add(pick);
    group.updateMatrixWorld(true);
    return { group, pick };
  }
  /** A ray along x toward the origin from `fromX` (east of it when positive). */
  const hitsX = (scene: THREE.Object3D, fromX: number) =>
    new THREE.Raycaster(new THREE.Vector3(fromX, 0.1, 0.1), new THREE.Vector3(fromX > 0 ? -1 : 1, 0, 0)).intersectObjects(scene.children, true);

  it("a fixed-facing (pinned west) billboard is clickable from behind once synced (the out-of-reach bug)", () => {
    const scene = new THREE.Group();
    const { group, pick } = billboard("wall", facingToYaw(3));
    scene.add(group);
    // One side hits and the other is culled before the fix, whichever way west's yaw points the plane.
    const before = [hitsX(scene, 5).length, hitsX(scene, -5).length].sort();
    expect(before).toEqual([0, 1]);
    syncBillboardPicks(scene);
    expect(hitsX(scene, 5)[0]?.object.userData.entity.id).toBe("wall");
    expect(hitsX(scene, -5)[0]?.object.userData.entity.id).toBe("wall");
    expect((pick.material as THREE.Material).side).toBe(THREE.DoubleSide);
  });

  it("leaves visible meshes (the sprite layers) and meshes with no entity alone", () => {
    const scene = new THREE.Group();
    const layer = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
    layer.userData.entity = { id: "x" };
    const plain = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial());
    plain.visible = false;
    scene.add(layer, plain);
    syncBillboardPicks(scene);
    expect((layer.material as THREE.Material).side).toBe(THREE.FrontSide);
    expect((plain.material as THREE.Material).side).toBe(THREE.FrontSide);
  });

  it("makes the party sprite click-through, from either side", () => {
    const scene = new THREE.Group();
    scene.add(billboard(PARTY_SPRITE_ID, facingToYaw(3)).group);
    syncBillboardPicks(scene);
    expect(hitsX(scene, 5)).toHaveLength(0);
    expect(hitsX(scene, -5)).toHaveLength(0);
  });

  it("noPick makes a dying monster click-through; it is pickable again once it no longer matches", () => {
    const scene = new THREE.Group();
    scene.add(billboard("m1", facingToYaw(3)).group);
    const dying = new Set(["m1"]);
    syncBillboardPicks(scene, (id) => dying.has(id));
    expect(hitsX(scene, 5)).toHaveLength(0);
    expect(hitsX(scene, -5)).toHaveLength(0);
    dying.clear();
    syncBillboardPicks(scene, (id) => dying.has(id));
    expect(hitsX(scene, 5)[0]?.object.userData.entity.id).toBe("m1");
  });
});

describe("death driver with stay (destroyed furniture)", () => {
  it("at the end the entry comes off, nothing is removed and onDone runs once", () => {
    let real = 1000;
    const clock = createFreezableClock(() => real);
    const p: ObjectPlacement = { id: "barrel", x: 1, z: 1, type: "decoration", spriteMap: { frameSize: { w: 24, h: 32 }, layers: [{ tile: "barrel" }] } };
    const removed: string[] = [];
    const driver = createDeathDriver({ now: () => clock.now(), placementsOf: (id) => (id === "barrel" ? [p] : []), remove: (id) => { removed.push(id); } });
    setPlacementFx(p, [defaultEffect("outline", "fx1")], "barrel");
    const done = vi.fn();
    expect(driver.play("barrel", normaliseDeathEffect({ type: "shatter", durationMs: 300 })!, done, true)).toBe(true);
    expect((p as FxPlacement).effects!.map((e) => e.type)).toEqual(["outline", "deathShatter"]);
    real += 150;
    driver.step(clock.now());
    expect(done).not.toHaveBeenCalled();
    real += 200;
    driver.step(clock.now());
    expect(done).toHaveBeenCalledTimes(1);
    expect(removed).toEqual([]);
    expect(driver.has("barrel")).toBe(false);
    expect((p as FxPlacement).effects!.map((e) => e.type)).toEqual(["outline"]);
    real += 500;
    driver.step(clock.now());
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe("death driver with a kept id (the party sprite)", () => {
  function setup() {
    let real = 1000;
    const clock = createFreezableClock(() => real);
    const p: ObjectPlacement = { id: PARTY_SPRITE_ID, x: 1, z: 1, type: "party", spriteMap: { frameSize: { w: 24, h: 32 }, layers: [{ tile: "hero" }] } };
    const removed: string[] = [];
    const driver = createDeathDriver({
      now: () => clock.now(),
      placementsOf: (id) => (id === PARTY_SPRITE_ID ? [p] : []),
      remove: (id) => { removed.push(id); },
      keep: (id) => id === PARTY_SPRITE_ID,
    });
    return { p: p as FxPlacement, driver, removed, advance: (ms: number) => { real += ms; }, now: () => clock.now() };
  }

  it("on the dead tile keeps the death entry last, ends with remove and one onDone, but keeps the entry until cancel", () => {
    const { p, driver, removed, advance, now } = setup();
    setPlacementFx(p, [defaultEffect("outline", "fx1")], PARTY_SPRITE_ID);
    const done = vi.fn();
    expect(driver.play(PARTY_SPRITE_ID, normaliseDeathEffect({ type: "dissolve", durationMs: 500 })!, done)).toBe(true);
    driver.decorate(p, PARTY_SPRITE_ID);
    expect(p.effects!.map((e) => e.type)).toEqual(["outline", "dissolve"]);
    advance(600);
    driver.step(now());
    expect(removed).toEqual([PARTY_SPRITE_ID]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(driver.has(PARTY_SPRITE_ID)).toBe(true);
    advance(600);
    driver.step(now());
    expect(done).toHaveBeenCalledTimes(1);
    expect(removed).toHaveLength(1);
    driver.cancel(PARTY_SPRITE_ID); // a revive takes the effect off again
    expect(driver.has(PARTY_SPRITE_ID)).toBe(false);
    expect(p.effects!.map((e) => e.type)).toEqual(["outline"]);
  });

  it("no placement: play returns false and calls onDone at once; monsters are still removed and dropped", () => {
    const { driver } = setup();
    const done = vi.fn();
    expect(driver.play("nobody", defaultDeathEffect("sink"), done)).toBe(false);
    expect(done).toHaveBeenCalledTimes(1);
  });
});

describe("death driver (playDeath)", () => {
  const spriteW = 24;
  function setup(opts: { withStack?: boolean } = {}) {
    let real = 1000;
    const clock = createFreezableClock(() => real);
    const p: ObjectPlacement = { id: "m", x: 1, z: 1, type: "monster", spriteMap: { frameSize: { w: spriteW, h: 32 }, layers: [{ tile: "SB_MONSTER" }] } };
    if (opts.withStack) setPlacementFx(p, [defaultEffect("outline", "fx1")], "m");
    const objects: ObjectPlacement[] = [p];
    const removed: string[] = [];
    const driver = createDeathDriver({
      now: () => clock.now(),
      placementsOf: (id) => objects.filter((k) => k.id === id),
      remove: (id) => { removed.push(id); objects.splice(objects.findIndex((k) => k.id === id), 1); },
    });
    return { p: p as FxPlacement, driver, removed, clock, advance: (ms: number) => { real += ms; }, now: () => clock.now() };
  }

  it("appends the death entry after the authored stack", () => {
    const { p, driver } = setup({ withStack: true });
    const done = vi.fn();
    expect(driver.play("m", normaliseDeathEffect({ type: "slice", durationMs: 1000 })!, done)).toBe(true);
    expect(p.effects!.map((e) => e.type)).toEqual(["outline", "deathSlice"]);
    expect(p.effects![1]!.params).toMatchObject({ t: 0, spriteW });
    expect(driver.has("m")).toBe(true);
  });

  it("a stack rewritten mid-death (setObjectEffects) keeps the death entry last", () => {
    const { p, driver } = setup({ withStack: true });
    driver.play("m", defaultDeathEffect("burn"), () => {});
    setPlacementFx(p, [defaultEffect("glow", "fx1"), defaultEffect("flicker", "fx2")], "m");
    driver.decorate(p, "m");
    expect(p.effects!.map((e) => e.type)).toEqual(["glow", "flicker", "deathBurn"]);
    setPlacementFx(p, [], "m");
    driver.decorate(p, "m");
    expect(p.effects!.map((e) => e.type)).toEqual(["deathBurn"]);
    driver.decorate(p, "m");
    expect(p.effects).toHaveLength(1); // never twice
  });

  it("drives t from the clock, keeps the placement (and its blocked cell) until the end, then removes it and calls onDone once", () => {
    const { p, driver, removed, advance, now } = setup();
    const done = vi.fn();
    driver.play("m", normaliseDeathEffect({ type: "squash", durationMs: 1000 })!, done);
    advance(250);
    driver.step(now());
    expect(p.effects![0]!.params!.t).toBeCloseTo(0.25);
    advance(500);
    driver.step(now());
    expect(p.effects![0]!.params!.t).toBeCloseTo(0.75);
    expect(removed).toEqual([]); // still drawn: removeObject (which frees the cell) hasn't run
    expect(done).not.toHaveBeenCalled();
    advance(400);
    driver.step(now());
    expect(p.effects![0]!.params!.t).toBe(1);
    expect(removed).toEqual(["m"]);
    expect(done).toHaveBeenCalledTimes(1);
    expect(driver.has("m")).toBe(false);
    driver.step(now());
    expect(done).toHaveBeenCalledTimes(1);
  });

  it("a dissolve death drives the dissolve amount", () => {
    const { p, driver, advance, now } = setup();
    driver.play("m", normaliseDeathEffect({ type: "dissolve", durationMs: 1000, params: { edgeWidth: 0.2 } })!, () => {});
    advance(500);
    driver.step(now());
    expect(p.effects![0]!.type).toBe("dissolve");
    expect(p.effects![0]!.params!.amount).toBeCloseTo(0.6);
  });

  it("a frozen clock holds t", () => {
    const { p, driver, clock, advance, now } = setup();
    driver.play("m", normaliseDeathEffect({ type: "sink", durationMs: 1000 })!, () => {});
    advance(200);
    clock.freeze(true);
    advance(5000);
    driver.step(now());
    expect(p.effects![0]!.params!.t).toBeCloseTo(0.2);
    clock.freeze(false);
    advance(100);
    driver.step(now());
    expect(p.effects![0]!.params!.t).toBeCloseTo(0.3);
  });

  it("cancel drops the death and its entry without removing or calling onDone", () => {
    const { p, driver, removed, advance, now } = setup({ withStack: true });
    const done = vi.fn();
    driver.play("m", defaultDeathEffect("flash"), done);
    driver.cancel("m");
    expect(p.effects!.map((e) => e.type)).toEqual(["outline"]);
    advance(10000);
    driver.step(now());
    expect(removed).toEqual([]);
    expect(done).not.toHaveBeenCalled();
    expect(driver.has("m")).toBe(false);
  });

  it("no placement: onDone at once; a second play for a dying id is ignored; clear forgets all", () => {
    const { driver } = setup();
    const gone = vi.fn();
    expect(driver.play("ghost", defaultDeathEffect("sink"), gone)).toBe(false);
    expect(gone).toHaveBeenCalledTimes(1);
    const a = vi.fn(), b = vi.fn();
    driver.play("m", defaultDeathEffect("sink"), a);
    driver.play("m", defaultDeathEffect("flash"), b);
    expect(driver.size).toBe(1);
    driver.clear();
    expect(driver.size).toBe(0);
    expect(a).not.toHaveBeenCalled();
    expect(b).not.toHaveBeenCalled();
  });
});

describe("party sprite helpers", () => {
  it("partyPose: the camera's tweened centre as the nearest cell plus offsets from its centre", () => {
    expect(partyPose({ x: 4.5, z: 7.5 }, 3)).toEqual({ x: 1, z: 2, offsetX: 0, offsetZ: 0 });
    const mid = partyPose({ x: 4.5 + 1.2, z: 7.5 - 0.6 }, 3); // 0.4 cell east and 0.2 north of cell 1,2's centre
    expect(mid.x).toBe(1);
    expect(mid.z).toBe(2);
    expect(mid.offsetX).toBeCloseTo(0.4);
    expect(mid.offsetZ).toBeCloseTo(-0.2);
    const past = partyPose({ x: 4.5 + 2.4, z: 7.5 }, 3); // 0.8 cell east: nearer cell 2
    expect(past.x).toBe(2);
    expect(past.offsetX).toBeCloseTo(-0.2);
  });

  it("partyFlashBlank: blank, shown, blank in thirds of 240 ms, then over", () => {
    expect([0, 79, 80, 159, 160, 239].map(partyFlashBlank)).toEqual([true, true, false, false, true, true]);
    expect(partyFlashBlank(240)).toBeNull();
    expect(partyFlashBlank(-1)).toBeNull();
    expect(partyFlashBlank(NaN)).toBeNull();
  });

  it("usablePartySprite drops names the atlas lacks", () => {
    const has = (n: string) => n === "hero" || n === "hero_dead";
    expect(usablePartySprite({ normal: "hero", hurt: "nope", dead: "hero_dead", hurtThreshold: 0.4 }, has)).toEqual({ normal: "hero", dead: "hero_dead", hurtThreshold: 0.4 });
    expect(usablePartySprite({ normal: "nope", hurt: "hero", hurtThreshold: 0.5 }, has)).toBeNull();
    expect(usablePartySprite(null, has)).toBeNull();
    expect(usablePartySprite(undefined, has)).toBeNull();
  });
});

describe("syncDoorPicks", () => {
  function pane(id: string) {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ visible: false }));
    m.userData.entity = { id, x: 0, z: 0 };
    m.position.set(0, 0, 0);
    m.updateMatrixWorld(true);
    return m;
  }
  const ray = (fromZ: number) => {
    const r = new THREE.Raycaster(new THREE.Vector3(0.2, 0.1, fromZ), new THREE.Vector3(0, 0, fromZ > 0 ? -1 : 1));
    return r;
  };
  const hits = (scene: THREE.Object3D, fromZ: number) => ray(fromZ).intersectObjects(scene.children, true);

  it("makes the plane pickable from both sides, and click-through while open", () => {
    const scene = new THREE.Group();
    const m = pane("d");
    scene.add(m);
    expect(hits(scene, 5)).toHaveLength(1); // plane faces +z: the front hits
    expect(hits(scene, -5)).toHaveLength(0); // the back is culled (the bug)
    syncDoorPicks(scene, [{ id: "d", open: false }]);
    expect(hits(scene, 5)[0].object.userData.entity.id).toBe("d");
    expect(hits(scene, -5)[0].object.userData.entity.id).toBe("d");
    syncDoorPicks(scene, [{ id: "d", open: true }]);
    expect(hits(scene, 5)).toHaveLength(0);
    expect(hits(scene, -5)).toHaveLength(0);
    syncDoorPicks(scene, [{ id: "d", open: false }]);
    expect(hits(scene, -5)).toHaveLength(1);
  });

  it("leaves meshes that are not doors alone", () => {
    const scene = new THREE.Group();
    const b = pane("billboard");
    scene.add(b);
    syncDoorPicks(scene, [{ id: "d", open: true }]);
    expect((b.material as THREE.Material).side).toBe(THREE.FrontSide);
    expect(hits(scene, 5)).toHaveLength(1);
    expect(hits(scene, -5)).toHaveLength(0);
  });
});

describe("logic gates in 3D", () => {
  it("are never placed in play, even with Show hidden on; the editor shows a floor marker", () => {
    const lv = createProject().levels[0];
    lv.objects = [
      { id: "g", kind: "trap", trapType: "gateAnd", x: 1, z: 1, props: { display: "billboard" } },
      { id: "n", kind: "trap", trapType: "gateNot", x: 2, z: 1, props: {} },
    ];
    for (const showHidden of [false, true]) {
      expect(objectsToPlacements(lv, "preview", showHidden)).toEqual([]);
      const d = decalFaces(lv, "preview", showHidden);
      expect([d.floor.size, d.wall.size, d.ceil.size]).toEqual([0, 0, 0]);
    }
    expect(objectsToPlacements(lv, "edit", true)).toEqual([]);
    expect(decalFaces(lv, "edit").floor.get("1,1")?.[0].tile).toBe("SB_TRAP_gateAnd");
  });
});

describe("sprite effect stacks", () => {
  const fx = [{ id: "fx1", type: "outline", enabled: true, params: { width: 2, colour: "#ff0000" } }];
  const at = (objects: Level["objects"]) => ({ ...createProject().levels[0], objects });
  const urn = (props: Record<string, unknown>) => ({ id: "urn1", kind: "decoration", x: 4, z: 4, props: { type: "urn", ...props } }) as PlacedObject;

  it("objectsToPlacements sets effects for a stacked object and omits the key otherwise", () => {
    const [p] = objectsToPlacements(at([urn({ effects: fx })]), "preview");
    expect(p.effects).toEqual([{ type: "outline", enabled: true, params: { width: 2, colour: [1, 0, 0] } }]);
    expect((p.meta as { fx?: unknown }).fx).toEqual(fx);
    expect((p.meta as { kind?: unknown }).kind).toBe("decoration");
    const [q] = objectsToPlacements(at([urn({})]), "preview");
    expect(q).not.toHaveProperty("effects");
    expect(q.meta).not.toHaveProperty("fx");
    const [r] = objectsToPlacements(at([urn({ effects: [] })]), "edit");
    expect(r).not.toHaveProperty("effects");
  });

  it("tripwire copies inherit the stack", () => {
    const w = { id: "w", kind: "trap", trapType: "tripwire", x: 2, z: 5, to: { x: 4, z: 5 }, facing: 1, props: { sprite: "wire", hidden: false, effects: fx } } as PlacedObject;
    const ps = objectsToPlacements(at([w]), "preview");
    expect(ps).toHaveLength(3);
    for (const p of ps) expect(p.effects?.[0]?.type).toBe("outline");
  });

  it("the stack survives a tile swap (retilePlacement)", () => {
    const [p] = objectsToPlacements(at([urn({ effects: fx })]), "preview");
    const before = p.effects;
    retilePlacement(p, "other", { w: 32, h: 32 }, 0.1);
    expect(p.spriteMap?.layers[0].tile).toBe("other");
    expect(p.offsetY).toBe(0.1);
    expect(p.effects).toBe(before);
  });

  it("the upright signature changes when the stack changes", () => {
    const [a] = objectsToPlacements(at([urn({ effects: fx })]), "edit");
    const [b] = objectsToPlacements(at([urn({ effects: [{ ...fx[0], params: { width: 3, colour: "#ff0000" } }] })]), "edit");
    const [c] = objectsToPlacements(at([urn({})]), "edit");
    expect(uprightSignature(a as PinnedPlacement)).not.toBe(uprightSignature(b as PinnedPlacement));
    expect(uprightSignature(a as PinnedPlacement)).not.toBe(uprightSignature(c as PinnedPlacement));
    expect(uprightSignature(a as PinnedPlacement)).toBe(uprightSignature(objectsToPlacements(at([urn({ effects: fx })]), "edit")[0] as PinnedPlacement));
  });

  it("a placed item keeps its stack on its cell and loses it off the cell", () => {
    const item = { id: "it1", kind: "item", x: 3, z: 2, props: { effects: fx } } as PlacedObject;
    expect(placedItemEffects([item], "placed_it1", 3.5, 2.5)).toEqual(fx);
    expect(placedItemEffects([item], "placed_it1", 4.5, 2.5)).toEqual([]);
    expect(placedItemEffects([item], "drop_7", 3.5, 2.5)).toEqual([]);
  });

  it("the party sprite keeps the player start's effects", () => {
    const cfg = usableParty({ normal: "a", hurtThreshold: 0.5, effects: fx as never }, () => true);
    expect(cfg?.effects).toEqual(fx);
  });

  it("onPlace billboards carry the stack into the game's placements", async () => {
    const level = at([urn({ effects: fx, blocksMove: false })]);
    const placements = objectsToPlacements(level, "preview");
    const game = createGame({} as HTMLElement, {
      dungeon: {
        width: level.width, height: level.height, seed: 1,
        onPlace: ({ place }) => {
          for (const { x, z, type, spriteMap, id, effects } of placements) place.billboard(x, z, type, spriteMap!, { id, ...(effects ? { effects } : {}) } as never);
        },
      },
    });
    await game.generate();
    expect((game.dungeon.objects[0] as { effects?: unknown }).effects).toEqual(placements[0].effects);
    game.destroy();
  });
});

describe("sprite tint", () => {
  const at = (objects: Level["objects"]) => ({ ...createProject().levels[0], objects });
  const urn = (props: Record<string, unknown>) => ({ id: "urn1", kind: "decoration", x: 4, z: 4, props: { type: "urn", ...props } }) as PlacedObject;

  it("objectsToPlacements sets tint and tintStrength for a tinted object and omits them otherwise", () => {
    const [p] = objectsToPlacements(at([urn({ tint: "#FF0000", tintStrength: 0.5 })]), "preview");
    expect(p.tint).toBe("#ff0000");
    expect(p.tintStrength).toBe(0.5);
    for (const props of [{}, { tint: "" }, { tint: "#ffffff" }, { tint: "#ff0000", tintStrength: 0 }, { tint: "red" }]) {
      const [q] = objectsToPlacements(at([urn(props)]), "preview");
      expect(q).not.toHaveProperty("tint");
      expect(q).not.toHaveProperty("tintStrength");
    }
  });

  it("tripwire copies inherit it", () => {
    const w = { id: "w", kind: "trap", trapType: "tripwire", x: 2, z: 5, to: { x: 4, z: 5 }, facing: 1, props: { sprite: "wire", hidden: false, tint: "#00ff00" } } as PlacedObject;
    const ps = objectsToPlacements(at([w]), "preview");
    expect(ps).toHaveLength(3);
    for (const p of ps) expect([p.tint, p.tintStrength]).toEqual(["#00ff00", 1]);
  });

  it("the upright signature changes with the tint", () => {
    const sig = (props: Record<string, unknown>) => uprightSignature(objectsToPlacements(at([urn(props)]), "edit")[0] as PinnedPlacement);
    expect(sig({ tint: "#ff0000" })).not.toBe(sig({}));
    expect(sig({ tint: "#ff0000" })).not.toBe(sig({ tint: "#00ff00" }));
    expect(sig({ tint: "#ff0000" })).not.toBe(sig({ tint: "#ff0000", tintStrength: 0.5 }));
    expect(sig({ tint: "#ff0000" })).toBe(sig({ tint: "#ff0000" }));
  });

  it("survives a tile swap (hit flash, hurt, dead, damage stages go through retilePlacement)", () => {
    const [p] = objectsToPlacements(at([urn({ tint: "#ff0000", tintStrength: 0.7 })]), "preview");
    retilePlacement(p, "other", { w: 32, h: 32 }, 0.1);
    expect(p.spriteMap?.layers[0].tile).toBe("other");
    expect([p.tint, p.tintStrength]).toEqual(["#ff0000", 0.7]);
  });

  it("setPlacementTint puts it on and takes it off", () => {
    const [p] = objectsToPlacements(at([urn({})]), "preview");
    setPlacementTint(p, { tint: "#0000ff", strength: 0.3 });
    expect([p.tint, p.tintStrength]).toEqual(["#0000ff", 0.3]);
    setPlacementTint(p, null);
    expect(p).not.toHaveProperty("tint");
    expect(p).not.toHaveProperty("tintStrength");
  });

  describe("itemLook resolver", () => {
    const fx = (type: string) => ({ id: "fx1", type, enabled: true, params: {} });
    const inst = { uid: "placed_it1", tint: "#00ff00", tintStrength: 0.5, effects: [fx("glow")] } as never;
    const obj = (props: Record<string, unknown>) => ({ id: "it1", kind: "item", x: 3, z: 2, props }) as PlacedObject;

    it("falls back to the instance look when the object has none", () => {
      const r = itemLook([obj({})], inst, "placed_it1", 3.5, 2.5);
      expect(r.tint).toEqual({ tint: "#00ff00", strength: 0.5 });
      expect(r.effects.map((e: { type: string }) => e.type)).toEqual(["glow"]);
    });

    it("the object's tint replaces the item's whole; its non-empty stack replaces the item's stack; an empty one falls back", () => {
      const r = itemLook([obj({ tint: "#0000ff", effects: [fx("flicker")] })], inst, "placed_it1", 3.5, 2.5);
      expect(r.tint).toEqual({ tint: "#0000ff", strength: 1 });
      expect(r.effects.map((e: { type: string }) => e.type)).toEqual(["flicker"]);
      expect(itemLook([obj({ effects: [] })], inst, "placed_it1", 3.5, 2.5).effects.map((e: { type: string }) => e.type)).toEqual(["glow"]);
    });

    it("off its placed cell, or once dropped, the instance look shows; a bare item has none", () => {
      const r = itemLook([obj({ tint: "#0000ff", effects: [fx("flicker")] })], inst, "placed_it1", 4.5, 2.5);
      expect(r.tint).toEqual({ tint: "#00ff00", strength: 0.5 });
      expect(r.effects.map((e: { type: string }) => e.type)).toEqual(["glow"]);
      expect(itemLook([], undefined, "drop_1", 1.5, 1.5)).toEqual({ tint: null, effects: [] });
    });
  });

  it("a placed item keeps its tint on its cell and loses it off the cell", () => {
    const item = { id: "it1", kind: "item", x: 3, z: 2, props: { tint: "#ff0000" } } as PlacedObject;
    expect(placedItemTint([item], "placed_it1", 3.5, 2.5)).toEqual({ tint: "#ff0000", strength: 1 });
    expect(placedItemTint([item], "placed_it1", 4.5, 2.5)).toBeNull();
    expect(placedItemTint([item], "drop_7", 3.5, 2.5)).toBeNull();
  });

  it("the party sprite keeps the player start's tint", () => {
    const cfg = usableParty({ normal: "a", hurtThreshold: 0.5, tint: "#ff0000", tintStrength: 0.5 }, () => true);
    expect([cfg?.tint, cfg?.tintStrength]).toEqual(["#ff0000", 0.5]);
    expect(usableParty({ normal: "a", hurtThreshold: 0.5, tint: "nope" }, () => true)).not.toHaveProperty("tint");
  });
});

describe("pressure plate state tints", () => {
  const at = (objects: Level["objects"]) => ({ ...createProject().levels[0], objects });
  const plate = (props: Record<string, unknown>) => ({ id: "pp", kind: "trap", trapType: "pressurePlate", x: 3, z: 3, props: { sprite: "plate", hidden: false, display: "billboard", ...props } }) as PlacedObject;
  const UP = { tint: "#0000ff", strength: 1 };
  const DOWN = { tint: "#ff0000", strength: 0.5 };
  const both = { tintUp: "#0000ff", tintDown: "#ff0000", tintDownStrength: 0.5 };

  it("a billboard plate builds on its up tint, else the authored tint, else none", () => {
    const [p] = objectsToPlacements(at([plate(both)]), "preview");
    expect([p.tint, p.tintStrength]).toEqual(["#0000ff", 1]);
    const [q] = objectsToPlacements(at([plate({ tint: "#00ff00" })]), "preview");
    expect(q.tint).toBe("#00ff00");
    expect(objectsToPlacements(at([plate({})]), "preview")[0]).not.toHaveProperty("tint");
  });

  it("baseTint: no state = the up look; a state entry wins; a null entry shows the authored tint", () => {
    const o = plate({ ...both, tint: "#00ff00" });
    expect(baseTint(o, new Map())).toEqual(UP);
    expect(baseTint(o, new Map([["pp", DOWN]]))).toEqual(DOWN);
    expect(baseTint(o, new Map([["pp", null]]))).toEqual({ tint: "#00ff00", strength: 1 });
    expect(baseTint({ ...o, kind: "decoration" } as PlacedObject, new Map([["pp", DOWN]]))).toEqual({ tint: "#00ff00", strength: 1 }); // not a plate
  });

  it("a floor-decal plate: state tint over authored, runtime tint over state, and it starts on the up tint", () => {
    const lv = at([plate({ ...both, display: "floor", tint: "#00ff00" })]);
    const face = (tints = new Map(), states = new Map()) => decalFaces(lv, "preview", false, new Map(), tints, states).floor.get("3,3")![0];
    expect([face().tint, face().tintStrength]).toEqual(["#0000ff", 1]);
    expect([face(new Map(), new Map([["pp", DOWN]])).tint, face(new Map(), new Map([["pp", DOWN]])).tintStrength]).toEqual(["#ff0000", 0.5]);
    expect(face(new Map([["pp", { tint: "#00ff00", strength: 0.3 }]]), new Map([["pp", DOWN]]))).toMatchObject({ tint: "#00ff00", tintStrength: 0.3 });
    expect(face(new Map(), new Map([["pp", null]]))).toMatchObject({ tint: "#00ff00" });
  });
});

describe("floating text driver (showFloatingText)", () => {
  const frame = { w: 64, h: 64 };
  function setup(opts: { top?: number | null; noGlyphs?: boolean; ceiling?: number } = {}) {
    let real = 1000;
    const clock = createFreezableClock(() => real);
    const mk = (id: string, x: number, z: number): ObjectPlacement => ({ id, x, z, offsetX: 0.1, offsetZ: -0.2, type: "monster", spriteMap: { frameSize: { w: 24, h: 32 }, layers: [{ tile: "SB_MONSTER" }] } });
    const objects: ObjectPlacement[] = [mk("m", 3, 4), mk("item:u1", 5, 5)];
    let party: ObjectPlacement | undefined;
    const gone = new Set<string>();
    let top: number | null = opts.top === undefined ? 0.8 : opts.top;
    const added: ObjectPlacement[][] = [];
    const removedBatches: ObjectPlacement[][] = [];
    const driver = createFloatingTextDriver({
      now: () => clock.now(),
      anchorOf: (id) => (id === PARTY_SPRITE_ID ? party : gone.has(id) ? undefined : objects.find((k) => k.id === id)),
      topOf: () => top,
      glyph: (n) => (opts.noGlyphs ? null : n.startsWith("ascii/") ? { frameSize: frame, baseOffsetY: -0.5 } : null),
      right: () => ({ x: 1, z: 0 }),
      ceiling: opts.ceiling ?? 10,
      add: (ps) => { added.push(ps); objects.push(...ps); },
      remove: (ps) => { removedBatches.push(ps); for (const q of ps) objects.splice(objects.indexOf(q), 1); },
    });
    return {
      driver, objects, added, removedBatches, clock,
      advance: (ms: number) => { real += ms; },
      step: () => driver.step(clock.now()),
      setParty: (p: ObjectPlacement | undefined) => { party = p; },
      removeAnchor: (id: string) => gone.add(id),
      setTop: (t: number | null) => { top = t; },
      drawn: () => objects.filter((o) => driver.isNumber(String(o.id))) as FxPlacement[],
    };
  }

  it("makes one placement per glyph with a runtime-only id, a tint and the fade effect, on the anchor's cell", () => {
    const { driver, step, drawn, added } = setup();
    expect(driver.show("m", "12", "#ff5555")).toBe(true);
    step();
    const ps = drawn();
    expect(ps).toHaveLength(2);
    expect(added).toHaveLength(1);
    for (const p of ps) {
      expect(String(p.id).startsWith(FLOATING_ID_PREFIX)).toBe(true);
      expect(p.type).toBe("floatingText");
      expect([p.x, p.z]).toEqual([3, 4]);
      expect(p.tint).toBe("#ff5555");
      expect(p.effects!.map((e) => e.type)).toEqual(["numberFade"]);
      expect(p.spriteMap!.layers[0]!.tile).toMatch(/^ascii\/\d{3}$/);
    }
    expect(ps.map((p) => p.spriteMap!.layers[0]!.tile)).toEqual(["ascii/049", "ascii/050"]);
    // Never an object id or a level object: ids can't collide with ones that start "item:" or a monster id.
    expect(ps.every((p) => p.id !== "m" && !String(p.id).startsWith("item:"))).toBe(true);
  });

  it("starts fully opaque, spaces the glyphs along screen right (centred), and rises from the anchor's top", () => {
    const { driver, step, drawn, advance } = setup({ top: 0.8 });
    driver.show("m", "123", "#aaaaaa");
    step();
    const [a, b, c] = drawn();
    expect(a!.effects![0]!.params!.alpha).toBe(1);
    const adv = (64 / 64) * FLOAT_GLYPH_SCALE;
    expect(b!.offsetX! - a!.offsetX!).toBeCloseTo(adv);
    expect(c!.offsetX! - b!.offsetX!).toBeCloseTo(adv);
    expect((a!.offsetX! + c!.offsetX!) / 2).toBeCloseTo(0.1); // centred on the anchor's offsetX
    // Nudged towards the camera (screen right is +x here, so the camera is +z of the sprite).
    expect(a!.offsetZ).toBeCloseTo(-0.2 + FLOAT_NUDGE_CELLS);
    expect(a!.offsetY).toBeCloseTo(-0.5 + 0.8 + FLOAT_GAP_CELLS);
    advance(FLOAT_MS / 2);
    step();
    expect(drawn()[0]!.offsetY!).toBeGreaterThan(-0.5 + 0.8 + FLOAT_GAP_CELLS);
    expect(drawn()[0]!.effects![0]!.params!.alpha as number).toBeLessThan(1);
    expect(drawn()[0]!.effects![0]!.params!.alpha as number).toBeGreaterThan(0);
  });

  it("is click-through (its ids are recognised) and removed at the end, in one batch", () => {
    const { driver, step, drawn, advance, removedBatches } = setup();
    driver.show("m", "7", "#ffffff");
    step();
    expect(drawn()).toHaveLength(1);
    expect(driver.isNumber(String(drawn()[0]!.id))).toBe(true);
    expect(driver.isNumber("m")).toBe(false);
    expect(driver.isNumber("item:u1")).toBe(false);
    advance(FLOAT_MS - 1);
    step();
    expect(drawn()).toHaveLength(1);
    advance(1);
    step();
    expect(drawn()).toHaveLength(0);
    expect(removedBatches).toHaveLength(1);
    expect(driver.size).toBe(0);
    expect(drawn.length).toBe(0);
  });

  it("a white colour leaves the glyph untinted", () => {
    const { driver, step, drawn } = setup();
    driver.show("m", "1", "#ffffff");
    step();
    expect(drawn()[0]).not.toHaveProperty("tint");
  });

  it("shows on a floor item (item:<uid>) and on the party only when the party placement exists", () => {
    const { driver, step, drawn, setParty } = setup();
    expect(driver.show("item:u1", "3", "#ffffff")).toBe(true);
    expect(driver.show("party:sprite", "3", "#ffffff")).toBe(false);
    step();
    expect(drawn()).toHaveLength(1);
    expect([drawn()[0]!.x, drawn()[0]!.z]).toEqual([5, 5]);
    setParty({ id: "party:sprite", x: 1, z: 2, type: "party", spriteMap: { frameSize: frame, layers: [{ tile: "hero" }] } });
    expect(driver.show("party:sprite", "5", "#ff5555")).toBe(true);
    step();
    expect(drawn().filter((p) => p.x === 1 && p.z === 2)).toHaveLength(1);
  });

  it("returns false and draws nothing for an unknown or removed anchor, text with nothing drawable, or glyphs the atlas lacks", () => {
    const { driver, step, drawn, removeAnchor } = setup();
    expect(driver.show("nope", "5", "#ffffff")).toBe(false);
    removeAnchor("m");
    expect(driver.show("m", "5", "#ffffff")).toBe(false);
    expect(driver.show("item:u1", "\u{1F600}", "#ffffff")).toBe(false);
    expect(driver.show("item:u1", "", "#ffffff")).toBe(false);
    step();
    expect(drawn()).toHaveLength(0);
    const none = setup({ noGlyphs: true });
    expect(none.driver.show("m", "5", "#ffffff")).toBe(false);
  });

  it("follows a moving anchor while it exists", () => {
    const { driver, step, drawn, objects } = setup();
    driver.show("m", "5", "#ffffff");
    step();
    const m = objects.find((o) => o.id === "m")!;
    m.x = 4; m.z = 4; m.offsetX = 0.3;
    step();
    expect([drawn()[0]!.x, drawn()[0]!.z]).toEqual([4, 4]);
    expect(drawn()[0]!.offsetX).toBeCloseTo(0.3);
  });

  it("keeps its last position after the anchor is removed (a dying monster) and finishes there", () => {
    const { driver, step, drawn, advance, removeAnchor, objects } = setup();
    driver.show("m", "9", "#ff5555");
    step();
    advance(300);
    step();
    const before = drawn()[0]!.offsetY!;
    removeAnchor("m");
    objects.splice(objects.findIndex((o) => o.id === "m"), 1); // the placement is gone for real
    advance(200);
    step();
    const p = drawn()[0]!;
    expect([p.x, p.z]).toEqual([3, 4]);
    expect(p.offsetX).toBeCloseTo(0.1);
    expect(p.offsetY!).toBeGreaterThan(before); // still rising
    advance(FLOAT_MS);
    step();
    expect(drawn()).toHaveLength(0);
  });

  it("a number shown on the killing blow, before the removal, still rises for its full time", () => {
    const { driver, step, drawn, advance, removeAnchor } = setup();
    driver.show("m", "4", "#ff5555");
    removeAnchor("m"); // removed in the same frame, before the first step
    step();
    // The anchor was captured at show(): the number appears at its cell.
    expect([drawn()[0]!.x, drawn()[0]!.z]).toEqual([3, 4]);
    advance(FLOAT_MS * 0.9);
    step();
    expect(drawn()).toHaveLength(1);
    advance(FLOAT_MS * 0.2);
    step();
    expect(drawn()).toHaveLength(0);
  });

  it("reaches the full rise by the end", () => {
    const { driver, step, drawn, advance } = setup({ top: 1 });
    driver.show("m", "4", "#ff5555");
    step();
    advance(FLOAT_MS - 1);
    step();
    expect(drawn()[0]!.offsetY!).toBeCloseTo(-0.5 + 1 + FLOAT_GAP_CELLS + FLOAT_RISE_CELLS, 1);
  });

  it("never rises through the ceiling: a tall sprite's number floats up over its upper body, a low one starts at its top", () => {
    const glyphH = (64 / 64) * FLOAT_GLYPH_SCALE;
    const maxFoot = 1 - glyphH - FLOAT_CEILING_MARGIN;
    for (const top of [0.3, 0.9, 5]) {
      const { driver, step, drawn, advance } = setup({ top, ceiling: 1 });
      driver.show("m", "4", "#ff5555");
      step();
      const startFoot = drawn()[0]!.offsetY! + 0.5; // minus baseOffsetY (-0.5)
      expect(startFoot).toBeCloseTo(Math.max(0, Math.min(top + FLOAT_GAP_CELLS, maxFoot - FLOAT_MIN_RISE_CELLS)));
      let last = startFoot;
      for (let t = 0; t < FLOAT_MS; t += 100) {
        advance(100);
        step();
        const foot = drawn()[0]?.offsetY === undefined ? last : drawn()[0]!.offsetY! + 0.5;
        expect(foot).toBeGreaterThanOrEqual(last - 1e-9);
        expect(foot + glyphH).toBeLessThanOrEqual(1 - FLOAT_CEILING_MARGIN + 1e-9);
        last = foot;
      }
      expect(last).toBeGreaterThan(startFoot + FLOAT_MIN_RISE_CELLS * 0.8); // it does visibly rise
    }
  });

  it("stays frozen while the animation clock is frozen", () => {
    let real = 1000;
    const clock = createFreezableClock(() => real);
    const a: ObjectPlacement = { id: "m", x: 1, z: 1, type: "monster", spriteMap: { frameSize: frame, layers: [{ tile: "x" }] } };
    const list: ObjectPlacement[] = [a];
    const driver = createFloatingTextDriver({
      now: () => clock.now(), anchorOf: () => a, topOf: () => 1, glyph: () => ({ frameSize: frame, baseOffsetY: 0 }),
      right: () => ({ x: 1, z: 0 }), ceiling: 10, add: (ps) => list.push(...ps), remove: () => {},
    });
    driver.show("m", "8", "#ff5555");
    driver.step(clock.now());
    real += 300;
    driver.step(clock.now());
    const y = list[1]!.offsetY;
    const alpha = (list[1] as FxPlacement).effects![0]!.params!.alpha;
    clock.freeze(true);
    real += 5000;
    driver.step(clock.now());
    expect(list[1]!.offsetY).toBe(y);
    expect((list[1] as FxPlacement).effects![0]!.params!.alpha).toBe(alpha);
    expect(list).toHaveLength(2);
    clock.freeze(false);
    real += FLOAT_MS;
    driver.step(clock.now());
    expect(driver.size).toBe(0);
  });

  it("several numbers on one target start STAGGER_MS apart and wait hidden (not in the scene) until then", () => {
    const { driver, step, drawn, advance, added } = setup();
    driver.show("m", "1", "#ff5555");
    driver.show("m", "2", "#ff5555");
    driver.show("m", "3", "#ff5555");
    driver.show("item:u1", "4", "#ff5555"); // another target: not delayed
    step();
    expect(drawn().map((p) => p.spriteMap!.layers[0]!.tile)).toEqual(["ascii/049", "ascii/052"]);
    advance(STAGGER_MS);
    step();
    expect(drawn().map((p) => p.spriteMap!.layers[0]!.tile)).toEqual(["ascii/049", "ascii/052", "ascii/050"]);
    advance(STAGGER_MS);
    step();
    expect(drawn()).toHaveLength(4);
    expect(added.length).toBe(3);
    // The later one rises from the same spot: at its own start it is at the base height.
    const third = drawn().find((p) => p.spriteMap!.layers[0]!.tile === "ascii/051")!;
    expect(third.offsetY).toBeCloseTo(-0.5 + 0.8 + FLOAT_GAP_CELLS);
  });

  it("keeps the last top when the anchor shows a blank frame (topOf null), and clear() forgets everything", () => {
    const { driver, step, drawn, setTop } = setup({ top: 0.8 });
    driver.show("m", "1", "#ffffff");
    step();
    const y = drawn()[0]!.offsetY;
    setTop(null);
    step();
    expect(drawn()[0]!.offsetY).toBe(y);
    driver.clear();
    expect(driver.size).toBe(0);
    step();
    expect(driver.show("m", "2", "#ffffff")).toBe(true); // usable again, queue reset
    expect(driver.size).toBe(1);
  });
});

describe("writeLevelToOutputs: generated room graph", () => {
  type Rooms = Map<number, { connections: number[] }>;
  const roomsOf = (g: Awaited<ReturnType<typeof gameFor>>) =>
    g.dungeon.outputs as unknown as { rooms: Rooms; startRoomId: number; endRoomId: number };
  function threeRooms() {
    const level = createProject().levels[0];
    applyBrush(level, rectCells({ x: 2, z: 2 }, { x: 4, z: 4 }), { ...defaultBrush(), room: { enabled: true, value: 1 } });
    applyBrush(level, rectCells({ x: 5, z: 3 }, { x: 6, z: 3 }), { ...defaultBrush(), room: { enabled: true, value: 2 } });
    applyBrush(level, rectCells({ x: 7, z: 2 }, { x: 9, z: 4 }), { ...defaultBrush(), room: { enabled: true, value: 3 } });
    return level;
  }
  it("gives the painted rooms the graph's connections (filtered to painted rooms) and its start and end", async () => {
    const level = threeRooms();
    level.graph = {
      generator: "bsp", seed: 1, options: {},
      rooms: [
        { id: 1, kind: "room", rect: { x: 2, z: 2, w: 3, h: 3 }, connections: [3, 5] }, // 5 has no painted cells
        { id: 3, kind: "room", rect: { x: 7, z: 2, w: 3, h: 3 }, connections: [1] },
        { id: 2, kind: "corridor", rect: { x: 5, z: 3, w: 2, h: 1 }, connections: [1, 3] },
        { id: 5, kind: "room", rect: { x: 12, z: 12, w: 2, h: 2 }, connections: [1] },
      ],
      startRoomId: 3, endRoomId: 1,
    };
    const g = await gameFor(level, 3, 3);
    const out = roomsOf(g);
    expect(out.rooms.get(1)!.connections).toEqual([3]);
    expect(out.rooms.get(2)!.connections).toEqual([1, 3]);
    expect(out.rooms.get(3)!.connections).toEqual([1]);
    expect(out.rooms.has(5)).toBe(false);
    expect([out.startRoomId, out.endRoomId]).toEqual([3, 1]);
    g.destroy();
  });
  it("without a graph the connections are empty and start = end = the first room", async () => {
    const g = await gameFor(threeRooms(), 3, 3);
    const out = roomsOf(g);
    for (const r of out.rooms.values()) expect(r.connections).toEqual([]);
    const first = out.rooms.keys().next().value;
    expect([out.startRoomId, out.endRoomId]).toEqual([first, first]);
    g.destroy();
  });
});

describe("open sky", () => {
  const SKY = -128;
  /** The carved room with sky at (3,3), a lowered roof at (4,3) and a raised one at (2,3). */
  const outdoors = (skyWalls?: number) => {
    const p = createProject();
    const l = p.levels[0];
    applyBrush(l, rectCells({ x: 2, z: 2 }, { x: 6, z: 5 }), defaultBrush());
    l.cells.ceilH[cellIndex(l, 3, 3)] = SKY;
    l.cells.ceilH[cellIndex(l, 4, 3)] = 2;
    l.cells.ceilH[cellIndex(l, 2, 3)] = -2;
    if (skyWalls) l.skyWalls = skyWalls;
    return l;
  };

  it("writes ceiling byte 0 for a sky cell only, and the sky wall count where walls are drawn from", async () => {
    const l = outdoors(3);
    l.cells.ceilH[cellIndex(l, 6, 5)] = -127;
    const g = await gameFor(l, 2, 2);
    const t = g.dungeon.outputs!.textures;
    const at = (tex: THREE.DataTexture | undefined, x: number, z: number) => (tex!.image.data as Uint8Array)[cellIndex(l, x, z)];
    expect([[3, 3], [4, 3], [6, 5], [0, 0]].map(([x, z]) => at(t.ceilingHeightOffset, x, z))).toEqual([0, 130, 1, 128]);
    expect([[3, 3], [4, 3], [2, 3], [3, 2], [0, 0]].map(([x, z]) => at(t.skyPanelCount, x, z))).toEqual([3, 3, 0, 0, 0]);
    delete l.skyWalls;
    writeLevelToOutputs(g.dungeon.outputs!, l);
    expect(Math.max(...(t.skyPanelCount!.image.data as Uint8Array))).toBe(0);
    g.destroy();
  });

  it("sky walls take the wall stack beside them: the cell's own, else the rock's, else the level default", () => {
    const l = outdoors();
    const tiles = [["brick", "moss"], ["wood"]];
    l.cells.ceilH[cellIndex(l, 2, 2)] = SKY;
    expect([...surfacePaintFor(l, tiles).values()].some((p) => "skyPanels" in p)).toBe(false); // no sky walls set
    l.skyWalls = 2;
    // Nothing painted and no default: atomic-core uses the pack's wall.
    expect(surfacePaintFor(l, tiles).get("2,2")).toBeUndefined();
    l.cells.wallTile[cellIndex(l, 2, 1)] = 1;
    expect(surfacePaintFor(l, tiles).get("2,2")).toEqual({ wall: ["brick", "moss"], skyPanels: ["brick", "brick", "brick", "brick"] });
    l.cells.wallTile[cellIndex(l, 2, 2)] = 2;
    expect(surfacePaintFor(l, tiles).get("2,2")).toMatchObject({ wall: ["wood"], skyPanels: ["wood", "wood", "wood", "wood"] });
    l.defaultTextures = { wallTile: "stone" };
    expect(surfacePaintFor(l, tiles).get("4,3")?.skyPanels).toEqual(["stone", "stone", "stone", "stone"]); // a roofed neighbour of (3,3)
    expect(surfacePaintFor(l, tiles).get("5,5")).not.toHaveProperty("skyPanels");
    expect(samePaint({ skyPanels: ["a"] }, {})).toBe(false);
  });

  it("a ceiling decal and a blade's ceiling slot aren't drawn on a sky cell", () => {
    const l = outdoors();
    const lamp = (id: string, x: number): PlacedObject => ({ id, kind: "decoration", x, z: 3, props: { type: "urn", display: "ceiling" } });
    l.objects = [lamp("a", 3), lamp("b", 4)];
    expect([...decalFaces(l, "preview").ceil.keys()]).toEqual(["4,3"]);
    l.objects = [];
    const axe = (x: number): PlacedObject => ({ id: `axe${x}`, kind: "trap", trapType: "axe", x, z: 3, props: { anchor: "ceiling", sprite: "blade" } });
    l.objects = [axe(3), axe(4)];
    expect([...decalFaces(l, "preview").ceil.keys()].includes("3,3")).toBe(false);
  });

  it("tops skip a sky cell: capCells gives it no cap", () => {
    const l = outdoors();
    const off = Uint8Array.from(l.cells.ceilH, (h) => (h === SKY ? 0 : 128 + h));
    const caps = capCells(l.width, l.height, l.cells.solid, off, () => true, CEILING_HEIGHT, TILE_SIZE * OFFSET_FACTOR);
    expect(caps.open.some((c) => c.cx === 3 && c.cz === 3)).toBe(false);
    for (const c of caps.solid) expect(capY(l, c.cx, c.cz)).toBeCloseTo(c.y, 6);
  });
});
