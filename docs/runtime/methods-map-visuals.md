[Documentation index](../../DOCUMENTATION.md)

## 11.5f Game methods: map, palette and fluid

### `getDungeon()`

The current level's atomic-core `DungeonHandle` (`null` while a level loads): cell data (`getCell(x, z)`), `doors`,
`objects`, `rooms`, `outputs`, `width`/`height` and so on (see atomic-core's `DungeonHandle` type). A new handle is made
for every level, so don't keep one across `levelchange`; call `getDungeon()` again. Reading is safe. Changes made
through it (opening doors, moving or painting things) bypass the trap simulator, so the runtime's state can drift out of
sync: for example, a door opened through the handle isn't something a trap knows about, and pushed-furniture positions
aren't updated.

Prefer `send`/`fire` where a Receiver can do the job. Idle sway, the glide-facing hook and the attack lunge (section 8)
are renderer-only cosmetics with no event or API of their own: a swaying monster's `objects` entry has its
`offsetX`/`offsetZ` animated every frame, and its sprite's `type`/`spriteMap` tile name may be swapped between a sprite
and its `~flipX` mirror (the current engine-fallback flip implementation — see `setFlip` in `src/engine/liveLevel.ts`).
Don't overwrite a monster's offsets through the handle; it fights the sway loop. The handle's `rooms` and
`outputs.rooms` come from the level's painted room ids (one entry per room with open cells, its bounding box).

On a hand-made level every room's `connections` is `[]` and `outputs.startRoomId`/`endRoomId` are the first painted
room. On a generated level (section 4.6) each painted room's `connections` come from the level's room graph, filtered to
rooms that have painted cells, and `outputs.startRoomId`/`endRoomId` are the graph's start and end rooms when those
rooms have painted cells (else the first painted room).

### `getRoomGraph(levelId?)`

The room graph of a generated level (section 4.6): `levelId`'s, else the current level's (it works for any level without
travelling there). Returns a copy, `RoomGraph = { rooms: RoomGraphRoom[], startRoomId, endRoomId }`, where each
`RoomGraphRoom` is `{ id, kind: "room" | "corridor", name, rect: { x, z, w, h }, connections: number[] }` in graph
order. `id` is the editor room id (the cells' `regionId`), `kind` is `"corridor"` only for the shared Passage room,
`name` is the level's room name (fallback `"Room n"` or `"Passage"`), `rect` is in cells (x east, z south), and
`connections` are room ids, sorted.

`startRoomId`/`endRoomId` are the generator's start and end rooms, 0 = none (a deleted room). The graph is a snapshot
from generation: painting after generating doesn't change it, and only deleting a room in the editor removes it. Returns
`null` for a level without a graph (hand-made levels), an unknown `levelId`, while a level loads (no `levelId`) and
after `destroy()`. Throws `Error("Roguelike: getRoomGraph(levelId) needs a level id string")` for a `levelId` that isn't
a string. No event, no turn, works while paused; not saved in checkpoints (static level data).

### `getMinimap(colors?)`

The minimap as a shared 32×32 `HTMLCanvasElement` to `drawImage` (see "Minimap" below), or `null` while a level loads or
after `destroy()`. `colors` is an optional partial `MinimapColors` (hex strings) that becomes the preferred palette
until changed. Throws a readable `Error` for an unknown key or a bad colour (even when it would return `null`).

### `getPalette()`

The current level's colour palette: lowercase `#rrggbb` strings, 1–255 entries, a copy (changing it changes nothing). It
is the level's exported palette (`palette` in the export's level block; VGA 16 for an older export without one) unless
`setPalette` changed it. `[]` while a level loads or after `destroy()`.

### `setTopsVisible(on)`

Turn the cell tops (the caps seen from above, on solid and open cells) on (`true`) or off (`false`) in play. Tops are
one-sided, so they only show with a camera raised above the ceiling (`graphics.cameraOffsetY`). It overrides the
export's `graphics.drawTops` (and the `graphics` load option) until called again, lasts across level changes, rebuilds
and `restart()`, and isn't saved in checkpoints (configuration, like the camera offset). With no level loaded it is
stored and applied at the next build. Throws a readable `Error` unless `on` is a boolean.

### `setRain(on)`

Turn rain over the open sky cells on (`true`) or off (`false`), or let each level decide (`null`, the default). On uses
the level's own amount, speed and colour (the Level tab's **Rain**, section 4.6d), or the defaults on a level without
rain; a level with no open sky cells shows none. It only changes the look and passes no turn. It lasts across level
changes, rebuilds and `restart()`, and isn't saved in checkpoints. With no level loaded it is stored and applied at the
next build. Throws a readable `Error` for anything else.

