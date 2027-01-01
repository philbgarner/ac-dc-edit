[Documentation index](../../DOCUMENTATION.md)

## 11.6a Events: levels, traps, fluid and talk

Every event except `hp`, `stat`, `log`, `pause` and `error` carries `levelId` and `turn`. `turn` counts game turns since
the start or last restart.

**Removed events.** `combatmenu`, `combataction` and `combatpassive` (the combat menu is gone; follow `combat`,
`monster` and `damage`), with the `combat` broadcast channel. The `character` field of `hp`, `stat`, `damage` and
`death`, `damage.hits` and `damage.flinch`, and `combat.side`, `combat.flinch`, `combat.aggro` and `combat.blocked` are
gone too (`damage.lost` is new).

### `levelchange`

*Payload:* `from, to, name, reason, x, z, facing, turn, palette`

A level is built and playable (including the first). The `music` event (section 11.10) follows. `palette` is the level's
colour palette, as `getPalette()` returns it (a copy). `from` is `null` for the first level. `reason` (`TravelReason`)
is one of `start`, `stairs`, `teleport` (a trap), `restart`, `host` (`teleport()`), `rebuild` (`setShowHidden`,
`rebuild()`), `checkpoint` (`restoreCheckpoint()`) or `fall` (a pit dropped the party to the level below, section 6.4;
it follows the pit's `damage` event and log line, so a host can play a falling effect).

### `checkpoint`

*Payload:* `id, name, x, z, levelId, turn`

The party came within range of a Checkpoint, in sight, and the game was saved: `getLastCheckpoint()` now returns it
(store it here to keep it across page loads). `id` is the checkpoint object, `name` its Name ("Checkpoint" when blank),
`x`/`z` its cell. Also logs "Checkpoint: \<name>" (kind `"info"`). The type is `CheckpointEvent`.

### `turn`

*Payload:* `x, z, facing`

A game turn finished. Turning on the spot is not a turn. In realtime it also fires for each idle tick, and in a fight
for the opening strike.

### `broadcast`

*Payload:* `channel, message?, sound?, sourceId?, text, token?`

A Broadcast or Alarm went off, or a Sign was read. This is the hook for cutscenes and screen changes. `message` is the
designer's text as written; `text` is the log line; `sound` already plays, at the effects volume (section
11.10). **Reserved channel `sign`:** reading a Sign broadcasts its Note on channel `sign` with `sourceId` = the sign's
object id and `message` = the Note (no `sound`). Receivers listening on `sign` fire as well, and the level's `channels`
list includes `sign` while it has a sign. Avoid using `sign` as a channel name of your own. **Reserved channel
`quest`:** every quest token change is followed by a `broadcast` on `quest` with `message` = `"key=value"` (just `"key"`
when the token was cleared), `token` = the `TokenChange` (`{ key, value, prev, op, sourceId? }`), `sourceId` = the
setter that caused it (absent for `setToken`) and no `sound`; `text` reads e.g.

