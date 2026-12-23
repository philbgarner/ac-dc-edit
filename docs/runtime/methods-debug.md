[Documentation index](../../DOCUMENTATION.md)

## 11.5b Game methods: debugging

### `inspect()`

A `SessionSnapshot`: everything `getState()` returns plus the current level's `monsters`
(`{ id, name, object, state, initiative? }`: `object` is the `PlacedObject` with its props, `state` a `MonsterState`,
`initiative` its `InitiativeEntry` while fighting), `traps` (`{ id, trapType, name, object, state, door?, gate? }`:
`state` is a `TrapState`
`{ enabled, activations, spent, armedAt, on, open, position, burnStart, burnUntil, pendingAt?, broken, revealed, disarmed, sealed, pieces, illusionRevealed, held, wet, poured, tokenSeen }`
(`tokenSeen`: what a Quest token trigger last saw, the token's value as JSON or `"1"` / `"0"` for its condition (section
6.3); `""` for everything else; read-only, not in `TrapStatePatch`; an older checkpoint starts it from the starting
tokens; `poured`: turns a limited Water source (`runTurns` above 0, section 6.4) has poured since it last opened; 0 for
everything else; read-only, not in `TrapStatePatch`; an older checkpoint restores it as 0; the lingering gas fields
`lingerStart`, `lingerUntil` and `hit` were removed with gas clouds, and the `ward` and `gas` markers were removed too
(use the entry's `trapType`); an older checkpoint that has any of them restores with them dropped; `wet`: a pressure
plate with `who: "water"` has fluid at or above its Water level on its cell now (section 7.1 step 5); false for
everything else; read-only, not in `TrapStatePatch`; an older checkpoint restores it as false; `held`: a pressure plate
or area trigger whose counted enter went off and nobody has left since, so a leave link may fire, or a Quest token
trigger whose `on` went off and whose condition still holds; false for everything else; read-only, not in
`TrapStatePatch`; an older checkpoint restores it as false, so a party standing on a plate when it was saved fires no
leave link on the first step off; `illusionRevealed`: an illusory wall shows see-through (a barrier, or open floor when
it doesn't block) rather than as a solid wall while enabled; starts from `startsRevealed`, cleared by an enable link,
`patchObject(id, { enabled: true })` or revealing it; false for everything else; read-only, not in `TrapStatePatch`;
`sealed`: a falling block with dropped furniture has its newest piece standing (destroying that piece clears it;
destroying an older one doesn't); the debugger may set it (a fresh piece drops, when the newest isn't standing) or clear
it (the newest piece goes, silently) with `patchObject(id, { sealed })` (setting it while the party stands on the block
throws, as does setting it on a block with no dropped furniture); `pieces`: how many pieces a falling block has ever
dropped (the newest id is `<blockId>~seal<pieces>`, `~seal` for 1); the ones still on the level are
`sim.pieceIds(blockId)`; 0 for everything else; read-only, not in `TrapStatePatch`; `pendingAt`: a Timer's countdown
fires on this turn; absent when it isn't counting down; `broken`: a blade trap broken by a trap destroyer; `revealed`: a
hidden trap the party has seen, because it was spotted, went off, or (blades) swung or jammed, so it's drawn even if
`hidden`; read-only); Door objects add `door: { open, locked }` from the live door; logic gates add `gate`
(`GateSnapshot` `{ op: "and" | "or" | "not", inputs: { from, name, on, until? }[] }`: one input per source linked into
it, in link order, `name` its label, `on` whether it counts now, `until` the last turn a momentary input counts while it
hasn't run out and isn't latched; the output is `state.on`, which `patchObject(id, { on })` sets silently)), `loot`
(`{ id, name, object, state }` with `LootState` `{ locked, opened }`), `furniture` (destructible decorations only:
`{ id, name, object, state }` with `FurnitureState` `{ hp, maxHp, destroyed }`; also includes every standing piece a
falling block has dropped, destructible or not (`object.props.destructible` tells), with `id` `<blockId>~seal`,
`<blockId>~seal2`, …, `name` the dropped furniture's name and `object` the synthetic decoration at its block's cell),
`floor` (as `floorItems()`), `engaged` (monster ids in the fight) and `channels` (every broadcast, receiver, alarm and
monster alert/death channel on the level, plus `sign` if it has a Sign, sorted; the runtime-sent `quest` channel isn't
listed). All copies; empty lists while loading.

### `patchMonster(id, patch)`

Debugging: change a monster's runtime state on the current level. `patch` (`MonsterPatch`) may set `hp`, `maxHp`,
`dead`, `x`, `z`, `hostile`, `alerted`, `engaged`, `poisoned` and `charmed` (`poisoned`: a whole number 0–99, turns of
poison left; a kill clears it. The removed `aggro`, `bleeding` and `staggered` keys are refused like any unknown key.
`charmed: true` also makes it peaceful (`hostile: false`) and takes it out of the fight; it is refused together with
`hostile: true` and on a dormant monster; `hostile: true` alone breaks a charm, as an attack would; a kill clears it).
`hp` is clamped to 0..maxHp; `hp: 0` or `dead: true` kills it (and takes it out of the fight); `dead: false` on a
monster at 0 HP revives it at full HP (the level is rebuilt to show it); `x`/`z` must be an open, in-bounds cell with no
other living monster (it glides there); `engaged: true` needs a hostile, non-static, released (not dormant), uncharmed
monster.

`dormant` itself isn't patchable (`MonsterState.dormant` is read-only; only a link releases a monster). Everything is
checked first, and a bad id or value throws an `Error` with a readable message, changing nothing. Returns the new
`MonsterState`. Fires `monster` (text ending "(debug)"; no `sourceId`) when its HP or death changed, `encounter` when
the fight changes, and `inspect` (`reason: "patch"`). A kill this way doesn't send its `deathChannel`. Changing the
monster's authored props (AC, damage, ...) isn't done here: the simulator reads those from the level's objects every
turn.

### `patchObject(id, patch)`

Debugging: change a trap's, door's, loot container's or destructible furniture's runtime state (`ObjectPatch`). Traps:
`enabled`, `spent`, `on`, `open`, `broken` (booleans; `broken` only on blade traps, otherwise it throws; setting it
swaps the blade to its broken sprite or back to the recessed look, and stops any swing) and `activations`, `position`,
`armedAt` (whole numbers, 0 or more; a puzzle's `position` below its `positions`). A lever's sprite and an illusory wall
follow at once: on an illusory wall `enabled: true` re-hides it as a solid wall (it also clears `illusionRevealed`, as
an enable link does) and `enabled: false` opens it; its collider is restored to match.

A falling block's `sealed: true` drops a fresh piece when its newest isn't standing; `sealed: false` removes the newest
piece silently and for good (no debris, drops or event; its id then reads as gone: `applyDamage` returns
`reason: "destroyed"` and `patchObject` on it throws "No object"); it throws on a block with no dropped furniture ("Only
a falling block with dropped furniture can have a piece in place"). Doors: only `open` and `locked`, applied to the live
door. Loot: `locked` and `opened`. Destructible furniture (`FurnitureStatePatch`): `hp` (clamped to 0..maxHp) and
`destroyed`; hp 0 or `destroyed: true` destroys it silently (its look and sight/movement update, but no drops, links or
`furnituredestroyed`), `destroyed: false` (or a new `hp` on a destroyed piece) revives it with at least 1 HP and
rebuilds the level; a decoration that isn't destructible throws.

Any standing piece a falling block dropped (`<blockId>~seal<n>`) takes the same furniture patch when it is destructible
(an indestructible one throws); destroying the newest clears its block's `sealed`. Throws on an unknown id, a key that
doesn't apply or a bad value. Fires `inspect`.
