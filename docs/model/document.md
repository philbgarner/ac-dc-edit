[Documentation index](../../DOCUMENTATION.md)

## 3a Document model

```ts
interface Project {
  version: number;            // PROJECT_VERSION (currently 15)
  meta: { title: string; author: string; description: string };
  levels: Level[];
  brushes: Brush[];           // the saved brush palette
  startLevelId: string;       // level holding the player start (fallback: first level)
  gameplay: GameplaySettings; // play settings, see below
  fluids?: FluidTypeDef[];    // the Water source's fluid types (built-ins edited, plus custom ones); absent = the built-ins. See "Fluids" below
  coins?: { bands: { upTo: number; sprite: string }[]; lots: string }; // CoinLook: the sprites coin piles draw: 0..8 bands ascending by upTo (whole gp, 1..100000), then `lots` above them; absent = the item sheet's (section 7.4a). Cleaned on load
  skies?: SkyDef[];           // skyboxes the levels can show, at most 16; absent = none. Replaced as a whole on every change (the autosave compares by reference)
  sounds?: { name: string; data: string }[]; // recordings (src/model/sound.ts), at most 512 of 4 MB: file name and audio data URL; absent = none. Replaced as a whole, like the skies
  sfx?: ProjectSfx;           // what the game's events sound like: an SfxDef per event id (section 11.10); absent = silent. Not in undo
  music?: ProjectMusic;       // the pieces of music: { cues: { cue, credits?, battle?, when? }[]; defaultCue? }. `cue` is an undersong Cue whose stems' `assetId` are sound names; `battle` a state's id. Not in undo
  texturePack?: { id: string; name: string }; // the texture pack it is made with (section 9); the pack is stored apart. Absent = not known
}

// A sky (src/model/sky.ts). faces: px east, nx west, py up, ny down, pz south, nz north; each a square PNG data
// URL of at most 256 pixels. A missing face shows the level's background colour.
interface SkyDef { id: string; name: string; faces: Partial<Record<"px" | "nx" | "py" | "ny" | "pz" | "nz", string>> }

interface GameplaySettings {
  mode?: "auto" | "realtime" | "turnBased"; realtime: boolean; tickMs: number; clickRange?: number; // section 4.6, 8
  floatingNumbers?: boolean;      // absent = on; only `false` is ever written. Turns the automatic floating damage / healing numbers off
  floatingDamageColour?: string;  // lowercase #rrggbb; absent = #ff5555
  floatingHealColour?: string;    // absent = #55ff55
  floatingNeutralColour?: string; // zero damage, "Miss" and host numbers without a colour; absent = #aaaaaa
}

// The floating-number fields are project-wide and optional: an old file without them loads with the
// numbers on and the default colours (gameplayWithDefaults cleans them: an invalid colour is dropped,
// `floatingNumbers` is kept only when it is exactly `false`). Palettes are per level, so these colours
// do NOT follow palette edits (recolouring a level's palette never touches them).

// Fluids (src/model/fluids.ts). Drawn in the preview as voxel water, Dwarf-Fortress-ASCII style: whole
// levels (FLUID_LEVELS_PER_STEP = 7 per floor step; level 7 = one step, what a Water source fills
// to), one flat top per cell, sharp cliffs between cells, textures on the tops only.
interface FluidLook {
  bands: { fromLevel: number; frames: string[]; colour?: string }[]; // 0..8 bands sorted by fromLevel (whole levels
                          // 1..28; the first is always 1, repeats dropped); each 1..8 atlas frames, cycled every frameMs,
                          // and an optional foreground #rrggbb multiplied with their pixels (tints a glyph; absent = white).
                          // A cell's top shows the last band whose fromLevel <= its level. Empty = flat shadeColour blocks
  shadeColour: string | null; // lowercase #rrggbb background drawn beneath the glyphs (where their pixels are transparent),
                          // and the flat colour without bands; null = none (the floor shows through; no bands = flat grey).
                          // A level override may set it to null. Doesn't follow palette edits
  shadeOpacity: number;   // 0..1, the shade's opacity; default 1
  frameMs: number;        // flow speed, whole ms per frame 0..5000 (0 = still); default 400
  foam: { minDrop: number; frames: string[]; colour: string; opacity: number; frameMs: number } | null;
                          // foam where a flowing fluid falls at least minDrop whole levels (1..28, 7 per floor step),
                          // surface to surface, onto a cell: on that cell's top, plus a falling sheet down the cliff face
                          // scrolling the same frames downward (one tile per 4 frames). frames: 0..8 atlas frames cycled
                          // every frameMs (0..5000, 0 = still); none = a flat colour wash. colour: lowercase #rrggbb that
                          // tints the frames (or is the wash). opacity 0..1. Shown while the fluid falls; fades out over
                          // 600 ms (on the preview's pausable clock) once it stops. null = no foam. Static types never foam.
                          // The foam look also draws Water source streams (section 6.4, fluidSource); minDrop applies
                          // to cliff falls only (a source's Display as sets its stream's height).
                          // Defaults: water and acid { minDrop: 7, frames: [], colour: "#ffffff", opacity: 0.7, frameMs: 400 },
                          // sand, mud and new custom types null
}
interface FluidTypeDef extends FluidLook {
  id: string;             // lowercase [a-z][a-z0-9_-]*, unique; built-ins water, sand, mud, acid (fixed order, core ids 1..4)
  name: string;
  flows: boolean;         // water, acid: run downhill and level out; sand, mud: stay in the cell they are put in
  damage?: string;        // contact damage dice per turn while the party stands in it at any visible depth (acid 1d4); absent = none
  damageType?: DamageType; // the contact damage's damage type, one of the list in section 6.2 (other words are dropped on load); absent = the default for the id: "acid" for acid, "magic" otherwise (stored only when it differs)
}
// At most 15 types (atomic-core's fluid ids). Cleaned on load (normaliseFluids / normaliseFluidLooks):
// bad fields fall back to the defaults, a list equal to the built-ins is stored as absent, and the
// interim look fields of an earlier build are migrated (colour -> shadeColour, { tile, minDepth }
// bands -> { fromLevel: round(minDepth x 7), frames: [tile] }; opacity and glow dropped). No version bump.
// A stored type without `foam` (saved before foam) gets its built-in default: water and acid foam, the
// others don't. A level override's `foam` replaces the type's whole foam block; null turns foam off on that level.

interface Level {
  id: string;
  name: string;
  width: number;
  height: number;
  cells: CellLayers;
  rooms: Record<number, Room>;
  objects: PlacedObject[];
  links: Link[];
  depth?: number;          // item quality depth override, integer 1–99; absent = the level's 1-based position
  defaultTextures?: { wallTile?: string; floorTile?: string; ceilTile?: string; topTile?: string | null }; // this level's default surface textures (atlas sprite names); unset = the texture pack's role; topTile null = None (no tops)
  defaultTextures?: { wallTile?: string; floorTile?: string; ceilTile?: string; topTile?: string | null }; // this level's default surface textures (atlas sprite names); unset = the texture pack's role; topTile null = None (no tops)
  background?: string;     // first-person background colour: a hex colour, normally one of the level's palette colours; unset = #000000
  ambientLight?: number;   // brightness of the first-person view without lights, 0..1 in steps of 0.01; unset = 1, fully lit. Cleaned on load
  palette?: string[];      // the level's colour palette: 1-255 lowercase #rrggbb, unique, in order; absent = VGA 16 (PALETTE)
  fluidLooks?: Record<string, Partial<FluidLook>>; // this level's overrides of fluid looks by fluid id (look fields only; an overriding bands list or foam block replaces the type's whole one, foam: null = no foam on this level); absent = the project's looks
  graph?: LevelGraph;      // the generator's room graph, for levels made with "+ Level → Generate" (section 4.6); absent on hand-made levels; cleaned on load
  skyId?: string;          // the sky shown over open sky cells, an id in Project.skies; absent or unknown = the background colour
  skyWalls?: number;       // extra wall rows (1–4) above the ceiling line around open sky cells; absent = none
  hideOuterWalls?: true;   // the walls at the edge of the map aren't drawn (they still block); absent = drawn
  rain?: { amount: number; speed: number; colour: string }; // rain over open sky cells: drops per cell (1–100), cells per second (1–100), `#rrggbb`; absent = none; cleaned on load
  maxStep?: number;        // largest floor height difference (floor steps, 0–128, up or down) the party, monsters and NPCs can walk across; furniture can't be pushed up more; absent = no limit; cleaned on load
  music?: string | null;   // the piece it plays: an id in Project.music, null = Silence, absent = the default
  musicPick?: { cue: string; stems: string[] }; // what plays of it: stem ids; absent = all
}

