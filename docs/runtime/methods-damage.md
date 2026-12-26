[Documentation index](../../DOCUMENTATION.md)

## 11.5h Game methods: damage and healing

### `dealDamage(target, amount, opts?)`

Hurt anything, the way play does: a game's own hazard, spell or weapon. `target` is `"party"`, a monster's id or the id
of destructible furniture (as in `applyDamage`). Subtracts `Math.round(amount)` HP at once, with no roll, save or reach
check (roll yourself). `opts`: `type`, the `DamageType` (default `"magic"`; resistance halves it, section 7.3); `text`,
the log line instead of the runtime's own; `provoke` (default `true`): a monster turns on the party as after an attack,
which breaks a charm. With `provoke: false` it takes the hit as from a trap.

It passes no turn, and works in event handlers and while paused, unlike `applyDamage`, the party's own swing at
furniture. The usual events fire, with no `sourceId`: `damage` (and `death`), `monster`, or `furniturehit` (and
`furnituredestroyed`). A kill is like any other: drops, `deathChannel`, links, death effect, the end of the fight.

Returns `DealDamageResult`: `{ ok: true, target, amount, lost, hp, maxHp, dead, resisted?, text }` (`amount` after
resistance, `lost` the HP it cost, `dead` also for destroyed furniture), or `{ ok: false, reason, target }` with
`"dead"` (the target, or the party), `"destroyed"`, `"dormant"` (a monster not released yet) or `"loading"` (no level).
Throws on an id that is none of these on the current level, furniture that isn't destructible, an `amount` that isn't
finite or rounds below 1, and bad `opts`.

```js
game.on("turn", ({ x, z }) => {                    // a hazard of your own
  if (isFreezing(x, z)) game.dealDamage("party", 2, { type: "cold", text: "The cold bites." });
});
```

### `heal(target, amount, opts?)`

Give a target of `dealDamage` up to `Math.round(amount)` HP back, at most to its maximum; furniture gets its look back.
`opts.text` is a line for the log (default none). Fires `heal`, for the party after `stat` and `hp`, and shows the
number. Passes no turn, and works in event handlers and while paused. Returns `HealResult`: `{ ok: true, target, healed,
hp, maxHp }`, or `{ ok: false, reason, target }` with `"unhurt"` (at full HP) or a reason of `dealDamage`. It never
revives: use `setHp` for the party. Throws as `dealDamage`.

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
