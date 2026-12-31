[Documentation index](../../DOCUMENTATION.md)

## 10 File formats

## 10.1 Project file (`*.Roguelike.json`)

This is the editable source of truth, read by **Open**. **Save** puts it in a zip, with its sounds and images as files
(section 10.3); older versions saved it as below.

```ts
interface SerializedProject {
  format: "Roguelike-project";
  version: number;
  meta: ProjectMeta;
  brushes: Brush[];
  items?: ItemDef[];     // v3; absent in v2 files (loads as [])
  skies?: SkyDef[];      // v15; the images are PNG data URLs, so a detailed sky adds 0.5 to 1 MB
  sounds?: SoundDef[];   // optional, no version bump; { name, data }: the file name and an audio data URL
  sfx?: ProjectSfx;      // optional, no version bump; the sound effects by event id (section 11.10)
  music?: ProjectMusic;  // optional, no version bump; the pieces of music and the default one (section 3a)
  startLevelId: string;
  levels: Array<Omit<Level, "cells"> & {
    cells: Record<LayerKey, string>; // base64; floorRot/wallRot/ceilRot added in project 13 (absent = zeros); topTile/topRot/water/topH optional, no version bump (absent = zeros)
  }>;
}
```

Each layer is the base64 encoding of its typed array's bytes. `floorH` and `ceilH` are `Int8Array`, stored as
two's-complement bytes. Loading rejects files whose `version` is newer than the editor, and layers whose length is not
`width * height`. Project version 6 changed what `facing` means on wall objects (it was the wall they sit on, it is now
the way they face, mounted on the opposite wall): files older than 6 are migrated on load by `flipWallFacing` (adds 2
mod 4 to `facing` on every wall-footprint or Display-as-wall object, except teleporters and checkpoints, whose Facing is
the way the party faces on arrival or restore, and which stay skipped even now that a wall-displayed checkpoint is
mounted opposite its Facing; a project saved earlier with a wall-displayed checkpoint now draws it on the opposite edge,
or as a billboard, with no migration), so saved levels look and play as before; open and re-save to store version 6. The
flip is a separate versioned pass and never runs on version 6 data. Project version 7 changed the palette: room colours
that are exactly an old DawnBringer hex are migrated to the nearest Roguelike palette colour on load (once, for files
older than 7; other colours are kept). Project version 8 made every default sprite scale 1 (billboard traps used 0.6):
files older than 8 get an explicit `scale: 0.6` on every billboard trap (not blades, doors or surface-displayed traps)
that has no stored scale, once on load by `legacyTrapScale`; saved stairs grow to 1. Project version 9 added the
illusory wall's `blocksMovement`: older projects get `blocksMovement: false` on every illusory wall that has none, once
on load by `legacyIllusionBlocks`, so saved walls stay walk-through. Project version 10 added the optional
`Level.background` (older projects load with it unset; a value that is not a palette colour is dropped on load by
`normaliseBackground`). Project version 11 (level file 6, game export 7) reworked the illusory wall: its `sprite` is now
the wall texture and `startsRevealed` is new, so older files get, once on load by `legacyIllusionReveal`,
`startsRevealed: false` on every illusory wall that has none and lose its `hidden`, `display`, `rotate` and `sprite` (it
uses the level's default wall texture; it still blocks and plays as before, and is no longer spotted). Level files
(`LEVEL_FILE_VERSION` 6) and game exports (version 7) do the same for older files (and the scale step above); the
runtime fills in the 0.6 on a copy of an older bundle, as it does for v2 facing. Project version 12 (level file 7, game
export 8) added the trap `magical` param (section 6.2): older files get, once on load by `legacyMagicalTraps`, the
type's default (`true` for glyphs, teleporters, flashes of light and Illusory monsters, else `false`) on every trap that
has no boolean `magical`, except illusory walls, so the Inspector shows what the runtime does; explicit values are kept.
Level files older than 7 and game exports older than 8 (on a copy, after the steps above) get the same. Project version
13 (level file 8, game export 9) added the `floorRot`, `wallRot` and `ceilRot` cell layers and the brush rotation
toggles: older files have no rotation layers and load them as zeros (nothing looks different; no migration), and each
rotation byte is masked to 0–3 on load. Project version 14 added the optional `ItemUse.empty` and changed `use.heal` to
a shared pool of HP points: on load, files older than 14 get `use.empty` on the atlas healing potions (matched by id or
sprite; `addEmptyBottles` with a table of potion to empty-bottle ids, adding the empty-bottle items to the catalogue if
missing; an item that already has `empty` is kept). It also added the optional `ItemDef.thrown`: the same step gives
`item_0020_bottle_of_poison` and `item_2500_philter_of_love` (by id), when they have no `thrown`, kind `consumable`,
`thrown` (poison / charm) and `use.empty` when missing (the empty medium bottle / the empty philter bottle, added to the
catalogue if missing; `applyAtlasThrown` in `src/model/quality.ts`), leaving name, sprite and value alone. A project
already saved at version 14 before `thrown` existed doesn't get it: set Thrown and Becomes on the two items by hand in
the Items panel. Level files and game exports are unaffected (they carry `thrown` through `normaliseItem`). Project
version 15 (level file 9, game export 11) added open sky cells (`ceilH` -128), `skies`, `Level.skyId` and
`Level.skyWalls`, all optional: older files have none and look the same, with no migration. The version went up so that
an older build refuses the file: it would draw a sky cell as a very tall shaft. On load `normaliseSkies` keeps skies
with a unique id and PNG data URLs, at most 16; a `skyId` that names none of them is dropped, and `skyWalls` is rounded
and clamped to 1–4 (0 or anything else is dropped). `Level.hideOuterWalls` (no version
bump) is kept only when it is `true`, also in level files and game exports. `Level.rain` (no version bump) is cleaned by
`normaliseRain` in all three: anything but an object is dropped, and missing or bad fields get the defaults.
`coins` (project and game export, no version bump) is cleaned by `normaliseCoinLook`: malformed bands and repeated
amounts are dropped, and a missing part gets the default; it is absent when it equals the default. `Level.maxStep` (no
version bump) is rounded and clamped to 0–128 in all three; anything but a number is dropped, which means no limit. The
texture pack is a file beside it in the zip: the optional `texturePack` (`{ id, name }`, no version bump, dropped on
load without a string id and name) only says which one the project is made with (section 9).

`ItemDef.tint`, `ItemDef.tintStrength` and `ItemDef.effects` (written only when set, cleaned by `normaliseItem` on load;
no version bump; the exported catalogue carries them), `ItemDef.variableQuality`, `ItemDef.article`, `ItemDef.use` and
`Level.depth` (section 3) are optional and absent in older files. So is `ItemDef.gear` (section 3b): no version bump; an
older editor that opens and saves a project drops it. `Level.ambientLight` (project, level file and export) and a
decoration's `light`, `lightColour`, `lightBrightness`, `lightRadius` and `lightStartsOn` props are optional with no
version bump or migration: without them a level is fully lit, and an older build shows it so. An `ambientLight` is
clamped to 0–1 on load, and dropped when it is 1 or not a number. A `depth` that isn't an integer 1–99 is dropped on
load. New projects start with the atlas catalogue; the old premade starter set is gone. **Version 5 migration:** in a
project saved before version 5, the item-atlas catalogue replaces every item that isn't an atlas item (the old starter
set and hand-made items alike; `migrateToAtlasItems` in `src/model/quality.ts`). Atlas items already in the catalogue
(matched by id) keep their saved edits, and the missing atlas items are added. References to removed items are cleaned
up: loot `itemIds` and door `keyItemIds` drop them (so a door keyed only to a removed key opens only by link or token),
and placed Item objects that used one are removed, with any links to them. From version 5, hand-made items are kept.
Placed Item objects (`kind: "item"`, section 5) are ordinary `PlacedObject`s with
`props: { itemId, gold, sprite, notes }`; files without them need nothing. Checkpoints (6.3) don't change the format
either: a checkpoint is an ordinary trap object (`kind: "trap"`, `trapType: "checkpoint"`,
`props: { name, range, sprite, ... }`). An older runtime playing a newer export sees an unknown trap type, draws its
unknown-trap placeholder and does nothing with it. Rest points (6.3) are the same: an ordinary trap object
(`trapType: "restPoint"`, `props: { name, turns, turnMs, heal, uses, ambushChance, sprite, display, ... }`) whose ambush
templates are ordinary links (`any`/`activate`) to monsters; no new project or level field, no version bump and no
migration.

