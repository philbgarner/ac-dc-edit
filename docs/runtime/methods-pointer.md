[Documentation index](../../DOCUMENTATION.md)

## 11.5e Game methods: clicks and hovering

### `setClickRange(n)`

Change the click range on the fly (rounded, clamped to 1..12; throws on a non-number).

### `setClickDamage(amount | null)`

Click damage, default off. While set, a left click that would interact with destructible, standing furniture
(decorations, destructible signs, falling-block pieces) calls `applyDamage(id, amount)` for it instead (so the hit has
the party's damage type): same reach as an interact click (faced or own cell, or within the click range and in view;
otherwise "Out of reach"), a turn passes, `furniturehit` fires (and `furnituredestroyed` etc. at 0 HP), no roll so no
`skillcheck`. A destructible sign is damaged, not read. A click on the bare cell (no billboard hit) only damages its
furniture when nothing else there (a door, loot, an interact trigger) would use the click.

Doors, levers, loot, monsters (still the combat hint), non-destructible or destroyed furniture and right-clicks behave
as before; a click that cannot act (mid-action, paused, a piece already gone) does nothing. `clickAt` returns `true` as
for an interact click. `amount` is a whole number of 1 or more (rounded); `null`, or anything that rounds to 0 (`0`,
`0.4`), turns it off; anything else (NaN, negative, a string) throws a readable `Error`. Kept across level changes,
restarts and checkpoint restores. While on, `hoverAt` furniture and signs that are destructible also carry `smashable`
(a click right now would hit it).

### `getCanvas()`

The canvas the game is drawing into (`null` while a level loads). Without a `canvas` option, a new canvas is made for
every level, so call this again after `levelchange`.

### `cellAt(clientX, clientY)`

The cell under page (client) coordinates, as `{ x, z, id? }`: also a bare floor, a wall (its solid cell) or a ceiling,
which `hoverAt` ignores. `id` is the object or monster whose sprite is under the pointer, and the cell then the one it
stands on. Read-only and works while paused. `null` outside the canvas, on a miss, and while loading, dead or destroyed.
Throws on non-finite coordinates. It probes as `hoverAt` does.

### `markCells(cells)`

Colour the floor of cells in the 3D view, e.g. what a spell would hit: `{ x, z, colour, opacity? }[]`, `colour` as
`"#rrggbb"`, `opacity` 0 to 1 (default 0.45). Each call replaces the cells marked before, and `[]` clears them; a level
load does too. Walls and sprites in front hide them. Cells off the map are skipped, and of a cell listed twice the last
one counts. Only a picture: no event, no turn. Throws on a bad cell or colour.

### `clickAt(clientX, clientY)`

Click at page (client) coordinates, like a `MouseEvent`'s, through the same path as a real click: `itemclick` then the
no-turn pickup when the item is reachable; `inspect` while paused. For hosts with a UI canvas stacked over the game.
Returns `true` if it hit an object, item, wall button/lever or wall-, floor- or ceiling-display sign or furniture the
party is on the open side of (the back of a wall does not count; it reports "hit", not "acted", so a click that disarms
a trap returns `true` as before); a bare floor, wall or ceiling click still interacts as a real click does (faced cell,
"Out of reach") but returns `false`, as does a click outside the canvas. Primary click only. Throws on non-finite
coordinates; `false` while loading, dead or destroyed.

### `hoverAt(clientX, clientY)`

The companion of `clickAt` for a hover cursor or tooltip: what is under page (client) coordinates, as a `HoverTarget` or
`null`. `{ kind: "item", uid, item, x, z, reachable }` for a floor item (`reachable` as in `itemclick`), or
`{ kind: "object", id, objectKind, x, z, reachable, what, name, ...}` for a billboard object, monster or door, and for a
wall lever/button when the pointer is on its wall and the party is on its open side (with several, the one in range and
in sight, else the first). A sign or furniture drawn on a surface hovers the same way: on its wall from its open side
(Display as wall; a lever on that wall wins), or on its floor or ceiling cell; `x`/`z` are its own cell.