### `setBumpAmount(amount)`

Set how strongly the texture pack's height maps (`texturePack.height`, section 9.5) light the 3D view: 0 = flat (off),
1 = as painted, 2 = double; values outside 0..2 are clamped. It overrides the export's `graphics.bumpAmount` (and the
`graphics` load option) until called again, lasts across level changes, rebuilds and `restart()`, and isn't saved in
checkpoints (configuration). With no level loaded it is stored and applied at the next build. Throws a readable `Error`
unless `amount` is a finite number. Without a height file it has no visible effect.

### `getBumpAmount()`

The bump amount in effect: the `setBumpAmount` override, else `graphics.bumpAmount` (clamped to 0..2), else 1.

### `setCornerShading(amount)`

Set how dark the corners get where walls meet in the 3D view: 0 = off, 1 = black in the corner itself; values outside
0..1 are clamped. Only real inner corners darken: the middle of a wall and a one-wide corridor stay as they are. It
overrides the export's `graphics.cornerShading` (and the `graphics` load option) until called again, lasts across level
changes, rebuilds and `restart()`, and isn't saved in checkpoints (configuration). With no level loaded it is stored
and applied at the next build. Throws a readable `Error` unless `amount` is a finite number.

### `getCornerShading()`

The corner shading in effect: the `setCornerShading` override, else `graphics.cornerShading` (clamped to 0..1), else 0.

### `setMipmaps(on)`

Turn mipmaps on or off in the 3D view: distant walls, floors, ceilings, steps, cell tops, doors and decals (with their
bump) are drawn from smaller, blended copies of their textures, so they shimmer less as the party moves and look softer.
Near surfaces don't change. Billboards (monsters, items, furniture) and fluids are never affected. Off by default. It
overrides the export's `graphics.mipmaps` (and the `graphics` load option) until called again, lasts across level
changes, rebuilds and `restart()`, and isn't saved in checkpoints (configuration). With no level loaded it is stored and
applied at the next build. Throws a readable `Error` unless `on` is `true` or `false`.

### `getMipmaps()`

Whether mipmaps are on: the `setMipmaps` override, else `graphics.mipmaps`, else `false`.

### `setUnderwater(amount, opts?)`

How strongly the 3D view changes while the camera is below the surface of a flowing fluid (a Sea, or deep water from a
Water source or `addFluid`): the picture is tinted in the fluid's shade colour, fades into it about 3 cells away and
sways slowly. Where the surface cuts the view, only the part below the water line changes. `amount` is 0 (off) to 1
(full, the default), clamped. `opts.sway` `false` keeps the picture still, for players who feel sick from it; left out,
it stays as it was. Only a picture: no turn passes, nothing is hurt, and clicks aim as if it didn't sway. It overrides
`graphics.underwater` and `graphics.underwaterSway` (and the `graphics` load option) until called again, lasts across
level changes, rebuilds and `restart()`, and isn't saved in checkpoints. Throws a readable `Error` unless `amount` is a
finite number and `sway` is `true` or `false`.

### `getUnderwater()`

`{ amount, sway, under }`: the underwater view in effect, and the fluid the camera is below now (its type id)
or `null`.

### `setCameraPitch(degrees)`

Look up or down: `degrees`, positive = down (as the Graphics panel's Camera pitch). Only the picture: no turn passes.
The value is clamped to `graphics.lookUpLimit` (45) up and `graphics.lookDownLimit` (60) down, both widened to include
`graphics.cameraPitch`. It works while paused and with `graphics.lookControls: false`. The angle stays over level
changes and rebuilds; `restart()` and checkpoint restores (so `respawn()` too) go back to Camera pitch, and it isn't
saved in checkpoints. Throws a readable `Error` unless `degrees` is a finite number. For your own recentre button, pass
the export's `graphics.cameraPitch`.

### `getCameraPitch()`

The view's pitch in degrees, positive = down: `graphics.cameraPitch` until the player or `setCameraPitch` tilts it.

### `setPalette(colours)`

Replace the current level's colour palette for the rest of the game. `colours` is an array of 1 to 255 `"#rrggbb"` (or
`"#rgb"`) strings; they are stored lowercase, duplicates dropped. It re-applies the palette check (when `paletteCheck:
true`) and the trap particle colours (later effects are matched by hue to the new palette, or by nearest colour where it
has no similar hue; particles already lingering keep theirs). It leaves object colours, the background and room colours
alone: runtime colours are the host's. The palette lasts across revisits of the level and is saved in checkpoints;
`restart()` forgets it. Throws a readable `Error` for a non-array, an empty list, a bad colour (named by its index),
more than 255 colours, or while no level is loaded (during a load or after `destroy()`); nothing is trimmed silently.