Sprite effect stacks are stored in each object's `props.effects` (section 3): no new project field and no version bump.
Older projects load unchanged; a project with effects opened in an older editor keeps the key in `props`, which it
ignores. Loading cleans the stacks (section 3 invariants), and the level file import does the same.

The floating-number settings are the optional `gameplay.floatingNumbers`, `floatingDamageColour`, `floatingHealColour`
and `floatingNeutralColour` fields (section 3): no version bump and no migration step. A file without them loads with
the numbers on and the default colours (so existing games show numbers the first time they are played);
`deserializeProject` runs `gameplay` through `gameplayWithDefaults`, which keeps `floatingNumbers` only when it is
exactly `false` and drops any colour that isn't a `#rgb` / `#rrggbb` string (lowercased to `#rrggbb`). `true` is never
written. A project with the fields opened in an older editor keeps them in `gameplay`, which that editor ignores.

Death effects are stored in a monster's `props.deathEffect` (section 3) the same way: optional, no version bump, cleaned
on load (project and level file import; a bad value is dropped or fixed rather than failing the load). Older projects
have none, so every monster is removed at once as before; an older editor keeps the key and ignores it.

`sfx` and an object's `props.sounds` (section 11.10) are optional too, with no version bump: `normaliseProjectSfx` and
`normaliseObjectSounds` clean them on load (unknown events and bad names are dropped, numbers clamped). Older projects
are silent until something is assigned. So are the project's `music`, a level's and a room's: `normaliseMusic` drops a
piece that undersong can't play, and a level's choice of a piece that isn't there. A level file carries `props.sounds`
and the choices of music, but no sound files and no pieces; an unknown piece becomes the default.
`Level.musicPick` (what a level plays of its piece) loses the stems that the piece doesn't have, and goes when none is
left.