For objects `reachable` means a left click right now would act on it (not "Out of reach", ignored, or blocked by an
action still resolving); for a trap the party can disarm right now (the same decision as `disarm()` and a click) it is
true. `name` is the object's Name, else its type's label. `what` says what it is and adds flat fields: `"sign"` (`text`,
`""` when blank; `read`: read at least once; `canRead`: interacting, or a click, would read it now: false for Read on
adjacent), `"door"` (`open`, `locked`, `canUnlock`: locked and a key item or token requirement is met; `keyItemIds` and
`keyTokens` only while locked and configured), `"lever"` (`on`), `"button"` (no extras), `"tripwire"` and `"trap"`
(`trapType`, `armed`, `disarmed`, `disarmable`: a click would disarm it; `disarmChance` in 6 only when `disarmable`;
`block`: `"notDisarmable"` or `"alreadyDisarmed"` when a rule blocks it, absent for mere distance), `"monster"` (`hp`;
`dormant`: true while it is an inert dormant monster, frozen and unhittable until a link releases it, section 7.5;
`charmed`: charmed by a thrown philter of love; `poisoned`: turns of poison left, 0 when none), `"stairs"`, `"loot"`
(`type`, `opened`) and `"decoration"` (`type`, `destroyed`).

`"decoration"` and `"sign"` also carry `destructible` (Destructible is ticked), and only when destructible `hp` (0 once
destroyed), `maxHp` and `stage` (`"normal" | "damaged" | "lowHp" | "destroyed"`, section 7.3), so a tooltip can show how
close a piece is to breaking, plus `smashable` while click damage (`setClickDamage`) is on: a click right now would hit
it (while click damage is on, a standing destructible sign reports `canRead: false`, in reach or not, since a click
damages it instead). Falling-block pieces hover as `"decoration"` too. Only what the party can see hovers: a hidden trap
or lever not yet spotted, an illusory wall still passing for a wall, a tripwire more than one step away or snapped,
removed furniture and an absent dormant monster (not released yet) give `null`.

Read-only: no event, turn, log, pickup or inspect. While paused it still returns the target, with `reachable: false` and
`disarmable: false` (a click would inspect). Bare floor, wall or ceiling, a miss, or outside the canvas gives `null`, as
do loading, dead and destroyed. Throws on non-finite coordinates. It probes with a synthetic non-bubbling `contextmenu`
on the game canvas (no click happens), so a host `contextmenu` listener on that canvas sees one per call; a `hoverAt`
called from inside that listener returns `null`.

### Notes

**Click rules.** A click in the 3D view (no new method or event) is resolved like this, in order:
- Paused: a click on a billboard or door fires `inspect` (`reason: "click"`); a click on bare floor or wall does
  nothing. Nothing interacts.
- A floor item: `itemclick` and a no-turn pickup (either mouse button), as in section 7.4.
- Right-click on anything else: nothing. Only a left click interacts.
- Doors are clickable and hoverable from either side while closed or locked. An open door is click-through: `clickAt`
  and `hoverAt` on an open doorway resolve to what is behind it (use interact to close the door).
- An NPC (section 5, "NPCs") on the party's cell, one of its four orthogonal neighbours, or a far cell within the click
  range and in view: opens a talk (`talk` event, `via: "click"`; no turn). Anywhere else: "Out of reach". In a fight it
  logs "Not now: you're in a fight". This rule comes before the monster rule. While a talk is open every click except a
  paused click's `inspect` is ignored.
- A monster in one of the party's four orthogonal neighbours (the faced cell included): the party turns to face it (if
  it doesn't already) and attacks it, as one turn, hostile or not (a peaceful one turns hostile). A monster diagonal to
  the party or farther away, in the click range and in view, logs "Too far to attack" (no turn).
- The faced cell: with a door, furniture, loot, sign or wall lever, it runs `interact` (a normal turn, same events as
  the key) but never picks up floor items. Bare floor or a plain wall: nothing, no turn.
