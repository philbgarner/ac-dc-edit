[Documentation index](../../DOCUMENTATION.md)

## 11.3 `Roguelike.load(source, options)`

`source` is the **Export for game** zip, or the game JSON on its own:

- **Zip:** the game, its textures and its sounds load together; `texturePack` isn't needed.
- **JSON:** only the game. If it uses a texture pack, put the pack's files where the page can fetch them and pass
  `texturePack`; without it those sprites are missing.

Either can be a URL, a `Blob` or `File` (from a file picker), an `ArrayBuffer` or a `Uint8Array`; the content decides
which it is, not the name. A parsed JSON object works too. A zip you made yourself also loads: the files may be renamed
or inside a folder, as long as it holds one game JSON and at most one texture JSON (with its PNG beside it).

The returned promise resolves to a `Game` once the start level is playable, and rejects with an `Error` if the export or
zip is invalid, the pack can't be fetched, `maxHp`, `hp`, `stats`, `keys`, `inventory`, `paletteCheck` or
`paletteTolerance` is invalid, a removed option (`party`, `combatSides`, `trapDamageShare`) is given or the start level
can't be built. Play starts at the player start, or else at the first open cell of the start level. Each level's depth
for item quality rolls (section 7.4) comes from the export's `Roguelike.depth`, else its 1-based position in `levels`.
(Code that calls `createSession` directly passes `depthOf: (levelId) => depth`; it defaults to 1 for every level, must
be a function, and a returned depth that isn't a whole number ≥ 1 rejects that level's load with a readable `Error`. It
also passes `levelOrder`, the level ids in project order, for pits to find the level below (`load` passes the export's
`levels` order); without it pits only hurt. Anything but an array of strings throws a readable `Error`. `load` also
passes `ignoreIds`, the ids of objects dropped from the export on load (a removed trap type such as the old
`releaseMonster`), so a checkpoint saved with their state still restores; anything but a `Set` of strings throws a
readable `Error`.)

### `container`

*Default:* required (unless `canvas`)

Element to fill. The view is scaled to fit inside it. With `canvas`, defaults to the canvas's parent.

### `canvas`

*Default:* none

An existing `<canvas>` to render into, e.g. `document.getElementById("three-canvas")`. The page owns it: the runtime
adds nothing to the DOM, every level draws into it, and `destroy()` leaves it in place. With the default `scale: "none"`
its styles aren't touched, so size, layer and pixelate it in your CSS. The drawing buffer is always 320×200.

### `texturePack`

*Default:* none

`{ image, json, height? }` URLs of an exported pack, for a game loaded from JSON. With a zip that has textures, this
pack is used instead of them. The export's `textureRoles` choose the wall, floor and ceiling defaults. `height`
(optional) is the pack's `<name>.height.png` (section 9.5): its normals are built in the browser at load and bump-light
every atlas surface; without it every surface is flat. A non-string `height` rejects `load`, and so does a failed fetch:
`Roguelike.load: couldn't load texturePack.height <url> (…)`.

### `items`

*Default:* none

The game's own item definitions (`ItemDef[]`, section 3b), added to the export's catalogue; one with the id of an item
there takes its place. They are cleaned like the editor's, `game.items` lists them, and `giveItem()` puts one in the
pack. Anything but a list of items with an id and a name, each id once, rejects `load`.

### `skyBase`

*Default:* `""` (the page's own folder)

The folder or URL the sky images are read from, for a game loaded from JSON: the export's `skies` name them, e.g.
`sky1_north.png` (section 10.2). It goes in front of the name as it is, so end a folder with `/`. A zip has the images
in it and doesn't use this. A non-string rejects `load`, and so does an image that can't be read:
`Roguelike.load: couldn't load sky image <file> (…)`.

### `sfxBase`

*Default:* `"sfx/"`

Base that bare sound names resolve against, for sounds that aren't in the export zip. URLs are used as they are.

### `music` / `musicVolume`

*Default:* `true` / `1`

The levels' music (section 11.10): whether the runtime plays it, and the volume it begins with, 0 to 1. `music: false`
is for a host that plays its own by the `music` event, which fires either way. Anything else rejects `load()`.

### `sound` / `volume`

*Default:* `true` / `1`

The sound effects and broadcast sounds (section 11.10): whether they play at all, and the volume they begin with, 0
to 1. `sound: false` is for the whole game; `setVolume` and `setMuted` change the rest in play.

### `keys`

*Default:* `DEFAULT_KEYS`

`KeyboardEvent.code` lists per action, merged over the defaults. `false` disables the built-in keys, and the host calls
`act()` itself. An unknown action name (such as the removed `combat1`–`combat6`, `combatMenu` or `combatCancel`) rejects
`load`. `false` also turns off the look keys (Page Up, Page Down, Home), but not the right-button drag, which
`graphics: { lookControls: false }` turns off. An action mapped to Page Up, Page Down or Home wins: that key then does
only the action.

### `scale`

*Default:* `"integer"` (`"none"` with `canvas`)

`"integer"`, `"fit"` or `"none"`. The first two fit the view to the container's layout size (ignoring CSS transforms on
the page). `"none"` adds no inline size: the canvas (`.sb-runtime-canvas`) is a plain 320×200 element for pages that
scale and position the game themselves. In every mode the runtime adds only that one canvas to the container (none at
all with `canvas`).

