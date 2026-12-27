[Documentation index](../../DOCUMENTATION.md)

## 7b Checkpoints, rest points and snapshots

**Checkpoints.** A `checkpoint` object is session-side: `createSimulator` leaves it out of its traps (no `stateOf`,
never triggered; links to or from it are dropped like any unknown id). The session (`src/runtime/session.ts`, with the
pure helpers in `src/runtime/checkpoint.ts`) checks after every turn, every level arrival and the end of every fight
which checkpoints the party is within range of and can see. One just approached is saved once the action has settled
(never mid-animation), and never while a fight is on or the party is dead: one approached during a fight is saved when
the fight ends, if the party is still in range and in sight. If several are approached at once, the last in placement
order is saved. Turning in place doesn't matter (line of sight doesn't depend on facing).

**Rest points.** A `restPoint` (section 6.3) is session-side like a checkpoint: `createSimulator` leaves it out of its
traps (no state, never triggered) and its links release nothing. The session runs it (`src/runtime/session.ts`, with the
pure rules in `src/runtime/rest.ts`):

- **Which one.** An interact uses the faced rest point (a wall one from its own cell, facing its wall, or its own cell
  when faced), or a far one the host judged usable (a click within Click range, like a lever); with nothing matched and
  nothing else usable faced (no door, furniture, loot, sign or interact trigger there), one underfoot. A door faced is
  just a door, unless the rest point is mounted on that wall. Using it spends the interact's turn; the rest starts after
  it.
- **Refusals** (phase `"refused"`, nothing spent), in this order: a fight is on or a hostile monster is engaged
  (`"combat"`, "You can't rest with enemies upon you"), the party lost HP or a monster swung at it during that interact
  turn (`"damaged"`, same line), no uses left (`"used"`, "You can't rest here again"). Full HP
  is no reason to refuse: the party may rest just to pass the time.
- **Resting.** The heal is rolled once on the session rng when the rest starts (blank = the HP missing). "You settle
  down to rest." In first person the party then turns to the rest point's **Facing** (animated, not a game turn); with
  the camera pulled back far enough to show the party sprite (section 5) it keeps its view. Each later turn is a **rest
  turn**: it passes like a wait, every `turnMs` milliseconds (the rest point's **Turn time**; 0 = the project's tick
  length) in **every** play mode (turn-based included: the idle clock runs while resting), and monsters keep moving.
  After the turn, in order: the party dead ends it (`"death"`); a monster swing since the last rest turn (hit or miss)
  ends it (`"attacked"`); HP below where the last rest turn left it (a trap, the host's `setHp`) ends it (`"damaged"`);
  a fight or an engaged hostile ends it (`"combat"`); then the **ambush roll** (below); then the turn heals its share
  (`floor(total × n / turns) − floor(total × (n − 1) / turns)` for turn n, so the shares sum to the total), with a
  floating heal number. The rest ends `"complete"` after `turns` rest turns ("You finish resting (+N HP)."), also when
  HP is full before that. HP gained is always kept; with none gained, the log lines leave out "(+N HP)".
- **Talking.** Clicking an NPC while resting ends the rest (`"talk"`, "Your rest is interrupted (+N HP).") and opens the
  talk; an open talk stops the idle clock, rest or not. While a talk is open, interact can't start a rest (actions are
  refused).
- **Uses.** With `uses` above 0, starting a rest spends a use, whatever happens after (a rest ambushed or interrupted
  before healing still costs one). Uses spent are kept per level, saved in checkpoints and cleared by `restart()`.
- **Getting up.** Any key or host action (`act`, a click other than an inspect, `step` with anything but `"wait"`,
  `useItem`, `throwItem`, `dropItem`, `pickUp`, `dropItems`, `disarm`, `applyDamage`, `detectMagic`) ends the rest
  (`"input"`, "You get up (+N HP).") before acting; an interact (key or click) only gets up, using no turn. A paused
  `step("wait")` advances the rest one turn; pausing holds it. Leaving the level ends it (`"levelchange"`, no log line;
  a rebuild of the same level keeps it), and `restart()` and `restoreCheckpoint()` end it (`"reset"`, no log line). The
  rest itself is never saved, and resting never saves a checkpoint.
