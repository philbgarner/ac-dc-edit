[Documentation index](../../DOCUMENTATION.md)

## 11.6c Events: items, log and raw simulator events

### `loot`

*Payload:* `id, gold, gems, items, entries, spilled, opened, firstOpen, sourceId?, text`

The player opened a loot container, and everything in it spilled onto the floor in front of it. `entries` is what
spilled and `spilled` is the same items as `FloorItem`s with their positions (both empty on later opens: the container
stays empty). `firstOpen` is true only the first time, and `gold`/`gems`/`items` are legacy and only filled when
`firstOpen`. `id` is the container's object id, `gold` is gp, `gems` is an array of gem values in gp, `items` is an
array of names (every non-coin, non-gem entry), and `entries` is the full list of `ItemFound` (coins, gems and items;
see section 7.4) with `uid`, `defId`, `valueTier`, `slots` and so on. Look up sprites by `defId` in `game.items` (the
catalogue, same as `game.bundle.items`). Items stay on the floor until picked up (interact, a click, or `pickUp`), into
the runtime's pack.

### `itemclick`

*Payload:* `uid, item, x, z, sourceId?, reachable`

The player clicked (or right-clicked) an item lying on the floor in the 3D view (while paused, clicks fire `inspect`
instead). It fires only for floor-item billboards: a click on anything else interacts (see "Click rules"). `item` is its
`ItemFound`, `x`/`z` its floor position, and `reachable` is true when it's in the player's cell or the faced cell. Right
after this event, a reachable item goes into the pack (as `pickUp`, no turn passes; `floor`, `log` and `inventory`
follow), or stays on the floor with "Your pack is full". An unreachable one is left alone. Ignored while paused, busy
(an action still resolving), dead or loading.

### `floor`

*Payload:* `added, removed`

Items appeared on the current level's floor (`added: FloorItem[]`, from a spill or a drop) or left it (`removed`: uids,
from a pickup). A coin pile only partly picked up is in both: its uid in `removed` and the smaller pile (same uid) in
`added`. Keeps a "nearby items" list in sync.

### `inventory`

*Payload:* `items, added, removed, changed, reason`

