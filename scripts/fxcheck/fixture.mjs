// The shader smoke test's games: examples/dungeon.json plus seven monsters on the start level,
// one per death effect, and two more for the floating numbers (one that lives, one that dies with a
// short dissolve while its number rises), one destructible barrel with a shatter death effect and a
// destroyed sprite (furniture death effects; in the next free column west), and a copy with a flooded basin (the water shot, below), written to scripts/fxcheck/dungeon.js (gitignored) for check.html to load
// from file://. Run after `npm run build:runtime` (which also refreshes examples/). No dependencies.
//
// The monsters stand in a row on open cells two cells south of the player start's row (x 30..36,
// z 30 on the sample level), static and peaceful so they stay put; check.html stands the party two
// cells north of each one, facing south. Their sprite is blank (the built-in SB_MONSTER placeholder)
// unless FXCHECK_SPRITE names one; that name must be a placeholder (SB_*) or a frame of
// src/assets/tileAtlas.json, else this exits non-zero.
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../..", import.meta.url));
const out = `${root}scripts/fxcheck/dungeon.js`;

/** One per death type, with settings that read clearly in a screenshot. */
const DEATHS = [
  { type: "dissolve", durationMs: 3000, params: { edgeColour: "#55ff55", edgeWidth: 0.1 } },
  { type: "slice", durationMs: 3000, params: { angle: 30, gap: 8, edgeColour: "#ffffff" } },
  { type: "sink", durationMs: 3000, params: { shake: 1 } },
  { type: "flash", durationMs: 3000, params: { colour: "#ffff55", flashPortion: 0.6 } },
  { type: "burn", durationMs: 3000, params: { colour: "#ff5555", edgeWidth: 0.15, direction: "up" } },
  { type: "shatter", durationMs: 3000, params: { block: 4, scatter: 8 } },
  { type: "squash", durationMs: 3000, params: { widen: 0.8 } },
];
const ROW_Z = 30;
const FIRST_X = 30;
/** The floating-number monsters, in the same row after the death ones: one stays alive, one dies (a short dissolve, gone before its number is). */
const NUMBER_MONSTERS = [
  { id: "fx_num_live", name: "number goblin" },
  { id: "fx_num_dying", name: "dying number goblin", deathEffect: { type: "dissolve", durationMs: 400, params: { edgeColour: "#55ff55", edgeWidth: 0.1 } } },
];

function fail(msg) {
  console.error(`fxcheck fixture: ${msg}`);
  process.exit(1);
}

const sprite = process.env.FXCHECK_SPRITE ?? "";
if (sprite && !sprite.startsWith("SB_")) {
  let frames = {};
  try {
    frames = JSON.parse(readFileSync(`${root}src/assets/tileAtlas.json`, "utf8")).frames ?? {};
  } catch (e) {
    fail(`can't read src/assets/tileAtlas.json to check FXCHECK_SPRITE (${e.message})`);
  }
  if (!Object.prototype.hasOwnProperty.call(frames, sprite)) fail(`FXCHECK_SPRITE "${sprite}" isn't a frame of src/assets/tileAtlas.json`);
}

const game = JSON.parse(readFileSync(`${root}examples/dungeon.json`, "utf8"));
const level = game.levels.find((l) => l.Roguelike?.levelId === game.startLevelId)?.Roguelike;
if (!level) fail(`no start level "${game.startLevelId}" in examples/dungeon.json`);
const solid = Buffer.from(level.cells.solid, "base64");
const isOpen = (x, z) => x >= 0 && z >= 0 && x < level.width && z < level.height && solid[z * level.width + x] === 0;
const taken = new Set(level.objects.map((o) => `${o.x},${o.z}`));

