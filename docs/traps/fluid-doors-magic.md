[Documentation index](../../DOCUMENTATION.md)

## 6.4b Effect types: fluid, walls, doors and magic

### `illusionMonster`

*Footprint:* cell

`monster` ("Appears as"). With `magical` (default on), detect magic sees through it, hidden or not: it is spotted and
disarmed for good ("You see through the illusory ogre."), so it never fires again, even from a link.

### `alarm`

*Footprint:* cell

`message`.

### `broadcast`

*Footprint:* cell

`channel`, `message` and `sound`: one of the project's sounds, a file under `sfxBase` or a URL. It plays when the trap
goes off, at the effects volume and wherever the party is, instead of a `trap` sound (section 11.10).

### `ward`

*Footprint:* area

**Warding glyph.** No params beyond `sprite` (default `ascii/233`, the built-in Θ glyph), `display` (default `floor`),
`rotate`, `magical` (default off), `startsEnabled`, `tint` (default `#9fd0ff`, pale blue) and `tintStrength`. No
`hidden`, detect, disarm, rearm or damage: always visible, permanent. While enabled, monsters won't step onto its cells,
can't attack a party standing on one and don't count as engaged with them (section 7.5 "Warding glyphs"). Links
`enable`, `disable` and `toggle` (and `lock`/`unlock`, read as disable/enable) switch it; an `activate` link or `fire()`
does nothing (no log, no state change) and its own links never fire. A disabled glyph looks the same. Not clickable:
clicks on a warded cell behave as on bare floor. `TrapState.ward` is `true` on its state (section 7).

### `fluidSource`

*Footprint:* cell

Water source: `fluid` (a project fluid type), `levelsPerTurn` (1–7, default 1; 7 levels = one floor step), `drowns`
(dice, default `1d6`, "" = doesn't drown: drowning damage on a full cell of its fluid; while it pours it sets that
fluid's drowning dice on the level, so the last source to pour a fluid wins, and the `drowning` event names it as the
source), `startsOpen` ("Starts flowing", default on), `runTurns` ("Run for (turns)", 0–999, default 0 = unlimited).
While open it adds its levels to its cell each turn, up to one floor step deep on that cell (nothing while the cell
holds another fluid or a `sea` covers it, and such a turn doesn't count for `runTurns`); flowing types then run downhill
and level out, so a source in a closed room slowly floods it.

`open`/`close` links (and activate/toggle) turn it on and off. With `runTurns` above 0 it closes by itself after pouring
on that many turns: only turns it adds fluid count (a partial top-up counts; a source that can't pour, because its cell
is full, holds another fluid or has an open floor drain, stays open), and after the last it closes with the same "stops
flowing" message as a `close` link, firing no links or new trigger event. Every closed → open change (an `open` link,
`activate`, `patchObject(id, { open: true })`) starts a fresh count; `open` on an open source doesn't. Disabling it
(`disable`, `toggle`) pauses the count, and enabling one that ran out doesn't reopen it.

`activate` flips the source, so it closes one that is pouring: use an `open` link to release a fixed dose from a
repeating plate. Its count is `poured` in its `TrapState` (section 11.5). Display as sets the height its water pours
from: floor (the default) = no stream, billboard or wall = half the cell's height, ceiling = full height (read as a
drain's cap is). On each turn it adds water, a stream of the fluid's foam look falls from that height to the water or
floor below (with foam where it lands), down the wall behind it for a wall source with a solid wall there, else in the
middle of the cell; it fades like foam once the source stops adding water (closed, disabled, run out, or its cell full).

Fluids without foam (sand, mud, a level override that turns foam off) show no stream. Visual only: the water still lands
in the cell the same turn, the party under the stream isn't hurt or pushed, and the stream isn't saved. Shown in the
preview.

### `drain`

*Footprint:* cell

`levelsPerTurn` (1–7, default 7), `startsOpen`, and `display` (Display as, default `floor`), which sets its cap. While
open, a drain works on its own cell only: it caps how high flowing fluid may stand there and each turn removes up to
`levelsPerTurn` levels of the excess above the cap, leaving fluid at or below the cap alone. The cap, in whole levels (7
per floor step, rounded down) measured from the cell's fluid floor (a revealed sunken pit's lower floor included) to its
ceiling: `floor` = 0 (the cell stays dry), `billboard` and `wall` = half the floor-to-ceiling height, `ceiling` = the
full height (under a ceiling lower than one level that is 0, like `floor`).

Water sources and `addFluid` can't raise the drain's cell above its cap; flow from neighbouring cells can briefly
overshoot it until the drain trims it next turn (so a floor drain with Levels per turn 1 can hold a film), and
neighbouring cells still fill. A drain in a `sea` does nothing. Two open drains on one cell use the lower cap. A closed,
disabled, broken or disarmed drain sets no cap, and the cap follows the terrain each turn. Sand, mud and other static
types are neither drained nor capped. State is controlled by `open`/`close` links. **Behaviour change:** every drain now
caps by its Display as (old drains default to `floor`, so they keep their own cell dry), and drains no longer take from
neighbouring cells (a floor drain clears the stalled film of its pool once every cell of it is under one level, so a
drained room dries), so old levels with drains play differently.