### `addFluid(x, z, type, amount?, opts?)`

Add `amount` floor steps (default 1; 7 drawn levels per step) of the project fluid `type` (`"water"`, `"sand"`, `"mud"`,
`"acid"` or a custom id) to every open cell of the current level within `opts.radius` cells (a whole number 0 to 8,
default 0 = just that cell; a circle on cell coordinates). Cells holding another fluid or under a sea are skipped, and a
flowing type fills a cell with an open drain only up to the drain's cap (section 6.4, `drain`; the caps set on the last
turn). `opts.drowns` (dice such as `"2d4"`, or `""` for no drowning) becomes that type's drowning dice on this level,
with source id `"fluid"`; fluid no source set dice for drowns at `1d6`.

Returns the number of cells changed: only cells that took fluid count, so a cell already at a drain's cap counts 0. The
water shows at once (easing as a turn does) and `fluidchange` fires with `reason: "host"` when cells changed; no turn
passes, and drowning is only checked at the end of the next turn. Throws a readable `Error` for an unknown type (the
message lists the ids), a cell out of bounds or not whole numbers, a solid cell (a wall or closed door) with radius 0,
an amount that isn't a finite number above 0 and at most 100, a bad radius, bad dice, a non-object `opts`, or no level
loaded. Example: `game.addFluid(4, 6, "water", 1, { radius: 2 })`.

### `setDrowning(type, dice)`

Set the drowning dice of the project fluid `type` on the current level: dice such as `"2d4"`, or `""` so that it doesn't
drown the party, for a game with rules of its own. It covers starting water, Water sources and `addFluid`, but a source
that pours that fluid sets its own dice again, and a sea has its own (`setSea`). Without it, fluid drowns at `1d6`. Call
it on every `levelchange`: a checkpoint keeps it only with a level that holds fluid. Throws a readable `Error` for an
unknown type, bad dice or no level loaded. Example: `game.setDrowning("water", "")`.

### `removeFluid(x?, z?, radius?)`

Empty the cells within `radius` (0 to 8, default 0) of `x, z` on the current level, or the whole level with no
arguments. A sea stays (use `setSea(null)`), but the cells' own fluid under it goes. Returns the number of cells emptied
(cells with visible fluid); fires `fluidchange` (`"host"`) when that is more than 0. Throws for a cell out of bounds,
only one coordinate, a bad radius, or no level loaded.

### `setSea(sea)`

Put a sea on the current level in place of its Sea objects (section 6.4, `sea`). `sea` is `{ height, type?,
levelsPerTurn?, drowns? }`: `height`, the surface as a floor height in floor steps (-100 to 100; fractions are rounded
to sevenths); `type`, a project fluid that flows (default `"water"`); `levelsPerTurn`, how fast the surface moves (a
whole number 0 to 70, default 7 = one floor step, 0 = at once); `drowns`, dice or `""` (default `"1d6"`). `null` holds
the sea off: the water goes away at its own speed, and placed seas stay off too.

