[Documentation index](../../DOCUMENTATION.md)

## 9.1 Atlas composition

The active atlas is assembled by `createAtlasBundle`. It runs atomic-core's `loadMultiAtlas` over the generated
placeholder sprites, the Roguelike tile sheet, the item sheet and the ASCII glyph pack (below), then the composited
texture pack. Later sources take precedence on name collisions. A pack tile named after a placeholder therefore replaces
it throughout the editor, preview and export.

| Placeholder name | Used for |
| --- | --- |
| `SB_WALL`, `SB_FLOOR`, `SB_CEIL` | Default surfaces |
| `SB_PLAYER_START` | Player start |
| `SB_STAIRS_DOWN`, `SB_STAIRS_UP` | Stairs |
| `SB_MONSTER` | Monsters |
| `SB_DECOR` | Furniture |
| `SB_TRAP_<trapType>` | Each trap type, e.g. `SB_TRAP_darts` |
| `SB_BLANK` | A fully transparent sprite. Also used in play for a billboard whose look is "none" (`null`; see "No sprite" below), so the object keeps a placement. In the preview and runtime, a blade (`axeBlade` or `serratedDisc`) with a blank `sprite` draws this while at rest, so it is invisible until it swings; the editor views keep the `SB_TRAP_<id>` marker. It can appear as a `spriteMap` tile in exported `objectPlacements` (see the export section), so host atlases must contain it (draw nothing) or skip it |
| `SB_TRAP_axeBlade_mid`, `SB_TRAP_axeBlade_full`, `SB_TRAP_serratedDisc_mid`, `SB_TRAP_serratedDisc_full` | The 1/3-extended and extended frames of the blades |

In addition:
- **ASCII glyph pack.** `src/assets/asciiAtlas.png` and `asciiAtlas.json` hold 253 code page 437 glyphs, 64x64 each (the
  IBM BIOS 8x8 font at 8x, white on transparent), named `ascii/NNN` (decimal code, 3 digits; 0x00, 0x20 and 0xFF are
  left out; `ascii/064` is "@"). A glyph billboard at scale 1 is one cell wide and one cell tall. They are a built-in
  source packed before the user pack (`asciiSource()` in `src/engine/placeholderAtlas.ts`), so they are in every atlas
  the editor and the runtime (`Roguelike.load`) build, and a user pack tile of the same name replaces one. They are
  plain sprites: they work wherever a sprite name is accepted, are included in the baked mirrored copies (always) and
  the rotated copies (on demand, see the rotated copies item), are shaded by the normal lighting (no `light<n>` copies),
  and are not offered as wall, floor or ceiling textures. The Inspector's sprite picker lists them under the "ascii"
  group, labelled like `@ 064` (searching `064` or `@` finds one). With their mirrored copies the atlas stays 2048x2048
  (measured: about 1220 of 2048 rows with the committed empty tile and item sheets); glyph rotations are baked only for
  a glyph an object rotates, like the Roguelike sheet. `npm run bake:ascii` rebuilds the two files from
  `src/assets/fonts/Bm437_IBM_BIOS.FON`; the outputs are committed, and the PNG is exempted from the `src/assets/*.png`
  ignore rule. The glyph art is CC BY-SA 4.0 (VileR). A host that ships the atlas PNG with a game must carry the same
  credit and licence (`src/assets/LICENSE-ascii-atlas.txt`); the game export's `credits` field carries the credit line
  in every export (the floating numbers always draw from these glyphs, so any exported game can show them).
- **Item sheet.** `src/assets/items.json` and `items.png` (the item art, frames named `items/<gp> <name>`, e.g.
  `items/0250 dwarf guard armor`; `{v}` in a name marks a valuable) are packed as they are, so the same names work in
  the editor's sprite pickers, as floor-item billboards and as a game's UI icons (`SpriteAtlas` can read the same
  JSON). `items l1.png`, `items l2.png` and `items l3.png` are the same sheet drawn darker for light bands 1–3, at the
  same frame positions; they're packed as `items/light<n>/<name>` and hidden from sprite pickers. Since those names
  don't follow the tiles' `tiles/light{n}/{name}` pattern, `ITEM_BRUSHES` (in `src/engine/placeholderAtlas.ts`) hands
  them to atomic-core's `paletteBands.brushes` (`firstPersonView` and the editor view):
  `{ "items/<name>": ["items/<name>", "items/light1/<name>", "items/light2/<name>", "items/light3/<name>"] }`.
  Billboards go through the same variant table as tiles, so floor items darken with distance; a missing band copy falls
  back to the brighter one. A UI icon always uses the base frame (`ItemFound.sprite`). The art is not in the
  repository: the committed `items.json` is empty, a local `tileAtlas.png` is git-ignored, and without it the blank
  `src/assets/blankAtlas.png` is used, so sprites show as placeholders and ASCII glyphs.
