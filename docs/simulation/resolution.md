[Documentation index](../../DOCUMENTATION.md)

## 7.3 Effect resolution

- **Target areas.** An effect lands on its trap's target cells (`targetCells()` in `src/traps/target.ts`), set by the
  type's `target` shape: `cell` (its own cell), `footprint` (its painted area), `line` (straight out from its wall along
  its `facing` for `range` cells: darts, statue projectiles) or `burst` (open cells within `radius`, round corners but
  not through walls: flash, glyph). Lines and bursts stop at walls. The editor highlights the selected trap's target
  area, the target under the cursor while placing a trap, and every trap's with **Targets** (N).
- **Who gets hurt.** Damage and conditions only affect the player if they are in the target area, and every living
  monster there takes the damage too (one roll; each victim saves separately). A trap set off with nobody in reach still
  emits an `effect` event (and its particles). A wall of flame keeps burning everyone inside it each turn for its
  `duration`. A gas trap's release hurts nobody itself: its cloud does, each turn, to whoever ends the turn on a cell of
  it with gas at or above the threshold (a save per victim and per turn, `sim.gasExposure`, section 7).
  A falling block's rolling furniture hits whoever is in each cell it enters, once per entry, with the block as
  `sourceId` (see `fallingBlock`); its saves raise `skillcheck` at the block's cell, not the piece's.
- **Saving throws.** If `saveVs` is not `none`, the save succeeds on d20 ≥ `saveTarget`. A successful save gives 0
  damage with `onSave: negate`, or `floor(damage / 2)` with `half`.
- **Save or die.** If `lethal` is set and the save fails, the effect emits `damage` with `lethal: true` and `amount: 0`.
- **Damage.** Damage events carry `amount` and `damageType`: a trap's is its saved **Damage type**, else its type's
  default (section 6.2), also named in the log line; a failed save-or-die has it too. The runtime takes the whole amount
  off the party's one HP pool (section 11.4). The order is: saving throw, then the party's gear resistance (a resisted
  type is halved, rounded down, at least 1; the log line ends in " (resisted)" and the event carries `resisted`), then
  the HP pool. A save-or-die ignores resistance. A monster's `damageResists` halves a hit of that type the same way,
  after its saving throw, on every source (party attacks, traps, thrown poison); the line ends in " (resisted)" and the
  event carries `resisted`. A failed save-or-die ignores it.
- **Per-type rolls.** Darts roll `count` then `damage` per dart. Pits roll `damage` once per `depth`. Axe blades and
  serrated discs attack (d20 + `attackBonus` ≥ 11) before rolling damage.
- **Blade trap destroyer.** When a blade trap (`axeBlade`, `serratedDisc`) is about to activate and a decoration with
  `trapDestroyer: true` is on its target cell, the blade breaks instead of swinging. This is checked at activation
  against the furniture's live position (pushed furniture counts, whenever it was pushed there; it is not consumed; a
  destroyed destructible boulder no longer jams blades), so the simulator is handed a `destroyerAt(x, z)` lookup in
  `TurnInput`; a host driving `createSimulator` itself must supply it. There is no roll and no damage (anyone standing
  in the cell is unhurt), links do not propagate, `activations` doesn't increase and nothing animates. It emits one
  `state` event with `broken: { id }` and the text "...the blade jams on the \<furniture> and breaks!", and
  `TrapState.broken` becomes true (also `enabled: false`, `spent: true`). Broken is permanent: later activations,
  enable/toggle links and patching `enabled`/`spent` do nothing. It lasts for the session (kept across level revisits
  and `rebuild()`, reset by `restart()`); there is no save/restore of simulator state. Hidden blades break too, and the
  log line reveals them.
- **Destinations.** `slide` and `teleport` emit `teleport` with `destination`, but only if it is set. A successful save
  avoids a slide.
- **State changes.** `drain`, `sea` and `doorLock` toggle their open state when activated, and emit `state`.
- **Quest tokens.** `questToken` emits one `token` event carrying `token: { key, op, value }` (`value` already parsed)
  and a log line such as "Quest token setter: red_key = true", "… clears red_key", "… gems + 1" or "… gems − 1". The
  simulator is stateless about tokens: it only emits the event. The **session** owns the dictionary, applies each
  `token` event to it, and opens token doors. The dictionary is session-wide: it is kept across stairs, teleports,
  rebuilds and revisits, is untouched by death, and is reset to the starting tokens by `restart()` (section 11.4).
  Setters inside link loops are stopped by the chain-depth cut-off.
- **Endings.** `ending` emits one `ending` event with `ending: { name, message }` (trimmed, "" = none) and the text "The
  end: Escaped", or "The end" without a name. The session raises it as `ending` (section 11.6), unless the party is
  dead.
- **Messages.** `alarm` and `voice` emit `message`. The remaining effects emit descriptive `effect` events.
- **Monsters.** A hurt monster emits a `monster` event with its remaining HP; at 0 HP (or a failed save-or-die) it dies.
  `sim.monsterState(id)` reads its HP.
- **Destructible furniture.** See below.

