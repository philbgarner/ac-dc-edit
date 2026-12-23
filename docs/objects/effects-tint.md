[Documentation index](../../DOCUMENTATION.md)

## 5c Sprite effects

Any object drawn as a billboard (monsters, furniture and decorations displayed as billboards, loot, stairs, billboard
traps including every cell of a tripwire's sprite, a checkpoint or rest point whose wall display falls back to a
billboard, placed Items while they lie on their placed cell) can carry an ordered **effect stack**, `props.effects`
(section 3). So can the player start, whose stack is drawn on the party sprite. Doors, logic gates and objects displayed
on a wall, floor or ceiling get none, and the Inspector hides the editor for them. The stack is edited in the Inspector
(single selection only; copy, paste or stamp it to give several objects the same stack): **Add effect…** appends an
effect with its defaults; each row has a fold-out arrow for its settings, an on/off checkbox (settings are kept while it
is off), up / down buttons and ✕. Every change is one undo step ("edit effects"). At most 8 effects; a type may appear
more than once.

**Order matters.** Effects apply top to bottom, and each works on the result of the ones above it: wobble then outline
outlines the wobbling shape, outline then wobble wobbles the outline too, glow then dissolve dissolves the glow too, and
dissolve then outline outlines the holes. A per-object tint (the tint feature) is applied to the sprite before the
stack, and never to outline, glow or dissolve-edge colours.

| Effect | Settings (range, default) | What it does |
| --- | --- | --- |
| Outline | `width` (1–4 px, 1), `colour` (`#ffffff`) | Draws `colour` on transparent pixels within `width` sprite pixels (8 directions) of an opaque one. |
| Flicker | `speed` (0.1–20 Hz, 6), `minBrightness` (0–1, 0.5) | Dims the colour smoothly and randomly between `minBrightness` and full. Each object flickers out of step with the others. |
| Wobble | `amplitude` (0–8 px, 1), `speed` (0.1–10 Hz, 1), `axis` (`x` / `y` / `both`, `x`) | Shifts rows (x) and / or columns (y) of the sprite in a wave, in whole sprite pixels. Adds to idle sway. |
| Glow | `radius` (1–16 px, 4), `strength` (0–2, 1), `colour` (`#ffff55`), `pulse` (off), `pulseSpeed` (0.1–10 Hz, 1), `hard` (off) | Colours transparent pixels near the sprite, fading out to `radius` (soft) or solid up to it (`hard`, one colour). `pulse` breathes the strength. |
| Dissolve | `amount` (0–1, 0), `edgeColour` (`#ff5555`), `edgeWidth` (0–0.25, 0.05), `play` (`none` / `in` / `out` / `loop`, `none`), `durationMs` (100–10000, 1000) | Removes sprite pixels in a fixed per-pixel noise order: `amount` 0 = all there, 1 = gone, with an `edgeColour` rim just ahead of the holes. `play` animates it over `durationMs` from when the object first appears: `out` 0→1 then holds, `in` 1→0, `loop` out then in, repeating. With `none` it shows `amount` (a host can animate it with `patchEffect`). |

Outline, glow and the dissolve edge ignore lighting (they show in dark corners) but still fade into fog. The quad grows
by the largest outline width, wobble amplitude or glow radius of the enabled effects, so effects aren't clipped at the
sprite's frame. Colours follow level palette edits like other object colours (section 4.6), and the colour fields use
the palette picker with its "custom…" escape. Effects show in the preview, the game export and the editor's Tilt view;
they stop with the preview's pause and freeze. A catalogue item has its own stack too (Items panel; all five effect
types are allowed, and the host decides what it can render). A placed Item's own non-empty stack replaces its item's
whole stack, only while it lies on its placed cell (like its scale); an empty one falls back to the item's, and a
picked-up item dropped elsewhere shows its item's stack. `setEffects` on `item:<uid>` still wins.

## 5d Death effects