### `sea`

*Footprint:* cell

Sea: a water level for the whole level. While it is on, every open cell whose floor is below `height` is under one flat
sheet of water, closed-off rooms too; it doesn't matter where the object stands. Walls and shut doors stay dry in their
own cells only. Params: `fluid` (a project fluid type, default `water`; one that doesn't flow plays as water), `height`
("Water height", a floor height, -10 to 14, default 0; a floor at exactly that height is dry shore), `levelsPerTurn` (0
to 70, default 7: how fast the surface moves, up or down; 7 levels = one floor step, 0 = at once), `drowns` (dice,
default `1d6`, "" = doesn't drown), `startsOpen` ("Starts on", default on) and `hidden` (default on).

`open`/`close` links and `activate` switch it, and `enable`/`disable`/`toggle` work too; stepping on its cell does
nothing. The surface starts moving the same turn. Switched off, the water goes away (it never turns into ordinary
fluid). Of several seas that are on, the highest wins (the first in the object list at equal heights), so switching the
high one off lets the level fall to the next. A sea that is on is at its full height when the level is first
shown. Later it moves only while the party is on the level.

**Tide.** With `tide` on (default off), the sea rises and falls by itself between `lowHeight` ("Low water", default -2)
and `height` ("Water height"), its high water. It stays low for `lowTurns` (default 480), rises over `risingTurns`
(240), stays high for `highTurns` (240) and falls over `fallingTurns` (240), slowly at first and at the end. `tideStart`
(`low`, `rising`, `high` or `falling`, default `low`) is where it is on turn 0. The turn alone says where the tide is,
so it goes on while the party is on another level, and `levelsPerTurn` is the fastest it may move.

A tide keeps the quest token `tideToken` (default `tide`, blank = none) at `low`, `rising`, `high` or `falling`. A Quest
token trigger with the condition `tide=high` goes off the turn the water is high, and its `off` links when it turns;
token doors and NPC dialogue can ask for it too. On a level without a tide the token keeps its last value. It is set
before `levelchange` on arrival. While another sea is higher the tide still turns, out of sight; of several tides, the
one with the highest high water counts. The host reads the tide with `getTide` (section 11.5f) and hears it turn with
`tidechange` (section 11.6a).

It drowns the party only when the water is over the camera: 28 levels (four floor steps) for the default eye height,
more for a camera raised with `graphics.cameraOffsetY`. Contact damage (acid) applies at any depth. A cell's own fluid
stays under the sea and is there again when the sea has gone down to it, so a pool in a basin is left behind by the
tide; fluid standing higher than the sea keeps it off its cell. Fluid that runs into the sea is gone without raising it.
Sources, drains and `addFluid` do nothing in its cells; `removeFluid` takes the fluid under it. Water plates and rolling
furniture react to it as to other fluid; monsters aren't hurt. The host can take over with `setSea` (section 11.5f), and
`seachange` (section 11.6a) follows it.

Shown in the preview and, as it stands on the game's first turn, on the editor's map (section 4.2).

### `light`

*Footprint:* cell

Light: lights the cells around it in the first-person view, with no furniture to carry it. It shows only on a level
whose Ambient light is below 100% (section 4.6d). Params: `lightColour`, `lightBrightness`, `lightRadius` and
`lightStartsOn` ("Starts lit"), the same as furniture that gives light (section 5, `decoration`), which also says what
blocks it and what it shines on. `sprite` is none by default (only the light, with a marker in the editor); give it a
lamp or a torch to draw one, and `onSprite` ("Sprite while lit") for another look while it is lit (blank = `sprite`, lit
or not). It has no `hidden`, `magical` or `startsEnabled`.

Links switch it as they do any light (section 6.5), and so does `setLight` (section 11.5g); a change fires `light`.
Stepping on its cell does nothing. It can't be the source of a link. Whether it is lit is its `TrapState.on`, so it is
kept across revisits and in checkpoints, and `patchObject(id, { on })` sets it with no event.

### `illusoryWall`

*Footprint:* cell

`sprite` (the **wall texture** drawn on its faces, an atlas name; blank = the level's default wall texture, else the
texture pack's wall role), `startsRevealed` (bool, default off), `blocksMovement` (bool, default true) and `dispelledBy`
(`touch`, `detect magic`, `never`). No `hidden`, `display` or `rotate`, and it is never drawn as an object sprite (the
editor shows its ▒ placeholder marker). Place it on a dug cell. It has one of three **looks** (`IllusionLook`,
`illusionLook` in `src/traps/illusion.ts`): **`wall`** (not revealed): drawn as a solid wall with its texture, blocks
sight; blocks movement with `blocksMovement`, walkable without.

**`barrier`** (revealed and blocking): a see-through barrier, nothing drawn, light and sight pass, but the party and
monsters can't enter. **`open`** (revealed and not blocking, or disabled / `startsEnabled` off): open floor. **Revealing
it always opens it fully** (open floor), whatever its look was. With `touch`, walking into a wall or barrier that blocks
opens it (the move is spent, the party stays put, the log says the wall shimmers) and the next move goes through; a
non-blocking wall opens when the party steps onto it. With `detect magic` or `never`, walking into it is exactly like
walking into rock (no log line, nothing opens), so give it a link to open it.

With `detect magic`, a detect magic (the runtime's `detectMagic()` or a Detect magic item, section 7.2) that reaches its
cell opens it fully. Links: `enable` re-hides it as a solid textured `wall` (blocking per `blocksMovement`, whatever
`startsRevealed` says), `disable` always opens it (even a barrier and even with `never`), `toggle` re-hides it when it
is open and opens it otherwise; `activate` reveals it. It is **never spotted** by passive detection (a hand-edited
`hidden` is ignored).

### `teleport`

*Footprint:* cell

`destination`.

### `voice`

*Footprint:* cell

`message`.

### `ending`

*Footprint:* cell

**Ending.** The adventure ends here. `name` (which ending it is, for games with more than one, default blank), `message`
(**Closing text**, shown to the player, default blank), `hidden` (default on: an icon in the editor and no sprite, and
it is never spotted), `startsEnabled`. It goes off when the party steps onto it, or, when something is linked to it, by
its links only. The host gets an `ending` event (section 11.6) and decides what happens: the runtime itself doesn't
stop. The preview shows the text as it does a sign's and plays on.

To end the game when a boss dies, give the monster a **Broadcast on death** channel, listen for it with a Receiver, and
link the Receiver to the Ending. The Dungeon window (section 4.8) says when the party can't get to an ending.

### `questToken`

*Footprint:* cell

**Quest token setter.** `op` (`set` default, `clear`, `increment`, `decrement`), `key` (token name, trimmed; default
`quest`), `value` (text, greyed out for `clear`; default `true`), `rearm` (default `always`), `hidden` (default on, an
icon in the editor and no sprite), `startsEnabled`. When it fires (a link, a Receiver chain, or the player stepping onto
it if nothing links to it, like any effect) it changes one token in the session's quest token dictionary (sections 7 and
11.4). **Value parsing:** `true`/`false` (any case) are booleans, plain decimals (`3`, `-2`, `1.5`) numbers, anything
else (`3 keys`, `1e3`, `0x10`) text.

`set` stores the parsed value. `increment`/`decrement` use the value as the amount if it is a number, else 1, starting
from the current value if that is a number, else 0 (a missing, boolean or text token counts as 0); a decrement can go
negative. `clear` deletes the token. A blank key does nothing but log "no token key set".

A Quest token trigger (`tokenTrigger`, 6.3) on the party's level reacts to the change in the same turn. The `quest`
broadcast that follows a change (section 11.6) still fires no Receivers.

### `door`

*Footprint:* cell

`frame`, `pane`, `lockedPane`, `openPane`, `slide`, `startsLocked`, `startsOpen`, `keyItemIds`, `keyTokens`. A sliding
door in a 1-wide neck. `openPane` is an optional sprite drawn in the doorway while the door is open and unlocked: empty
or none = the pane slides as before. A locked door shows `lockedPane`. Gameplay is unchanged: an open door is passable
and see-through. The preview debugger can edit it. Walk into it or use it to open it. A locked door opens for a link
(`unlock`, `open`, `toggle`) or, in the runtime, when the party carries any item listed in `keyItemIds` (catalogue ids,
see `hasItem` in section 11.3) **or** a quest token requirement in `keyTokens` holds.

The runtime then unlocks and opens it and logs "Unlocked with \<item>" (the item's display name with its article, e.g.
"Unlocked with a gold key") or "Unlocked with tokens (\<requirement>)". `keyTokens` is a comma list of requirements:
`name` (the token is set and truthy: not `false`, `0` or `""`), `name=value` (equal to the value, parsed like a setter's
Value, so `stage=2` needs the number 2 and `done=true` the boolean) and `name>=n` (a number at least `n`). Any one met
is enough, and tokens aren't consumed. Entries the editor can't read are skipped (the Inspector lists them). Tokens are
checked when the door is bumped or used; a door doesn't open by itself when a token appears (link the setter to the door
with `open` for that).

### `doorLock`

*Footprint:* cell

`startsLocked`. State is controlled by `open`/`close` links (`unlock`/`lock` open/close it).

### `rotatingPuzzle`

*Footprint:* cell

`piece`, `positions`, `solution`. Placeholder mechanic.

### Notes

**Removed: `releaseMonster`** (Release hidden monster). It only logged text. Use a dormant monster (section 5) released
by a link instead. A project, level file or game export that still holds one loads without it and without any link to or
from it (`dropRemovedTraps` in `src/model/serialize.ts`, unversioned). A checkpoint saved with its state still restores
in the runtime (its entries are skipped).

**Removed: `flood`** (Flood / sand fill). It filled an area with fluid. Use a Water source (`fluidSource`, Starts
flowing off) started by an `open` link instead. A project, level file or game export that still holds one loads without
it and without any link to or from it. An old checkpoint still restores with the water it had, and the pouring stops.
Sand and mud don't flow, so from a source they fill only its own cell.