- **Surface roles.** "Use as Wall/Floor/Ceiling" assigns the pack's surface roles, which take precedence over
  `SB_WALL`/`SB_FLOOR`/`SB_CEIL`. "Use as Top" sets the pack's Top role (`TileRoles.topTile`), the default top texture
  for levels with no Top default. It has no placeholder: with no tile used as Top (absent or `""`, and the built-in
  placeholder pack), tops default to None, so an older project draws none.
- **Per-object sprites.** Any object whose `props.sprite` is set uses that atlas name instead of its placeholder.
  Stairs, furniture, monsters, loot and every trap or trigger (except doors, which have their own frame and pane) expose
  this in the Inspector as a sprite picker.
- **Sprite picker.** Every sprite and texture field, also in New game and the preview's debugger, is a button with the
  sprite's picture and name that opens the same window. Folders are on the left with their sprite counts, and below them
  is a large preview of the sprite under the pointer or highlight, with its full name and size in pixels. The search
  looks in every folder until one is clicked. The arrow keys move the highlight, Enter chooses it and Esc closes only
  this window. The last 12 sprites chosen are listed as **Recent**. Recent sprites and the thumbnail size are kept in
  the browser, not in the project. The rules are in `src/components/controls/spritePicking.ts`.
- **No sprite.** Every sprite param (`sprite`, `midSprite`, `extendedSprite`, `brokenSprite`, `onSprite`,
  `pressedSprite`, `openedSprite`, a placed Item's `sprite`) can be set to **(none)** in the Inspector, which stores
  `null` in `props` (kept as `null` in saved projects and exports; blank `""` keeps meaning placeholder or default art,
  so older projects are unchanged). Doors' `frame`, `pane` and `lockedPane` (unlike a door's `openPane`, where none
  means the pane slides) and the catalogue's `ItemDef.sprite` can't be none. In play a `null` look draws nothing, but
  the object still works (a trap still triggers, a monster still fights, a chest opens; a no-sprite monster is an
  invisible attacker). In the editor the object keeps its normal placeholder marker so it can be selected. A placed Item
  with `sprite: null` is on the floor (`ItemFound.noSprite: true`, `sprite` still the catalogue or coin sprite) but not
  drawn. Hosts reading `session.level` object props will see `null` where a sprite was cleared. The preview debugger's
  prop editor has a "none" checkbox next to each sprite field. Internally `spriteForObject` returns `null` for "nothing
  to draw" (never `""`); for a tripwire a blank or `null` sprite also returns `null` in play.
- **Second looks.** Some objects swap sprites in play: loot shows `openedSprite` once looted, a lever shows `onSprite`
  while it's on (and from the start with `startsOn`), a light shows `onSprite` while it's lit (blank = `sprite`), and a
  wall button shows `pressedSprite` for 400 ms when pressed. Items on the floor use their own sprite or an
  `SB_ITEM_<kind>` placeholder (section 7.4). Blank uses the `SB_LOOT_OPEN`, `SB_TRAP_lever_on` or
  `SB_TRAP_wallButton_pressed` placeholder. Blades have three looks (`sprite`, `midSprite`, `extendedSprite`) that play
  in sequence once triggered; a blank `midSprite`/`extendedSprite` uses, for the axe, its default art
  (`tiles/light0/axe_mid` / `axe_left`); for the disc, the plain `sprite` if set, else its `SB_TRAP_<id>_mid` / `_full`
  placeholder. A blank `sprite` (at rest) draws `SB_BLANK` in play. A `null` (none) look draws nothing: `null`
  `midSprite`/`extendedSprite` skip that frame (no fallback to the default art or the recessed sprite), a `null`
  `sprite` paints no slot decal, a `null` `brokenSprite` shows nothing once broken, and a `null`
  `onSprite`/`pressedSprite`/`openedSprite` makes the lever, button or chest draw nothing while in that state (a looted
  chest with a `null` `openedSprite` disappears). A broken blade (7.3) shows its `brokenSprite`, or the at-rest look
  when that is blank, and no longer animates; the editor never shows the broken look. Art convention for the disc: put
  the wall side of the art at the sprite's centre, so it grows outward as the frames go 0, 1, 2. (As a camera-facing
  billboard it can't grow sideways out of the wall, so the frames read as the disc rising out of its slot.)
