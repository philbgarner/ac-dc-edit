[Documentation index](../../DOCUMENTATION.md)

## 7.5a Monsters and combat

Monsters act after the player's turn, one at a time in placement order (or initiative order in a fight, see **Engagement
and initiative** in 7.5b), using the simulator's rng, so a seed replays exactly. `sim.monsterState(id)` reads `{ hp,
maxHp, dead, x, z, behaviour, hostile, alerted, engaged, dormant, poisoned, charmed }` (and `casting: true` or `fleeing:
true` while it is so), `sim.monsterAt(cell)` finds the living, released (not dormant) monster on a cell (what can be
targeted); `sim.occupantAt(cell)` finds the living monster holding a cell (what blocks movement: an inert dormant
monster counts, an absent one doesn't); and `sim.engaged()` lists the engaged monsters.

- **Cadence.** Steps and attacks each have their own wait. A monster steps at most once every `speed` turns (**Moves
  every**) and attacks at most once every `attackEvery` turns (**Attacks every**), 1 = every turn, and does only one of
  the two in a turn. Turns are the player's actions, and in realtime also the idle ticks, so a `speed: 1` chaser keeps
  pace with a walking player, and with `attackEvery: 3` it still leaves them two turns between blows. Attacks are blows,
  shots, smashing furniture, and beginning and landing a spell. The first blow doesn't wait: a monster that walked up
  can hit on the next turn. Between blows it stays beside the party, or follows them if they leave. Without an
  `attackEvery` it attacks as often as it moves; loading a project or level writes that in for a `speed` above 1, from
  when one setting (**Acts every**) did for both. The waits are in `snapshot()`.
- **Behaviours.**
  - `static`: never acts. It can still be hurt and killed. This is what older projects load as.
  - `guard`: never moves; attacks a party standing next to it.
  - `chase`: once it sees the party, walks toward them (breadth-first path, fixed N/E/S/W order) and attacks when next
    to them. If it loses them it goes to where it last saw them, then walks home.
  - `wander`: steps to a random free neighbour (or stays put) within its leash until it sees the party, then hunts like
    a chaser.
- **Sight.** Hostile monsters see the party within `sightRange` cells (the larger of the x and z distances) with a clear
  Bresenham line: walls, illusory walls drawn as walls, closed doors and furniture with Blocks vision (a live piece at
  its current cell) block it, and a blocking illusory wall also blocks their movement. A see-through barrier (an
  illusory wall's `barrier` look) blocks movement but not sight: a monster behind it sees the party but can't step onto
  it. Being next to the party always counts. The first sighting emits `alert` ("The goblin spots you!") and broadcasts
  `alertChannel` if set (Receivers on that channel fire, and the host gets a `broadcast`).
- **Leash.** A monster only hunts a party within `leash + 1` cells of its home (0 = anywhere). If a hunt takes it more
  than `leash` cells from home it gives up and walks home, ignoring the party until it gets there (it still fights back
  if they stand next to it).
- **Movement.** One orthogonal step per action, never into a wall, a cell the host says isn't walkable (closed or locked
  doors, blocking furniture and loot, other monsters, pushable furniture), another monster or the party's cell. If its
  goal can't be reached it moves to the reachable cell nearest to it (for example, it waits at a closed door). Monsters
  don't open doors. A step emits a `move` event (not logged).
- **Ledges.** On a level with **Limit floor steps** (`Level.maxStep`, section 4.6d) no monster steps or paths between
  cells whose floors differ by more than it, up or down: hunting, walking home, wandering, fleeing, stepping back or as
  a charmed follower. It takes a way round if there is one, else waits at the reachable cell nearest its goal. One
  beside the party still attacks across the ledge, and shots, spells and sight ignore it. One shoved off a ledge beside
  its home counts as home there. NPCs amble under the same limit.
- **Shooting, casting and fleeing.** Settings that are all off by default; a monster without them acts, rolls dice and
  saves exactly as before there were any (`src/traps/monsterMind.ts`). On its turn such a monster does the first of
  these that fits: finish a spell it began; flee; begin a spell; hit a party beside it; step back; shoot; else what its
  behaviour says. A `guard` shoots and casts but never moves, so it neither steps back nor flees; a `static` monster
  still never acts. Peaceful and charmed ones do none of it. Shots and spells need the same clear line as sight (other
  monsters are no cover), never go past `sightRange`, and leave alone a party that a warding glyph shields, one at 0 HP,
  and one outside its territory. It joins the fight first: that takes the action, so nothing flies before the fight is
  on (except with `engageRange` 0, which shoots without ever starting one).
  - **Shots** (`rangedDamage`). At a party it isn't beside, within `rangedRange` cells (the larger of the x and z
    distances): the d20 of a blow (section 7.5b), its own dice and damage type, and `ranged: true` on the `combat`
    event. It stands still, also while it waits for its next shot (`attackEvery`), with its attack sprite if it has one,
    and a `shot:<type>` effect flies.
  - **Keeps its distance** (`keepsDistance`). With the party within 2 steps, but not beside it, it steps to the
    neighbouring cell farthest from the party on foot, inside its leash. Never twice running, so the party can catch it.
  - **Spells** (`castItemId`, `castEvery`). The Damage or Heal spell of any catalogue item, with its dice, damage type
    and range; other effects do nothing (the Dungeon window warns). It uses no charges, a `radius` changes nothing, and
    the monster doesn't drop the item. A damage spell begins with the party in range, a healing one below half its HP
    with the party in sight or a fight on. That is the warning (a `cast` event with `phase: "begin"`); on its next
    attack (`attackEvery` turns later; it stands still until then) the spell lands without a roll, unless the party is
    out of its sight or range (`"lost"`) then. Hurting the monster doesn't stop it; its death or a charm does. The next
    may begin `castEvery` turns after it landed or was lost.
  - **Fleeing** (`fleesBelow`). Once it has spotted the party and is below that share of its HP, it steps away from a
    party it sees, inside its leash, and loses every third step. Cornered beside the party it fights, or begins a spell
    that is ready. Out of sight it breaks off and stays where it is until its HP is up again.
  - **Saves.** A spell under way, the wait, and a step back are in `snapshot()`; an older one reads as nothing under
    way.
- **Smashing furniture.** A monster with `smashesFurniture` on, while heading for a goal (where it last saw the party,
  or home: chasing, hunting or walking back), paths through standing destructible furniture that blocks movement (Blocks
  movement on; pushable and indestructible pieces don't count) as if it were open floor. When its next step is onto such
  a piece (at the piece's live cell, so pushed furniture is found where it is) it smashes it instead of moving: a hit of
  its `damage` dice (at least 1) with no to-hit roll, a `furniture` event with the monster as `sourceId`, and its action
  is spent. One smash per action; once the piece is destroyed (debris no longer blocks) it walks through. Wanderers
  ambling with no goal, guards and monsters with nothing to head for never smash. Furniture with Blocks vision blocks
  sight (plain furniture doesn't), so a monster behind an intact wall of such furniture only smashes once it has a goal
  (it saw the party earlier, or it is walking home). The runtime plays the attack lunge (or attack sequence) toward the
  furniture's cell; no `monsterattack` event (that is for blows at the party). Off by default, so existing monsters
  behave as before.
- **Rolling furniture.** Monsters see a rolling piece (see `fallingBlock`) as furniture on the cell it is on: they path
  around that cell and don't step out of its way. It moves before they act.
- **Warding glyphs.** An enabled `ward` (section 6.4) marks its cells as warded. A monster never steps onto a warded
  cell from an unwarded one: chasing, hunting, walking home, wandering, smashing (it never paths into or smashes
  furniture on a warded cell), or when released or spawned. A monster already on a warded cell may step off, and from a
  warded cell it may move only to an unwarded cell or a warded cell strictly closer (by path through open cells) to the
  nearest unwarded one, never deeper or sideways, so one inside a painted area works its way out. A monster walking home
  whose home cell is warded counts as home once it is next to it, then hunts as usual. A party standing on a warded cell
  can't be attacked by a monster that the glyph holds back, and that monster doesn't count as engaged (see **Monster
  attacks** and **Engagement**); it still spots the party, alerts (broadcasting its alert channel), hunts and waits at
  the edge, and the party can attack it out of the glyph (it turns hostile but stays disengaged). Charmed monsters
  ignore glyphs (a charmed follower crosses them); a charm broken while it stands on one leaves it there, free to step
  off but not deeper. A monster with `ignoresWards` is not held back at all: it steps on, attacks a party on a glyph and
  stays engaged (so it still refuses a rest). A falling block shoves a monster onto a warded cell only when no other
  cell is open. Traps, furniture pushes, fluids, the party and NPCs ignore glyphs. Disabling a glyph by a link lifts all
  of this at once; enabling it shields again.
- **Gas.** Monsters won't step into gas: a cell whose gas (from `TurnInput.gasAt`, any trap's cloud) is at or above
  `GAS_THRESHOLD` and denser than the gas where the monster stands (0 when it isn't standing anywhere yet: spawns,
  releases and shoves). So a monster in gas may step to any cell that isn't gassier, or out, and is never trapped; one
  outside waits at the edge of a gassed corridor or paths round the cloud. This is one rule of the same `monsterMayStep`
  check as warding glyphs, so it covers chasing, walking home, wandering, smashing, a charmed follower, released and
  spawned monsters, and the falling block shove (which still uses a gassy cell when there is no other). There are no
  exceptions: charmed monsters and monsters with `ignoresWards` avoid gas too, and a monster on a ward still avoids it.
  Releases and spawns outside `step` use the gas reading of the last `step` or `gasExposure`. NPCs ignore gas (not hurt,
  not stopped).
- **Drops.** A monster with `dropItemIds` drops one of each on its cell when something kills it: the party, a trap,
  poison or a save-or-die. Quality and charges are rolled as for loot (uids `loot_<id>_<n>`), and ids that aren't in the
  catalogue are skipped. They come before its `deathChannel` goes out. The simulator lists them as `monster.dropped` on
  the event that killed it. A kill through `patchMonster` drops nothing, and one restored dead doesn't drop again.
  Ambush copies (section 7.5b) drop nothing, so resting again and again doesn't give the same key twice.
- **A dying monster's cell.** A slain monster is dead at once (`dead: true`: inactive, so it can't be targeted, hurt,
  fought, engaged or seen), but while its death effect plays (section 5, "Death effects") its corpse still **holds its
  cell**: monster steps and pathing, the party's moves (a bump into it is simply blocked), a released monster's
  free-cell search and a falling block's push-aside treat it as occupied (`sim.occupantAt` returns it; `sim.monsterAt`
  doesn't). The simulator option `holdsCellOnDeath(monsterId)` is asked at every death (default: nothing held; it must
  not throw or use rng), so a monster killed in the party's half of a turn already blocks the monsters acting after it
  in the same step. `sim.releaseCell(id)` frees a held cell and `sim.holdCell(id)` holds a dead monster's (a no-op for a
  living or unknown one); neither emits an event or uses rng. A revive through `patchMonster` ends the hold. Holds are
  never in `snapshot()`: a checkpoint taken mid-death restores the monster as plain dead with its cell free. The session
  asks for a hold when the monster's effective death effect isn't none, releases it when the animation ends, and drops
  every hold of a level when it is left or rebuilt.
- **A dying piece of furniture's cell.** Destroyed furniture is destroyed at once for the simulator (links, signs, trap
  destroyers, smashing, plates and sight see it so; a second hit does nothing), but while its death effect plays the
  session calls `sim.holdFurniture(id)`: a falling block's piece keeps blocking monster steps and pathing (and the
  party's moves) and a released monster's free-cell search skips the cell; a placed piece keeps its live blocking (the
  session doesn't unblock it until the effect ends), so the host's walkability still says no. `sim.releaseFurniture(id)`
  frees it. `holdFurniture` is a no-op unless the piece is destroyed and blocks movement, and when a monster has moved
  onto the cell since; neither emits an event, uses rng or throws. A piece the simulator forgets (its block dropped
  again) loses its hold. Holds are never in `snapshot()`.
