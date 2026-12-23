[Documentation index](../../DOCUMENTATION.md)

## 11.4 Party, HP and stats

The player is a **party** that stands on one square, moves as one and **fights as one**: one HP pool, one attack per
turn, one set of stats. HP lives in the runtime. The stats come from the player start (section 5: HP, AC, attack bonus,
damage), exported on `playerStart` (section 10.2), and the host can override any of them at load or later. The runtime
reads the melee stats below; any other stat is stored and reported but not interpreted.

```js
const game = await Roguelike.load("data/mygame.game.zip", {
  container: $("game"),
  maxHp: 30,                       // default: the export's playerStart.hp, else 20
  stats: { ac: 4, torch: 3 },      // merged over the export's stats (its damage stays)
  on: {
    // Fires whenever the party's HP (or maxHp) changes, for any reason.
    hp: (e) => ui.setHP(e.hp, e.maxHp),
    death: () => ui.gameOver(),
  },
});
const { hp, maxHp } = game.getState();   // initial values
```

**Stats.** `getStats()` returns a copy of `{ hp, maxHp, ...stats }` (also `getState().stats` and `inspect().stats`).
`setHp(n)` sets the HP; `setStat(stat, value)` sets `"hp"`, `"maxHp"` or any other stat. The melee stats (section 7.5),
with their defaults in `Roguelike.COMBAT_STAT_DEFAULTS`:

| Stat | Default | Meaning |
| --- | --- | --- |
| `ac` | 9 | Descending OSE armour class (lower is better): what monsters roll against. |
| `attackBonus` | 0 | Added to the party's d20 when it attacks. |
| `damageDice` | 1 | How many dice a hit rolls. |
| `damageDie` | 6 | Their sides. |
| `damageBonus` | 0 | Added to the dice. |

A hit deals `{damageDice}d{damageDie}+{damageBonus}` (counts and sides rounded, at least 1), at least 1. The player
start's **Damage** text sets the last three: `2d4+1` is `damageDice` 2, `damageDie` 4, `damageBonus` 1, and a flat `3`
is `1d1+2`. So `setStat("damageDie", 8)` gives a 1d8 sword in play.

**Damage type.** The type of the party's melee damage isn't a stat (stats are numbers): it is the player start's, or
`load()`'s `damageType`, else `"slashing"`. There is no setter. It is part of the party's definition, so `restart()`
keeps it and checkpoints don't save it (a restored game uses the running game's). A wielded weapon with its own type
overrides it (section 7.4). `getDamageType()` reads it.

**Gear.** Weapons, worn and carried items (section 7.4) add to these stats when a blow is rolled. `getStats()` and the
stats themselves stay the base values; `getGear()` reports what gear adds.

**Rules.**

- **Damage.** Every hurt (a trap, a pit, a falling block, a failed disarm, a monster's blow, drowning in a full cell of
  fluid, acid's contact damage: section 7.1 step 6) takes its whole amount off the pool. The saving throw is one roll;
  half or negate applies first. The party only loses the HP it has left. A lethal effect (a failed save-or-die) drops it
  to 0. The `damage` event's `amount` is the damage dealt and `lost` the HP actually lost, with `hp` / `maxHp` after the
  hit.
- **Healing.** A healing item adds its points to the pool, capped at maxHp; it never revives a party at 0 (section 7.4).
- **Death.** When the HP reaches 0, `death` fires once (`{ levelId, turn, sourceId? }`), the fight ends and actions are
  ignored. Raising the HP above 0 (`setHp` / `setStat`) revives the party (there is no revive event; watch `hp`). So do
  `restart()`, `restoreCheckpoint()` and `respawn()`; the last two put back the HP the checkpoint saved, which can be
  low.
- **Clamping.** `hp` is rounded and clamped to `0..maxHp`. `maxHp` is rounded and at least 1, and lowering it below the
  current HP lowers HP too. Other stats are stored exactly as given (any finite number, unclamped).
- **Restart.** `restart()` puts the pool back to its start (the load options over the export's stats): HP, maxHp and
  stats. Stats added later with `setStat` are dropped silently, without a `stat` event.
- **Checkpoints.** `restoreCheckpoint()` puts HP, maxHp and stats back as the checkpoint saved them, firing `stat` /
  `hp` only for values that change (stats the save doesn't have are dropped silently, as on restart).
- **Events.** Every change fires `stat` (`{ stat, value, prev }`). Changes to `hp` or `maxHp` also fire `hp`
  (`{ hp, maxHp, prev }`). Setting a stat to its current value fires nothing.
- **Errors.** `NaN`, `Infinity`, a non-number or a stat named `__proto__` makes `setHp` / `setStat` throw an `Error`,
  changing nothing.
- **Removed.** The party used to be a list of characters, each with its own HP, bound to the combat menu's two sides.
  `getParty()`, `getCharacter(id)` and `sideCharacter(side)` are gone, `setHp(character, n)` and
  `setStat(character, stat, value)` throw ("…was removed: the party has one HP pool"), and the `party`, `combatSides`
  and `trapDamageShare` load options reject `load` (section 11.3). The `hp`, `stat`, `damage` and `death` events lost
  their `character` (and `damage` its `hits`). A version 1 checkpoint (the character list) can't be restored (section
  11.5).

**Quest tokens.** The runtime also owns a **quest token dictionary**, the way it owns party HP: string keys mapped to a
string, a finite number or a boolean. Quest token setter traps (6.4) change it, doors can require it, and the host reads
and writes it.

- **Start and restart.** It starts as the `tokens` load option (default: the project player start's Starting tokens).
  `restart()` puts it back, silently (no `tokenchange` and no `quest` broadcast). It persists across level changes.
  `restoreCheckpoint()` replaces it with the saved dictionary and fires `tokenchange` (`sourceId: "checkpoint"`) for
  every key it changed, with no `quest` broadcast.
- **Reading and writing.** `getToken(key)`, `getTokens()` (a copy) and `setToken(key, value | undefined)` (`undefined`
  deletes; throws on a blank key, `NaN`, `Infinity` or a non-string/number/boolean value, changing nothing).
  `getState().tokens` and `inspect().tokens` hold a copy too. A key is trimmed. Writing the current value changes
  nothing and fires nothing. `setToken` works while paused and loading.
- **Events.** Every real change (a setter, `setToken`, the debugger) fires `tokenchange`
  (`{ key, value, prev, op, sourceId?, levelId, turn }`; `value` is `undefined` after a delete, `op` is `"clear"` for a
  delete and `"set"` for `setToken` writes) and then a `broadcast` on the reserved channel `quest` (section 11.6).
- **Triggers.** A Quest token trigger (6.3) goes off when a token changes or its condition turns true or false; section
  7.1 says when it is checked. The starting tokens are its baseline on a level not yet visited: `setToken` doesn't move
  it and `restart()` returns to it. So a host that loads with saved tokens makes those the baseline: triggers without a
  condition stay silent, conditions already met go `on`.
- **Doors.** A door's `keyTokens` requirements are checked when it is bumped or used (6.4).
- **Saving.** Persisting progress is the host's job: store `game.getTokens()`, and pass it back as `tokens` to `load`.
