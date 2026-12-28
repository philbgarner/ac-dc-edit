[Documentation index](../../DOCUMENTATION.md)

## 7.5b Attacks, dormant monsters and engagement

- **Monster attacks.** A hostile monster next to the party (orthogonally) attacks it: d20 ≥ THAC0 − the party's `ac`,
  where THAC0 = max(10, 20 − hit dice), so a 1 HD monster needs 19 − ac. That `ac` is the party's less its gear's
  `acBonus` (section 7.4). A natural 20 always hits and a natural 1 always
  misses. A hit emits `damage` (no character: the party is one HP pool) and `combat`, rolling the monster's `damage`
  dice (at least 1; default `1d4`) of its `damageType` (default `slashing`), with the text "The goblin hits you for 3
  (14 vs 10)". A miss emits `combat` ("The goblin attacks you — misses (…)"). A party at 0 HP (`Combatant.down`) isn't
  attacked. `CombatRoll.target` (and the roll's `skillcheck.targetId`) is `"party"`. Either way the preview/runtime
  plays a cosmetic lunge-and-back on the attacker's billboard (section 8) — an adjacent monster otherwise keeps
  idle-shuffling right up to its own turn; being "engaged" alone doesn't pin it to face the party. Every to-hit roll
  (the party's and the monsters') also raises a `skillcheck` event (section 11.6) just before its `combat` event. A
  monster that is shielded by a warding glyph (the party stands on an enabled one, and the monster doesn't ignore wards)
  makes no attack: no roll, no `skillcheck`, no `combat` event; it waits beside the party (see **Warding glyphs**).
- **Party attacks: bump, click and interact.** The party fights as one: one attack per turn, with the party's stats
  (from the player start, section 5; the session passes them as `TurnInput.party`). There is no separate attack action
  or key. In the session (section 11.5) an attack happens when the party **moves into** a hostile monster's cell (a
  strafe or backstep into one first turns the party to face it, as one turn), **interacts** with a faced monster, or
  **clicks** a monster in one of its four orthogonal neighbours (it turns to face it first). Moving into a monster that
  isn't hostile is blocked instead ("The goblin is in the way", no turn); interact and click attack it on purpose.
  Moving into a charmed monster swaps places with it. A click on a monster that is diagonal or farther away logs "Too
  far to attack" (no turn). The simulator side is `TurnInput.attack: CellRef`: one swing at the living, released monster
  on that cell (nothing for an empty cell, a dormant or dead monster, or a downed party), resolved before the monsters
  act, so a monster it kills never hits back. The roll is d20 + `attackBonus` ≥ 19 − the monster's `armourClass`
  (natural 20 always hits, natural 1 always misses); a hit deals the party's `damage` dice, at least 1, of the party's
  damage type (`Combatant.damageType`, default `slashing`). The party's gear (section 7.4) adds its `attackBonus` and
  `damageBonus` here, and a wielded weapon sets the type. A thrown poison's impact and ticks (section 7.4) are `poison`.
  A monster whose `damageResists` has the type takes half (section 7.3), and `combat.amount` is the reduced number; a
  poison-resistant monster takes half the impact and is still poisoned, and the 1-damage ticks are not reduced. The d20
  is rolled first, then the damage on a hit only. Any attack makes the monster hostile, breaks a charm, alerts it and
  (unless it is static) engages it. A hit emits `monster` ("You hit the goblin for 9 (20 vs 12) (41/50 HP)", or "… — it
  dies!") with a `hit` particle burst; a miss emits `combat` with `hit: false` ("You miss the goblin (5 vs 12)").
  `CombatRoll.attacker` (and the roll's `skillcheck.sourceId`) is `"party"`. **Removed:** the two-character combat menu
  (its actions, combos, all-in, passives), bleeding and staggered, knockback and shove, monster aggro, and the monster
  `weakTo` / `resists` params (stale values in saved files are ignored).
- **Dormant monsters.** A monster whose `dormant` param is `absent` or `inert` starts with `MonsterState.dormant` true.
  While dormant it never acts (no moving, attacking or smashing), and it can't be hurt by traps or the party, attacked
  (it isn't `monsterAt`, so a bump into an inert one is just blocked), engaged, or spotted by the host's minimap memory.
  An `inert` one holds its cell (it blocks monsters, pushes and the party, and a falling block pushes it aside like any
  monster); an `absent` one isn't there at all. Detect magic and trap spotting never look at monsters, so they are
  unaffected. A link into it (any action, section 6.5) **releases** it: an inert one wakes where it stands; an absent
  one comes out on its placed cell if that is free (in bounds, not rock or a standing falling-block piece, not the
  party's cell, no monster holding it, no standing blocking furniture, not a cell reserved this step such as the one a
  falling block shoves the party to, and walkable to the host, except that a cell whose furniture was just destroyed
  counts as open even before the host has caught up), else on the nearest free cell found breadth first (N, E, S, W)
  through passable cells within 3 cells (Chebyshev) of its placed cell. With none it logs "The goblin stirs but has no
  room to come out" (a `message` event), stays dormant, and a later link tries again. A release emits a `state` event
  ("The goblin is released!", `sourceId` = the link's source) carrying `released: { id, x, z, from }`. Where it comes
  out becomes its home (for leash and walking home), and its first action is the next turn, so it never acts or attacks
  on the turn it appears. It isn't alerted: from then on it uses its normal behaviour and sight (its home stays its
  placed cell), and it may act in the same step if its turn comes. A second link, or a link into a monster that was
  never dormant (or is dead), does nothing. Destroying a destructible egg on the same cell frees the cell before its
  links fire, so the monster appears where the egg was. `dormant` is part of the snapshot (an older snapshot without it
  takes the authored value) and is not patchable (`patchMonster` refuses `engaged: true` on a dormant monster). An
  absent monster is never released onto a cell under an enabled warding glyph (the search still passes through such
  cells); with only warded cells within reach it stirs and stays dormant. An inert one wakes where it stands, warded or
  not.
- **Ambush copies.** `sim.spawnMonster(templateId, party, turn)` (a rest point's ambush, section 7 "Rest points") spawns
  a fresh copy of the placed monster `templateId` (it throws for anything else): id `<templateId>~spawn<n>` (`n` from
  `SimState.spawnSeq`, never reused), the template's props with `dormant: "no"`, `hostile: true` and
  `behaviour: "chase"` (stats, leash, channels, sprites and death effect are the template's), fresh HP rolled from its
  hit dice, and the party's cell as where it last saw it. It lands on a free cell (as a released monster needs: not the
  party's, not held by a monster, blocking furniture or a standing piece, and walkable for the host) found breadth first
  from the party (N, E, S, W) over passable cells: one at path distance 2–3 if any, else 4–6, else 1, picked on the rng;
  with none it returns undefined and uses no rng. It emits no event (the session reports it in the `rest` event). A copy
  that loses the party treats its spawn cell as home. Copies are never in the level's objects: `sim.spawned()` lists
  them in spawn order (dead ones too: a slain copy stays dead like a slain placed monster), and the session adds them to
  its live level and `inspect()`. Killing one fires the template's death channel. A template also linked from another
  trigger can still be released as itself. A copy never lands on a cell under an enabled warding glyph (the search still
  passes through them; a charmed template changes nothing, the copy starts uncharmed); with no unwarded candidate it
  returns undefined as above, using no rng.
- **NPCs.** NPCs (section 5, "NPCs") step in a phase of their own after the monsters (never in combat sub-steps,
  `TurnInput.only`), on the simulator's rng (a `stay` NPC rolls nothing, so a level's rng sequence is unchanged by one).
  An NPC blocks its cell for monster steps and pathing, the party's moves (walking into one talks, section 11.5),
  pushes, released monsters' and ambush copies' placement and a falling block's landing cells: `sim.occupantAt(cell)`
  returns the NPC on a cell when no monster holds it. It is never a target: `monsterAt`, trap victims, attacks, thrown
  potions, click damage and smashing skip it, and monsters never follow it. A falling block that seals its cell shoves
  it to a free neighbour like a monster (a `move` event); with nowhere to go the passage doesn't seal. Its steps (`move`
  events, "\<name> moves") set off no trigger. `sim.npcState(id)` reads `{ x, z, seen }` (the line ids it has played, a
  copy), `sim.npcAt(cell)` finds the NPC on a cell and `sim.markLineSeen(id, lineId)` records a played line; NPC state
  is the `npcs` map of the snapshot (a snapshot without it restores NPCs on their placed cells, nothing played). The
  party can't talk to an NPC during a fight.
- **Death.** A monster killed by anything broadcasts its `deathChannel` if set. Hosts use the two channels for boss
  stings; THE BEAST is just a monster with big hit dice and damage.
- **Traps.** Trap effects land on monsters where they stand now. Monsters only set off triggers set to `who: monster` or
  `any` (on `enter`/`leave`); unlinked effect traps still go off only for the player. A `who: any` plate linked to a
  teleport will move the *player* when a monster steps on it.
- **Engagement.** A monster is *engaged* when it is in a fight with the party; an engaged monster is what starts combat
  in the session (section 11). It engages, on its own action, when it is hostile, sees the party, the party is inside
  its leash territory, it isn't walking home, and the party is within `engageRange` cells (the larger of the x and z
  distances; default 1, so a melee monster engages when it reaches the party; 0 = it never starts a fight; one that
  shoots or casts at the party engages from that range if it is larger). This is judged where it stands before its move
  and again after it, so a monster that steps up to the party engages that same turn. Once engaged it stays engaged
  while it hunts the party (it has a last-seen position and the party is in its territory) or stands next to them, and
  **disengages** when it dies (from anything), starts walking home, loses track of the party (its last-seen position is
  cleared, for example behind a closed door) or the party leaves its territory. A guard stays engaged while it sees the
  party. The party attacking a monster (a bump, click or interact) makes it hostile *and* engaged, so attacking starts a
  fight. Static monsters never engage. Every change emits an `engage` event ("The goblin attacks!" / "The goblin breaks
  off"). A monster shielded by a warding glyph never counts as engaged: joining is refused, an engaged one breaks off
  (an `engage` event with `engaged: false`, "... breaks off") on its next action or after any step, and `sim.engaged()`
  leaves it out, so a party on a glyph can rest; a party attack on it doesn't engage it either (see **Warding glyphs**).
- **Initiative and turn order.** The simulator itself never rolls initiative: the session's encounter tracker
  (`src/runtime/encounter.ts`, pure, using the session's rng) does, and passes the result as `TurnInput.order`. When the
  first monster engages it rolls the initiative dice (default `1d20`) once for the party, as one entity (everyone stands
  on one square), and once per engaged monster; a `score(entity, roll)` callback turns rolls into scores (default: the
  roll). Highest score acts first. Ties between monsters go to placement order; ties between a monster and the party
  follow `ties` (`"party"` by default, `"monster"`, or `"reroll"`: both roll again until it breaks, the party winning
  after 10 tries). Monsters that engage mid-fight roll and slot in by score (`joiners: "roll"`, default) or act after
  everyone (`"last"`). Monsters that die or disengage leave the order, and when none is engaged the fight ends; the next
  one rolls fresh.
- **Round rotation.** A step is "the party acts, then the monsters act". So right after the party's action, the monsters
  that scored *below* the party act (highest first), then those that scored *above* it, which is their place before the
  party's next action. When a fight starts, the monsters ranked above the party get an **opening strike**: one extra
  step with no party action (`only` = those monsters). It is a full turn, so traps and timers tick too: it is the turn
  the party loses. Monsters that join later get no opening strike. Non-engaged monsters keep acting at their own cadence
  after the engaged ones.
- **Time in combat.** Every gameplay timer in the simulator counts turns (trap timers, link delays, re-arm, gas and
  flame durations, monster `speed` and `attackEvery`), so when the session stops its idle clock for combat they all
  freeze between actions and advance exactly one turn per action. A trap mid-way through a multi-turn effect simply
  waits for the next turn.
- **Projectiles hit instantly.** Darts and statue projectiles resolve their damage in the step that fires them; the
  particles that fly are cosmetic. Visual-only animations (particle bursts, monster glides, item tosses, idle sway and
  the attack lunge) finish in real time, because they're short and change nothing. Multi-frame trap animations must key
  their frames to the session's turn counter, never to wall-clock time, so that they pause during combat and step one
  frame per turn. The animated blades (`axeBlade`, `serratedDisc`) do this: when a blade goes off (the simulator marks
  that turn's event with `bladeSwing`) it shows its 1/3-extended frame that turn, its fully extended frame on the next
  turn, its 1/3-extended frame again on the turn after as it retracts (drawn mirrored horizontally, using the atlas's
  baked `<name>~flipX` copy; every placeholder and texture-pack sprite and the Roguelike `axe_*` frames have one, and a
  sprite without one is drawn unflipped), and its recessed frame after that, advanced as the session processes each turn
  (like trap particles). The axe's attack (d20 + `attackBonus`, hits on 11+) resolves on its fully extended frame, a
  turn after it fires, against whoever is in its cell then: the fire turn only logs "swings!", and the hit, miss or
  "nobody in reach" follows next turn (a blade broken in between doesn't strike). The serrated disc has its own cycle:
  fired on turn T it slides half way out and spins; it attacks (same roll as the axe) on each of turns T+1 to
  T+`spinTurns` against whoever is in its target cell then (nobody there on the first spin turn logs "nobody in reach",
  later spin turns stay silent), so damage only lands while it spins and is in contact; on turn T+`spinTurns`+1 it stops
  spinning but stays half out (no damage), and on the turn after it is back in. The spin is a continuous real-time
  sprite turn (its baked quarter-turn `~rot` copies) that runs for the whole spin, in turn-based mode too, and stops
  when the turns are up; it needs no Rotate. In realtime mode a "turn" is whatever the session counts, one idle tick
  (`tickMs`) or one action. Firing again mid-cycle restarts it (earlier pending strikes are dropped); a disc that breaks
  stops spinning and stays jammed a third out, and one disarmed or broken mid-cycle makes no further attacks. A
  checkpoint restore (or revisit) mid-cycle keeps the pending strikes and picks the spin animation back up where it was.
  `spinTurns` is capped at 99. Otherwise the frames are cosmetic. The animation state lives in the session, not the
  simulator, so `patchObject` can't set a blade's frame and a mid-animation frame is lost on `rebuild()` (the rebuilt
  level shows the recessed look). A blade with `hidden: true` isn't drawn until it is spotted (the automatic roll for
  every hidden trap, see Concealment) or swings (or jams on a trap destroyer): from then on it's revealed for good,
  since there's no missing a blade coming out at you. The simulator records this as `TrapState.revealed` (which is now
  set for every hidden trap the party has seen, not only blades) (kept across level revisits and `rebuild()`, cleared by
  `restart()`), and the runtime draws the blade from its first swing frame onward. A host drawing exported blades itself
  should do the same (show a hidden blade from the event carrying `bladeSwing` or `broken`). The only API addition is
  the optional `SimEvent.bladeSwing` field (below).
