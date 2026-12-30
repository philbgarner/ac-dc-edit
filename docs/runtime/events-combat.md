[Documentation index](../../DOCUMENTATION.md)

## 11.6b Events: damage, death, monsters and furniture

### `damage`

*Payload:* `amount, damageType, lethal, lost, hp, maxHp, sourceId?, text, resisted?`

A trap, a monster's blow or anything else hurt the party: `amount` came off its one HP pool (all of it if `lethal`, a
failed save-or-die). `lost` is the HP actually lost (less than `amount` when the party had less left), `hp` / `maxHp`
the pool after the hit. A monster's blow, shot or spell sets `sourceId` to the monster. `damageType` is always set, one
of `DAMAGE_TYPES` (a trap's Damage type, a monster's melee type). Fluid damage (section 7.1 step 6) has `damageType`
`"drowning"` (after a `drowning` event) or the fluid type's damage type for contact damage (`"acid"` for acid), and
`sourceId` the Water source's id or `"fluid"`. Fires after that hit's `stat`/`hp` events and before `death`. (The old
`hits`, `character` and `flinch` fields are gone.) `amount` is after the party's gear resistance (section 7.3);
`resisted` is how much it took off, absent when nothing.

### `hp`

*Payload:* `hp, maxHp, prev`

The party's HP or maxHp changed, for any reason: damage, healing, `setHp`, `setStat`, restart or a checkpoint restore.
`prev` is the previous HP.

### `stat`

*Payload:* `stat, value, prev`

Any party stat changed, including `"hp"` and `"maxHp"`. `prev` is `undefined` for a stat that didn't exist before.

### `death`

*Payload:* `levelId, turn, sourceId?`

