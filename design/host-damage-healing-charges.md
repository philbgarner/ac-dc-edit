# Damage, healing and charges from the host

Three methods on the game object, so that a game can add its own hazards, weapons, spells and places of power without
working around the runtime. The reference is in `docs/runtime/methods-damage.md` and
`methods-items-party.md`; this page says why.

## The gaps

- `applyDamage` hurts furniture only, spends a turn, and refuses while an action runs. So a game can't use it from a
  `turn` handler, which is where its own hazards live.
- `setHp` hurts the party, but skips gear resistance, the `damage` event, the flash and the number.
- `patchMonster` can kill a monster, but as a debugger: no drops, no `deathChannel`, no resistance.
- Nothing refills a staff. A game had to take it away and give a new one, which loses its uid and slot.

## The methods

| Method | What it does |
| --- | --- |
| `dealDamage(target, amount, opts?)` | Hurts the party, a monster or destructible furniture the way play does |
| `heal(target, amount, opts?)` | Gives the same targets HP back, up to their maximum |
| `setCharges(uid, charges?)` | Sets the charges of a pack item with a spell; without a number, fills it |

`target` is `"party"` (as in the `combat` event), or an object's id.

## Decisions

- **No turn, no waiting.** All three act at once and return their result, as `fire()` and `giveItem()` do. They work in
  event handlers and while paused. A game that wants a turn to pass calls `act("wait")`.
- **`applyDamage` stays as it is.** It is the party's own swing at furniture, and games rely on its turn.
- **A kill is a kill.** Resistance, drops, `deathChannel`, links, death effects and the end of the fight all happen as
  if a trap had done it.
- **Monsters fight back by default,** since most uses are the party's doing. `provoke: false` is for hazards: the
  monster is hurt as by a trap, and a peaceful or charmed one stays so.
- **No revival.** `heal` refuses the dead and the destroyed. `setHp` and the debug patches still revive.
- **Refusals are results, mistakes are errors.** A dead or dormant target returns `{ ok: false, reason }`. An unknown id
  or a bad amount throws, as in `applyDamage`.
- **Charges may go over the spell's own number** (up to 99), for a reward. 0 leaves the item in the pack, spent.

## Left out

Damage to an area (the host loops over `inspect().monsters`), saves and to-hit rolls (the host rolls), and healing in
the simulator's own turn, such as regenerating monsters.