- **Ambushes.** With linked Dormant monsters (the ambush templates: a rest point's links to monsters whose Dormant isn't
  "no", in link order, once each) and `ambushChance` above 0, each rest turn rolls a d6 on the session rng and raises a
  `skillcheck` (`check: "ambush"`, `actor: "party"`, `dice: "d6"`, `direction: "over"`, `target` = chance + 1,
  `sourceId` the rest point, "Watch for ambush: rolled R (needs T+) - undisturbed/ambushed"). The rest is ambushed when
  the roll is at most the chance: one **copy** of each template spawns near the party (section 7.5, "Ambush copies"),
  "Something attacks your camp!", and the rest ends (`"ambush"`, with the copies in `monsters`; no heal that turn). If
  no copy found room, the rest goes on. No templates, or chance 0: no roll and no `skillcheck`. At the default 1 in 6
  over 6 turns about 2 rests in 3 are ambushed. Each ambush adds monsters that stay until killed; there is no cap.

**Snapshots.** Everything a simulator changes lives in one `SimState` record (trap `ObjState`s, loot states, `lootSeq`,
floor items, sign reads, pending firings, `booted`, `turn`, the last player cell, monster states and AI memory, every
destructible decoration's `FurnitureState`, the falling-block pieces still rolling in `rolls`
(`{ id, blockId, dir, energy, at }`; an older snapshot has none, one whose block or piece is gone is dropped, and a
malformed one throws "bad roll"), and every logic gate's `GateState` in `gates`
(`{ inputs: Map<sourceId, lastTurnOn>, dirty, changedAt }`, with `Infinity` for an input on until its release or for
good and `-1` for off; an older snapshot without `gates`, or a gate added since, restores the gate seeded from its
sources and, when the snapshot had already stepped, fires `on` on the next step if it is true; an unknown gate id is
dropped; a saved input from a source no longer linked into the gate is ignored, and one from a source deleted from the
level is pruned, which re-evaluates the gate on the next step (so it can change and fire its links; a gate that loses
all its inputs keeps its saved output)); a snapshot from before destructible furniture restores every piece intact, a
saved piece that has since been deleted or made non-destructible is dropped rather than rejected, and a piece's `maxHp`
follows its current `hp` prop, with HP left clamped to it; a falling block's dropped pieces are kept up to its saved
`pieces` count while it still drops furniture (an older snapshot's pieces that were removed by a debugger, or destroyed
with no debris, are dropped on restore, so a bloated old checkpoint is compacted; debris stays until its block next
drops a piece), and a snapshot from before numbered pieces (no `pieces`) restores `pieces` as 1 when `sealed`, else 0).
`sim.snapshot()` returns it as plain JSON data, with Maps, Sets and `Infinity` tagged by the generic codec in
`src/runtime/snapshotCodec.ts` (`{ $map }`, `{ $set }`, `{ $u8 }` base64, `{ $num: "Infinity" }`).
`createSimulator(level, rng, items, { from: snapshot })` starts from one instead of a fresh level, using no `rng` at
all: saved data for an object id the level doesn't have (an object deleted since the save, or no longer of that kind) is
forgotten, with its pending firings, so a checkpoint keeps loading after the level is edited (every Map in `SimState` is
keyed by object id for this reason); a value of the wrong type, or a non-string id, throws a readable `Error`; an object
new on the level (or a state field added since, such as a monster's `dormant`, which then takes the authored value;
fields of removed mechanics an older snapshot still has, a monster's `bleeding`, `staggered` and aggro fields, are
dropped) keeps its fresh value. A queued link firing carries its trigger `event` (a value that isn't a `TriggerEvent`
throws "bad pending entry"); one saved before per-link events, with none, fires as its source's counted event. The
`ignoreIds` option (a `ReadonlySet<string>`) names objects whose entries in the snapshot's states, pending firings and
hit sets are skipped; since unknown ids are forgotten anyway it only matters for an id that is still on the level, and
is rarely needed. Ambush copies (`<templateId>~spawn<n>`, section 7.5) in a snapshot are rebuilt from their template
when it is still a placed monster (their saved state, dead ones included, merged over a blank one) and dropped without
throwing when it isn't; `spawnSeq` (the copy counter) restores too, and an older snapshot without it starts at 0. New
state fields are saved with no extra code.
