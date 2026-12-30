[Documentation index](../../DOCUMENTATION.md)

## 6.3 Trigger types

### `pressurePlate`

*Footprint:* cell

*Link events:* `enter`, `leave`

`who` (Triggered by): `player`, `monster`, `furniture`, `any` (default) or `water`. **Water** plates ignore the party,
monsters and pushed furniture, and the other choices ignore water. `waterLevel` (Water level, whole number 1 to 28 drawn
levels, default 7; 7 = one floor step) and `waterFluid` (Fluid: `any`, the default, or a project fluid type id; static
fluids such as sand count) apply only while `who` is `water` (greyed out otherwise). A water plate fires `enter` when
the drawn fluid on its cell (of that type, or any) rises to the level or deeper and `leave` when it falls below; a
`waterFluid` id no longer in the project never fires it.

Everything else (links, Fire once, Delay, Max activations, held) works as for any plate. Older plates keep their `who`
and need no migration. Plates have no general Tint fields; instead `tintUp` / `tintUpStrength` (Tint when up) and
`tintDown` / `tintDownStrength` (Tint when pressed) are each a colour (default None) and a strength (default 1). The up
tint shows while the plate is up and the pressed one while it is held down (the simulator's `held` flag, so a wet water
plate counts; a spent, disarmed or disabled plate is never held and stays on the up tint). The switch is instant; with
both None the plate looks as before, and an old plate's authored `tint` still shows when the state's colour is None.

### `tripwire`

*Footprint:* edge

*Link events:* `enter`

`lineColor` (`#rrggbb`, default `#70541c`) and `lineWidth` (1 to 8 px at 64 px per cell, default 2) apply when `sprite`
is blank or none. It has no `display` or `rotate`: a saved `display` is ignored. See Tripwire rendering.

### `wallButton`

*Footprint:* wall

*Link events:* `interact`

—

### `lever`

*Footprint:* wall

*Link events:* `on`, `off`

`startsOn`. Each activation flips the lever; a flip to on is `on`, to off is `off`.

### `areaTrigger`

*Footprint:* area

*Link events:* `enter`, `leave`

OSE "room trap".

`music` ("Music"): the music area this is, one of those of the level's piece (section 4.9), blank = none. It goes by
where the party stands, whatever the trigger's state, Who and links (section 11.10, `music`).

### `treasureTamper`

*Footprint:* cell

*Link events:* `tamper`

`container` (`chest`, `coffin`, `sarcophagus`, `urn`, `altar`, `pile`). OSE "treasure trap".

### `tokenTrigger`

*Footprint:* cell

*Link events:* `on`, `off` with a Condition; none without (all its links fire)

**Quest token trigger.** `key` (Token, trimmed; default `quest`), `condition` (Condition, default blank), `delay`,
`maxActivations`, `rearm` (default `always`), `hidden` (default on: an icon in the editor and never a sprite in play,
since it is never spotted or revealed; off shows its sprite), `startsEnabled`. Goes off when a quest token (section
11.4) changes. Stepping on its cell does nothing, for the party or monsters. Links can `activate` it, enable it and
disable it. With a condition, `activate` counts as `on`; while the condition isn't met it is momentary (`held` stays
false, a gate gets a pulse, no `off` follows).

**Without a condition** it goes off on any change of its Token: set to another value (`1`, `"1"` and `true` all differ),
created or deleted. A blank Token watches nothing. **With a condition** (the syntax of a door's Opened by tokens, 6.4:
`red_key`, `stage=2`, `gems>=3`, a comma list means any one met) it ignores Token and works like a pressure plate: `on`
when the condition becomes true, `off` when it stops, and `off` only after an `on` that went off. A condition with no
readable entry is never met. Clearing a condition leaves its `on` / `off` links, which then fire on every change.

It compares what it last saw (`TrapState.tokenSeen`) with what is true when it is checked (section 7.1), so changes that
cancel out before the check do nothing. A change while it is disabled, spent or re-arming is recorded, so enabling it
later doesn't fire for an old change. When the party arrives on its level:

| Case | No condition | Condition |
| --- | --- | --- |
| First arrival (stairs, teleport) | once if the value differs from the starting one | `on` if true |
| Return to the level | once if it differs from last seen | `on` if newly true, `off` if newly false |
| Game load, start level | nothing | `on` if the starting tokens meet it |
| `restart()` | nothing | `on` on arrival if the starting tokens meet it |
| Checkpoint restore, level in the save | nothing, unless a change was unsettled when saved (then once) | the same |
| Checkpoint restore, level not in the save | as a first arrival | as a first arrival |

**Loops.** Within one chain of changes each trigger goes off at most once per event; a repeat only logs a `message`
"\<name>: token loop, stopped" (with a condition, `held` and the gates it feeds still follow it). So one linked to a
setter that increments its own token counts up once. With a Delay each later turn is a new chain, so it repeats once per
delay.

### `timer`

*Footprint:* cell

*Link events:* — (category `both`)

`delay` (Delay, turns before it fires, default 3), `cooldown` (Cooldown, default 0: with `repeat`, turns it rests after
firing before the Delay counts again, so one cycle is `cooldown + delay`), `repeat`, `startsEnabled`. Waits `delay`
turns, then fires its own links. Older saves' `turns` loads as `delay`. With `startsEnabled` (the default) it is running
from level load, with no link needed; without it, it waits until a link activates or enables it. See section 7.2.

### `gateAnd`

*Footprint:* cell

*Link events:* `on`, `off`

Logic gate (AND): on while all of its inputs are on. Params: only `delay` (Delay, turns before its links fire after it
changes, default 0) and `pulseTurns` (Pulse turns, default 1, 0–999). No sprite, `display`, `rotate`, `magical`,
`hidden`, `startsEnabled`, `who` or re-arm params. See "Logic gates" below.

### `gateOr`

*Footprint:* cell

*Link events:* `on`, `off`

Logic gate (OR): on while any of its inputs is on. Same params as `gateAnd`.

### `gateNot`

*Footprint:* cell

*Link events:* `on`, `off`

Logic gate (NOT): on while none of its inputs is on; with several inputs it acts as NOR. Same params as `gateAnd`.

### `checkpoint`

*Footprint:* cell

*Link events:* — (session-side)

`name` (blank = "Checkpoint"; shown in the log, the `checkpoint` event and the editor's Preview menu) and `range` (0–12
cells, default 2). **Saves the game** when the party's cell is within `range` cells of it in Chebyshev distance (a
square; 0 = standing on it) **and** its cell is in line of sight (walls, illusory walls drawn as walls, closed doors and
furniture with Blocks vision block; a see-through barrier doesn't; `withinSight` in `src/engine/fov.ts`). It fires
on **every approach**: coming into range from outside saves again, staying in range doesn't, and arriving on a level
(start, stairs, teleport, a pit fall, host travel) counts as coming from outside.

It has no runtime state, is never simulated, and can't be linked (the Link tool refuses it). Drawn by default as a
visible shrine billboard (its placeholder glyph ✚); set its sprite to "(none)" to hide it. Display as = wall mounts it
on the wall opposite its Facing (Facing stays the way the party faces on restore), or draws a billboard if there is no
solid wall there. Selecting one in the editor shows its range square. See section 7 "Checkpoints" and section 11.5.

### `restPoint`

*Footprint:* cell

*Link events:* — (session-side)

`name` (blank = "Rest point"; shown in the log and the `rest` event), `turns` (1 or more, no upper limit, default 6),
`turnMs` (**Turn time**: milliseconds per rest turn, up to 60000, default 500, also for rest points saved without it;
0 = the Gameplay panel's Tick), `heal` (dice for the HP
healed over the whole rest; **blank = full**, the default), `uses` (0–99, 0 = unlimited, the default) and `ambushChance`
(0–6 in 6, per rest turn, default 1). The party **rests over several turns** at it: interact with it (F facing it, a
click on it near or within Click range, or F standing on it with nothing else faced). Each rest turn heals a share of
the heal (the shares sum to it) while monsters keep moving; a rest point's links name its **ambush templates** (dormant
monsters; section 6.5), and each rest turn may spawn a copy of each near the party.