The surface starts moving on the next turn (`fluidchange` with reason `"sea"`, then `seachange`). With `levelsPerTurn` 0
it is drawn at once instead, with `fluidchange` (`"host"`) and `seachange`. The override stays on that level until
`resetSea()` or a restart, and checkpoints save it. Throws a readable `Error` for a height that isn't a finite number in
range, an unknown type or one that doesn't flow, a bad speed, bad dice, or no level loaded. Example: `game.setSea({
height: 2, levelsPerTurn: 1 })`.

### `resetSea()`

Hand the current level's sea back to its Sea objects: from the next turn it moves to the highest one that is on, or goes
away. Throws when no level is loaded.

### `getSea()`

The current level's sea: `{ type, height, target, levelsPerTurn, sourceId, host }` (`SeaInfo`), or `null` when there is
none now. `height` is the surface now and `target` where it is heading (floor heights; `null` while it is going away),
`sourceId` the Sea object's id, or `"fluid"` for the host's, and `host` whether `setSea` is in charge on this level. A
sea set with `setSea` appears here once it starts to move. Throws when no level is loaded.

### `getTide()`

The tide of the current level's sea (its **Tide** setting, section 6.4, `sea`): `{ phase, part, turnsLeft, sourceId }`
(`TideInfo`), or `null` when no sea with a tide is on, or `setSea` is in charge. `phase` is `"low"`, `"rising"`,
`"high"` or `"falling"`, `part` runs from 0 (low water) to 1 (high water), and `turnsLeft` is how many turns until the
next phase, at least 1. The water itself can lag behind when `levelsPerTurn` is small: `getSea` has its height. Throws
when no level is loaded.

### `getFluidAt(x, z)`

The fluid on a cell of the current level: `{ type, depth, level }` (`FluidAt`: the type id, the depth in floor steps,
the drawn level, 7 per step; level 7 and up drowns, in a sea only over the camera), or `null` when nothing is visible
there (dry, a wall). Throws for a cell out of bounds or no level loaded.

### Notes

**Minimap.** `getMinimap(colors?)` returns a 32×32 `HTMLCanvasElement`, one pixel per cell, centred on the party: the
party is the single pixel (16, 16), and the window covers 16 cells left/up and 15 right/down. There is no facing marker.
Unknown cells and cells off the map are transparent (the party stays fixed and the map scrolls under it, so small levels
leave a transparent border).

- **Legend (default colours, all overridable).** Terrain: `floor` (in view) and `floorDim` (explored), `wall` and
  `wallDim`. Drawn on explored cells and remembered: `doorOpen`, `doorClosed`, `doorLocked`, `stairs`, `chest` (loot
  containers) and `sign`. Drawn only on cells in view: `item` (floor items) and monsters, `monster` (hostile) and
  `monsterFriendly`. `monsterRemembered` shows a monster where it was last seen once that cell is out of view; the mark
  goes when the cell is in view again and the monster isn't there (or it died). Hidden traps, levers, switches and other
  furniture aren't drawn, and an illusory wall shows as floor. The party pixel is `party`.
- **Fog.** Explored cells and remembered monsters are kept per level across stairs and teleports and cleared by
  `restart()`.
- **Caching.** The same canvas is returned on every call. It is re-rendered only after a turn, a level load (stairs,
  teleport, rebuild), `restart()`, a `floor` event or a colour change, so calling it every frame is cheap. Host calls
  that change the map without a turn (`fire`, `send`, `patchObject`) show on the next turn. The canvas is redrawn in
  place, so draw it right after the call; to keep a snapshot, `drawImage` it onto a canvas of your own. Don't draw onto
  it or resize it.
- **Colours.** `colors` is a partial record of `#rgb`, `#rgba`, `#rrggbb` or `#rrggbbaa` strings. It persists across
  calls, levels and `restart()`. Pass `MINIMAP_COLORS` to go back to the defaults. Unknown keys and invalid values
  throw.
- **Drawing it.** Redraw on `turn`, `levelchange` (restarts arrive as `levelchange` with `reason: "restart"`) and
  `floor`, or simply every frame (it's cached, so that's cheap). A turn's effects, such as a door opened by a lever, are
  applied just after `turn` fires, so defer the `turn` redraw (`queueMicrotask` or `requestAnimationFrame`) or the door
  shows its old state until the next turn. Debug patches (`patchObject`, `patchMonster`) also mark it for re-render
  (`inspect` with `reason: "patch"`). Draw it with `const map = game.getMinimap(); if (map) ctx.drawImage(map, x, y)`,
  or scaled with `ctx.imageSmoothingEnabled = false; ctx.drawImage(map, x, y, 96, 96)`. `drawImage` blends, so
  unexplored (transparent) cells leave whatever is underneath showing. The map scrolls with the party, so repaint the
  area underneath before each draw, or a cell that has just become transparent keeps last turn's pixel. Every colour is
  fully opaque or fully transparent unless you pass colours with alpha, so at whole-pixel positions and integer scales
  with smoothing off the result stays on your palette.