- A trap the party can disarm right now (visible, armed, Disarm chance above 0, not a blade mid-swing, and in reach: its
  footprint covers the party's own cell or an orthogonal neighbour; a wall trap from its own cell facing its wall): the
  click disarms it exactly like `disarm(id)` (one roll against its Disarm chance, a turn passes, `trapdisarmed` fires; a
  failed roll only logs "You fail to disarm it."). This applies to the faced, own and side or behind cells alike
  (`clickRange` does not extend it), but only when nothing else usable is in that cell: a door, loot, furniture, sign,
  interact trigger (including a trap that is itself an interact trigger) or monster keeps its own click. A click on a
  disarmed, spent, broken, hidden-and-unseen, chance-0 or out-of-reach trap does nothing from this rule (no extra log,
  no turn). Paused, a click still only inspects.
- The party's own cell: interacts if a usable billboard (walk-over furniture, sign or loot) was clicked; bare floor does
  nothing. Like the key, this interact turn also uses the faced cell (a door ahead opens).
- A lever or wall button is used by clicking the wall it's mounted on, which is the wall opposite its Facing, from its
  open side (see the far-cell rule below).
- Signs and furniture drawn on a surface (Display as wall, floor or ceiling) are clicked on that surface: a click on the
  wall a wall-display sign is drawn on (the wall opposite its Facing) from its open side (the half-plane on its Facing
  side, as for levers), or on the floor or ceiling cell of a floor- or ceiling-display one, counts as a click on the
  sign in its own cell. It is then judged from that cell like a billboard (faced, own cell, or a far cell within
  `clickRange` and in view; "Out of reach" beyond). From behind its wall the click is a plain wall click. A lever or
  wall button on the same wall keeps the click. One in the party's own cell (a rug underfoot, a ceiling lamp, a
  walk-over wall sign) only claims the click when it does something there, a sign that would read or furniture click
  damage would hit; it is then used in that cell (not the faced one). Otherwise the click is a plain click on the bare
  floor and does nothing. The wall-face rule only checks the mount cell and the open side, so a click on another face of
  the same wall block, from the open side, also counts. Fixed-facing signs are billboards and are clicked on their
  sprite (judged from the sign's own cell, wherever the sprite is pushed by its offsets). Overlapping surface
  decorations: when several share one wall, floor or ceiling face, the last in the objects list (the top of the editor's
  stack) takes the click (among those in range and in view, else the last); hover agrees. In the editor, a cell holding
  two or more objects shows a ×N badge and the Inspector lists the stack top first with a "Send to top" button, which
  moves the object to the end of `level.objects`, so it also decides which piece a game click hits and which decal draws
  on top.
- Clicking a sign reads it exactly as interact does, so its Read on, Repeats and Max reads apply: a sign with Read on
  adjacent is never read by a click (step beside it), and a click on it still passes the interact turn.
- A far cell within the click range (`clickRange`, default 3, Chebyshev, so diagonals count 1) and in view (walls,
  closed doors and furniture with Blocks vision block sight; a closed door or such a piece itself is seen): with a
  monster in it, see the monster rule above. With a door, furniture, loot, sign or floor interact trigger, it runs
  `interact` on that cell from where the party stands: a normal turn with the usual `turn`, `door`, `loot` and `sign`
  events, but the party doesn't move or turn, and floor items aren't picked up. A wall lever or wall button is clicked
  on the wall it is mounted on (opposite its Facing): it works from anywhere on its open side (the half-plane on its
  Facing side, its own cell included) within `clickRange` of the button's open cell and in view of it, measured to that
  cell rather than the solid wall; from beside or behind the wall, too far, or out of view it logs "Out of reach"
  (disarm reach is separate: see the disarm rule above). A far cell in view with nothing usable: nothing, no turn.
- Any other cell (side, behind, or beyond the click range or out of view), when the disarm rule above does not apply:
  logs one `info` line, "Out of reach". The party doesn't turn and no turn passes. (A floor item keeps its own rule: the
  party's cell or the faced cell.)
- Clicks other than floor items (a disarm click included) are dropped, not queued (no log line), while an action is
  resolving, or while dead, loading or destroyed.