Refused during a fight or with a hostile monster engaged, right after the party was hurt, or with no uses left. At full
HP the party can still rest, to pass the time: all the turns pass, a use is spent and ambushes are rolled. It has no
simulator state, is never triggered, and nothing links into it. Drawn by default as a billboard (placeholder glyph ☼);
Display as = wall mounts it on the wall opposite its Facing, or draws a billboard if there is no solid wall there; both
are clickable. See section 7 "Rest points" and the `rest` event (section 11.6).

### `glyph`

*Footprint:* cell

*Link events:* — (category `both`; always goes off on enter)

`glyph` (`fireball`, `sleep`, `paralysis`, `lightning`, `fear`, `teleport`), `mode` (`onStep`, `alwaysActive`), plus
damage and save. In the editor, picking `fireball` also sets **Damage type** to fire and `lightning` to lightning (the
other glyphs leave it alone). These variant rules are editor only (the preview debugger included): the simulator reads
the saved `damageType`.

### Notes

**Logic gates.** `gateAnd`, `gateOr` and `gateNot` (pure helpers in `src/traps/gates.ts`: `isGate`, `gateOp`,
`gateValue`, `inputKind`, `gateInputs`, `gateOrder`, `feedsBack`, `gateWarnings`) combine triggers without code. Their
cell doesn't matter (like a Timer's or a Receiver's) and they are never drawn in play, not even with Show hidden; the
editor shows their icon (`&`, `+`, `¬`) as a floor marker in the gate colour.
- **Inputs.** Every link into a gate is an input, keyed by its source: several links from one source are one input, and
  the link's `event` and `action` are ignored (it hears every event its source fires). Any link source can feed a gate:
  triggers, effects, timers, receivers, signs, destructible furniture and other gates.
- **Level and pulse inputs.** A pressure plate or area trigger is on from its `enter` until its `leave`, a lever, a
  Quest token trigger with a condition or another gate from its `on` until its `off`, and destructible furniture for
  good once destroyed. The plate's own rules carry over: a disabled or spent plate doesn't go on, a disarmed one keeps
  its last value, the first leave of two occupants releases it, and a party already standing on a plate at level start
  isn't on. Everything else (wall button, tripwire, treasure tamper, glyph, timer, a Quest token trigger without a
  condition, receiver, including a monster's death channel through a receiver, sign, effect, or a level source firing an
  event outside its pair) is a **pulse**: on for the gate's Pulse turns from the turn it fires (1 = that turn only), or
  for good with Pulse turns 0. A source's own Delay delays the input.
- **Result.** AND is on while all inputs are on, OR while any is, NOT while none is (several inputs: NOR). A gate with
  no inputs never fires. When its result changes, it emits a `trigger` event (`event` `on` or `off`, text "\<name> (on)"
  / "(off)") and fires its links with that event after its Delay: links choose `on`, `off` or `any`, like a lever's. Its
  output is `ObjState.on`, starting off.
- **Start state.** A gate that is already true at the simulator's first step (NOT of an empty plate, OR with a Starts on
  lever, a Quest token trigger that went off on arrival) fires `on` then, once per simulator: revisits don't repeat it,
  `restart()` does.
- **Settling.** Gates settle after all of a step's input changes, in topological order over gate-to-gate links, so they
  never fire on an in-between state.
- **Loops.** Each gate changes its output at most once per turn; a further change waits for the next turn (it stays
  dirty), so a NOT wired into itself blinks once per turn and nothing hangs. This counts by turn, so two host calls in
  the same turn can't flip a gate twice.
- **Not set off.** Stepping onto a gate's cell, `fire()` (only a `message` "\<name>: gates follow their inputs (can't be
  fired)"), clicks and hover do nothing. Gates can't be disarmed or spotted.