A monster's `props.attackEvery` (section 7.5 "Cadence") is optional, with no version bump: on load a monster without it
whose `speed` is above 1 gets the same number, so it stays slow at both. An older editor ignores it.

NPCs (`kind: "npc"`, section 5) are additive too: older projects have none and load exactly as before, and no version
bump. Their props read with defaults when missing (movement `tether`, leash 3, room 0, speed 2, dialogue none), and
`props.dialogue` is cleaned on load (project and level file import) by `cleanNpcDialogue` / `normaliseDialogue` (section
3 invariants; malformed = `[]`, never fatal). A dialogue line's `opening`, `choicesAt`, `choicesOf` and `next` are
optional, again with no version bump. An older editor drops them and shows every line on Start again, and it keeps only
the first 32 lines; if it saves, loading here takes the safe lines off Start again, but a reply that isn't safe is back
on Start. The same goes for `branches` and `startBranch`: an older editor drops them, and warns that what led to a
branch leads to a missing line. An older editor that only lacks `choicesOf` shows a shared choices block as a separate
copy per line. An older editor from before NPCs rejects a level file holding an NPC ("unknown kind").

`levels[].graph` (the generated room graph, section 3) is optional with no version bump: absent on hand-made levels and
in older files. `deserializeProject` cleans it with `normaliseLevelGraph` (`src/model/roomGraph.ts`): bad nodes and
later duplicates of an id are dropped, connections are cleaned (integers 1–255, never the node's own id, deduped,
sorted), nodes are pruned to the level's `rooms` and connections to the surviving nodes, a start or end id that is gone
becomes 0, and the graph is dropped when no node is left. A level file carries it the same way (`level.graph`, cleaned
on parse and pruned to the file's rooms; an overwrite or append import takes the file's graph).

