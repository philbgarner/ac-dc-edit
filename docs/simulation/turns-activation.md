[Documentation index](../../DOCUMENTATION.md)

## 7.1 Per-turn evaluation

0. **Gates.** On the first step every logic gate reads its sources (a Starts on lever and destroyed furniture count as
   on, the rest as off). At the start of every step, momentary gate inputs that have just run out go off and their gates
   are re-evaluated at this step's settle.
1. **Triggers.** For each object of category `trigger` or `both`, excluding timers, logic gates and Quest token triggers
   (step 8), every event it offers (section 6.5) is tested:
   - `enter`: the player is in the footprint now and was not before.
   - `leave`: the reverse of `enter`.
   - `interact` / `tamper`: `interact` is set, and either the interact cell or the player's cell is in the footprint.
   - A lever's interact (the same test) is a flip: `on`, or `off` when it is on.

   `leave` is handled before `enter` (one occupant leaves as another arrives: the plate ends held). Each event that
   happened goes off as section 6.5 says (the counted event, the release, or a per-object legacy event) and fires only
   the links that listen to it (`event` equal to it, or `any`). Glyphs always use `enter` and fire all their links;
   receivers only fire on broadcasts. Triggers with `who: "monster"` react to monsters in step 4 instead.
   `createSimulator` reads a link with no `event` as `any`; levels loaded through the runtime or the editor are already
   migrated, so only a hand-built level passed straight to the simulator sees this.

   Before the triggers, the party's `partyTurn` picks resolve (section 7.5), then an `interact` on loot (the faced cell,
   or walk-over loot under the player) opens it (section 7.4).
2. **Unlinked effects.** An effect that is not the target of any link fires when the player enters its footprint. The
   exceptions are `drain`, `fluidSource`, `sea`, `light`, `doorLock`, `illusoryWall`, `rotatingPuzzle`, `darts` and
   `statueProjectile`, which require a link.
3. **Pending work.** Delayed link propagations and timer expiries due this turn are processed, including any zero-delay
   follow-ups they schedule. After each round of due work the logic gates settle (section 6.3, "Logic gates"), and the
   two loop until neither has anything left (at most 64 rounds). Every other call that runs pending work (`fire`,
   `broadcast`, `damageFurniture`, `damageMonster`, `disarm`, `throwAt`, `swapWithParty`) settles gates the same way.
   Burning walls of flame then hurt whoever is in them (gas clouds hurt at the end of the turn instead, step 7).

   **Rolling furniture** (see `fallingBlock`) moves between this step and step 4: every falling block's piece still
   rolling, oldest landing first, advances by its block's Roll speed, hitting and shoving whoever is in the way and
   setting off triggers as it goes; then pending work runs again. A piece starts the turn after it lands. Monsters and
   NPCs then act on where the party was shoved to. Skipped when `only` is set (the opening strike), and nothing outside
   `step()` (such as `fire` or `broadcast`) moves a roll, though it can start one.