interface CellLayers {
  solid: Uint8Array;      // 1 = rock, 0 = open
  roomId: Uint8Array;     // 0 = null room, 1–255
  floorH: Int8Array;      // signed steps
  ceilH: Int8Array;       // signed steps (+ lowers the ceiling); -128 (SKY_CEIL) = open to the sky, no ceiling
  floorTile: Uint8Array;  // 1-based index into Project.tiles (a texture stack); 0 = level default
  wallTile: Uint8Array;   // as floorTile; wall textures live on solid cells
  ceilTile: Uint8Array;   // as floorTile
  floorRot: Uint8Array;   // clockwise quarter turns 0–3 of the floor texture (open cells); project 13
  wallRot: Uint8Array;    // clockwise quarter turns 0–3 of the wall texture (solid cells; turns every side)
  ceilRot: Uint8Array;    // clockwise quarter turns 0–3 of the ceiling texture (open cells)
  topTile: Uint8Array;    // the top texture (the cap seen from above, solid and open cells): 0 = inherit (level default), 255 = None (TOP_NONE), else a 1-based Project.tiles stack
  topRot: Uint8Array;     // clockwise quarter turns 0–3 of the top texture, as seen from above
  water: Uint8Array;      // starting water in drawn levels over the floor (7 = one floor step), 0–252; 0 = dry; open cells only
  topH: Uint8Array;       // how high the rock's top sits: 0 = automatic (the highest ceiling beside it), else 128 + ceiling steps (+ lower, - higher); solid cells only
}
// LayerKey = "solid" | "roomId" | "floorH" | "ceilH" | "floorTile" | "wallTile" | "ceilTile" | "floorRot" | "wallRot" | "ceilRot" | "topTile" | "topRot" | "water" | "topH"
// The rotation layers are absent in files saved before project 13 / level file 8 / game export 9 and load as zeros.
// The top layers are optional with no version bump (game export 10): absent = zeros, so an older level has no tops (None everywhere).
// `water` is optional with no version bump: absent = zeros (dry). An older editor or runtime ignores it.
// `topH` too: absent = zeros (automatic).
// Texture stack limit: the tile layers are bytes, so Project.tiles holds at most 255 stacks; the brush adds at most 254 (tileIndex),
// keeping 255 free for the top layer's None. A project already holding 255 stacks keeps them (floor/wall/ceiling read 255 as stack 255), but a top value of 255 is always None:
// painting a top with that 255th stack writes 0 (inherit) instead. A level file may hold at most 254 stacks.
```

```ts
interface Room {
  id: number;
  name: string;
  type: "none" | "hall" | "corridor" | "bedroom" | "workshop" | "storage" | "kitchen"
      | "library" | "shrine" | "crypt" | "treasury" | "prison" | "cave";
  color: string;          // a hex colour (normally from the level palette), editor display only
  description?: string;   // optional flavour text, carried into the game export
}

