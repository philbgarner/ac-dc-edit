# Monsters that shoot, cast and flee

Status: proposal, nothing built. Today every monster walks up to the party and hits it. This adds three abilities, each
off by default and each usable alone.

## New monster settings

| Setting | Default | What it does |
| --- | --- | --- |
| Ranged damage | empty (none) | Dice of a shot, e.g. `1d4` |
| Ranged damage type | piercing | As for melee |
| Ranged range | 5 | How far it shoots, 2-12 cells, in sight |
| Keeps its distance | off | Steps back when the party gets within 2 cells |
| Casts | none | An item of the catalogue whose spell it knows, e.g. a staff |
| Casts every | 4 turns | The wait between two spells |
| Flees below | 0% (never) | Runs once its HP is under this share |

A spell comes from the item catalogue, so the Items panel edits it already, and a monster can drop the staff it used.
The monster needs no charges: **Casts every** is its limit. Damage and Heal (on itself) work. Poison, Charm and Detect
magic do nothing to a party, so the project check warns about them.

## What it does on its turn

The first that applies:

1. **Finish a spell** it began on its last action.
2. **Flee,** if it is hurt enough and has somewhere to go. Cornered, it fights.
3. **Begin a spell,** if one is ready and the party is in range and sight (or, for Heal, it is below half HP).
4. **Hit** a party beside it, as today.
5. **Step back,** if it keeps its distance and the party is 2 cells away.
6. **Shoot** a party in range and sight.
7. **Move,** as today.

A guard shoots and casts but never moves, so it makes a good archer on a ledge. A static monster still never acts.

## Rules that keep it fair

- **Spells give a turn's warning.** "The Drowned King raises his hand!" comes one action before the spell. Out of its
  sight or range by then, the spell is lost and the wait starts again. In sight, it always hits, as the party's do.
- **Shots roll to hit,** with the same d20 against AC as a blow. There is no warning.
- **Nobody can be kited forever.** A monster never steps back twice running, and one that flees loses every third step,
  so a party on foot catches both.
- **Shooting starts the fight.** The engage range counts as at least the ranged or spell range, so in Auto mode the game
  is turn-based before the first arrow flies.
- **Cover works.** Walls, closed doors and furniture that blocks vision stop shots and spells. Other monsters don't.
- **Warding glyphs** protect the party from shots and spells as from blows. Resistance halves both.
- **Fleeing stays inside the leash.** The fight ends once it is out of sight.

## For games

- `combat` gets `ranged: true` on a shot, and `monsterattack` plays the attack sprite without the lunge.
- A new event, `monstercast`, has `phase: "begin" | "cast" | "lost"`, the monster and the spell's name. The damage comes
  as the usual `damage` event, with the monster as `sourceId`.
- `inspect()` shows `casting` and `fleeing` on a monster, for a HUD.
- Bolts reuse the party's spell effects, flying the other way; shots reuse the dart trap's.

## Compatibility

All settings are optional, so saved projects load unchanged. A monster without them takes the same path and uses the
same dice rolls as today, which a test will hold by replaying a seeded fight. The wait and a spell under way are saved in
checkpoints; one from before reads as "ready, nothing under way".

## Order of work

1. Shooting and keeping distance: simulator, settings, events, effects, docs.
2. Spells, with the warning and checkpoints.
3. Fleeing.
4. Kingdom of the Tides: new monsters in the lower levels (below).

Each step ends with all checks passing and can ship alone.

## First use: Kingdom of the Tides

Numbers to start from, to be tuned by play. Characters have 20-26 HP and AC 7-9.

- **Drowned archer:** 1d8 hit dice, shot 1d4, range 5, keeps its distance. Against AC 9 it hits on 10 or more (55%),
  about 1.4 HP a turn. Two in the Archive, one in the Crypt.
- **The Drowned King:** casts a 1d8 cold spell, range 6, every 4 turns, and still hits for 1d8 up close.
- **Drowned ones** flee below 25%.

## Left out for now

Summoning, area spells that also hurt monsters, monsters that heal each other, ammunition, group morale, and opening
doors.