### `mode`

*Default:* export's Gameplay setting, else `"auto"`

`"auto"`: realtime while exploring, turn-based while a fight is on (section 7.5). `"realtime"`: an idle turn every
`tickMs` while the player doesn't act, in combat too. `"turnBased"`: a turn only when the player acts.

### `realtime`

*Default:* none

Legacy: `true` = `mode: "realtime"`, `false` = `"turnBased"`. Ignored when `mode` is given.

### `tickMs`

*Default:* export's Gameplay setting

Idle tick length in ms (minimum 16) whenever the realtime clock runs; acting runs at once and ends the tick early.

### *(floating numbers)*

*Default:* export's Gameplay setting

The automatic floating damage and healing numbers follow `bundle.gameplay` (`floatingNumbers`, and the three colours);
there is no `load` option. `showFloatingText` always draws.

### `clickRange`

*Default:* export's Gameplay setting, else `3`

How far away (cells, Chebyshev, in view) a click can use a door, furniture, chest, sign, floor interact trigger or wall
lever or button ("Click rules" in section 11.5). Rounded and clamped to 1..12; throws on a non-number. Configuration,
not saved in checkpoints.

### `initiative`

*Default:* `{ dice: "1d20", ties: "party", joiners: "roll" }`

Combat initiative rules (`InitiativeOptions`): `dice` (dice notation, e.g. `"1d6+2"`; invalid falls back to `1d20`),
`score(entity, roll)` (turns a roll into a score; default the roll; `entity` is `{ kind: "party", id: "party" }` or
`{ kind: "monster", id, name, hitDice, props }`), `ties` (`"party"`, `"monster"` or `"reroll"`) and `joiners` (`"roll"`
or `"last"`). See section 7.5.

### `maxHp`

*Default:* the export's `playerStart.hp`, else 20

The party's max HP (one pool, section 11.4). A whole number of at least 1.

### `hp`

*Default:* `maxHp`

The party's starting HP (clamped to 0..maxHp).

### `stats`

*Default:* the export's player start stats

Party stats, merged over the export's (`ac`, `attackBonus` and the damage dice as `damageDice` / `damageDie` /
`damageBonus`; section 11.4), so `{ ac: 4 }` keeps the export's damage. Finite numbers; `hp` and `maxHp` can't be stats
(use those options).

### `damageType`

*Default:* the export's `playerStart.damageType`, else `"slashing"`

The party's own melee damage type, used when no wielded weapon sets one (section 7.4). Anything not in `DAMAGE_TYPES`
(matched exactly) rejects `load`.

### `tokens`

*Default:* the player start's Starting tokens, else `{}`

The starting quest token dictionary, e.g. `{ red_key: true, gems: 2 }` (values are strings, finite numbers or booleans).
`restart()` returns to it, and Quest token triggers compare with it on levels not yet visited (section 6.3). A blank key
or bad value rejects `load`. To resume a saved game, pass `game.getTokens()` back in. See "Quest tokens" in section
11.4.

### `hasItem`

*Default:* the runtime's pack

`(defId) => boolean`: does the party carry this catalogue item? Locked doors with `keyItemIds` ask it when the party
walks into or uses them. By default it's true when the runtime's pack (section 7.4) holds an item with that `defId`.
Pass this only if keys can come from somewhere the pack doesn't know about.

### `inventory`

*Default:* `{ slots: 16, coinSlotMax: 1000 }`

The pack's size and coin stacking (`InventoryOptions`): `slots` (whole number 1–64) and `coinSlotMax` (whole number ≥ 1:
the most gp one coin slot holds). An unknown key or a bad value rejects `load`; so does the old `slotsPerSide` (the pack
has no sides any more: give the total as `slots`).

### `pausedKeys`

*Default:* `"ignore"`

What the built-in keys do while paused: `"ignore"` leaves them to your menus; `"step"` makes each press run that one
action with `step()` (frame-by-frame debugging, as the editor preview does).

### `paletteCheck`

*Default:* off