const monsters = DEATHS.map((deathEffect, i) => {
  const x = FIRST_X + i;
  // The monster's cell and the two cells north of it (where the party stands) must be open floor,
  // and nothing else may stand on the monster's cell or between it and the party.
  for (const z of [ROW_Z, ROW_Z - 1, ROW_Z - 2]) if (!isOpen(x, z)) fail(`cell (${x}, ${z}) isn't open on the start level`);
  for (const z of [ROW_Z, ROW_Z - 1]) if (taken.has(`${x},${z}`)) fail(`cell (${x}, ${z}) already has an object`);
  return {
    id: `fx_${deathEffect.type}`, kind: "monster", x, z: ROW_Z, facing: 0,
    props: { type: "goblin", name: `${deathEffect.type} goblin`, sprite, hitDice: "1", damage: "1", armourClass: 9, behaviour: "static", hostile: false, sway: false, deathEffect },
  };
});
// The number monsters go in the same row, west of the death ones: the first free columns found going west.
const freeColumn = (x) => [ROW_Z, ROW_Z - 1, ROW_Z - 2].every((z) => isOpen(x, z)) && [ROW_Z, ROW_Z - 1].every((z) => !taken.has(`${x},${z}`));
const westColumns = [];
for (let x = FIRST_X - 1; x >= 0 && westColumns.length < NUMBER_MONSTERS.length + 1; x--) if (freeColumn(x)) westColumns.push(x);
if (westColumns.length < NUMBER_MONSTERS.length + 1) fail("no free columns west of the death monsters for the number monsters and the barrel");
const numbers = NUMBER_MONSTERS.map((n, i) => {
  const x = westColumns[i];
  return {
    id: n.id, kind: "monster", x, z: ROW_Z, facing: 0,
    props: { type: "goblin", name: n.name, sprite, hitDice: "1", damage: "1", armourClass: 9, behaviour: "static", hostile: false, sway: false, ...(n.deathEffect ? { deathEffect: n.deathEffect } : {}) },
  };
});
/** Furniture death effect: a destructible barrel (blank sprite: the built-in decoration placeholder) that shatters, then leaves a white block as debris. */
const BARREL_DEATH = { type: "shatter", durationMs: 3000, params: { block: 4, scatter: 8 } };
const barrel = {
  id: "fx_barrel", kind: "decoration", x: westColumns[NUMBER_MONSTERS.length], z: ROW_Z, facing: 0,
  props: { type: "barrel", name: "fx barrel", sprite: "", display: "billboard", blocksMove: true, destructible: true, hp: 1, destroyedSprite: "ascii/219", sway: false, deathEffect: BARREL_DEATH },
};
level.objects.push(...monsters, ...numbers, barrel);
const plan = {
  levelId: game.startLevelId,
  furniture: { id: barrel.id, x: barrel.x, z: barrel.z, type: BARREL_DEATH.type, durationMs: BARREL_DEATH.durationMs },
  monsters: monsters.map((m) => ({ id: m.id, x: m.x, z: m.z, type: m.props.deathEffect.type, durationMs: m.props.deathEffect.durationMs })),
  numbers: numbers.map((m) => ({ id: m.id, x: m.x, z: m.z, dies: !!m.props.deathEffect })),
};