- **Resting on the floor.** Every billboard (furniture, monsters, loot, stairs, billboard traps and floor items) rests
  its lowest opaque pixel on the floor, including raised floors, whatever the sprite's size, pivot, transparent bottom
  rows or `scale` (a larger scale grows the sprite up from the floor, or down from the ceiling for a ceiling-anchored
  blade; `scale` is part of the grounding maths). The editor's upright view, the preview, the runtime and the game
  export's `objectPlacements` all work out the placement's `offsetY` for this (`groundOffsetY` in
  `src/engine/liveLevel.ts`), and an object's own `offsetY` (the Inspector's height) raises or lowers it from there. A
  placement's `meta.offsetY` keeps the object's own value. A swapped look (opened loot, a lever, a pressed button, a
  blade frame) is grounded again, in case the new sprite is a different size. A billboard with `anchor: ceiling` (the
  Giant Axe Blade's default) hangs instead: its topmost opaque pixel touches the ceiling (`ceilingOffsetY`, the mirror
  of `groundOffsetY`, recomputed for every frame; `meta.anchor` records which), with the object's own `offsetY` added on
  top. `objectPlacements` uses the same offset. Without this, atomic-core only stands a 64 px sprite with a 0.5 pivot on
  the floor: it puts the billboard (1 − pivot.y + offsetY) cells up and draws it (h/64) cells tall around that, so
  smaller sprites float.
- **Display as.** Every object except doors, the axe blade (always `billboard`), the tripwire and the illusory wall has
  `display` (the illusory wall's `sprite` is a wall texture, not an object sprite; its editor marker lies on the floor):
  `billboard` (an upright sprite), `floor` or `ceiling` (the sprite laid over each of its footprint cells, turned by its
  facing plus Rotate), or `wall` (over the wall behind it, opposite its `facing`; nothing is drawn if there is no wall
  there, except a checkpoint, which falls back to a billboard when its mount cell is not solid; a host drawing exported
  levels itself must apply the same rule). A wall sprite is always drawn upright: `facing` only picks the wall (its
  opposite) and no longer turns it (older versions turned it sideways or upside down on east, south and west walls;
  saved levels simply get the fix). Surface sprites cover the whole face like a brush texture layer, so transparent
  pixels show the surface underneath, and are drawn with atomic-core `addLayer()` layers (up to 4 stacked on one face).
  Defaults: wall-mounted traps (lever, wall button, darts, statue projectile) use `wall`; rotating pieces and
  released/illusory monsters use `billboard`; other traps and triggers use `floor`; the serrated disc uses `billboard`;
  stairs, furniture, monsters and loot use `billboard`. Billboard objects with a wall footprint (the serrated disc) are
  pinned to the edge of the wall they are mounted on (`wallMountOffset` in `src/engine/liveLevel.ts`, about 0.45 of a
  cell from the centre, added to the object's own `offsetX`/`offsetZ`) instead of being painted on it; setting its
  `display` to `wall` by hand gives the flat wall decal instead. The pinned disc still turns to face the camera;
  atomic-core can keep a sprite at a fixed angle (`forcedYaw`, used by the axe blade), so the disc could be fixed to its
  wall the same way later. The straight-down editor view shows every object as a floor marker (turned by its Rotate);
  the tilted view, preview and export draw them as set.
- **Tripwire rendering.** A tripwire (from its cell to `to`) is drawn in the 3D view always upright and pinned along its
  `facing` (it never turns toward the camera), for every facing. With a `sprite` set, the sprite is repeated in every
  cell the wire covers (one double-sided placement per cell, ids `<id>#cell<n>`). With a blank or `null` sprite a line
  is drawn instead, edge to edge (from the outer edge of the first cell to the outer edge of the last) at ankle height
  (about 0.12 of a cell), in `lineColor` and `lineWidth` (an invalid colour or width falls back to the default or the
  nearest of 1 to 8). A tripwire with no `to` draws no line. It follows the usual hidden rules: not drawn while `hidden`
  until revealed (spotted or set off; a hidden tripwire that fires but re-arms stays drawn), `setShowHidden(true)` shows
  it, and the editor's 3D view always draws it at full strength. A snapped tripwire is not drawn at all (neither sprite
  nor line): snapped means `spent` (a `once` tripwire that fired) or `activations` has reached a set `maxActivations`.
  That is kept across level revisits and `rebuild()` (derived from the simulator state, also after `patchObject`) and
  cleared by `restart()`. In play a tripwire (sprite or line, revealed hidden ones included) is also drawn only while
  the party stands in, or orthogonally next to, a cell it covers (then the whole wire shows); distance only, no line of
  sight. It is updated on moves, arrivals, teleports, checkpoint restores and rebuilds, not on turns in place; the
  editor's 3D view always draws it. The line is drawn in its exact colour with no distance light or fog (sprites keep
  the normal shading). `LiveLevel.setSnapped(id, snapped)` and `LiveLevel.setPartyCell(x, z)` are the engine hooks
  behind this (the session calls both itself). A host drawing exported levels itself should follow the same rules. The
  Inspector's colour field is a new param type, `color`, in the registry's `ParamType`.