Art QA: `true` draws every final screen pixel that isn't one of the current level's palette colours (`getPalette()`; it
follows level changes and `setPalette`) magenta (`#ff00ff`), after lighting, fog, sprites and particles. Or pass an
array of 1 to 256 `"#rrggbb"` (or `"#rgb"`) colours to check against your own palette. Every level the game builds keeps
it (stairs, teleports, `restart()`, `rebuild()`, `setShowHidden()`, `restoreCheckpoint()`). Anything else (an empty
array, a colour that isn't a hex string, more than 256 colours, a non-boolean) rejects `load` with a readable `Error`.
For checking art, not for shipping: anything reading the canvas sees the magenta too. There is no `Game` method to
change it later; load again with other options.

### `graphics`

*Default:* the export's Graphics settings

Override some of them, e.g. `{ cameraOffsetY: 0.3, drawTops: false }`. `drawTops` (default the export's, else `true`)
draws the cell tops in play; they only show with a raised camera. A non-boolean `drawTops` rejects `load`.
`setTopsVisible` overrides it later. `bumpAmount` (default the export's, else `1`) scales the texture pack's height maps
(0 = off, 2 = double); values outside 0..2 are clamped, and a value that isn't a finite number rejects `load`
(`graphics.bumpAmount must be a number from 0 to 2 (got …)`). `setBumpAmount` overrides it later. `cornerShading`
(default the export's, else `0`) darkens the inner corners of rooms (0 = off, 1 = black in the corner); values outside
0..1 are clamped, and a value that isn't a finite number rejects `load` (`graphics.cornerShading must be a number from 0
to 1 (got …)`). `setCornerShading` overrides it later. `mipmaps` (default the export's, else `false`) makes distant
walls, floors, ceilings and doors shimmer less and look softer; anything but `true` or `false` rejects `load`
(`graphics.mipmaps must be true or false (got …)`). `setMipmaps` overrides it later. `underwater` (default the export's,
else `1`) is the strength 0..1 of the underwater view, clamped, and `underwaterSway` (default the export's, else `true`)
its sway; a value that isn't a finite number, or a sway that isn't `true` or `false`, rejects `load`. `setUnderwater`
overrides both later. `lookControls` (default the export's, else `true`) is the built-in look up/down input (see Notes);
anything but `true` or `false` rejects `load` (`graphics.lookControls must be true or false (got …)`). `lookUpLimit` and
`lookDownLimit` (defaults the export's, else `45` and `60`) are how many degrees the view can tilt up and down, clamped
to 0..90 and widened to include `cameraPitch`; a value that isn't a finite number rejects `load`
(`graphics.lookUpLimit must be a number from 0 to 90 (got …)`). The limits also apply to `setCameraPitch` (section
11.5).

### `paletteTolerance`

*Default:* `0`

With `paletteCheck`: the most any one colour channel (0–255) may differ from a palette colour and still pass, a number 0
to 16 (rounded). `0` is an exact match. Ignored while `paletteCheck` is off; a value outside 0–16 or a non-number
rejects `load`.

### `on`

*Default:* none

`{ eventName: handler }` to subscribe before the first level loads, so the first `levelchange` (and anything else during
loading) isn't missed.

### Notes

**Removed options.** Each of these makes `load` reject with a readable `Error` naming what to use instead: `party` (the
party is one HP pool now: pass `maxHp`, `hp` and `stats`), `combatSides` (the combat menu is gone) and `trapDamageShare`
(a trap's damage all comes off the one pool).

The built-in keys are those of the preview (section 8), without R, H, Esc, P, N or `` ` `` (`DEFAULT_KEYS`; pass `keys`
to rebind, e.g. `keys: { interact: ["KeyF"] }`). There is no attack key: walking into a monster, interact and a click
attack (section 7.5). They are ignored while the game is paused (unless `pausedKeys: "step"`) or dead, while a modifier
key (Ctrl, Alt, Meta) is held, and while an input, textarea, select or contentEditable element has focus. Held keys
repeat every 150 ms.

**Looking up and down.** Unless `graphics.lookControls` is `false`, Page Up / Page Down tilt the view while held, Home
goes back to Camera pitch, and dragging on the game canvas with the right button tilts it (mouse up looks up). No turn
passes. Both are ignored while paused (also with `pausedKeys: "step"`), during a talk and when the party is dead, and
the keys also while a modifier key is held or a text field has focus. While they apply, the page doesn't scroll on these
keys. With the input on, the game canvas's native `contextmenu` from the right button doesn't reach other listeners and
no browser menu opens, and a right click acts on release. A UI canvas over the game keeps the pointer from the drag:
call `setCameraPitch` from it.
