[Documentation index](../../DOCUMENTATION.md)

## 10.2 Game export (`*.game.json`)

**Export for game** downloads `<title>.game.zip` (`src/export/gameZip.ts`), with everything the runtime needs to be
handed (section 11.3):

| File | Holds |
| --- | --- |
| `<title>.game.json` | The game: every level, the items and the settings (below) |
| `textures.png`, `textures.json` | The whole texture pack, in the format of **Export pack** (section 9.4) |
| `textures.height.png` | The pack's heights, only when a tile has one (section 9.5) |
| `sky1_north.png` … | The images of the skies the levels show: `sky<n>_` and `north`, `east`, `south`, `west`, `up` or `down` |

The texture files are left out when the pack is empty. The built-in placeholder sprites and ASCII glyphs aren't in it
(they are part of the runtime script), and neither are sound files.

The game JSON is implemented in `src/export/exportGame.ts`.

```ts
interface GameExport {
  format: "Roguelike-game";
  version: number;                         // GAME_EXPORT_VERSION (11)
  exportedAt: string;                      // ISO 8601
  title: string;
  startLevelId: string;
  playerStart: {                           // null when the project has no player start
    levelId: string; x: number; z: number; facing: number; // facing: 0–3
    // The party sprite (the player start's props): each omitted when blank, absent in older exports, no version bump.
    sprite?: string; hurtSprite?: string; deadSprite?: string; // atlas names; readers drop non-string or blank ones
    hurtThreshold?: number;                // 0.01..0.99; written only when the prop is set; readers clamp it, and a non-number becomes 0.5
    deathEffect?: DeathEffect;             // the player start's death effect (cleaned), played on the party sprite when the party is down; written only when valid, readers clean it again
    effects?: SpriteEffect[];              // the player start's effect stack (cleaned), for the party sprite; written only when non-empty; readers clean it again
    tint?: string; tintStrength?: number;  // the player start's tint (lowercase #rrggbb, 0..1) for the party sprite; written only when it changes something (not white, strength above 0); readers clean it again
    // The party's stats (the player start's props, cleaned by partyStatsOf): each written when the start has it, absent in older exports, no version bump.
    hp?: number;                           // the party's starting and max HP (1..9999); readers default it to 20
    ac?: number; attackBonus?: number;     // descending AC (-10..10, default 9) and to-hit bonus (-10..20, default 0)
    damage?: string;                       // damage dice text, e.g. "1d6" (the default) or "2d4+1"; readers parse it and fall back to "1d6"
    damageType?: DamageType;               // the party's melee damage type; readers clean it, an unknown word becoming "slashing" (absent = slashing)
  } | null;
  tiles: string[][];                       // Project.tiles (texture stacks)
  graphics: { fogNear: number; fogFar: number; cameraPitch: number; cameraOffsetX?: number; cameraOffsetY?: number; cameraOffsetZ?: number; drawTops?: boolean; bumpAmount?: number; cornerShading?: number; mipmaps?: boolean; underwater?: number; underwaterSway?: boolean; lookControls?: boolean; lookUpLimit?: number; lookDownLimit?: number }; // cells, cells, degrees down; camera offset in cells (right, up, back), readers default missing fields to 0 (optional, no version bump); drawTops (v10): draw cell tops in play, absent = true; bumpAmount: texture-pack height map strength 0..2, absent = 1 (optional, no version bump; older runtimes ignore it; the pack itself isn't in this JSON: it is beside it in the zip); cornerShading: 0..1, absent = 0 (optional, no version bump; older runtimes ignore it); mipmaps: absent = off (the same); underwater: 0..1, absent = 1, underwaterSway: absent = on (the same); lookControls: absent = on, lookUpLimit and lookDownLimit: degrees 0..90, absent = 45 and 60 (optional, no version bump; older runtimes ignore them)
  textureRoles: { wallTile: string; floorTile: string; ceilTile: string; topTile?: string }; // active at export; topTile (v10) only when the pack has a Top role (absent = None: the runtime then ignores the pack's own Top role)
  fluids?: FluidTypeDef[];                 // the project's effective fluid types (section 3, "Fluids"); absent in older exports (readers use the built-ins). Cleaned on load
  coins?: CoinLook; // coin sprites (7.4a), optional
  gameplay: { mode?: "auto" | "realtime" | "turnBased"; realtime: boolean; tickMs: number; clickRange?: number; floatingNumbers?: false; floatingDamageColour?: string; floatingHealColour?: string; floatingNeutralColour?: string }; // added within v2; readers default it to { true, 250 }, and clickRange (1..12) to 3. The floating-number fields are optional, added within v9 with no version bump: absent means on with the default colours (#ff5555, #55ff55, #aaaaaa); readers keep `floatingNumbers` only when it is false and drop invalid colours
  // `mode` came later in v2. When absent, it is "auto" if realtime is true, else "turnBased".
  // The editor keeps `realtime` in sync (true unless turn-based) for older runtimes.
  items: ItemDef[];                        // Project.items (added within v2; readers default it to [])
  levels: Array<DungeonMapFile & { Roguelike: RoguelikeLevelExt }>;
  skies?: { id: string; name: string; faces: Partial<Record<"px" | "nx" | "py" | "ny" | "pz" | "nz", string>> }[]; // v11: the skies the levels show; each face is a PNG file name beside this JSON (px east, nx west, py up, ny down, pz south, nz north), never a path; absent when no level has one
  credits?: string[];                      // credit lines a host must show for built-in art the project uses (the ASCII glyph pack: VileR, CC BY-SA 4.0); written in every export (the runtime's floating numbers draw from the glyph pack), ignored by readers when not an array of strings; added within v9, no version bump
}

interface RoguelikeLevelExt {
  levelId: string;
  name: string;
  width: number;
  height: number;
  cells: Record<LayerKey, string>; // the editor's cell layers, base64 (as in project files); floorRot/wallRot/ceilRot from v9, topTile/topRot from v10 (absent = zeros)
  rooms: Record<number, Room>;
  objects: PlacedObject[];   // complete, including hidden traps and the player start
  links: Link[];
  depth?: number;            // item quality depth (the level's override, else its position); always written, added within v2
  graph?: LevelGraph;        // the generated room graph (Level.graph, section 3): editor room ids, rects in cells, connections; absent on hand-made levels and in older exports
  ambientLight?: number;     // brightness without lights, 0..1; written only when below 1, no version bump. The lights are furniture props (section 5)
  skyId?: string;            // v11: the sky shown over open sky cells (ceilH -128), an id in `skies`; absent = none
  skyWalls?: number;         // v11: extra wall rows (1–4) above the ceiling line around open sky cells; absent = none
  hideOuterWalls?: true;     // the walls at the edge of the map aren't drawn (they still block); absent = drawn, no version bump. `paintMap` and the cells don't change: a host with its own renderer leaves them out itself
  rain?: { amount: number; speed: number; colour: string }; // rain over open sky cells (section 4.6d); absent = none, no version bump
  maxStep?: number;          // largest floor height difference (floor steps, 0–128, up or down) the party, monsters and NPCs can walk across (section 4.6d); absent = no limit, no version bump
}
```

