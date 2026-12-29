[Documentation index](../../DOCUMENTATION.md)

## 11.5a Game methods and properties: running the game

`Roguelike.load` resolves to a `Game` object with these members, and no others:

### `bundle`

The loaded export (`GameExport`, section 10.2), for example to look up level ids and object ids in
`bundle.levels[i].Roguelike`. Read-only: changing it doesn't change the running game. `bundle.gameplay` carries the
floating-number settings (`floatingNumbers`, `floatingDamageColour`, `floatingHealColour`, `floatingNeutralColour`;
absent = on with the default colours), which `load` passes on to the game; there is no `load` option for them.

### `ready`

A promise that resolves once the start level is playable. It has already resolved by the time `load` resolves.

### `on(type, fn)`

Subscribe to an event (section 11.6). Returns an unsubscribe function. A handler that throws is logged to the console
and doesn't stop the others.

### `once(type, fn)`

Like `on`, but for one event only. Returns an unsubscribe function.

### `off(type, fn)`

Unsubscribe a handler passed to `on`.

### `act(action)`

Perform `moveForward`, `moveBackward`, `strafeLeft`, `strafeRight`, `turnLeft`, `turnRight`, `interact` or `wait`
(default key for `wait`: . (period)). **Attacks:** moving into a hostile monster's cell attacks it instead of stepping
(a strafe or backstep first turns the party to face it, as one turn); moving into a monster that isn't hostile is
blocked ("The goblin is in the way", resolves `false`, no turn); moving into a charmed one swaps places with it; a dying
corpse or an inert dormant monster just blocks (`false`). A move stopped by something standing in the cell (furniture, a
chest, a fallen block's piece, a stuck pushable, a monster or NPC in the way) raises `blocked`; turn costs are
unchanged. So does a step up or down larger than the level's `maxStep` (section 4.6d): it resolves `false` and spends no
turn.

`interact` on a faced monster attacks it, a peaceful one too (it turns hostile). See section 7.5. Throws an `Error` for
an unknown action (the old `combat1`–`combat6`, `combatMenu` and `combatCancel` included). Returns a promise of `true`
if the action happened, `false` if it was ignored (paused, dead, loading, refused, or replaced). An action requested
while the previous one is still animating is queued, one deep: a newer request replaces it, and the replaced one
resolves `false`. `interact` also happens on a left click in the view, except that the click version never picks up
floor items (see "Click rules" in 11.5e).

`interact` facing a rest point (or standing on one with nothing else faced) starts a rest (section 7 "Rest
points"). **While resting**, any `act` gets the party up first (`rest` event, reason `"input"`); `act("interact")` then
only gets up and resolves `true` without a turn, anything else goes ahead. **NPCs:** `interact` facing an NPC, or moving
into one, opens a talk (`talk` event, `via` `"interact"` or `"bump"`) and resolves `true` with no turn (an NPC with
nothing to say logs "\<name> has nothing to say." and resolves `true`); in a fight moving into one logs "\<name> is in
the way" and resolves `false`. **While a talk is open** every `act` resolves `false` (as do pack use, throws, drops,
pickups and disarming) until `answerTalk`, `continueTalk` or `endTalk` closes it.

### `answerTalk(index)`

Take choice `index` (0-based) of the open NPC line. Emits `talkchoice`, then applies the choice's token change
(`tokenchange`, and the `quest` broadcast; a `set` with no value sets `true`, increment and decrement default to 1),
then shows the line it leads to, through any branches, by the tokens as they are then (`talk` with `via: "jump"`; the
jump ignores that line's condition and Once) or closes the talk (`talkend`, reason `"choice"`; also when the target line
is missing). A choice with an Action then emits `talkaction`. If a handler closes or replaces the talk inside
`talkchoice` or `tokenchange`, it stays as that handler left it. Returns `false` when no talk is open or `index` isn't
one of the line's choices (a line with no choices: show its pages, then call `continueTalk()`). Throws a readable
`Error` for a non-integer. No turn passes. Quest token triggers react to the choice's token change just after the talk
closes, not while it goes on.

### `continueTalk()`

Go on from an open NPC line that has no choices, after its last page: shows the line that follows it, through any
branches (`talk` with `via: "jump"`; that line's condition and Once are ignored), or closes the talk when none does
(`talkend`, reason `"host"`). The talk's `continues` says which. No `talkchoice` is emitted and no turn passes. Returns
`false` when no talk is open or the line has choices (use `answerTalk`).

### `endRest()`

Get the party up from a rest (`rest`, phase `"end"`, reason `"input"`), without a `restinterrupt` first. Passes no turn
and works while paused. Returns `false` when the party isn't resting.

### `endTalk()`

Close the open NPC talk (`talkend`, reason `"host"`). Returns `false` when none is open. A talk also closes on a level
change or rebuild (`"level"`), `restart()` (`"restart"`), a checkpoint restore (`"checkpoint"`), the party's death
(`"death"`) and `destroy()`. `pause()` does not close it.

### `removeNpc(id)`

Take an NPC off the current level for good, for example when it turns into a monster (on `monsterreleased`). It isn't
drawn, its cell is free, and nothing can click it, hover it or talk to it. An open talk with it ends (`talkend`, reason
`"host"`). It stays gone on revisits, rebuilds and in checkpoints saved from then on; `restart()` brings it back, and so
does a checkpoint from before. Passes no turn and fires no event of its own. Returns `false` when it is gone already;
throws for an id that isn't an NPC of the current level.

```js
game.on("monsterreleased", ({ name }) => {           // the NPC and the dormant monster share a Name
  const npc = levelObjects.find((o) => o.kind === "npc" && o.props.name === name);
  if (npc) game.removeNpc(npc.id);
});
```

### `getTalk()`

The open NPC line as the last `talk` event carried it (`TalkView`, a copy:
`npcId, name, lineId, pages, choices, voice?, continues, x, z, via`), or `null`.

### `soundUrl(name)`

Where to load a sound from, by its name in the editor: a `talk` event's `voice` or a `broadcast`'s `sound`. A file in
the export zip gives a `blob:` URL, the same one each time, that lasts until `destroy()`; it has no file extension, so
tell a player that wants one. Any other name resolves against `sfxBase`, and a URL comes back as it is.

```js
let voice = null;
const hush = () => { voice?.pause(); voice = null; };
game.on("talk", (e) => { hush(); if (e.voice) (voice = new Audio(game.soundUrl(e.voice))).play(); });
game.on("talkend", hush);
```

### `pause()` / `resume()`

Ignore, then accept, actions and built-in keys again, for dialogs, cutscenes and menus. While paused, `act()` resolves
`false`, any queued action is dropped, and in realtime the idle clock stops, so no turns pass. A fight stays on while
paused. Rendering continues, but `pause()` also freezes the level's visual-only animations (idle sway, attack lunges,
item tosses) mid-pose until `resume()`; atomic-core's own trap particles keep drifting (section 14). An action already
resolving when you pause still finishes: `getState().busy` stays true until it has, then an `inspect` event
(`reason: "settled"`) fires. Both fire `pause`. `send`/`fire` still work. Pausing holds a rest at a rest point (no rest
turns pass); `step("wait")` advances it one turn.

### `step(action?)`

While paused: run exactly one action (default `"wait"`, which in realtime or auto is one idle tick) and stay paused, so
you can advance a turn at a time. Resolves `true` if it happened, `false` while busy, dead or loading. While resting,
`step("wait")` passes one rest turn; any other action gets the party up first (an `interact` only gets up, resolving
`true`). When not paused it's the same as `act()`. Throws for an unknown action, as `act` does. Fires the usual `turn`
and other events, then `inspect` (`reason: "settled"`).

### `rebuild()`

Rebuild the current level's view from its live state (monster positions, deaths, opened loot, levers, illusory walls'
looks and doors' open/locked state carry over), for example after changing objects' looks. Fires `levelchange` with
`reason: "rebuild"`. Returns a promise.

### `restart()`

Return to the start with fresh traps, furniture, doors, party and quest tokens (section 11.4). Also clears the last
checkpoint. Returns a promise. If the party sprite's death effect is playing (`partyremoved` not yet fired), it waits
for it to end first (a paused game skips the wait; see `partyremoved`); two calls resume in call order. Rejects if
`destroy()` is called during the wait. Ends a rest in progress (`rest` event, reason `"reset"`) and forgets rest point
uses spent.

### `teleport(levelId, x, z, facing?)`

Move the player to any level and cell. `facing` defaults to the current facing. Returns a promise that rejects if the
level doesn't exist.

### `send(channel)`

Fire every Receiver on the channel in the current level, as if a Broadcast went off. Ignored while dead.

### `fire(objectId)`

Fire one trap or trigger object in the current level by id. Ignored while dead.

### `setMode(mode)` / `getMode()`

Switch the play mode (`"auto"`, `"realtime"` or `"turnBased"`) on the fly, for example from a settings screen, or read
it. `setMode` throws for an unknown mode. A fight in progress carries on; only the clock changes.

### `setRealtime(on)`

Legacy: `setMode(on ? "realtime" : "turnBased")`.

### `setTickMs(ms)`

Change the idle tick length (minimum 16 ms) on the fly.

### `setShowHidden(show)`

Rebuild the current level with hidden traps drawn (`true`) or not, for debugging. Returns a promise.

### `getState()`

A snapshot: `{ levelId, levelName, x, z, facing, hp, maxHp, stats, tokens, turn, dead, paused, mode, realtime, combat,
talking, initiative, tickMs, clickRange, loading, busy, inventory }`. `talking` is true while an NPC talk is open (see
`getTalk`). `inventory` is the pack, as `inventory()`. `busy` is true while an action is still resolving (a pause takes
full effect once it's false). `hp`/`maxHp` are the party's HP pool, `stats` is a copy of `getStats()`, `tokens` is a
copy of the quest token dictionary, and `loading` is true while a level is being built (`levelId`/`levelName` are `null`
then).

`mode` is the play mode setting; `realtime` is true when the realtime clock is in effect right now (mode `"realtime"`,
or `"auto"` outside combat; idle ticks still stop while paused, dead or loading). `combat` is true while a fight is on,
and `initiative` is its order (`InitiativeEntry[]`: `{ id, kind, name, roll, score }`, first to act first, the party as
one entry with id `"party"`), empty outside combat.

### `destroy()`

Stop the game, remove all event handlers and key bindings, and remove the runtime's canvas (a `canvas` you passed in
stays).

### Notes

`facing` everywhere is `0 | 1 | 2 | 3`: north (−z), east (+x), south (+z), west (−x). `x`/`z` are cell coordinates, the
same ones the editor shows.

**Melee.** The party attacks by walking into a hostile monster, interacting with a faced one, or clicking one beside it
(section 7.5 has the rules and numbers). There is no menu, attack action or attack key, and no automatic turn to face an
adjacent monster. Turning to face a monster before a strafe bump or a click attack is the normal animated turn (not a
game turn); the attack is the one turn. If the session is paused, busy or dead after the turn, nothing more happens. In
a fight `useItem`, `throwItem`, `dropItem` and `disarm` each take the whole turn as before.

**Removed methods.** The combat menu's `getCombatMenu()`, `openCombatMenu()`, `closeCombatMenu()`, `chooseAction(id)`
and `cancelPick()` (attack by bump, click or interact instead), and the per-character `getParty()`, `getCharacter(id)`
and `sideCharacter(side)` (use `getStats()` / `getState()`) aren't on the game object any more. `setHp(character, n)`
and `setStat(character, stat, value)` throw with a pointer to `setHp(n)` / `setStat(stat, value)`.