**Destructible furniture.** A decoration with `destructible: true` takes damage from everything that deals damage:
darts, pits, damaging gas (each turn it stands in the cloud, with the raw roll), a wall of flame (the eruption and every
turn it keeps burning), a falling block, blade strikes, glyph fireball and lightning, and any other trap with a `damage`
param. It is hit wherever it stands in the trap's target cells (pushed furniture at its live cell; the simulator option
`furnitureAt(id)` supplies that, default its placed cell), however the trap fired: stepped on, linked, broadcast, a
timer or `fire()`. It takes the same raw roll the player and monsters are rolled against, with no saving throw
(save-or-die `lethal` doesn't apply). Lines (darts, statue projectiles) don't stop at furniture. Non-damaging effects
(sleep gas, mist, flash, spray, slides, teleports) leave it alone. Each hit emits a `furniture` event (with the hit's
`damageType`: the trap's, the smashing monster's melee type, or the type passed to `applyDamage`;
`furniture: { id, amount, hp, maxHp, destroyed, dropped }`, text "… the crate takes 4 damage (2/6 HP)"); its `sourceId`
is the trap, a monster that smashed it (below), or absent for host damage (`applyDamage`, below). Trap and monster hits
have no per-hit runtime event besides `sim` and the log. At 0 HP it is destroyed ("… — it is destroyed!"): its
`dropItemIds` are rolled (uids `loot_<id>_<n>`, like loot) and put down in its cell scattered towards the party
(`dropped`, `sourceId` = its id), then its links fire (as a sign's do: delay ignored; one step further down the chain
that dealt the blow, so the chain-depth limit still applies). Once destroyed it no longer blocks movement or sight
(party, monsters and the colliders agree), isn't pushable (debris stays where it was pushed) and is no trap destroyer; a
destroyed sign can't be read. The runtime swaps a piece's sprite by stage, in this order: destroyed, then low HP (a
`lowHpSprite` is set and `hp <= lowHpThreshold * maxHp`), then damaged (`hp < maxHp`), else the normal look, so repairs
(a debugger `patchObject` HP) swap it back. The stage (`"normal" | "damaged" | "lowHp" | "destroyed"`) is reported on
`furniturehit` and on hover; `"lowHp"` is reported only when a low HP sprite is set (so it matches what is drawn),
otherwise a hurt piece is `"damaged"`, and the stage doesn't depend on which other sprites are set. A destroyed one is
swapped to its `destroyedSprite` to its `destroyedSprite` (or removes it when that is blank or none), tosses the drops
out and emits `floor` then `furnituredestroyed`. Destruction is kept across level revisits, `rebuild()` and checkpoints
(`FurnitureState { hp, maxHp, destroyed }`, read with `sim.furnitureState(id)`, undefined for a decoration that isn't
destructible; HP from its `hp` prop clamped to 1–999). The runtime has no party "smash" action: the host decides how the
party hurts furniture and calls `applyDamage(id, amount, type?)` (section 11.5; the simulator's
`sim.damageFurniture(id, amount, turn, player, type?)`). It subtracts `amount` with no roll or save (the host does any
rolling), passes a turn, and at 0 HP destroys the piece exactly as a trap would (drops, links, `furnituredestroyed`);
the `furniture` event has no `sourceId` and its text has no trap label ("The crate takes 3 damage (2/5 HP)", "The crate
takes 3 damage — it is destroyed!"), and the runtime also emits `furniturehit`. Any Destructible piece can be hurt this
way, falling blocks' pieces included. The host may also let clicks do it: `setClickDamage(amount)` (section 11.5) turns
a click that would interact with destructible furniture into an `applyDamage` hit, with the same reach as an interact
click (the preview's "Click damages furniture" toggle uses it). Monsters with **Smashes furniture** break destructible
furniture that blocks their way (section 7.5): each smash is a `furniture` event with the monster's id as `sourceId`
("The ogre smashes it: the crate takes 3 damage (2/5 HP)"). Debugger: `sim.patchState(id, { hp?, destroyed? })`
(`FurnitureStatePatch`) changes it silently (hp clamped to 0..maxHp; 0 or `destroyed: true` destroys it with no drops,
links or event; `destroyed: false` revives it with at least 1 HP; other keys, and a decoration that isn't destructible,
throw). A host that pushes furniture itself must skip destroyed pieces (`pushableAt`/`planPush`/`trapDestroyerAt` in
`src/runtime/push.ts` take an optional `gone(id)` predicate for this): debris isn't pushable and doesn't stop a push. A
falling block's dropped pieces (`<blockId>~seal<n>`, see `fallingBlock`) are furniture too: pushable or trap destroyers
by their own props. They are never in `level.objects`, so such a host must also pass a level that includes the pieces:
`withPieces(level, sim)` in `src/runtime/asLeft.ts` returns the level plus every piece a falling block has dropped that
is still there (standing, or destroyed debris, which `gone` skips), at its block's cell; apply live positions to it
(pieces included) as for any furniture. `withPieces` and `droppedPieces(level, sim, withoutNewest?)` return only the
pieces that are still there (they read `sim.stateOf`, `sim.furnitureState` and `sim.pieceIds`; the piece objects are
cached across calls, so don't mutate them). `sim.pieceIds(blockId)` lists a falling block's pieces the simulator still
has state for (standing, or debris), in drop order; `[]` for anything that isn't a falling block with Dropped furniture.
A piece that is gone and left no debris is forgotten (see `fallingBlock`): its id stays valid but reads as gone
(`furnitureState` undefined, `applyDamage` returns `reason: "destroyed"`). The simulator's `furnitureAt(id)` is asked
for pieces' ids as well.