// The water game: a copy with a walled basin carved into the start level's top-left corner. Inside
// the walls (7 x 9 cells) a 5 x 5 basin at floor 0 whose middle 3 x 3 is sunk 2 steps (floor -2),
// then two open rows south of it; the party stands on the nearer one, facing north. The page pours the water (addFluid, half a step a turn
// for 2 turns) on 24 cells: the middle takes 18 to reach the rim, the rest spreads about 0.2 deep, so
// the rim shows the shallow band (white full block, from 0) and the middle the deep one (SB_WALL, from 1).
const water = JSON.parse(JSON.stringify(game));
const wl = water.levels.find((l) => l.Roguelike?.levelId === water.startLevelId).Roguelike;
const BX = 2, BZ = 2, BW = 7, BH = 9;
if (wl.width < BX + BW || wl.height < BZ + BH) fail("the start level is too small for the water basin");
const ps = water.playerStart;
if (ps && ps.levelId === water.startLevelId && ps.x >= BX && ps.x < BX + BW && ps.z >= BZ && ps.z < BZ + BH) fail("the player start is inside the water basin");
const layer = (k) => Buffer.from(wl.cells[k], "base64");
const wSolid = layer("solid"), wFloor = layer("floorH"), wCeil = layer("ceilH"), wFloorTile = layer("floorTile");
const inBox = (x, z) => x >= BX && z >= BZ && x < BX + BW && z < BZ + BH;
for (let z = BZ; z < BZ + BH; z++) for (let x = BX; x < BX + BW; x++) {
  const i = z * wl.width + x;
  const edge = x === BX || z === BZ || x === BX + BW - 1 || z === BZ + BH - 1;
  const sunk = x >= BX + 2 && x <= BX + 4 && z >= BZ + 2 && z <= BZ + 4;
  wSolid[i] = edge ? 1 : 0;
  wFloor[i] = sunk ? 256 - 2 : 0; // Int8 -2
  wCeil[i] = 0;
  wFloorTile[i] = 0; // the level's default floor, so only the water's bands stand out
}
wl.cells.solid = wSolid.toString("base64");
wl.cells.floorH = wFloor.toString("base64");
wl.cells.ceilH = wCeil.toString("base64");
wl.cells.floorTile = wFloorTile.toString("base64");
const goneIds = new Set(wl.objects.filter((o) => inBox(o.x, o.z)).map((o) => o.id));
wl.objects = wl.objects.filter((o) => !goneIds.has(o.id));
wl.links = (wl.links ?? []).filter((k) => !goneIds.has(k.from) && !goneIds.has(k.to));
const pour = [];
for (let z = BZ + 1; z <= BZ + 5; z++) for (let x = BX + 1; x <= BX + 5; x++) if (!(x === BX + 1 && z === BZ + 1)) pour.push({ x, z });
// Looking down a little more, so the basin fills the shot.
water.graphics = { ...water.graphics, cameraPitch: 35 };
// Voxel water: a pale-blue solid block on the shallow rim (level 1+), light-cyan DF-style wave glyphs
// cycling every 250 ms on the deep middle (level 7+; the settled pit is about level 16, the rim about
// 2), over a dark blue shade (background) beneath the glyphs.
// Foam where it falls: white shade glyphs (3 frames, 250 ms) on the pit cells the rim pours into, and a
// sheet down the pit's walls, while the water pours (the pit is 2 steps deep, so the drop is well over 7 levels).
water.fluids = [{
  id: "water", name: "Water", shadeColour: "#10307a", shadeOpacity: 1, frameMs: 250, flows: true,
  bands: [{ fromLevel: 1, frames: ["ascii/219"], colour: "#9fc4ff" }, { fromLevel: 7, frames: ["ascii/247", "ascii/126", "ascii/178"], colour: "#80ffff" }],
  foam: { minDrop: 7, frames: ["ascii/176", "ascii/177", "ascii/178"], colour: "#ffffff", opacity: 0.9, frameMs: 250 },
}];
const waterPlan = { levelId: water.startLevelId, pour, party: { x: BX + 3, z: BZ + 6 }, rim: { x: BX + 3, z: BZ + 5 }, deep: { x: BX + 3, z: BZ + 3 }, landing: { x: BX + 3, z: BZ + 4 } };

/**
 * Bump check: the start level with the same walled box (no fluids) and every box cell's
 * wall texture on the level default, which the Wall role names: BUMP_WALL, a texture-pack tile the
 * page builds (with a height). The party stands in the box facing the north wall at distance 1.
 */