The pack changed. `items` is the whole pack (`InventoryEntry[]`, sorted by slot): redraw your slots from it.
`added`/`removed` are the entries that came or went, `changed` those whose slot or contents changed (a coin slot's
`amount`, `name`, `value`, `valueTier` and `sprite`, or an item's `quality`). `reason` is `"pickup"`, `"use"`, `"drop"`,
`"cast"` (`castItem()` took a charge), `"give"` (`giveItem()` or `giveCoins()`), `"take"` (`takeItem()`), `"charges"`
(`setCharges()`), `"throw"` (`throwItem()` took the potion out; its empty bottle goes to the floor, not the pack),
`"restart"`, `"checkpoint"` or `"equip"` (`useItem()` equipped or took off gear; a swap lists both entries in
`changed`); a restart always sends one (with an empty pack) after its `levelchange`, even if the pack was already empty,
and `restoreCheckpoint()` always sends one (with the saved pack) after its `levelchange`.

### `spellcast`

*Payload:* `levelId, turn, uid, item, name, x, z, effect, text, charges, target?, hits?, healed?, found?`

`castItem()` cast a pack item's spell (section 7.4). `uid`/`item` (`ItemFound`) the item as it was before, `name` the
spell's name (`""` when it has none), `x`/`z` the cell it was cast at, or the party's for a spell on itself; the rest as
`castItem()` returns it. Fires after `inventory` (`reason: "cast"`) and the `monster`, `hp`, `magicdetected` and
`encounter` events it causes, before the turn passes. The runtime draws the bolt and its burst.

### `potionthrown`

*Payload:* `levelId, turn, uid, item, target, effect, x, z, amount?, hp?, dead?, empty, text`

`throwItem()` threw a potion (section 7.4). `uid`/`item` (`ItemFound`) the thrown pack item, `target` the monster's id,
`effect` `"poison"` or `"charm"`, `x`/`z` the monster's cell. Poison only: `amount` the 1d4 impact, `hp` the monster's
HP after it, `dead` whether it died. `empty` is the `FloorItem` of the empty bottle that landed in the monster's cell
(`null` when none). `text` the throw text. Fires after `inventory` (`reason: "throw"`), the `monster` event, `floor` and
any `monsterengage`/`encounter`, before the turn passes. The exported payload type is `SessionEvents["potionthrown"]`.

### `sim`

*Payload:* `event` (a `SimEvent`, below)

Every raw simulator event: triggers, effects and state changes.

### `log`

*Payload:* `kind, text, levelId`, `data` (combat kinds only)

The human-readable lines the editor preview shows. `kind` is a `SimEvent` kind, `"info"` (runtime notes such as level
names, "It's locked", missing sounds, "Picked up …", "Your pack is full", an item's use text and "You drop …"),
`"blocked"` (the line for a blocked move that has no other: furniture, a chest, a dropped piece, a dormant monster, a
dying corpse, a floor too far up or down; no `data`; see `blocked`), `"combat_initiative"` or `"combat_over"`. The two
combat kinds carry the facts behind their text in `data`, so a host can write its own line (or none):
`"combat_initiative"` has `data: { turn, order, ahead }` (`order` is the `InitiativeEntry[]` the text lists, highest
score first, with the party as one entry `id: "party"`; `ahead` is the monster ids that beat the party and get the
opening strike); `"combat_over"` has `data: { turn, reason, monster, monsters }`. A `roll` (rolling furniture) is logged
only when it comes to rest.

`reason` is `"monsterdeath"` (the last engaged monster just died), `"resolved"` (the last engaged monster stopped
pursuing: gave up, lost the party, went home or turned peaceful), `"death"` (the party died), `"levelchange"` (stairs,
teleport, a pit fall, host travel), `"restart"` or `"checkpoint"` (`restoreCheckpoint()`). `monster` is the
`{ id, name, died }` that ended it (the one that died for `"monsterdeath"`, the one that disengaged for `"resolved"`;
`null` for the other reasons). `monsters` lists every monster involved: for `"monsterdeath"`/`"resolved"` all that
dropped out on the final turn (usually just `monster`; if one died and another gave up on the same turn, the reason is
`"monsterdeath"`), otherwise the ones still fighting when the fight was cut short. The type is `LogLine`, a union
narrowed by `kind`.

### `pause`

*Payload:* `paused, turn, busy`

`pause()` or `resume()` changed the paused state. `busy` (on a pause): an action was still resolving; the pause is
complete at the next `inspect` with `reason: "settled"`. No `levelId`.

### `inspect`

*Payload:* `reason, id?, uid?`

Debug state changed outside the normal flow, so anything drawn from `inspect()` should refresh. `reason`
(`InspectReason`): `"patch"` (`patchMonster`/`patchObject` changed object `id`), `"settled"` (an action finished while
paused, including each `step()`), or `"click"` (a billboard or door was clicked while paused: `id` is its object id, or
the door's id for a door, or `uid` for a floor item; while paused, item clicks report this instead of `itemclick`).

### `error`

*Payload:* `error`

A level failed to build.

### Notes

**`SimEvent`** fields: `kind` (`trigger`, `effect`, `damage`, `monster`, `loot`, `message`, `teleport`, `state`,
`broadcast`, `token`, `combat`, `move`, `alert`, `engage`, `cast`, `furniture` or `roll`), `turn`, `text`, and
optionally `sourceId`, `roll` (`{ id, from, to, energy, stopped?, push? }`, on a `roll` event: a falling block's piece
rolled one cell, `push` the cell the party was shoved to, or came to rest; the runtime turns it into `furnituremove`),
`event` (`TriggerEvent`: `enter`, `leave`, `interact`, `tamper`, `on` or `off`, on the `trigger` event of a pressure
plate, tripwire, wall button, lever, area trigger or treasure tamper: which of its events went off; a logic gate's
`trigger` event carries `on` or `off` when its result changes; a plate's release reads "\<name> (released)"; not set for
timers, receivers or glyphs), `amount`, `damageType` (a `DamageType`, set on every `damage`, `monster` and `furniture`
event), `resisted` (on a `damage` or `monster` event: how much the party's or the monster's resistance took off the
hit), `lethal`, `destination` (`{ levelId, x, z }`), `channel`, `message`, `sound`, `token` (`{ key, op, value }`, on
the `token` event a Quest token setter emits; the runtime applies it to the dictionary), `facing`, `door` (`{ id, op }`,
where `op` is `open`, `close`, `toggle`, `lock` or `unlock`), `illusion` (`{ id, active, look }`: an illusory wall's
look changed; `look` is the `IllusionLook` it shows now, `"wall"`, `"barrier"` or `"open"`, and `active` is true while
it still stands, i.e. `look !== "open"`), `light` (`{ id, on, by }`, on a `state` event: furniture that gives light went
on or out, `by` a `"link"` or the `"host"`), `seal` (`{ id, active, push?, piece, cleared? }`, on the `state` event of a
falling block that drops a furniture piece in its cell: `id` is the block, `piece` the new piece's id
(`<blockId>~seal<n>`), `active: true`; `push` is the cell the party is moved to first, when it stood there; the runtime
shows the piece. `cleared`: the pieces this fall made the simulator forget (debris on the block's cell, and the block's
own pieces that were destroyed with no debris), present only when there are some; the runtime takes them off the level.
A piece is only removed by destruction (a `furniture` event), by `cleared` or by a debugger patch, so `active: false`
isn't emitted), `broken` (`{ id }`, on the `state` event of a blade trap broken by a trap destroyer), `detected` (`{ id,
trapType, x, z, how }`, `how` `"passive"`, `"trigger"` or `"magic"`: the party saw a hidden trap. A `state` event from
`Simulator.look` or `Simulator.detectMagic`, or the first event a hidden trap's effect emits when it goes off),
`bladeSwing` (`{ id, spinTurns? }`, on the event of the turn a blade trap goes off; the runtime starts its swing
animation from it; `spinTurns` is only set for the serrated disc, the turns it spins for. The axe's hit or miss arrives
on a later event without it), `fx` (the particle effect the runtime draws), `fxStop`, `fired` (`true` on the first event
of an effect as it goes off, once per firing, not on what it does on later turns), `monster` and `loot` (the same as the
matching events), `combat` (the roll), `move` (`{ id, from, to }`), `engage` (`{ id, engaged }`), `fall` (`{}`, on a
pit's `damage` event to the party: the party fell in, and the runtime drops it to the same cell on the next level if the
cell there is open) and `furniture` (`{ id, amount, hp, maxHp, destroyed, dropped }`, on the `furniture` event damage to
destructible furniture emits: `sourceId` is the trap, the smashing monster, or absent for `applyDamage`; the runtime
turns a destruction into `furnituredestroyed`) and `released` (`{ id, x, z, from }`, on the `state` event a link emits
when it releases a dormant monster, `sourceId` = the link's source: the cell it stands on now and `from` `"absent"` or
`"inert"`; the runtime draws it and turns this into `monsterreleased`), `charm` (`{ id }`, on the `effect` event of a
thrown philter of love that charmed monster `id`) and `poison` (`{ id, turns }`: on the `effect` event when a thrown
poison takes hold, `turns` 3, and on each poison tick's `monster` event, `turns` the turns left) and `gas`
(`{ x, z, size, fadeTurns, variant }`, on a gas trap's release `effect` event: its cell, Cloud size, Fades over and gas
type; the runtime puffs it into the level's gas world). The `fx` presets include `gasPuff:<variant>` and
`gasCloud:<variant>` (section 7, `TrapFx`), `hit`, `poison` (green drops: a poison impact or tick) and `charm` (small
pink rising sparks). The runtime already acts on all of these. `sim` is for logging and for host reactions to specific
traps.

Simulator state and pushed-furniture positions are kept per level for the whole session, as in the preview. Slain
monsters stay gone, living monsters stay where they were when the player left (monsters on other levels don't act), and
opened loot stays open (with every item still lying where it landed) when the player returns to a level. Doors are
remembered per level too: a door opened, closed, locked or unlocked keeps that state on a revisit or rebuild (before
checkpoints were added, doors reset to their placed state). `restart()` resets all of them.