`graph` is optional with no `GAME_EXPORT_VERSION` bump. It is written exactly as generated (after any room deletes have
pruned it) and the runtime's `levelsFromExport` cleans it with `normaliseLevelGraph` (section 10.1), pruned to the
block's `rooms`; an older runtime ignores it. A host reads it through `getRoomGraph()` and `getDungeon()` (section 11.5)
rather than parsing the block.

NPCs are exported like any other object (`kind: "npc"`, with their `props`, `props.dialogue` included); the runtime
reads their props with the defaults above and cleans the dialogue when a talk opens. A line's `opening`, `choicesAt`,
`choicesOf` and `next` are optional (no version bump). Lines that share a choices block each carry its choices, so older
runtimes play them the same. An older runtime ignores `next`: the talk ends after that line. It also ignores `opening`,
so replies count as openings: it plays the same whenever a real opening holds, and otherwise may open with a reply
instead of "has nothing to say"; it also drops lines past 32. Objects in the export keep their `props` unchanged, so
each billboard's `props.effects` stack, `props.tint` / `props.tintStrength` and a monster's `props.deathEffect` travel
with it (the runtime cleans a death effect when it reads it, like a stack); the runtime cleans a stack when it draws it,
so a hand-edited export can't break the shader (unknown types are dropped, settings clamped). The player start's stack
is also copied to `playerStart.effects` for the party sprite.

