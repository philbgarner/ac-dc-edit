[Documentation index](../../DOCUMENTATION.md)

## 11.5g Game methods: effects, tint and floating text

### `getEffects(target)`

The sprite effect stack drawn now on a billboard of the current level, as `SpriteEffect[]` (a copy): the one set at
runtime, else the authored `props.effects` (`[]` when it has none). `null` for an unknown target. See "Sprite effects"
below for `target`.

### `setLight(id, on)`

Light a placed Light (section 6.4b) or furniture that gives light (section 5, `decoration`), or put it out; returns
`true` when it is now as asked, also when it was already. `id` is an object id on the current level. It passes no turn
and works while paused. A change fires `light` with `by: "host"`; no change fires nothing. The state lasts across
revisits, is saved in checkpoints and is reset by `restart()`. Wrong argument types throw a readable `Error`; an unknown
id, furniture that doesn't give light, a destroyed piece or no level loaded returns `false` and logs a `console.warn`.

### `getLights()`

The current level's lights, lit or not, without destroyed ones, as copies:
`{ id, name, x, z, on, colour, brightness, radius }[]`. `x`/`z` is where the piece stands now. `[]` with no level.

### `setTint(objectId, colour, strength?)`

Tint a billboard or a wall, floor or ceiling decal (section 5, "Tint"); returns `true` when applied. `objectId` is the
id of any object on the current level except a door, logic gate or illusory wall, `"item:<uid>"` for a floor item, or
the player start's id for the party sprite. `colour` is `#rrggbb` (any other string returns `false` and changes
nothing); `null` clears the runtime tint so the authored `props.tint` shows again (for `item:<uid>`: the placed Item's
tint on its placed cell, else the item instance's own `ItemFound.tint`) (a pressure plate goes back to its up or pressed
tint, which follows whether it is held) (a strength given with `null` is ignored).

`strength` is clamped to 0..1; left out it is 1 for a new tint, or the runtime strength already set when only the colour
changes. White or strength 0 shows the sprite untinted, which can un-tint an authored tint. It lasts across revisits and
rebuilds of the level, is saved in checkpoints (`CheckpointLevelState.tints`), is forgotten by `restart()`, and is never
written to the project; picking a floor item up drops its entry. Wrong argument types throw a readable `Error`; an
unknown target (a door, logic gate, illusory wall, or an object on another level) or no level loaded returns `false` and
logs a `console.warn`.

### `showFloatingText(target, text, colour?)`

Float `text` up from above a billboard, rising about 0.6 cell over about 0.9 s and fading out (section 8, "Floating
numbers"); returns `true` when it was drawn. `target` follows the effect target rules: a billboard object id on the
current level, `"item:<uid>"` for a floor item, or the player start's id for the party sprite (nothing is drawn, and it
returns `false`, while the party sprite is hidden: the plain first-person view). `text` is a non-empty string drawn with
the built-in ASCII glyphs (code page 437): characters with no glyph are dropped, runs of spaces collapse, and at most 12
characters are kept; it is only ever looked up as glyph names, never interpreted.

`colour` is an optional `#rrggbb` (default: the project's neutral number colour). It draws whatever the
project's **Floating numbers** setting says (that only turns off the automatic ones), several on one target start 150 ms
apart, it is click-through, frozen by `pause()`, and not saved in checkpoints. Wrong argument types, an empty `text` or
a `colour` that isn't `#rrggbb` throw a readable `Error`. Returns `false`, drawing nothing (with a `console.warn` for an
unknown target), for an unknown target (a decal, door, logic gate or an object on another level), no level loaded, a
hidden party sprite, or text with no drawable character.

### `setEffects(target, stack)`