const BUMP_WALL = "fx_bump_wall";
const bump = JSON.parse(JSON.stringify(game));
const bl = bump.levels.find((l) => l.Roguelike?.levelId === bump.startLevelId).Roguelike;
const bSolid = Buffer.from(bl.cells.solid, "base64"), bWallTile = Buffer.from(bl.cells.wallTile, "base64");
for (let z = BZ; z < BZ + BH; z++) for (let x = BX; x < BX + BW; x++) {
  const i = z * bl.width + x;
  bSolid[i] = x === BX || z === BZ || x === BX + BW - 1 || z === BZ + BH - 1 ? 1 : 0;
  bWallTile[i] = 0; // the level default: the Wall role
}
bl.cells.solid = bSolid.toString("base64");
bl.cells.wallTile = bWallTile.toString("base64");
if (bl.defaultTextures) delete bl.defaultTextures.wallTile;
const bGone = new Set(bl.objects.filter((o) => inBox(o.x, o.z)).map((o) => o.id));
bl.objects = bl.objects.filter((o) => !bGone.has(o.id));
bl.links = (bl.links ?? []).filter((k) => !bGone.has(k.from) && !bGone.has(k.to));
bump.textureRoles = { ...bump.textureRoles, wallTile: BUMP_WALL };
const bumpPlan = { levelId: bump.startLevelId, wall: BUMP_WALL, party: { x: BX + 3, z: BZ + 1 }, corner: { x: BX + 2, z: BZ + 3 } };

/**
 * Pour check: the start level with the same walled box, flat (floor 0, ceiling 0), with a hidden
 * Water source on the ceiling at (BX + 3, BZ + 2) pouring one level a turn with the water game's
 * foam look. The party stands two cells south of it, looking level (pitch 0) north, so the stream
 * from the ceiling shows above the horizon.
 */
const pourGame = JSON.parse(JSON.stringify(game));
const pl = pourGame.levels.find((l) => l.Roguelike?.levelId === pourGame.startLevelId).Roguelike;
const pSolid = Buffer.from(pl.cells.solid, "base64"), pFloor = Buffer.from(pl.cells.floorH, "base64"), pCeil = Buffer.from(pl.cells.ceilH, "base64");
for (let z = BZ; z < BZ + BH; z++) for (let x = BX; x < BX + BW; x++) {
  const i = z * pl.width + x;
  pSolid[i] = x === BX || z === BZ || x === BX + BW - 1 || z === BZ + BH - 1 ? 1 : 0;
  pFloor[i] = 0;
  pCeil[i] = 0;
}
pl.cells.solid = pSolid.toString("base64");
pl.cells.floorH = pFloor.toString("base64");
pl.cells.ceilH = pCeil.toString("base64");
const pGone = new Set(pl.objects.filter((o) => inBox(o.x, o.z)).map((o) => o.id));
pl.objects = pl.objects.filter((o) => !pGone.has(o.id));
pl.links = (pl.links ?? []).filter((k) => !pGone.has(k.from) && !pGone.has(k.to));
pl.objects.push({ id: "fx_pour_source", kind: "trap", trapType: "fluidSource", x: BX + 3, z: BZ + 2, props: { display: "ceiling", fluid: "water", levelsPerTurn: 1, startsOpen: true, hidden: true } });
pourGame.fluids = water.fluids;
pourGame.graphics = { ...pourGame.graphics, cameraPitch: 0 };
const pourPlan = { levelId: pourGame.startLevelId, party: { x: BX + 3, z: BZ + 4 } };

/**
 * Sky check: the map's north-west corner opened up to the edge, all of it open to the sky, with a sky
 * whose six images the page makes and serves under these names.
 */