The party's HP reached 0 (section 11.4); `sourceId` is what dealt the blow, when known. It fires once per death. The
fight ends first. Actions are ignored until `respawn()`, `restoreCheckpoint()`, `restart()` or the HP is above 0 again.
`death` doesn't fire again after a respawn, and `state.dead` is false. A host that shows game over can wait for
`partyremoved` (the party sprite's death effect has ended) instead.

### `partyremoved`

*Payload:* `levelId, turn, effect, interrupted`

The party sprite's death is over, once per party-down, after `death`: its death effect (section 5) ended, or straight
away when nothing could play. `effect` is the `DeathEffectType` played, or `"none"` when nothing played (no sprite on
screen, no effect, or `"none"`). `interrupted` is true when the effect was cut short: a revive (HP above 0 during it), a
rebuild of the level, or a wait that ended early (a call to `restart()` / `restoreCheckpoint()` / `respawn()` while the
game is paused, or the effect not finishing within its duration plus 1000 ms of real time, such as in a hidden tab);
false when it ran to its end and for `"none"`. Not sent by `destroy()`. The type is `PartyRemovedEvent`. A handler that
calls `respawn()` is the intended "game over" flow.

### `monster`

*Payload:* `id, amount, damageType?, lost?, hp, dead, dropped?, sourceId?, text, resisted?`

`dropped` (`FloorItem[]`) is what it dropped as it died (its **Drops**, section 7.5), absent when nothing. The items are
on the floor already: their `floor` event comes just before this one.

`amount` is the damage dealt, after the monster's resistance (section 7.3; `resisted` is how much that took off, absent
when nothing; a failed save-or-die is never resisted and reports the monster's max HP); `lost` is the HP it actually
lost, capped at what it had (absent only from older or hand-built events; floating numbers show it). A trap or the party
hurt a monster (or it bled, suffered poison, was splashed by a thrown poison, or a Flurry of Blows copy hit it). `dead`
means it was slain: it is out of play at once, but with a death effect (section 5) its sprite stays, unclickable and
still blocking its cell, until the animation ends (`monsterremoved`). A handler for the killing blow may call
`setDeathEffect` to pick this kill's death. `damageType` is the hit's type (`"poison"` for thrown poison); absent only
on a debugger's HP patch.

### `monsterremoved`

*Payload:* `id, name, x, z, effect, interrupted`

A slain monster's sprite is gone: after its death effect, or straight after `monster` (dead) when its effect is
`"none"`, so every kill gets one. `x`/`z` is where it died; `effect` is the `DeathEffectType` played, or `"none"`.
`interrupted: true`: the animation was cut short by leaving or rebuilding the level, or by a debugger revive
(`patchMonster` with `dead: false`). Not sent for animations wiped by `restoreCheckpoint()`, `respawn()` or `restart()`
(the whole world is replaced).

### `furnitureremoved`

*Payload:* `id, name, x, z, effect, interrupted`

Destroyed furniture is done: after its death effect (section 5, "Death effects"), or straight after `furnituredestroyed`
when its effect is `"none"`, so every destroyed piece gets one. By now its debris is drawn (or it is gone), it no longer
blocks movement and its drops are on the floor (their `floor` event came just before). `x`/`z` is where it stood;
`effect` is the `DeathEffectType` played, or `"none"`. `interrupted: true`: cut short by leaving or rebuilding the
level, a debugger repair (`patchObject` with `destroyed: false`) or its falling block dropping again; the debris and
drops still apply. Not sent for animations wiped by `restoreCheckpoint()`, `respawn()` or `restart()`. TypeScript:
`FurnitureRemovedEvent`.

### `heal`

*Payload:* `levelId, turn, id, healed, hp, maxHp, text`

`heal()` gave `id` (`"party"`, a monster or furniture) `healed` HP; `hp`/`maxHp` after it, `text` its log line (`""` for
none). Only `heal()` fires it: for potions, rests and healing spells listen to `hp`.

### `furniturehit`

*Payload:* `levelId, turn, id, name, x, z, amount, damageType, hp, maxHp, destroyed, stage, text`

`applyDamage()` or `dealDamage()` hit a piece of furniture (only they fire it: trap hits and monster smashes stay in the
log and `sim`). `x`/`z` is its live cell, `name` as in `furnituredestroyed`, `amount` the damage dealt, `damageType` its
type, `hp`/`maxHp` after the hit, `destroyed` whether this hit broke it, `stage` the piece's look after the hit
(`"normal" | "damaged" | "lowHp" | "destroyed"`, section 7.3), `text` the log line. On the killing hit it comes after
`floor` and `furnituredestroyed`.

### `furnituremove`

*Payload:* `levelId, turn, id, name, sourceId, x, z, fromX, fromZ, cause, energy, stopped, text`

A falling block's dropped furniture rolled (Roll energy, see `fallingBlock`). One per cell, from `fromX`/`fromZ` to
`x`/`z` with `stopped: null`, then one when it comes to rest: `stopped` says why (`"energy"`, `"wall"`, `"door"`,
`"furniture"`, `"creature"`, `"pit"` or `"stairs"`, the type `RollStop`) and `x`/`z` equal `fromX`/`fromZ`. `id` is the
piece (`<blockId>~seal<n>`), `name` as in `furnituredestroyed`, `sourceId` the falling block, `cause` always `"roll"`,
`energy` what it has left. The runtime glides the sprite. Only the stop is logged.

Whoever it hits gets the usual `damage`, `monster` or `furnituredestroyed` with the block as `sourceId`, and each save a
`skillcheck` (`check: "save"`), passed or failed, whose `x`/`z` is the block's cell. A piece destroyed as it rolls has a
`furnituredestroyed` and no stop. The party pushing furniture doesn't fire this. The type is `FurnitureMoveEvent`.

### `light`

*Payload:* `id, name, x, z, on, by, text`

A placed Light, or furniture that gives light, was lit (`on: true`) or put out, by a link (`by: "link"`) or by
`setLight` (`by: "host"`). `x`/`z` is where it stands now. Fires only when the state changes. A light that is destroyed
goes out without this event (see `furnituredestroyed`).

### `door`

*Payload:* `id, name, x, z, change, open, locked, by, text`

A door changed. `change` is `"open"`, `"close"`, `"lock"` or `"unlock"`, and `open` and `locked` are its state now.
There is one event per change: a locked door opened with a key is one `"open"`, and locking an open door is a `"close"`
with `locked: true`. `by`: `"party"` (by hand, or with a key or tokens), `"link"`, or `"host"` (`patchObject`). A door
that the party opens says so before that action's `turn`. `text` is `""`. A level that is built, revisited, restored or
restarted puts its doors as they were without this event.

### `doorlocked`

*Payload:* `id, name, x, z, text`

The party used a locked door, or walked forward into it, and has nothing that opens it. `text` is the log line.

### `furnituredestroyed`

*Payload:* `id, name, x, z, sourceId?, damageType, destroyedSprite, dropped, text`

Destructible furniture was destroyed by trap damage, a monster smashing it or `applyDamage()` (section 7.3). With no
death effect it fires after the `floor` event for its drops (`dropped: FloorItem[]`, possibly empty). With one (section
5, "Death effects") it fires first, at the hit, while the piece is still drawn intact and blocking its cell; its drops
land (`floor`) and its debris appears when the effect ends (`furnitureremoved`), so a host that needs "the items are on
the floor now" listens to `floor` or `furnitureremoved`. Without one, the piece is already drawn destroyed (its
`destroyedSprite`, or gone) and no longer blocks when this fires, so an effect set only by a handler of this event
doesn't play; a handler can still cancel an authored effect with `setDeathEffect(id, { type: "none" })`.