A monster drawn as a billboard can play a **death effect** on its sprite when it is slain, instead of vanishing at once:
`props.deathEffect` (section 3), one effect with a duration and its own settings. The Inspector shows **Death effect**
under the effect stack for a single selected monster displayed as a billboard (copy, paste or stamp carry it): a select
(None or one of the seven), **Duration (ms)** (100–5000, default 800) and the type's settings, which follow the "Sprite
effects" field rules (colour fields use the palette picker, and colours follow level palette edits). Every change is one
undo step ("edit death effect"); picking a type starts from its defaults, and None removes the key. There is no play
button in the editor: try it in the preview. The flat view's fx badge doesn't count it.

| Effect | Settings (range, default) | What it looks like |
| --- | --- | --- |
| Dissolve | `edgeColour` (`#ff5555`), `edgeWidth` (0–0.25, 0.05) | The sprite breaks up pixel by pixel in a fixed noise order, with an `edgeColour` rim ahead of the holes, until nothing (rim included) is left. |
| Slice | `angle` (−90–90°, 30), `gap` (1–16 px, 6), `edgeColour` (`#ffffff`) | A straight cut through the sprite's centre at `angle` from horizontal. The two halves slide apart along the cut, `gap` sprite pixels each by the end, easing out; a 1-pixel `edgeColour` line shows on the cut for the first 30%; it fades out over the last 40%. |
| Sink | `shake` (0–4 px, 1) | The sprite slides straight down into the floor (cut off at the bottom of its frame), juddering side to side by up to `shake` pixels, less as it goes. It always moves down, ceiling-hung monsters too. |
| Flash | `colour` (`#ffffff`), `flashPortion` (0.05–0.95, 0.3) | Turns to `colour` over the first `flashPortion` of the time (more and more unlit), then fades out as a flat `colour` silhouette. |
| Burn | `colour` (`#ff5555`), `edgeWidth` (0.02–0.3, 0.1), `direction` (`up` / `down`, `up`) | Burns away from the feet up (`up`) or from the head down, along a ragged per-pixel front with a flickering `colour` ember edge `edgeWidth` deep. |
| Shatter | `block` (2–16 px, 4), `scatter` (0–16 px, 6; at most 2 × `block`) | Pixelates into `block`-pixel shards over the first 40%, then the shards drift apart (up to about `scatter` pixels) and fall as they fade. |
| Squash | `widen` (0–1, 0.5) | Flattens onto the floor (scaled about the bottom centre) while spreading `widen` × its width sideways, fading over the last 30%. |

- **When it plays.** On the kill, whatever dealt it (a party attack, a trap, poison, a thrown potion, `patchMonster`).
  Everything about the kill still happens at once: the `monster` event, the fight ending, its `deathChannel` broadcast,
  the minimap. Only the sprite and its cell are held over: until the animation ends the corpse still **blocks its cell**
  (for the party, monsters, pushes and released monsters) but can't be clicked or hovered (clicks land on its cell) and
  is dead for everything else. Then it is removed and the host hears `monsterremoved` (section 11.6).
- **On the stack.** It plays on top of the monster's effect stack (the authored one, or the host's runtime one),
  appended last: an outline or glow is sliced, dissolved and so on with the sprite, and flicker and wobble keep playing
  underneath. Idle sway stops at the kill (a lunge already under way finishes).
- **Lighting.** Flash, the burn's ember edge, the dissolve rim and the slice line are unlit (they show in dark corners)
  but fog like the sprite.
- **Clock.** It runs on the preview's animation clock: pause and the debugger's freeze stop it mid-way, and it finishes
  after unpausing. Leaving or rebuilding the level cuts it short.
- **The party sprite.** The player start can carry a `deathEffect` too (set in its Inspector once it has a Sprite), with
  the same seven effects, settings and duration limits. It plays when the party is down, at the moment `death` fires:
  the sprite swaps to the dead sprite (if set; else it keeps its pre-death look), a running hit flash is dropped, and
  the effect plays on that tile. Afterwards the sprite stays gone until a restart, respawn, checkpoint restore or a
  revive (HP above 0 again). The host hears `partyremoved` when it ends (section 11.6), and `restart()`,
  `restoreCheckpoint()` and `respawn()` wait for a playing effect before rebuilding (section 11.5); restarts (or
  respawns) asked for while it plays share one rebuild. The sprite only exists when the player start has a Sprite and
  the camera offset pulls the eye away from it (section 3): with no visible sprite nothing plays, `partyremoved` fires
  at once (`effect: "none"`) and nothing waits. A rebuild of the level mid-effect cuts it short (`interrupted`); the
  rebuilt level starts with the sprite hidden while the party stays dead.