"Quest: red_key = true" or "Quest: red_key cleared". It goes to the host only: it fires **no** Receiver traps (so an
increment can't loop through one), and it is not in the level's `channels` list. An authored Broadcast trap on `quest`
still works, but is told apart only by having no `token`, so avoid the name. (The old reserved channel `combat`, sent by
the combat menu, is gone.)

### `ending`

*Payload:* `levelId, turn, id, name, message, text`

The party reached an Ending (section 6.4, `ending`), by stepping on it or through a link: show the end of the game. `id`
is the object's, `name` its Name, which tells endings apart, `message` its Closing text (both "" when blank) and `text`
the log line. The game goes on until you stop it: `pause()` first, then show your screen, and `restart()` or `destroy()`
after it. An Ending can go off again. It isn't sent once the party is dead.

### `tokenchange`

*Payload:* `key, value, prev, op, sourceId?, levelId, turn`

A quest token really changed (a setter, `setToken` or the debugger). `value`/`prev` are `undefined` for a missing token;
`op` is `set`, `increment`, `decrement` or `clear` (`clear` whenever the token was deleted, `set` for `setToken`
writes). Not fired by `restart()`, except when the start level's tide sets its token (section 6.4, `sea`).
`restoreCheckpoint()` fires it for each key it changed (`sourceId: "checkpoint"`, `op` `set` or `clear`) with no
broadcast; otherwise a `broadcast` on `quest` follows. What Quest token triggers do about it (their `sim` events, doors
opening) comes later: in the same turn, just after a `setToken`, or once the talk closes for a dialogue choice.

### `trapdetected`

*Payload:* `levelId, turn, id, trapType, name, x, z, how`

The party saw a hidden trap, which is drawn from now on. `how` is `"passive"` (spotted by the automatic roll on entering
a cell or turning, which also logs "You spot a ..."), `"trigger"` (it went off; the effect's own line is the log) or
`"magic"` (detect magic spotted a magical trap, logging "You spot a ...", or saw through an Illusory monster, hidden or
not, logging "You see through the illusory ..."). `x`/`z` is the trap's cell. A trap is reported once; `restart()` hides
it again. The exported payload type is `SessionEvents["trapdetected"]`.

### `magicdetected`

*Payload:* `levelId, turn, found, text, source, itemUid?`

A detect magic finished: `detectMagic()` (`source: "method"`) or a Detect magic item (`source: "item"`, `itemUid` = the
pack item used). `found` is `MagicFound[]` (`{ id, kind, trapType, name, x, z }`, `kind` `"wall"`, `"trap"` or
`"illusion"`); empty when nothing was found, and then `text` is "You sense no magic nearby." (also logged), else the
last find's log line. Fires once per use, after the per-find `sim`, `log` and `trapdetected` events and before the
`turn` event. The exported payload type is `SessionEvents["magicdetected"]`.

### `trapdisarmed`

*Payload:* `levelId, turn, id, trapType, name, x, z, success, triggered, text`

The party tried to disarm a trap (`disarm()`): `success` is true when it is now disarmed for good, false for a failed
attempt (`triggered`: the failure set it off). `text` is the log line. Fires after the `log` lines and any effect of a
failure, before the `turn` event. Same base fields as `trapdetected`. `inspect()` shows `disarmed: true` on the trap. A
disarmed trap stays disarmed on revisits and rebuilds, and in checkpoints; `restart()` re-arms it. The exported payload
type is `SessionEvents["trapdisarmed"]`.

### `skillcheck`

*Payload:*
`levelId, turn, check, success, actor, dice, direction, target, roll?, bonus?, sourceId?, targetId?, x, z, text`

A pass/fail roll was made. One event per roll, raised at the moment of the roll, so before the events of the same action
(`combat`, `damage`, `trapdisarmed`, `trapdetected`, `sim`, `log`), which stay exactly as they were: use `skillcheck`
for one "passed / failed" popup or sound. `success` is authoritative (for party and monster to-hit a natural 20 always
hits and a natural 1 always misses, whatever the totals say; a blade trap's roll is plain roll + bonus, with no such
rule): never recompute it. `roll` is the raw die and is absent when nothing was rolled (a disarm forced by `{ result }`
or with a chance of 6).

`direction` is `"under"` (succeeds on `roll <= target`) or `"over"` (succeeds on `roll + bonus >= target`). `x`/`z` is
the source's cell (a party swing reports the party's cell). `text` is a one-line summary. The checks: `disarm` (party,
d6, under the Disarm chance; both outcomes; not for refused attempts), `detect` (party, d6, under the Detect chance;
only a spotted trap fires, a failed passive roll is silent so it doesn't give a hidden trap away, and chance 0 or 6
rolls nothing), `save` (a trap's saving throw, d20 over Save target: `actor` `"party"`, or `"monster"` with `targetId`
when a trap hurts a monster; nothing when Save vs is none), `attack` (d20 over the number needed: `actor` `"party"` for
the party's attack, `"monster"` for a monster's attack, `"trap"` for a blade, whose target is 11 and `roll` the natural
die with `bonus` the Attack bonus), `ambush` (a rest turn's watch, section 7 "Rest points": `actor` `"party"`, d6 over
the rest point's Ambush chance + 1, `sourceId` the rest point, `x`/`z` its cell; a fail is an ambush; only with ambush
templates linked and a chance above 0).

(The old `block` check, Hold the Door's, is gone with the combat menu.) Initiative is not a skill check (see
`encounter`). After a checkpoint restore the same actions roll the same dice again (the rng state is restored), so a
replayed action raises an identical `skillcheck`; `restoreCheckpoint()` itself raises none. The payload type is
`SessionEvents["skillcheck"]` (a `SkillCheck` plus `levelId` and `turn`).

### `message`

*Payload:* `text, sourceId?`

A Voice trap (or the simulator) has something to say.

### `drowning`

*Payload:* `levelId, turn, x, z, type, depth, level, amount, sourceId`

The party ended a turn on a full cell (drawn `level` 7 or more; `depth` in floor steps) of fluid `type` that drowns, or
in a sea that is over the camera: `level` 28 or more for the default eye height. A game with a raised camera
(`graphics.cameraOffsetY`) drowns later in a sea, and one with a very high camera perhaps never. `amount` is the rolled
drowning damage; the matching `damage` event (`damageType: "drowning"`) follows. `sourceId` is the Water source that set
the dice, the Sea object, or `"fluid"` for host water. `amount` here is before resistance (the `damage` event's is after
it). Fires every turn the party stays there.

### `fluidchange`

*Payload:* `levelId, turn, reason, wetCells, party`

The current level's fluid changed: after a turn in which it moved (`reason` `"sea"`: the sea moved; else `"flood"`: a
Water source poured; `"drain"`: a drain removed some or it ran into the sea; `"flow"`: it ran or levelled out), at most
once per turn, and not while it rests; or right after `addFluid` / `removeFluid`, or `setSea` with `levelsPerTurn` 0,
changed cells (`"host"`). It fires after the turn's hazards. `wetCells` counts cells with visible fluid; `party` is
`getFluidAt` for the party's cell (`{ type, depth, level }`, or `null` when dry). It doesn't fire on restore, restart or
level entry: read `getFluidAt` then.