Gas clouds changed the gas trap (section 6.4) to one cell. An unversioned per-object fix (`legacyGasTrap` in
`src/model/serialize.ts`, run by `migrateObjects` for project files and level file imports) drops an older gas trap's
`area`, end node `to` and `lingerTurns` prop; it only acts on that old shape, so it is safe on every load, and there is
no version bump. Its new `cloudSize` and `fadeTurns` props are absent in old data and read as their defaults (9 and 6).
Game exports get the same fix in `parseGameExport` (section 10.2). Old area gas therefore changes shape: it puffs a
cloud from its anchor cell.

### Level file (`<level-name>.Roguelike-level.json`)

The Level tab's **Level file** panel has **Export level** (the active level, as a zip: section 10.3) and
**Import level**. The runtime and `.game.json` are unaffected.

```ts
interface SerializedLevelFile {
  format: "Roguelike-level";
  levelFileVersion: number;               // LEVEL_FILE_VERSION (9)
  level: SerializedLevel;                 // as in a project file; floorTile/wallTile/ceilTile/topTile index into `tiles` (a topTile of 255 is None and stays 255); floorRot/wallRot/ceilRot/topRot are copied as they are (not remapped); absent top layers = zeros
  tiles: string[][];                      // only the texture stacks the level uses, in first-use order (0 = default)
  items: ItemDef[];                       // only the items the level references (loot itemIds, Item objects, door keyItemIds), plus the empty bottle (use.empty) of each
  levelNames: Record<string, string>;     // destination level id to its name in the source project
  sky?: SkyDef;                           // the level's sky with its images; level.skyId is its id (if they differ, both are dropped)
  sounds?: SoundDef[];                    // the sounds its objects play
}
```

In a level file, `level.defaultTextures` is optional: it must be an object if present (otherwise the file is rejected),
unknown keys are ignored, and names must be 1 to 128 characters (others are dropped). On import, a default texture the
project's atlas doesn't have is dropped with a warning (shown in the overwrite confirm and the status line) and that
surface falls back to the pack default; an overwrite import takes the file's defaults.

`level.background` is optional (a v4 file has none): a `#rgb` / `#rrggbb` string (stored lowercase `#rrggbb`; `#000000`,
the default, is stored as unset), otherwise it is dropped silently; an overwrite import takes the file's value (none
clears the target's). The colour is set per level in the Level Settings panel and is used by the first-person preview,
play and the runtime only, not the top-down editor. `level.palette` is optional too (no version bump): an array of hex
colours, cleaned on load (entries lowercased, invalid entries and duplicates dropped, cut to 255), and dropped when
nothing valid is left, so the level uses VGA 16. An import (overwrite or append) takes the file's palette.

The level's sky comes with it. If the project already has a sky with the same six images, the level uses that one.
Otherwise the file's sky is added, under a new id when its own is taken. If the project already has 16 skies, the level
comes without its sky, and the confirm and the status line say so. Overwriting a level takes the file's sky and
`skyWalls`, or none.

Import matches by level name (case-insensitive, trimmed). A match is replaced after a confirm, keeping its id, tab
position and depth; this can't be undone, and the confirm warns when it would remove the project's only player start.
Otherwise the level is appended with a new id (and fresh object and link ids, so they can't clash with another level's)
and the file's depth, and made active. If the imported level ends up with the project's only player start, it becomes
the start level. Stairs and teleporter destinations to the level itself are remapped to its new id; others are kept when
the same level id or a same-named level exists in the project, and cleared (with a warning) when not. Identical items
are reused, missing ones added, and a same-id item with different content keeps the project's version. Texture stacks
are reused when identical or appended, with the cell layers remapped. If the file has a player start and another level
already has one, you choose which to keep (cancelling cancels the import). Level files older than version 2 have their
room colours migrated like a version 6 project. Files with a newer `levelFileVersion`, project files and malformed files
(including objects, area cells or end nodes that aren't whole-number cells inside the level) are rejected with an error
message.
