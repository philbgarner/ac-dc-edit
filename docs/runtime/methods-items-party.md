[Documentation index](../../DOCUMENTATION.md)

## 11.5d Game methods: items, disarming, party and quest tokens

### `pickUp(uids)`

Pick items up off the current level's floor **into the pack** (section 7.4) by `ItemFound.uid`, in the order given.
Returns the `ItemFound[]` that went in: a coin pile only partly taken (the coin slots filled up) comes back with the gp
taken, and the rest stays on the floor as a smaller pile. Unknown uids are ignored; anything that doesn't fit stays on
the floor and logs "Your pack is full"; never throws. It doesn't check reach (the runtime already picks up reachable
clicked items itself). Fires `floor`, `log` ("Picked up …") and `inventory`. No turn passes; works while paused. Gets
the party up from a rest first.

### `dropItems(items)`

Put `ItemFound`s down on the floor in front of the player (the half of their cell they face), tossed down with a short
arc. Returns the `FloorItem[]` where they landed. Any pack entry with the same uid leaves the pack (an
`InventoryEntry`'s `slot`/`side`/`row`/`equipped` are dropped from the floor copy). For a coin slot only the item's
`amount` gp leave it, as a new pile; the slot keeps the rest. Throws for an empty list, a non-item, or while no level is
loaded. Fires `floor` and, if the pack changed, `inventory`. No turn passes; works while paused. For the player dropping
something, prefer `dropItem`. Gets the party up from a rest first.

### `inventory()`

The pack: `InventoryEntry[]` (copies), sorted by slot. An `InventoryEntry` is an `ItemFound` plus `slot` (0..size−1),
`side` (`"left"` for even slots, `"right"` for odd) and `row` (`Math.floor(slot / 2)`). Coin slots have `kind: "coins"`
and `amount` = gp. A weapon or worn item in use has `equipped: true` (section 7.4).

### `freeSlots()`

How many pack slots are empty.

### `canFit(uidOrItem)`

Would the pack take this item: a floor item's uid on the current level (unknown uid: `false`) or an `ItemFound`?
Non-coins need a free slot; coins need room in a coin slot, or a free slot on a side with no coin slot. Throws for
anything that isn't a string or an item.

### `useItem(uid)`

Use a pack item (section 7.4). Returns a promise of `UseResult`: `{ ok: true, text, found? }` (used up; a heal fires
`hp`/`stat`, then `log` with `text`, `inventory` (`reason: "use"`; an empty bottle left in the slot shows in `removed`
(the potion) plus `added` (the bottle, same slot, new uid), so treat those lists as the truth); a Detect magic item then
detects magic as `detectMagic()` does, radius 4, and `found` lists its finds (`MagicFound[]`, only on those items),
firing `magicdetected` with `source: "item"` and `itemUid`; then a turn passes), or `{ ok: false, reason }` with
`"missing"` (not in the pack), `"notUsable"` (not a consumable with a Heal or Detect magic effect), `"unhurt"` (a Heal
item without Detect magic, and the party at full HP) or `"busy"` (paused, mid-action, dead or loading); refusals pass no
turn and log nothing. In a fight it takes the whole turn: the party doesn't attack, and monsters act. Throws for a uid
that isn't a non-empty string. Gets the party up from a rest first (once past its refusals).

On a weapon or worn item (catalogue `gear`, section 7.4) it equips it, taking off the one in its slot, or takes it off
if it is in use: it logs the line, fires `inventory` (`reason: "equip"`, both entries in `changed` on a swap), passes a
turn and returns `{ ok: true, text, equipped }` (`equipped`: true = now in use). A carried item is `"notUsable"`.

### `throwItem(uid)`

Throw a pack potion (a consumable whose catalogue item has `thrown`) at the monster in the faced, adjacent cell (section
7.4). It always hits: no to-hit roll, no `skillcheck`. Returns a promise of `ThrowResult`:
`{ ok: true, text, target, effect, empty }` (`target` the monster's id, `effect` `"poison"` or `"charm"`, `empty` the
`FloorItem` of the empty bottle that landed in the monster's cell, or `null` when the item has no `use.empty` the
catalogue knows), or `{ ok: false, reason }` with `"missing"` (not in the pack), `"notThrowable"` (no `thrown`, or not a
consumable), `"noTarget"` (no living, released monster in the faced cell), `"alreadyCharmed"` (a charm at a charmed
monster) or `"busy"` (paused, mid-action, dead or loading); refusals pass no turn and log nothing.

On success it fires `log` (the throw text), `inventory` (`reason: "throw"`, the potion in `removed`), the effect's
`sim`/`log`/`monster` events (poison: the impact `monster` event, then `monsterengage` if it starts fighting; charm:
`monsterengage` false if it was fighting), `floor` (the bottle), `encounter` when the fight changes, then
`potionthrown`, then a turn passes. In a fight it takes the whole turn: the party doesn't attack, and monsters act.
Throws for a uid that isn't a non-empty string. Gets the party up from a rest first (once past its refusals).

### `castItem(uid, opts?)`

Cast the spell of a pack item (catalogue `spell`, section 7.4), wielded or not. A damage, poison or charm spell goes at
`opts.target` (a monster's id), else at the first of `spellTargets(uid)`; by itself it never picks a peaceful monster,
except for a charm or one in the faced cell. `opts.at` (`{ x, z }`, one of `spellCells(uid)`) aims at a cell instead: at
the monster on it, if any, else the spell lands on the floor and hits the hostile monsters within its radius, maybe none
(`hits: []`, no `target`; the charge and the turn are spent). `target` and `at` together throw. Returns a promise of
`CastResult`: `{ ok: true, effect, text, charges }` (`charges` left) plus, by effect, `target` and `hits` (`SpellHit[]`:
`{ id, amount, hp, dead }`, the target first), `healed` or `found` (`MagicFound[]`); or `{ ok: false, reason }` with
`"missing"` (not in the pack), `"notCastable"` (no spell), `"noCharges"`, `"noTarget"` (none in range and sight, or not
the one asked for), `"alreadyCharmed"`, `"unhurt"` (a Heal at full HP) or `"busy"` (paused, mid-action, dead or
loading). Refusals pass no turn and take no charge.

On success it fires `log`, `inventory` (`reason: "cast"`), the effect's events, `spellcast`, then a turn passes; in a
fight it takes the whole turn. Throws for a uid that isn't a non-empty string, or bad `opts`. Gets the party up from a
rest first (once past its refusals).

### `spellTargets(uid)`

The monsters `castItem(uid)` could aim at now, as `SpellTarget[]` (`{ id, name, x, z, hostile }`): alive, released, in
the spell's range and in sight. Best first: those fighting the party, then hostile ones, then peaceful, then charmed,
the nearest of each first. Empty for an unknown uid or a spell that takes no target.

### `spellCells(uid, at?)`

The cells `castItem(uid, { at })` could aim at now, as `{ x, z }[]`: in the spell's range and in sight, the party's own
included, without walls, closed doors and furniture that blocks sight. With `at` (a cell): the cells the spell would
reach from there, `[]` when it can't be aimed there. Empty for an unknown uid or a spell that takes no target. Works
while paused, so a game can pause while the player aims: `cellAt` gives the cell under the pointer, `markCells` shows
the area.

### `giveItem(itemId, opts?)`

Put a new item of the catalogue in the pack, e.g. a starting kit: returns its `InventoryEntry`, or `null` when the pack
is full. `opts.equip: true` wields or wears it at once, taking off the one in its slot. Fires `inventory`
(`reason: "give"`), logs nothing and passes no turn; works while paused. `restart()` empties the pack, so give a kit
again after it. Throws on an id the catalogue doesn't have, or while no level is loaded.

### `giveCoins(amount)`

Put `amount` gp in the pack, e.g. what a shop pays: returns how much went in, less when the coin slots are full. Fires
`inventory` (`reason: "give"`), logs nothing and passes no turn; works while paused. Throws for an `amount` that isn't a
whole number ≥ 1, or while no level is loaded.

### `takeItem(uid, amount?)`

Take a pack item away for good, e.g. sold or handed over: returns it (`ItemFound`), or `null` for a uid the pack doesn't
have. Keys and gear in use can be taken too. Of a coin slot it takes all the gp, or `amount` gp; when the slot holds
less, it takes nothing and returns `null`. The pack can have two coin slots, so a price may need both ("Shops", 11.8c).
Fires `inventory` (`reason: "take"`), logs nothing and passes no turn; works while paused. Throws for a uid that isn't a
non-empty string, or an `amount` that isn't a whole number ≥ 1.

### `dropItem(uid, amount?)`

Drop a pack item in front of the player (as `dropItems`), passing a turn (as `useItem`, in combat too). A coin slot
drops all its gp, or `amount` gp (the slot empties at 0; more than it holds drops it all). Returns a promise of
`DropResult`: `"ok"`, `"missing"`, `"key"` (keys can't be dropped) or `"busy"`. Fires `floor`, `log` and `inventory`
(`reason: "drop"`). Throws for a uid that isn't a non-empty string, or an `amount` that isn't a whole number ≥ 1. Gets
the party up from a rest first (once past its refusals).

### `detectMagic(opts?)`

Detect magic, e.g. a spell (section 7.2, "Detect magic"). Reaches every cell within `opts.radius` (a whole number 0–12,
default 4; 0 = only the party's own cell) of the party in line of sight (furniture with Blocks vision blocks it): it
opens illusory walls Revealed by detect magic, spots hidden traps with Magical on (no Detect chance roll) and sees
through Illusory monsters with Magical on (disarmed for good; no `trapdisarmed` event, which belongs to `disarm()`).
Each find logs its line and fires `sim` (and `trapdetected` with `how: "magic"` for traps and Illusory monsters); then
`magicdetected` (`source: "method"`) fires, and a turn passes, even when nothing was found ("You sense no magic
nearby.").

In a fight it takes the whole turn, as `useItem`. Returns a promise of `DetectMagicResult`: `{ ok: true, found, text }`
(`found`: `MagicFound[]`, each `{ id, kind, trapType, name, x, z }` with `kind` `"wall"`, `"trap"` or `"illusion"`, in
the order revealed; `text`: the last log line, or "You sense no magic nearby." when `found` is empty) or
`{ ok: false, reason: "busy" }` (paused, mid-action, dead or loading; nothing happens, nothing queued, no turn passes).
No charges or rest rule: any limit is the host's. Throws a readable `Error` when `opts` isn't an object or `radius`
isn't a whole number 0–12. Gets the party up from a rest first (once past its refusals).

### `disarmable()`

The traps the party could try to disarm now, as `DisarmableTrap[]` (`{ id, trapType, label, x, z }`), the faced one
first, then the ones under the party, then the rest by id: visible (not hidden, or spotted), armed, with a Disarm chance
above 0 (section 7.2), and in reach: the trap's footprint covers the party's own cell or one of the four orthogonal
neighbours (no diagonals); a wall trap needs the party in the cell it is mounted in (any facing). Click range doesn't
extend it. A left click on such a trap disarms it too ("Click rules"). Empty while paused, dead or loading. Poll it on
`turn`, `levelchange` and `trapdetected`.

### `disarm(objectId?, opts?)`

Try to disarm a trap (section 7.2). Without an id, the first of `disarmable()`. A success or a failure costs a turn (as
`useItem`, in combat too); the roll uses the seeded rng. Returns a promise of `DisarmResult`: `{ ok: true, id, text }`
(disarmed for good), or `{ ok: false, reason, ... }` with `"notVisible"` (hidden and unseen, whether or not it is also
something else), `"outOfReach"` (not in your own cell or an orthogonal neighbour; a wall trap needs your own cell,
facing its wall), `"notDisarmable"` (not that kind of object, Disarm chance 0, a blade mid-swing, or, with no id,
nothing in reach), `"alreadyDisarmed"` (disarmed, spent or broken; a disabled trap waiting for a link can be disarmed),
`"failed"` (the attempt failed: `triggered` says whether it set the trap off; `text` is the log line) or `"busy"`
(paused, mid-action, dead or loading; nothing queued, no turn passes).

Only `"failed"` and `ok` cost a turn. `opts.result` (`true` / `false`) replaces the roll with your own (a skill check);
it can't disarm a trap whose Disarm chance is 0. Emits `skillcheck` (the roll) and `trapdisarmed` (not a quest
broadcast). Throws a readable `Error` on an `objectId` that isn't a non-empty string, `opts` that isn't an object, a
`result` that isn't a boolean, and an id that isn't a trap on the current level. Gets the party up from a rest first
(once past its refusals).

### `applyDamage(id, amount, type?)`

Hurt destructible furniture (section 7.3) the way your game decides: a weapon swing, a spell, a click. `id` is a
decoration's id or a falling block's piece (`<blockId>~seal<n>`). `type` is the hit's `DamageType` (default the party's
melee type now: a wielded weapon's, else its own), reported on `furniturehit` and `furnituredestroyed`; a value not in
`DAMAGE_TYPES` throws. Subtracts `Math.round(amount)` HP with no roll or save (do any rolling yourself) and **no reach
check** (check reach yourself if you want melee only; `hoverAt`'s `reachable` and `x`/`z` help). At 0 HP the piece is
destroyed the normal way: its destroyed sprite (or it disappears), drops tossed out, links fired, then `floor` and
`furnituredestroyed` (no `sourceId`).

Every call that lands emits `furniturehit` and passes a turn like `interact` (monsters act afterwards; in a fight it
takes the whole turn, as `useItem` and `disarm` do). Returns a promise of `ApplyDamageResult`:
`{ ok: true, id, hp, maxHp, destroyed, text }` (`hp`/`maxHp` after the hit, `destroyed`: this hit broke it, `text` the
log line), or `{ ok: false, reason: "busy" }` (no level, paused, mid-action, dead or loading; nothing queued, no turn
passes) or `{ ok: false, reason: "destroyed", id }` (already broken, or a falling block's piece that is no longer there:
forgotten after it was destroyed, cleared as debris, or removed by a debugger, even an indestructible one; no turn).

Throws a readable `Error` on an `id` that isn't a non-empty string, an `amount` that isn't a finite number or rounds
below 1, an id that isn't furniture on the current level ("found no furniture …", for ids that never existed: a piece
number past its block's count, or a block that drops nothing), and furniture that isn't destructible ("… isn't
destructible (tick Destructible)"). Gets the party up from a rest first (once past its refusals).

### `floorItems(opts?)`

The items on the current level's floor, oldest first, as `FloorItem & { reachable }` (section 7.4).
`{ reachable: true }` lists only the ones the party can reach: in the player's cell or the faced cell, with no closed
door in the way. Use it for a "nearby items" list for keyboard players.

### `setHp(n)`

Set the party's HP (clamped to 0..maxHp). `0` kills the party, and anything above 0 revives it (section 11.4). The old
`setHp(character, n)` form throws ("setHp(character, n) was removed: the party has one HP pool").

### `setStat(stat, value)`

Set any party stat: `"hp"`, `"maxHp"`, a melee stat (`ac`, `attackBonus`, `damageDice`, `damageDie`, `damageBonus`) or a
host-defined name, e.g. `game.setStat("ac", 4)`. The old three-argument form throws.

### `getStats()`

The party's stats, a copy: `{ hp, maxHp, ...stats }` (section 11.4).

### `getDamageType()`

The type of the party's melee damage now, a `DamageType`: the wielded weapon's, else the party's own (section 11.4). It
can change during play.

### `getGear()`

What the party's gear does now (a copy), as `GearTotals`: `{ damageType, resists, attackBonus, damageBonus, acBonus }`
(section 7.4), and `damage`, the wielded weapon's dice, when it has some. `resists` lists each halved type once, and a
positive `acBonus` is better. `getStats()` stays without these.

### `getToken(key)`

One quest token's value (a string, number or boolean), or `undefined` when it isn't set. Section 11.4.

### `getTokens()`

The whole quest token dictionary, as a copy (`Record<string, string | number | boolean>`).

### `setToken(key, value)`

Set a quest token; `undefined` deletes it. Throws on a blank key or a value that isn't a string, finite number or
boolean. Fires `tokenchange` and a `quest` `broadcast` on a real change. Works while paused (which also fires `inspect`
with `reason: "patch"`). Quest token triggers on the current level react just after the call returns (in a microtask, or
when an open talk closes), firing a second `inspect` if paused.