// A snapshot of atomic-core's room graph, taken when the level was generated (src/model/roomGraph.ts).
// Painting, filling and pasting don't change it; deleting a room in the Rooms panel prunes it (same undo step).
interface LevelGraph {
  generator: "bsp" | "cellular";
  seed: number;                              // the seed atomic-core used
  options: Record<string, number | boolean>; // the knobs it was generated with (BSP: minRoomSize, maxRoomSize, corridorWidth; cave: fill, vaultedCeiling, sunkenFloor)
  rooms: RoomGraphNode[];
  startRoomId: number;                       // the generator's start room, 0 = none (pruned)
  endRoomId: number;                         // the generator's end room, 0 = none (pruned)
}

interface RoomGraphNode {
  id: number;                                // an editor room id, 1-255
  kind: "room" | "corridor";                 // "corridor" only for the shared Passage room
  rect: { x: number; z: number; w: number; h: number }; // bounding box in cells, as generated
  connections: number[];                     // a room: the rooms atomic-core joined it to; the Passage: every room its cells touch. Sorted, unique, never its own id
}
```

## 3d Invariants

Invariants maintained by the editor:

- At most one `playerStart` exists per project. Placing a new one removes any other.
- `props.effects` is cleaned on load (project and level file): unknown types, unknown keys and entries past 8 are
  dropped, settings are clamped, a bad colour resets to its default, missing or duplicate ids are renumbered, and a
  stack that cleans to nothing is removed. Absent stays absent; there is no version bump.
- `props.deathEffect` is cleaned on load (project and level file) the same way (`normaliseDeathEffect`): duration and
  settings clamped, a bad colour reset to its default, good ones lowercased, unknown keys dropped; a value that isn't an
  object, has an unknown type or `"none"`, or sits on anything but a monster, the player start or a destructible
  billboard decoration (`destructible: true` and Display as billboard; `canHaveDeathEffect` in
  `src/model/deathEffects.ts`) is removed. Absent stays absent; there is no version bump.
- `props.dialogue` on an NPC is cleaned on load (project and level file) by `normaliseDialogue`
  (`src/model/dialogue.ts`, through `cleanNpcDialogue`) to a `DialogueFlow`. The runtime cleans it the same way on every
  talk, so older game exports still play. Anything that is neither an object nor an array becomes the empty flow `{
  lines: [], nodes: [], start: { x: 0, y: 0 }, end: { x: 1040, y: 0 } }`. **An old line array still loads**: each line's
  `condition` text (the old grouped syntax, `|` = OR of groups, `,` = AND of door-syntax entries `key` / `key=value` /
  `key>=n`, cut to 500 chars) is converted to nodes: `key` becomes an "is set" comparator, `key=value` an `=`
  comparator, `key>=n` a `≥` comparator; a group of several entries becomes an AND gate, several groups an OR gate over
  them. Malformed entries are dropped, as the old parser ignored them, and text with no valid entry becomes an OR gate
  with no inputs, which never holds, as before. Converted lines are laid out automatically (lines in a column at x 640,
  200 apart). In the object form, `nodes` are cleaned (unknown kinds and non-objects skipped, at most 64, a missing,
  blank or duplicate id gets the lowest free `nN`, a bad op becomes `set`, a value that isn't a token value becomes
  `null`, gate inputs naming no node, the gate itself or a duplicate dropped, at most 16; loops are kept and never
  hold); a line's `when` naming no node becomes `null`; positions are rounded, and missing ones get the automatic layout
  or the default Start / End positions. For the lines in both forms: non-object lines and choices are skipped; lines
  past 64 and choices past 4 are dropped; a missing, blank or duplicate id gets the lowest free `lN` (explicit ids win);
  long text is cut to its limit; a choice with a blank label is dropped; a token with a blank key or an unknown op
  becomes `null`, and a value that isn't a string, finite number or boolean becomes `null`; `goto` is trimmed, blank =
  `null`. A missing `opening` reads as true, and `choicesAt` is rounded, or `null` when it is malformed or the line has
  no choices. `choicesOf` is kept only when it names another line that has choices and no `choicesOf` of its own: the
  line then gets a copy of that line's choices; otherwise it is dropped and the line keeps the choices it has. `next` is
  trimmed, and left out when blank, malformed or beside choices. `branches` are cleaned like nodes (at most 64; an id
  that is missing, blank or taken by a line or another branch gets the lowest free `bN`, a bad op becomes `eq`, texts
  are trimmed and cut to 400, a blank `yes` or `no` becomes `null`) and left out when there are none; `startBranch` is
  kept only when it names one. **Charts from before `opening`** (no line has the field, in either form) then get their
  safe lines taken off Start (`opening: false`): let A be the first line with no condition and no Once; a line after A
  leaves Start when the choices of A or of a line before it lead to it, directly or not. Talks never got past A, so the
  same lines play as before. When any line has the field the author's choice stands and nothing is taken off; cleaning
  writes the field on every line, so this runs once. It never throws. There is no version bump.
- Links reference objects on the same level. Deleting an object deletes its links. NPCs are never link sources or
  targets (section 6.5).
- A trigger may hold several links to one target (say `enter: open` and `leave: close`), but never two with the same
  event and action.
- Painting with a room id that has no `Room` entry creates the entry.
- Room types are informational at runtime. In the editor they choose what **Furnish…** puts in a room (4.6).