const skyGame = JSON.parse(JSON.stringify(game));
const sl = skyGame.levels.find((l) => l.Roguelike?.levelId === skyGame.startLevelId).Roguelike;
const sSolid = Buffer.alloc(sl.width * sl.height, 1), sFloor = Buffer.alloc(sl.width * sl.height), sCeil = Buffer.alloc(sl.width * sl.height);
for (let z = 0; z < 9; z++) for (let x = 0; x < 9; x++) {
  sSolid[z * sl.width + x] = 0;
  sCeil[z * sl.width + x] = 128; // Int8 -128: open sky
}
sl.cells.solid = sSolid.toString("base64");
sl.cells.floorH = sFloor.toString("base64");
sl.cells.ceilH = sCeil.toString("base64");
sl.objects = [];
sl.links = [];
delete sl.graph;
sl.skyId = "fx_sky";
const skyFaces = Object.fromEntries(["px", "nx", "py", "ny", "pz", "nz"].map((f) => [f, `fx_sky_${f}.png`]));
skyGame.skies = [{ id: "fx_sky", name: "fxcheck", faces: skyFaces }];
skyGame.playerStart = { levelId: sl.levelId, x: 4, z: 4, facing: 0 };
const skyPlan = { levelId: sl.levelId, faces: skyFaces };

/**
 * Light check: a dark level (ambient 0.2) of two rooms, split by a wall one cell thick with a closed
 * door in it. A torch and a monster stand in the west room, another monster in the east one.
 */
const lightGame = JSON.parse(JSON.stringify(game));
const ll = lightGame.levels.find((l) => l.Roguelike?.levelId === lightGame.startLevelId).Roguelike;
const lSolid = Buffer.alloc(ll.width * ll.height, 1);
for (let z = 1; z < 7; z++) for (let x = 1; x < 16; x++) if (x !== 8 || z === 3) lSolid[z * ll.width + x] = 0;
ll.cells.solid = lSolid.toString("base64");
ll.cells.floorH = ll.cells.ceilH = Buffer.alloc(ll.width * ll.height).toString("base64");
const lightMonster = (id, x) => ({ id, kind: "monster", x, z: 3, props: { type: "goblin", hostile: false, behaviour: "static", sway: false } });
ll.objects = [
  { id: "fx_torch", kind: "decoration", x: 5, z: 2, props: { type: "torch", light: true, lightRadius: 7 } },
  { id: "fx_door", kind: "trap", trapType: "door", x: 8, z: 3, props: { startsOpen: false, startsLocked: false } },
  lightMonster("fx_near", 3), lightMonster("fx_far", 12),
];
ll.links = [];
delete ll.graph;
ll.ambientLight = 0.2;
lightGame.playerStart = { levelId: ll.levelId, x: 3, z: 5, facing: 0 };
const lightPlan = { levelId: ll.levelId, torch: "fx_torch", door: "fx_door", west: { x: 3, z: 5 }, east: { x: 12, z: 3 } };

writeFileSync(out, `// Generated by scripts/fxcheck/fixture.mjs (shader smoke test). Do not edit.\nwindow.Roguelike_GAME = ${JSON.stringify(game)};\nwindow.FXCHECK = ${JSON.stringify(plan)};\nwindow.FXCHECK_WATER_GAME = ${JSON.stringify(water)};\nwindow.FXCHECK_WATER = ${JSON.stringify(waterPlan)};\nwindow.FXCHECK_BUMP_GAME = ${JSON.stringify(bump)};\nwindow.FXCHECK_BUMP = ${JSON.stringify(bumpPlan)};\nwindow.FXCHECK_POUR_GAME = ${JSON.stringify(pourGame)};\nwindow.FXCHECK_POUR = ${JSON.stringify(pourPlan)};\nwindow.FXCHECK_SKY_GAME = ${JSON.stringify(skyGame)};\nwindow.FXCHECK_SKY = ${JSON.stringify(skyPlan)};\nwindow.FXCHECK_LIGHT_GAME = ${JSON.stringify(lightGame)};\nwindow.FXCHECK_LIGHT = ${JSON.stringify(lightPlan)};\n`);
console.log(`fxcheck fixture: ${monsters.length} death monsters and ${numbers.length} number monsters (x ${numbers.map((m) => m.x).join(", ")}), death ones at x ${FIRST_X}..${FIRST_X + monsters.length - 1}, z ${ROW_Z} → scripts/fxcheck/dungeon.js`);