`damageType` is the type of the final hit (a falling block that crushes it: the block's). `x`/`z` is where it stood (its
live cell if pushed); `sourceId` is the trap or monster that dealt the final hit (absent for `applyDamage`);
`destroyedSprite` is the debris it is (or will be, after its effect) drawn as (`null`: it disappears). `id` may be any
piece a falling block dropped (`<blockId>~seal`, `<blockId>~seal2`, …): destroyed by damage, or crushed when a block
falls on the cell it stands on (`sourceId` = the block; a new piece drops). Like other furniture it leaves its
`destroyedSprite` and drops its `dropItemIds`.

It no longer blocks sight, and no longer blocks movement (once its death effect, if any, is over). Individual trap and
monster hits are only in the log (and `sim`); `applyDamage` hits also fire `furniturehit`. Not fired by a debugger
`patchObject`.

### `combat`

*Payload:* `by, attacker, target, roll, bonus, needed, hit, amount, text`

An attack roll. `by: "party"`: the party (`attacker` `"party"`) swung at monster `target` (`bonus` is the party's
`attackBonus`). `by: "monster"`: monster `attacker` attacked the party (`target` `"party"`), with `ranged: true` for a
shot from afar. `roll` is the natural d20; it hits if `roll + bonus ≥ needed` (natural 20 always, natural 1 never). On a
hit it fires before the matching `monster` or `damage` event.

### `monstermove`

*Payload:* `id, x, z, fromX, fromZ`

A monster stepped to a neighbouring cell (the runtime glides its sprite and moves its blocked cell), including a charmed
monster following the party or swapping places with it (the party walked into it: the swap is logged, "The goblin swaps
places with you", and its `monstermove` comes before the party's move) and one shoved aside by a falling block or by
its rolling furniture. Otherwise not logged. Never fires for NPCs (`npcmove` instead).

### `monsteralert`

*Payload:* `id, x, z, text`

A monster spotted the party for the first time. Its `alertChannel`, if set, also fires a `broadcast`.

### `monsterattack`

*Payload:* `id, x, z, attackSprite, text`

A monster's attack animation started: fires for every monster attack, when the attack frame shows (`attackSprite` is
null for a monster without one, which plays the small lunge instead). A shot shows the frame where the monster stands,
with no lunge. Visual only; the combat result is the `combat` event.

### `monstercast`

*Payload:* `id, phase, spell, itemId, effect, healed?, x, z, text`

A monster's spell (section 7.5 "Shooting, casting and fleeing"). `phase` is `"begin"` for the warning, one action before
it lands; `"cast"` when it lands (for `effect` `"damage"` the `damage` event follows, for `"heal"` `healed` is the HP it
got back); or `"lost"` when the party was out of its sight or range, and nothing happens. `spell` is the spell's name,
else its item's (`itemId`).

### `monsterengage`

*Payload:* `id, engaged, text`

A monster joined (`engaged: true`, "The goblin attacks!") or left (`false`, "… breaks off") the fight (section 7.5).
Only on a change. Not logged.

### `monsterreleased`

*Payload:* `id, name, x, z, sourceId?, from, text`

A link reached a dormant monster and released it (section 7.5): `from: "absent"` (it appears on `x`/`z`, its placed cell
or the nearest free cell within 3, and is drawn and blocks from now on) or `"inert"` (it wakes where it stands).
`sourceId` is the link's source (a trigger, trap, sign or destroyed furniture such as an egg), `name` the monster's Name
or type, `text` "The goblin is released!". It isn't alerted by this; it spots the party on its own sight. Nothing fires
when an absent one has no room to come out (it stays dormant and a later link retries). Logged as a `state` line.

### `encounter`

*Payload:* `state, order, joined, left`

A fight started (`state: "start"`), changed (`"update"`: monsters in `joined` came in, those in `left` died, gave up or
lost the party) or ended (`"end"`: nothing is engaged any more, or the party died, changed level, teleported, restarted
or restored a checkpoint; `left` lists the monsters still in the order). `order` is the initiative order
(`InitiativeEntry[]`, as `getState().initiative`), empty on `"end"`. Fires in every play mode; in `"auto"` the idle
clock stops on `"start"` and resumes on `"end"`. On `"start"` a `log` line of kind `"combat_initiative"` ("Combat!
(initiative: …)") follows, then the opening strike (if any monster beat the party) plays out as one turn; `"end"` is
followed by a `"combat_over"` line ("Combat over"). Not the same as `combat`, which is one attack roll. Doesn't fire for
a level rebuilt by `setShowHidden`. The `music` event (section 11.10) follows when the fight starts and ends.