- **None** (the default, and every monster in older projects) removes the monster at once, as before. A monster
  displayed as a decal (wall, floor or ceiling) has no sprite to animate, so the Inspector hides the editor and it
  counts as None.
- **Furniture.** A Destructible decoration displayed as a billboard can carry one too (the same editor in its Inspector;
  hidden for non-destructible furniture and for floor, wall or ceiling display, and load cleaning drops one stored
  there). A falling block's dropped pieces use their Dropped furniture's `deathEffect` (there is no editor for it in the
  Dropped furniture fields yet; set it with the host API on the block or piece, section 11.5). When the piece is
  destroyed: its number floats and `furnituredestroyed` fires at once (links, triggers and quest effects too), then the
  effect plays on the **intact** sprite, which keeps **blocking its cell** (the party, monsters, pushes and released
  monsters) but is click-through and destroyed for everything else (sight, trap destroyers, smashing, plates, links).
  When it ends the destroyed sprite (debris, which never blocks) appears, or the piece goes when it has none; its drops
  toss out of it (`floor`), and the host hears `furnitureremoved` (section 11.6). Leaving or rebuilding the level, a
  debugger repair or its falling block dropping again cuts it short: the debris and drops apply at once and
  `furnitureremoved` reports `interrupted`. A restart or checkpoint restore wipes it silently (a checkpoint saved
  mid-effect restores the piece as debris, no effect replayed). With no effect the piece turns to debris at once as
  before, then `furnitureremoved` fires with `"none"`. Pushable furniture (Blocks movement off) plays the effect without
  holding its cell.
- The host can change it per monster or furniture piece at runtime with `setDeathEffect` (section 11.5). Effect types
  are a fixed list, looked up by name: no shader code is taken from a file or the host.

A door's **Opened by tokens** field (`keyTokens`) is plain text; the Inspector warns under it about any entry it can't
read (6.4).

`levelCell` parameters (`{ levelId, x, z }`) are set with **Pick**. Pick enters a mode in which the next map click, on
any level, supplies the destination.

## 5e Tint

Every object with a Display as setting has two props, whether it is drawn as a billboard or as a wall, floor or ceiling
decal (monsters, furniture, decorations, signs, loot, stairs, traps, placed Items, and the player start for the party
sprite): **Tint** (`tint`, a `#rrggbb` colour picked from the palette swatches, with a "None" cell and the "custom..."
escape hatch; it is unset by default) and **Tint strength** (`tintStrength`, 0..1, default 1). The tint multiplies the
sprite's colours: on a billboard before its effect stack runs, so outline, glow and dissolve-edge colours are not
tinted; on a surface decal in its shader before lighting, ambient occlusion and fog, so a tinted decal is still lit and
fogged like any other (each decal in a stack tints on its own). Effects stay billboard-only. Strength 0 is untinted, 1
the full multiply, and in between a mix of the original and the multiplied colour. White means no change. Multiplying
cannot lighten, so black stays black: use light art for tinted variants. Doors, logic gates and the illusory wall have
no tint. The tint belongs to the object, not a frame: it follows through a decal's alternate frames (lever states,
furniture damage stages), the hit flash and hurt and dead sprites, and a blade trap's slot decal (the untriggered look
painted on its surface) takes the blade's tint. A tint stored on an object drawn as a decal shows in older projects too.
The straight-down editor view shows it as well. A runtime `setTint` wins over any other tint source. A catalogue item
has its own tint (Items panel, section 7.4), copied onto each instance, so a dropped item shows its item's tint, not its
monster's. A placed Item's own tint replaces its item's (colour and strength together) while it lies on its placed cell;
`setTint` on `item:<uid>` still wins. Tint colours follow level palette edits like other object colours (section 4.6).
With several objects selected the fields show "mixed" like other params. The preview shows the tint live; the game host
can change it with `setTint` (section 11.5).