- **Rotate.** Every object that has `display` (traps and triggers other than blades, doors and the tripwire; stairs;
  furniture including signs; monsters; loot) also has `rotate`: `"0"` (default), `"90"`, `"180"` or `"270"`, degrees
  clockwise as the player sees it; anything else is 0. Spike traps use the same `rotate` key. It turns a `wall`, `floor`
  or `ceiling` sprite through atomic-core's face rotation (on a floor or ceiling it adds to the turn from `facing`; on a
  wall it is the only turn), and a `billboard` by drawing a pre-rotated copy of the sprite. The axe blade, the serrated
  disc, the tripwire, doors and floor Items have no Rotate. A sliding blade's slot sprite has its own `slotRotate`. The
  atlas bakes the 90/180/270 copies on demand (see below). A `null` ("none") sprite is never rotated.
- **Rotated sprite copies.** The atlas holds copies named `<name>~rot90`, `<name>~rot180` and `<name>~rot270` (turned
  clockwise; `SB_BLANK` and none-sprites are never rotated). They are baked on demand: always for every placeholder and
  texture-pack sprite (not the ASCII glyphs) and the Roguelike spike and sawblade art, and for any other Roguelike tile
  or item sprite (with all its light levels or light bands, so distance shading still finds them) only when an object
  that draws it as a billboard has a non-zero Rotate, including its alternate looks (a destructible object's damaged,
  low HP and destroyed sprites, opened loot, a lever on, a pressed button, blade frames, the broken sprite).
  `rotatedNamesNeeded` in `src/engine/placeholderAtlas.ts` lists them, and `createAtlasBundle` takes the list. The
  editor rebuilds its atlas shortly after an edit adds a new rotated sprite (it never shrinks), so for a moment the
  billboard shows unrotated; the runtime (`Roguelike.load`) builds its atlas from the loaded levels, so it has them from
  the start. A project with no Rotate set keeps the small atlas (2048x2048 before a texture pack). The ASCII glyphs
  follow the Roguelike tiles: their `~rot<deg>` copies are baked only for a glyph an object rotates (their `~flipX`
  mirrors always are), because baking all 253 glyphs three ways would push the atlas to 4096x4096. `ITEM_BRUSHES` is
  extended with the rotated item names that atlas has baked. They are not offered in sprite pickers. A billboard with
  Rotate set exports its `spriteMap.layers[0].tile` as the `~rot<deg>` name when the editor's atlas has it (else the
  plain name); a host that builds its own atlas must bake these copies for any sprite used by a rotated billboard, or
  draw the plain sprite.
- **Sprite size.** Billboards and markers are sized from the sprite's native pixel dimensions.
- **Sprite facing.** A sprite's `facing` tile attribute (`"left"` or `"right"`; see 9.2) says which way its art already
  looks. Idle sway and the on-screen glide direction (section 8) read it through `spriteAttributes(name)` on the atlas
  bundle to decide whether a moving monster or decoration needs to flip: no attribute (placeholders included) means
  `"right"`. A monster or decoration's own `artFacing` prop (`auto`/`left`/`right`, default `auto`) decides whether it
  flips at all: `auto` flips to face the way it moves, using the attribute; `left` or `right` pins the sprite as drawn,
  so it is never mirrored (idle sway, glides and the attack frame alike).