### `seachange`

*Payload:* `levelId, turn, type, height, target, sourceId`

The current level's sea (a Sea object, or the host's `setSea`) rose, fell, changed fluid, appeared or went. It fires at
most once per turn, right after that turn's `fluidchange`, and after `setSea` with `levelsPerTurn` 0. `height` is the
surface now as a floor height in floor steps, or `null` when the last of it has gone; `target` is where it is heading,
or `null` while it goes away. `sourceId` is the Sea object's id, or `"fluid"` for the host's. It doesn't fire on
restore, restart or level entry: read `getSea` then.

### `tidechange`

*Payload:* `levelId, turn, phase, sourceId`

The tide of the current level's sea turned: `phase` is now `"low"`, `"rising"`, `"high"` or `"falling"`. It comes after
the `tokenchange` and `quest` broadcast of the tide's quest token, so that has the same value by then, and before that
turn's `seachange`. It doesn't fire on restore, restart or level entry: read `getTide` then. The token's `quest`
broadcast has no `log` line.

### `underwater`

*Payload:* `levelId, turn, under, type`

The camera went below the surface of a flowing fluid (`under: true`) or came up again (`under: false`); `type` is the
fluid's id. It goes by the camera, not the party's cell, and fires as the drawn water passes it, so it can come a moment
after the turn. It fires with the view turned off (`setUnderwater(0)`) too. Leaving a level under water fires
`under: false` first, and the next level fires its own. The runtime's own music is muffled by it already (section
11.10). Use it for sound of your own, for example:

```js
game.on("underwater", ({ under }) => { waves.volume = under ? 0.3 : 1; });
```

### `npcmove`

*Payload:* `id, x, z, fromX, fromZ`

An NPC stepped to a neighbouring cell (its amble, or shoved by a falling block; the runtime glides its sprite and moves
its blocked cell). The raw `sim` event is a `move`, like a monster's. Not logged.

### `talk`

*Payload:* `npcId, name, lineId, pages, choices, voice?, continues, x, z, via`