4. **Monsters.** Every monster whose turn it is acts (section 7.5): those listed in `order` first, in that order, then
   the rest in placement order; if `only` is set, only those monsters act. Each acting monster re-judges whether it's
   engaged with the party (an `engage` event on a change). Monsters that moved set off the `enter` and `leave` events
   (leave first) of triggers with `who` = `monster` or `any`, and pending work (and the gates' settling) runs again.
   Finally, dead monsters drop out of the fight (also after `fire`/`broadcast`), and `sim.engaged()` lists the living
   engaged monster ids in placement order.
5. **Water plates (the session, after the fluid step).** `step()` doesn't read fluid. Each turn the session runs, in
   order: the simulator step and its settle, then the level's sea moves one turn (section 6.4, `sea`), then its water
   sources and drains (an open drain removes the excess above its cap from its own cell, and nothing pours above the cap
   there) and the fluid step, then `sim.fluidPlates(turn, levelAt, player?)`, then settle again. `levelAt(x, z)` returns
   `{ type, level }` (the drawn level, 7 per floor step) or `null` when no fluid shows there (the session reads the
   level's fluid world; a level with none reads dry). For every pressure plate with `who: "water"` it sets `wet` and
   fires `enter` (a false to true change) or `leave` (true to false) as section 6.5 says, so a plate goes off the same
   turn the water reaches its level, in realtime idle ticks too. `wet` follows the water even while the plate is spent,
   disabled or disarmed, so re-enabling it doesn't fire for an old rise. Type: `FluidLevelAt`. Links it fires that open
   doors or open drains and sources take effect on the fluid next turn.
6. **Fluid hazards (the session, after the water plates).** The per-turn order is: simulator → sea → water sources and
   drains (each open drain caps and drains its own cell only) → fluid step → water plates → hazards. The hazard check
   looks at the party's cell on the level it ends the turn on. A full cell (drawn level ≥ 7, `DROWN_LEVEL`; in a sea,
   water over the camera, level 28 for the default eye height) of a fluid whose drowning dice aren't empty rolls them on
   the session rng: a `drowning` event, then a `damage` event with `damageType: "drowning"` and log line "You are
   drowning!". Then a fluid with contact damage (the type's `damage` dice; acid 1d4) rolls that at any visible depth: a
   second `damage` event with the type's damage type ("acid" for acid) and "The acid burns!". Both go through the normal
   damage path (a `damage` SimEvent, so they also show as `sim` events and log lines; party sprite flash, floating
   number of the HP actually lost, `death` at 0). A `damage` handler that moves the party (teleport, restart, another
   level) or a death skips the rest. Drowning applies to every fluid type, so sand and mud bury (its damage type is
   `"drowning"` in all of them, deep acid included, which then also deals its contact damage); monsters wade unharmed.
   Water only moves on the level the party is on: a level it left freezes until it returns.
7. **Gas (the session, after the fluid hazards).** The full per-turn order is: simulator step → sea → water sources and
   drains → fluid step → water plates → fluid hazards → gas step → gas exposure. The gas step follows the terrain
   (walls, closed doors, standing blocking illusory walls and falling-block pieces, as for fluid; a cell that became
   solid passes its gas to its open neighbours), spreads every cloud with atomic-core's fluid levelling on a flat field
   (`GAS_SECONDS_PER_TURN` = 0.25 sim seconds a turn) and fades each by an even share (a cloud with `t` turns left keeps
   (t − 1)/t of its gas, so it is gone at the end of its last turn). Gas exposure is `sim.gasExposure(turn, gasAt,
   player)` (section 7), settled like any sim event (damage flash, floating number, death, `skillcheck`). A puff lands
   the turn its trap fires: a trap set off by the turn's step puffs before that turn's gas step, so a party standing on
   it rolls its first save that turn; a host `fire()` between turns puffs at once and hurts from the next turn. `step()`
   reads the gas as it stood at the start of the turn (`TurnInput.gasAt`) for monster movement. Gas only moves on the
   level the party is on: a level it left freezes until it returns. The opening strike of a fight runs this too.
8. **Quest token triggers (the session).** `step()` doesn't read tokens. The session calls `sim.checkTokens(turn,
   getToken, fired, …)` and settles the result, repeating with the same `fired` set until nothing new goes off (section
   7a); a token changed in answer to a stopped repeat waits for the next check. It does so: straight after the simulator
   step and its settle, before the water sources, so a door opened this way lets water through the same turn; on
   arriving on a level, for any reason (after `levelchange`); just after a token write outside a turn (`setToken`, the
   debugger, a host `fire()` that runs a setter); and when an NPC talk closes. It never checks while a talk is open or
   the party is down, and only checks the level the party is on: other levels catch up on arrival (the table in section
   6.3).

## 7.2 Activation

Firing an object proceeds as follows:

0. A **timer** is handled first, whatever its `enabled` state: it becomes enabled, and its countdown starts (or
   restarts, replacing a running one): it emits `trigger` ("started (N turns)"), schedules its expiry after `delay`
   turns (Delay; saves from before Delay/Cooldown stored it as `turns`, which `deserializeProject` moves to `delay`) and
   stops there. A Timer with `startsEnabled` starts its countdown itself on the simulator's first `step()`, so a lone
   Timer needs no link or plate. The countdown is not started again on level revisits (simulators are cached per level),
   only after `restart()`.
1. Nothing happens if the object is disabled, spent (`once`), not yet re-armed (`reset`), or has reached
   `maxActivations`.
2. The activation count increments. `rearm: once` marks the object spent. `rearm: reset` re-arms it after `rearmTurns`.
3. (Timers: see step 0.) On expiry a timer emits `trigger` ("time's up!"), fires its links, and, if `repeat` is set,
   reschedules itself `cooldown + delay` turns later (Cooldown, default 0: turns it rests after firing before its Delay
   counts again). An expiry is skipped if the timer was disabled meanwhile.
4. A **trigger** emits `trigger` (with `event`, see section 6.5); a lever flips its state first. A link (or `fire`, or a
   failed disarm with Sets off) that activates a trigger sets off its counted event; a lever flips and reports `on` or
   `off`. A release (`leave`) can't be set off this way. An **effect** runs its behaviour (7.3). A rotating piece
   advances one position and propagates only when it reaches `solution`.
5. Outgoing links fire immediately, or after `delay` turns.

Chains are cut off at depth 32 with a `message` event, which guards against link cycles. A **logic gate** is never
activated: links into it record an input, and `fire()` on it only emits a `message`. Its output links start a new chain
(depth 0) each time it changes, so a long gate → effect → receiver → gate path isn't cut by the limit; the once-per-turn
rule bounds such loops instead. `sim.gateState(id)` returns a gate's `{ op, inputs: { from, on, until? }[] }` (`until`:
the last turn a momentary input counts, only while it hasn't run out and isn't latched; undefined for anything that
isn't a gate); its output is `sim.stateOf(id).on`. The debugger may set the output with `patchState(id, { on })`:
silently, like a lever (no links fire); any other key on a gate throws.

**Disarming.** `sim.disarm(id, turn, player, { result?, swinging? })` is the party trying to disarm a trap (the
session's `disarm()` picks the target and passes the turn; the simulator rolls and applies it). Checks, in this order,
so a hidden trap the party hasn't seen answers the same whatever it is: not a trap or hidden and unrevealed
(`notVisible`), no Disarm chance param or a chance of 0, or a blade mid-swing (`notDisarmable`), already disarmed, spent
or broken (`alreadyDisarmed`; a disabled trap waiting for an enable link can still be disarmed). Refused attempts change
nothing and use no rng. Otherwise it rolls 1d6 on the simulator's rng and succeeds on a roll up to the trap's Disarm
chance (6 always succeeds, without a roll); `{ result }` replaces the roll (no rng used) but can't override a chance
of 0. Each attempt that rolls or is forced reports one `skillcheck` (`check: "disarm"`) before its `state` events
(section 11.6).
- **Success** sets `disarmed`, clears `enabled` and sets `spent`, emits one `state` event ("You disarm the tripwire.")
  carrying `disarmed: { id }`, and fires no links. A disarmed trap never fires again: `fire`, stepping on it and
  activate, enable and toggle links all do nothing (the `disarmed` flag wins in activation, ahead of a Timer's enable).
  A delayed links entry it queued earlier still runs. A disarmed tripwire counts as snapped (spent), so it disappears;
  every other trap stays drawn. Permanent until `restart()`; the debugger may clear it with
  `patchState({ disarmed: false })` (also set `enabled` and `spent` back).
- **Failure** emits "You fail to disarm it." and leaves the trap armed, so it can be retried. With **Sets off on failed
  disarm** the trap then fires as `fire` would (damage, links), after that line.
- **Blades** (axe, disc, spikes) can be disarmed while retracted and not broken, hidden ones once revealed (a hidden
  blade is revealed by its first swing or by being spotted). A disarmed blade never swings again and stays recessed.
- Reach: the trap's footprint covers the party's own cell or one of its four orthogonal neighbours, ahead, behind or to
  either side (no diagonals; any cell of a tripwire or painted area counts; a wall trap from the cell it is mounted in,
  any facing). Only a click on the party's own cell or an orthogonal neighbour disarms. One shared rule serves
  `disarm()`, `disarmable()` and clicks. A left click on a reachable trap disarms it ("Click rules"). Click range
  extends interact levers and wall buttons (not disarming), but only from the open side: the party's cell is in the
  half-plane on the button's Facing side, never beside or behind its wall (section 11.5, "Click rules").

**Detect magic.** `sim.detectMagic(inReach, turn, player)` is the party detecting magic (the session's `detectMagic()`
and Detect magic items work out the reach and pass the turn; the simulator applies it). `inReach(x, z)` says which cells
it reaches: the session uses every cell within radius 4 (Chebyshev; `detectMagic({ radius })` overrides it, 0–12) of the
party in line of sight, the same shadowcast as checkpoints (`visibleWithin` in `src/engine/fov.ts`) with solid cells,
closed doors and furniture with Blocks vision opaque. An opaque cell in view counts as reached (so a solid illusory wall
in view is), but nothing behind it. The targets come from `magicTargets` in `src/traps/detectMagic.ts` (pure), each kind
in placement order:
1. Illusory walls with `dispelledBy` `detect magic` that still stand (look `wall` or `barrier`) on a reached cell open
   fully, as a touch reveal does (`illusion: { active: false, look: "open" }`). Touch and never walls aren't affected.
2. Hidden magical traps that can be spotted (hidden, unseen, not spent or broken; disabled ones count) with any
   footprint cell reached are spotted with no roll: `revealed`, and a `state` event with
   `detected: { ..., how: "magic" }` and "You spot a ...". They stay armed.
3. Magical Illusory monsters on a reached cell, not already disarmed or spent, hidden or not: spotted and disarmed for
   good (`revealed`, `disarmed`, `enabled` off, `spent`), one `state` event with `detected` (`how: "magic"`) and
   `disarmed: { id }`, text "You see through the illusory \<monster>." (blank Appears as: "illusory monster").
It uses no rng, fires no links and returns no events when nothing is reached. A host running its own simulation calls it
with its own reach predicate.