`depth` is additive (the version is unchanged): the runtime uses it when it's an integer 1–99, else the level's 1-based
position in `levels`.

The `playerStart` party sprite fields are additive too. The runtime draws the party sprite from them (section 5,
`playerStart` row; `partySpriteOf(bundle)` in `src/runtime/bundle.ts` reads them, `load` passes the result to
`createSession` as its `partySprite` option). There is no host API for it. A host with its own renderer that wants the
same look draws `sprite` as a camera-facing billboard at the party's tweened position when the eye is at least 0.9 cell
from its centre (0.5 cell above the floor), switches to `hurtSprite` while the party's HP is at or below `hurtThreshold`
of its max HP, and to `deadSprite` once it is at 0, then plays `deathEffect` (when set) on that look and hides the
sprite until a restart or revive. The party stat fields (`hp`, `ac`, `attackBonus`, `damage`) are read by
`partyStatsOfBundle(bundle)` (`src/runtime/bundle.ts`); absent or bad values give the defaults (HP 20, AC 9, +0, `1d6`),
and `load()`'s `maxHp`, `hp` and `stats` options override them (section 11.4).

The `Roguelike` level block may also carry `defaultTextures?: { wallTile?, floorTile?, ceilTile? }` (the level's default
texture names, written only when set; older exports lack it). It is informational: the exported `paintMap` already
includes the level defaults, so a host needs to do nothing with it. For the same reason open cells in `paintMap` may
carry `wall` (the cell's wall stack, used by wall skirts) and `ceilSkirtBase` (the cell's ceiling stack, used by ceiling
skirts); both are plain atomic-core surface paint (`ceilSkirtBase` needs atomic-core 1.0.20 or later) and the host
passes `paintMap` through as before. From v9, open cells may also carry `floorRotation` / `ceilRotation` and solid cells
`wallRotation` (the cell texture rotation layers). These are plain atomic-core surface paint in atomic-core's own
counter-clockwise quarter turns (stored clockwise in `cells`, converted on export), need atomic-core 1.0.21 or later,
and are passed through as before; an older atomic-core ignores them and draws the textures unturned. A cell whose only
paint is a turn has an entry with just the rotation key. From v10, solid and open cells may carry `top` (the cell's
resolved top stack, bottom first: cell → level default → pack role, at most 4 layers) and `topRotation` (atomic-core
1.0.29 or later). `top` is already resolved, so a host with its own renderer draws a cap exactly where `top` is present,
and the export never sets atomic-core's `topTile` renderer option; a None cell has no `top`. An older atomic-core
ignores both. Older bundles have no top layers, role or `drawTops`: no tops, drawn on. With `skyWalls`, open sky cells
and the open cells beside them carry `skyPanels` (the base texture of each extra wall row, from the wall texture beside
the cell) and that same stack as `wall`. The `Roguelike` block may also carry `background?: string` (the level's
first-person background, a hex colour, written only when set; absent = `#000000`). `rendererOptions.fogColor` is per
level and follows it (default `#000000`). The block may carry `fluidLooks?: Record<string, Partial<FluidLook>>` (the
level's fluid look overrides, section 3; written only when set, cleaned on load; older exports lack it). Fluid looks
(these and the project's `fluids`) may carry `foam` (section 3); a host drawing fluids with atomic-core 1.0.29 or later
can map it onto `VoxelFluidLook.foam` (colour to 0..1 RGB, `minDrop` stays on the host's side: it decides which falls it
passes to `setFoam`), and an older atomic-core ignores it. The block always carries `palette?: string[]` (the level's
colour palette, lowercase `#rrggbb`, 1–255 entries; absent in older exports, where readers use VGA 16). The colour is
also the renderer's clear colour; there is no visible fog, so cells past the last light band and water blends flatten to
it.

`parseGameExport` also applies the unversioned gas trap fix (`legacyGasTrap`, section 10.1) to every level's
`Roguelike.objects` of every export version (no `GAME_EXPORT_VERSION` bump): an older area gas trap loads as one cell
with no `to` and no `lingerTurns`. A level whose `Roguelike.objects` isn't an array is rejected ("Game export level has
no Roguelike objects list").

Each element of `levels` is a standard atomic-core `DungeonMapFile`, produced by `exportDungeonMap` from a dungeon whose
textures were written from the document. The files have the following properties:

- **`generatorOptions`** is `{ width, height, seed: 1 }`. The seed is irrelevant, because all textures are explicit.
- **`rendererOptions`** carries `tileSize: 3`, `ceilingHeight: 3`, `offsetFactor: 1/6`, the active `wallTile`,
  `floorTile` and `ceilTile` names, the palette-band fog settings, `cameraPitch` in radians (negative looks down), and
  `firstPersonOffset: { x, y, z }` in world units (cells times `tileSize` 3) in the camera's frame (x right, y up, z
  back), added to the default first-person position (eye height 0.66 cell plus the floor offset, 0.5 cell behind the
  party's cell centre). It is already clamped to the allowed range. A host with its own renderer must apply the same
  rule; atomic-core applies it through its `firstPersonOffset` option (and `renderer.setFirstPersonOffset()`).
- **Textures** (R8, row-major):
  - `solid`: 255 for rock, 0 for open.
  - `colliderFlags`: derived with `buildColliderFlags`, then modified by the preview rules (section 8).
  - `regionId`: the room id on open cells, 0 elsewhere.
  - `floorHeightOffset`: `clamp(128 + floorH, 1, 255)` on open cells, 128 on solid cells. 0, meaning a pit, is never
    written.
  - `ceilingHeightOffset`: `clamp(128 + ceilH, 1, 255)` on open cells; 0, meaning open sky, where `ceilH` is -128 (v11).
  - `skyPanelCount`: the level's `skyWalls` on open sky cells and on roofed cells with a lowered ceiling, else 0.
  - `floorType` / `ceilingType`: 1 on open cells. `wallType`: 1 on solid cells.
- **Rooms.** The room table is rebuilt from painted room ids, using bounding rectangles and `connections: []`. If no
  rooms exist, a whole-map pseudo-room with id 0 is written, so that `startRoomId` remains valid.
- **`objectPlacements`** contains billboard placements for visible objects displayed as `billboard` (surface-displayed
  objects are drawn by the runtime as layers, not exported here). It omits the player start and traps with
  `hidden: true`. Each placement has `id` (the object id), `type` (the object kind), `meta: { kind, trapType }` and a
  `spriteMap` referencing the atlas name. The default scale is 1 for everything; an object's own `scale` (0.1 to 4) is
  exported as the placement's `scale`, except a monster's, which is always 1 (monsters draw at 100%; a stored `scale` on
  one is ignored). Older projects keep their old 0.6 for billboard traps as an explicit scale (stairs grow to 1). A
  decoration with `fixedFacing` (billboard display) carries it too. An axe blade's placement also carries `forcedYaw`
  (radians, the camera yaw of its `facing`): atomic-core's billboard renderer reads it off the placement and keeps the
  sprite at that fixed angle instead of turning it to the camera (`ObjectPlacement`'s type doesn't declare it yet, but
  `renderer.setObjects()` and `place.billboard()` both pass it through). A billboard with Rotate set carries the
  `<name>~rot<deg>` tile name (see section 9, "Rotated sprite copies"). A ceiling-anchored axe blade is exported as a
  billboard with the ceiling `offsetY` and its untriggered (frame 0) sprite (`SB_BLANK` when a blade has no `sprite`, so
  the host atlas must tolerate that name; see section 8); `meta` also carries `offsetY` and `anchor`. The placement
  doesn't carry `midSprite` / `extendedSprite`, but the export's level `objects` do (full props, including
  `trapDestroyer` and `brokenSprite`; a host that drives its own simulation must treat a blade as broken itself when a
  `trapDestroyer` decoration sits in its target cell at activation), so a host that animates the exported blades itself
  reads them there and drives the frames from the turn counter. A blank `midSprite`/`extendedSprite` on an `axeBlade`
  means the default `tiles/light0/axe_mid` / `axe_left` (the runtime applies this at draw time; the host must do the
  same).

Version 2 added `cells`, `width`, `height`, `tiles`, `graphics` and `textureRoles`, so the runtime can rebuild each
`Level` exactly. The runtime rejects version 1 bundles; re-export them.

The bundle does **not** contain image data. Ship the atlas the game should use alongside it, for example the pack
exported in section 9.4, and the sky images named in `skies`. Sprite names in the export must resolve in that atlas.