An NPC talk opened (`via` `"click"`, `"interact"` or `"bump"`), or a choice or `continueTalk()` went on to another line
(`via: "jump"`). `pages` is the line's text split on blank lines (at least one page: `"…"` for a line with no text),
`choices` its `{ index, label }`s (empty: show the pages, then call `continueTalk()`; `continues` is true when another
line then follows, false when the talk ends), both with their quest tokens filled in as they are now ("Quest tokens in
the text", 5b), and `x`/`z` where the NPC stands. The host pages through `pages` and calls `answerTalk(i)`,
`continueTalk()` or `endTalk()`. While a talk is open the clock stops (even mid-rest), actions are refused, nothing
moves and no turn passes. The first page is also logged (`Bob: "Hello there."`). `voice` names the line's
recording, absent when it has none. The runtime doesn't play it: play `game.soundUrl(voice)` here, and stop it at the
next `talk` or `talkend`. The payload type is `TalkEvent`.

### `talkchoice`

*Payload:* `npcId, lineId, index, label, token, goto`

`answerTalk` took a choice: fires before the choice's `tokenchange` (and `quest` broadcast) and before the next `talk`
or the `talkend`. `token` is `{ key, op, value }` (`value` `null` = the op's default) or `null`; `goto` the id of the
line it jumps to or the branch it goes through, or `null`. `label` is the one that was shown.

### `talkaction`

*Payload:* `action, npcId, name, lineId, index, label`

The choice just taken has an **Action** for the game: `"buy"`, `"sell"` or the designer's own name. Open your shop (or
whatever the name stands for) here; the runtime only reports it. It is the last of the choice's events, after its
`talkend`, or after the `talk` of the line it leads to, which is then still open. `name` is the NPC's, and `lineId`,
`index` and `label` are the choice's. The game runs on once the talk has closed: call `pause()` while your shop is open.

### `talkend`

*Payload:* `npcId, lineId, reason`

The talk closed. `reason`: `"host"` (`endTalk()`, or `continueTalk()` on the last line), `"choice"` (a choice ended it),
`"level"` (a level change, rebuild or `destroy()`), `"restart"`, `"death"` or `"checkpoint"` (a restore).

### `restinterrupt`

*Payload:* `id, name, x, z, done, turns, total, usesLeft, by, cancel()`

The player's input is about to end a rest (the other fields are those of `rest`). `by`: `"input"` (an action, a click,
or a method that passes a turn or takes from or drops to the floor) or `"talk"` (a click on an NPC). Call `cancel()`
inside the handler to keep the party resting: the input is dropped, and a method that caused it answers as if the party
were busy (`false`, `"busy"` or an empty list). Calling it later does nothing. Without it the rest ends, with `rest`,
phase `"end"`. Not fired for what the player doesn't choose (an attack, damage, an ambush, a level change, a restart),
nor by `endRest()`. To ask first: cancel, pause and show the question, then on a yes `endRest()`, and `resume()` either
way. The payload type is `RestInterruptEvent`.

### `rest`

*Payload:* `id, name, x, z, phase, done, turns, healed, total, usesLeft, reason?, monsters?`

Resting at a rest point (section 7 "Rest points"; `id`, `name` and `x`/`z` are the rest point's). `phase`: `"start"`
(interact began a rest), `"turn"` (a rest turn passed: `healed` is its HP, `done` of `turns`), `"end"` (it stopped;
`reason` a `RestStopReason`: `"complete"`, `"input"`, `"attacked"`, `"damaged"`, `"combat"`, `"ambush"`, `"death"`,
`"levelchange"`, `"reset"` or `"talk"` (the party clicked an NPC and a talk opened); on `"ambush"`, `monsters` lists the
copies that appeared as `RestAmbusher`s `{ id, templateId, name, x, z }`) or `"refused"` (interact didn't start one;
`reason` a `RestRefusal`: `"combat"`, `"damaged"` or `"used"`).

`total` is the HP healed since the start (kept when the rest stops), `usesLeft` the uses left (`null` when unlimited).
Spawned copies' ids (`<templateId>~spawn<n>`) aren't in the export's objects: hosts learn them here, and they then
appear in `combat`, `monstermove`, `encounter`, `inspect()` and the rest like any monster. `"start"`, `"refused"` and
`"end"` also log a line (not an `"end"` with reason `"reset"` or `"levelchange"`); `"turn"` shows a floating heal number
instead. The payload type is `RestEvent`.

### `blocked`

*Payload:* `levelId, turn, id, name, kind, x, z, pushable, text`

The party tried to move into a cell something is standing in, and stayed put. `id` is the object (or a falling block's
piece), `name` what it is called, `kind` `"furniture"`, `"chest"`, `"monster"` or `"npc"`, `x`/`z` the cell it holds,
`pushable` `true` for a pushable that couldn't be shoved. `text` is the line for it, logged as kind `"blocked"`, or as
`"info"` for a stuck pushable ("The X won't budge") and a monster or NPC "in the way". Fires on every attempt, held-key
repeats too. Only the party's own move actions count. Not for walls, doors, attacks, talks, swaps, or a cell showing an
illusory wall as solid. `turn` is the turn count before any turn the bump spends. The types are `BlockedEvent` and
`BlockedBy`.

It also fires, with `kind` `"ledge"`, when the floor of the cell is further up or down than the level's **Limit floor
steps** (`Level.maxStep`, section 4.6d). Nothing stands there: `id` is `""`, `name` `"ledge"`, `x`/`z` the cell the
party tried to enter, and `text` "It's too high to climb" or "It's too far down". The move spends no turn.