Replace the whole stack. `stack` is a `SpriteEffectInput[]` (`{ type, id?, enabled?, params? }`), cleaned like a saved
stack (unknown types and keys dropped with a warning, settings clamped, missing ids assigned, at most 8); `[]` clears
it. `null` puts the authored stack back (for `item:<uid>`: the placed Item's stack on its placed cell, else the item
instance's `ItemFound.effects`). Returns `true`, or `false` for an unknown target.

### `addEffect(target, effect, index?)`

Insert one `SpriteEffectInput` at `index` (default the end; clamped to the stack). Returns its id: `effect.id` when it
is given, valid (letters, digits, `_`, `-`, up to 32) and unused, else the lowest free `"fx<n>"`. `null` for an unknown
target, an unknown `type`, or a full stack (8).

### `removeEffect(target, fxId)`

Remove entry `fxId`. `false` when the target or the entry is unknown.

### `moveEffect(target, fxId, toIndex)`

Move entry `fxId` to `toIndex` (clamped). Ids don't change.

### `setEffectEnabled(target, fxId, enabled)`

Switch entry `fxId` on or off; its settings are kept.

### `patchEffect(target, fxId, params)`

Merge settings into entry `fxId`: each is clamped to its range, unknown keys are ignored, and an invalid value (a bad
colour, a non-number, an unknown choice) keeps the old one. A dissolve with `play: "none"` shows its `amount`, so
`patchEffect(id, fx, { amount })` from a host loop animates it; changing `play` (or `durationMs`) restarts a playing
dissolve.

### `setDeathEffect(id, effect)`

Override the death effect of a monster or of destructible billboard furniture on the current level (section 5, "Death
effects"). `id` is a monster, a Destructible decoration displayed as a billboard, a piece a falling block has dropped
(`<blockId>~seal<n>`, once dropped and while the simulator still has it) or the falling block itself (an override for
all its pieces; a piece's own override wins). Furniture drawn on the floor, a wall or the ceiling, and non-destructible
furniture, can't have one. `effect` is a `DeathEffectInput` (`{ type, durationMs?, params? }`), cleaned like a saved one
(duration and settings clamped, a bad colour reset, unknown keys dropped); `{ type: "none" }` turns the animation off
(removed at once); `null` puts the authored `props.deathEffect` back.

Called from a `monster` handler for the killing blow (`e.dead`), or a `furnituredestroyed` handler for that piece, it
picks that death. It may be set on a dead monster or destroyed furniture (nothing visible changes, but the value is
kept). Kept across revisits and saved in checkpoints (`CheckpointLevelState.deathEffects`); `restart()` forgets it;
never written to the project. Never throws: an id that isn't a monster or destructible billboard furniture on the
current level, an unknown type, a value that isn't an object, or no level loaded returns `false` with a `console.warn`.
Returns `true` when stored.

### `getDeathEffect(id)`

The death effect of a monster or destructible furniture (any id `setDeathEffect` takes) now, as a `DeathEffect` (a
copy): the override (for a falling block's piece: its own, else its block's), else the authored one (a piece's comes
from its block's Dropped furniture). `null` for none (no effect, an override of `"none"`, or a monster or piece
displayed as a decal, which has no sprite to animate), an unknown id or no level loaded.

### Notes

**Sprite effects.** The seven effect methods above edit a billboard's effect stack (section 5, "Sprite effects") at
runtime.

- **Targets.** `target` is a level object id on the current level that can carry a stack (a billboard; not a door, logic
  gate or wall, floor or ceiling decal), `"item:<uid>"` for an item on the current level's floor (the id `itemclick` and
  `hoverAt` use), or the player start's id for the party sprite. Every method works on the current level only.
- **Persistence.** A stack set at runtime replaces the authored one on that level (an empty one too) and lasts across
  revisits and rebuilds; it is saved in checkpoints (`CheckpointLevelState.effects`), forgotten by `restart()` and never
  written to the project. Picking a floor item up drops its entry (an item that left its placed cell also loses its
  authored stack). A slain monster or destroyed furniture keeps its entry; debris keeps its stack, so
  `setEffects(id, [])` removes it. The party target's stack is per level, like the others.
- **Errors.** A target, effect id, `effect`, `index`, `toIndex`, `enabled` or `params` of the wrong type throws a
  readable `Error`. An unknown target, type or entry id, a full stack or no level loaded return `false` / `null` and log
  a `console.warn`. Effect types are a fixed list: no shader code is ever taken from the host or a file.
- **Clock.** Animated effects run on the game's animation clock, so `pause()` freezes them.

**Floating numbers.** The runtime floats a number above a target for each hit, miss, trap blow, poison tick, thrown
poison, furniture hit and healing, as listed in section 8; there is no event for them and no method to cancel one. They
are drawn only while the level is live, and by default they are on with red, green and grey colours: a project turns
them off or recolours them in the Gameplay panel (`bundle.gameplay`, section 10.2). The exported game credits the ASCII
glyph pack in `bundle.credits` because it draws them.
