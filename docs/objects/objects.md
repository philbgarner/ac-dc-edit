[Documentation index](../../DOCUMENTATION.md)

## 5a Objects

Objects are placed from the palette (Place tool) and edited in the Inspector. Every object has a name (`props.name`),
position and facing (the direction it faces; an object drawn on a wall, such as a lever, wall button, dart trap or a
sign set to Display as wall, is mounted on the opposite wall). Every billboard except monsters (furniture, loot,
billboard traps, stairs, placed items and a tripwire's sprites) has a **Scale %** (10 to 400, stored as `scale` 0.1 to
4, default 1), shown in the Inspector only while the object is displayed as a billboard; it is ignored for objects
displayed on a wall, floor or ceiling. Monsters always draw at 100% (a `scale` saved on one is ignored). It is visual
only (no effect on gameplay, clicks, detection or footprint). Furniture, monsters and loot also have offsets. The
editor's flat markers follow the scale up to full size. The buttons beside **Scale %** give this object's scale to all
others of its kind on the level: **⇶** to those of the same type, **N** (when it has a name) to those of the same name.
The remaining parameters come from the type's schema (section 6.1).

### `playerStart`

*Parameters:* `hp`, `ac`, `attackBonus`, `damage`, `damageType`, `tokens`

One per project. Facing sets the initial view direction. The party fights as one, with one HP pool and one set of stats,
all from here: **HP** (`hp`, default 20, 1–9999) is the party's starting and max HP (the preview HUD reads
`HP 20/20`); **AC** (`ac`, default 9, descending, −10–10) is what monsters roll against; **Attack bonus**
(`attackBonus`, default 0, −10–20) is added to the party's d20 when it attacks; **Damage** (`damage`, dice text, default
`1d6`) is the damage of a hit (section 7.5). **Damage type** (`damageType`, default `slashing`, section 6.2) is the type
of the party's melee damage.

Bad values read as the default (`partyStatsOf` in `src/traps/registry.ts`; the damage text is parsed, never evaluated,
and unparseable text gives `1d6`). They are exported on `playerStart` (section 10.2) and the host can override them
(section 11.4). Projects saved before these existed keep their `hp` (which used to be HP per character) and get the
defaults for the rest. **Starting tokens** (`tokens`, a `{ key: value }` object) is the quest token dictionary the
player starts with: the Inspector shows one row per token (key, value, delete) with an add row, edits are normal
undoable prop edits, and a value is parsed as in 6.4 (`true`/`false`, a number, else text).

Below it, **Used in this project** lists the token keys that Quest token setters, Quest token triggers (their
Condition's, else their Token), doors' Opened by tokens and NPC dialogue refer to and that aren't already added; click
one to add it as `true`. The preview starts with these tokens, and the runtime uses them as the default for the `tokens`
load option (section 11.3). **Party sprite** (`sprite`, `hurtSprite`, `hurtThreshold`, `deadSprite`, `deathEffect`, all
optional): **Sprite** (an atlas name, blank by default) replaces the "@" marker in the editor's 3D view (the 2D grid
icon stays the "@"); blank keeps the marker in the editor and draws nothing in preview and the game.

In preview and the game it is one camera-facing billboard for the whole party at the party's cell, resting on the floor
at scale 1, gliding with the camera's own move and turn tweens. It is hidden automatically unless the camera offset
(Graphics panel) puts the eye at least 0.9 cell (straight line) from the sprite's centre, 0.5 cell above the floor:
hidden at the default 0,0,0 eye, shown with a back offset of 0.4 or more, or a side offset of 0.8 or more; a raised eye
alone stays hidden up to about 0.5. It never takes clicks or hover (they pass straight through). **Hurt sprite** shows
while the party's HP is at or below **Hurt threshold** (default 0.5, 0.01–0.99) of its max HP and above 0 (blank = the
normal sprite).

**Dead sprite** shows once the party's HP is 0, its death (blank = the look the party had just before the blow, hurt or
normal). Respawn, checkpoint restore and restart recompute the look from the restored HP. When a hit costs the party HP
the sprite blinks (blank 80 ms, shown 80 ms, blank 80 ms, then back; frozen with the debugger freeze / `pause()`, and
not shown while auto-hidden). Names the atlas lacks count as blank. **Death effect** (`deathEffect`, the same editor and
shape as a monster's; the Inspector shows it once a Sprite is set) plays on the party sprite when the party is down
(section 5, "Death effects"). It is authored only: there is no runtime setter, and the export carries it on
`playerStart` (section 10.2).

### `stairs`

*Parameters:* `direction` (`down`/`up`), `destination` (`levelCell`), `sprite`, `display`, `rotate`

**Create return stairs** places reciprocal stairs at the destination and digs that cell open.

### `decoration`

*Parameters:* `type`, `sprite`, `display`, `rotate`, `fixedFacing`, `blocksMove`, `pushable`, `blocksVision`,
`trapDestroyer`, `destructible`, `hp`, `damagedSprite`, `lowHpSprite`, `lowHpThreshold`, `destroyedSprite`,
`dropItemIds`, `readOn`, `repeat`, `maxReads`, `light`, `lightColour`, `lightBrightness`, `lightRadius`,
`lightStartsOn`, `sway`, `swayHops`, `artFacing`, `notes`

Furniture. Blocks movement in the preview and export by default. **Blocks vision** (`blocksVision`, default false,
missing = off, independent of `blocksMove`) makes the piece stop sight both ways, like a wall or closed door, for
monster notice, click and hover reach, checkpoint range, detect magic and the minimap fog (cells behind it stay
unexplored). It does not change the first-person render or the lighting: a host that wants a curtain to hide the scene
beyond it must draw that itself. A click or hover on the piece itself still works (an opaque target counts as seen), and
a monster orthogonally adjacent to the party still sees it, as through walls.

A destroyed (debris) or removed piece stops blocking, and a pushed piece blocks at its new cell. With `blocksMove` off
the piece is pushable furniture unless `pushable` is also off. **Can be pushed** (`pushable`, optional boolean, default
true, only read while `blocksMove` is false and greyed out otherwise; a missing value means true): `false` = the piece
stays where it is and the party and monsters walk over it (a rug, a wall hanging). Such a piece is never pushed onto a
pressure plate, so it presses none. `trapDestroyer` (default false) marks very heavy, dense furniture (e.g. a stone
boulder) that breaks a blade trap: see 7.3.

It works whether the furniture was pushed into the blade's cell (untick `blocksMove` so it can be pushed) or simply
placed there by the author. **Destructible** (`destructible`, default false) lets traps and other damage break it
(section 7.3, "Destructible furniture"); the next four are greyed out unless it is on. `hp` (1–999, default 1) is how
much damage it takes before it breaks. `damagedSprite` (blank = keep the normal sprite) is shown once it is hurt but not
yet destroyed. `lowHpSprite` (blank = none) is shown once `hp <= lowHpThreshold * maxHp` (unrounded; `lowHpThreshold` is
a fraction, 0.01–0.99, default 0.5, bad values clamp to that range or fall back to 0.5) and replaces the damaged sprite;
with no low HP sprite nothing changes, and a 1 HP piece never reaches it.

`destroyedSprite` (blank or none = it disappears) is shown once it is destroyed, as debris that no longer blocks.
`dropItemIds` (a list of catalogue item ids, like loot's `itemIds`; catalogue items only, no gold, gems or text items)
are dropped onto the floor when it is destroyed. Signs can be destructible too. A destructible piece is a link source:
its links fire when it is destroyed (of furniture, only a light reacts to links into it). **Fixed facing**
(`fixedFacing`, default false, billboard display only; greyed out otherwise) pins the sprite to the plane given by
`facing` instead of turning it to face the camera: a flat panel, drawn and clickable from both sides (the runtime makes
atomic-core's one-sided billboard click target two-sided; a host with its own renderer must do the same, or a click from
behind passes through to the cell beyond), edge-on from the sides and then hard to click, with idle sway turned off.

The offsets place it (for example `offsetZ: -0.5` puts a Facing-south panel on the cell's north edge); blocking and
sight (Blocks vision) are unchanged. It is exported as `forcedYaw` on the placement, like the axe blade. `sway` is off
by default (existing decorations must not start moving); turn it on for a billboard standing in for a person (signage, a
background figure) — see `monster`'s `sway` below for what it does. **Sign:** furniture with `type` `sign` is read by
the player and broadcasts its `notes` (the text) on the reserved channel `sign` (section 11.6); other furniture's
`notes` are silent designer comments.

`readOn` (`interact` default, `adjacent` or `both`) sets what counts as a read: `interact` = pressing interact while
facing it (or standing on it when `blocksMove` is off); `adjacent` = stepping onto a cell next to it
(north/south/east/west, or onto it), only on the move that makes the player newly adjacent, so sliding along it does not
re-read but leaving and coming back does; `both` = either, at most one read per step. `repeat` (default on) off lets
only the first read fire; `maxReads` (default 0 = unlimited) stops it after that many reads. These three are greyed out
unless `type` is `sign`.

A read broadcasts on `sign`, fires every Receiver listening on channel `sign`, then fires the sign's links. A blank Note
still counts as a read: it logs "(blank)", sends no broadcast and fires no Receiver, but still fires links. Signs are
never pushable, even with `blocksMove` off.

**Gives light** (`light`, default false) makes the piece light the cells around it in the first-person view. It shows
only on a level whose Ambient light is below 100% (section 4.6d): the light fills in the darkness and never goes past
full brightness. `lightColour` (default `#ffaa55`), `lightBrightness` (0.1–2, default 1) and `lightRadius` (1–12 cells,
default 4; the light fades to nothing at the radius) set its look, and `lightStartsOn` (**Starts lit**, default true)
whether it starts lit. It shines from the middle of its cell, so its offsets don't matter. Walls and closed doors block
the light; furniture never does, **Blocks vision** included. It lights walls, floors, ceilings, doors, sprites and
water, but not the sky or trap particles. Links switch it (section 6.5), and so does `setLight` (section 11.5g). A
pushed light takes its light along, and a destroyed one goes out. It has no effect on sight, stealth or monsters.
Selecting it in the editor shows the cells in its radius, ignoring walls; the map itself is always fully lit. A falling
block's dropped furniture can't give light.

### `monster`

*Parameters:* `type` (`boss` tells the game that it is a boss, e.g. for a boss bar: read `object.props.type` from
`inspect().monsters`; no type changes how a monster plays), `sprite`, `attackSprite` (optional attack frame, see the
attack lunge in section 8), `display`, `rotate`, `hitDice`, `armourClass`, `damage` (default `1d4`), `damageType` (the
type of its melee damage, default `slashing`, section 6.2), `damageResists` (list of damage types it resists, default
none: a resisted hit is halved, rounded down, at least 1, section 7.3), `rangedDamage` (dice, blank = it doesn't shoot),
`rangedDamageType` (`piercing`), `rangedRange` (2-12, default 5), `keepsDistance` (off), `castItemId` (**Casts**, a
catalogue item whose spell it knows, default none), `castEvery` (turns, default 4), `fleesBelow` (percent of its HP,
default 0 = never; all seven in section 7.5 "Shooting, casting and fleeing"), `smashesFurniture` (default off: breaks
destructible furniture in its way, section 7.5), `ignoresWards` (default off: walks onto warding glyphs and attacks and
engages a party standing on one, section 7.5 "Warding glyphs"), `hostile`, `dormant` (`no`/`absent`/`inert`, default
`no`), `behaviour` (`static`/`guard`/`chase`/`wander`), `sightRange`, `speed` (**Moves every**, turns, default 1),
`attackEvery` (**Attacks every**, turns, default 1; section 7.5 "Cadence"), `leash`, `engageRange`, `alertChannel`,
`deathChannel`, `dropItemIds` (**Drops**, default none), `sway`, `swayHops`, `artFacing`, `notes`

Blocks movement. Rolls HP from `hitDice` when the level loads. Moves, spots the party and fights in melee according to
`behaviour` (section 7.5). Traps and the party's attacks damage it, and at 0 HP it is removed from play. (The old
`weakTo` / `resists` params are gone; saved values are ignored. `damageResists` is a separate param.) The `damage`
default was `1d6` before an earlier combat change; placing a monster stores every param, so monsters in existing
projects keep the value they were saved with. New placements default to `chase`; monsters from projects saved before
monster AI load as `static` (they never act, as before). `sway` (default **on**) shuffles the billboard sideways on
screen while it's idle, facing the way it moves (section 8); untick it for a statue-like monster or a boss that should
stand still.

`swayHops` (default 4) is how many hops it takes one way before turning around. `artFacing` (`auto`/`left`/`right`,
default `auto`) says which way the sprite's own art looks, so the renderer only flips it when actually needed — `auto`
reads the atlas tile's `facing` attribute (section 9.1), else assumes `right`. A non-hostile "NPC" monster sways by
default like any other monster — `hostile` only affects combat, not sway. **Dormant** (`dormant`, default `no`; missing
in older files = `no`) makes it wait for a link (section 6.5): `absent` = not there at all (not drawn, doesn't block,
can't be hurt or seen, left off the minimap and hover); `inert` = drawn and blocks its cell, but frozen (no idle sway)
and can't act, be hurt, targeted or fought.

Any link into it releases it (section 7.5), after which it behaves as its other settings say. The editor still draws an
absent one normally; the Inspector lists its incoming links (**Triggered by**) and warns when nothing links to a dormant
monster. To link an object to a monster on the same cell (an egg and the monster inside it), select the egg, then with
the Link tool drag onto its own cell: the drag starts from the selected object and drops onto the topmost other object
there.

`dropItemIds` lists the items it drops on its cell when it dies, one of each entry (list an item twice for two): see
**Drops** in section 7.5. In the Dungeon window's check, a key that a monster drops counts as one the party can get.

### `loot`

*Parameters:* `type`, `sprite`, `display`, `rotate`, `openedSprite`, `gold` (dice), `gems` (dice), `itemIds` (list of
catalogue item ids, duplicates allowed), `items` ("Extra items (text)"), `blocksMove`, `startsLocked`, `notes`

A container the player opens by interacting with it (section 7.4). Blocks movement by default; with `blocksMove` off,
the player interacts while standing on it. Links lock or unlock it.

### `item`

*Parameters:* `itemId` (one catalogue item id; blank = a pile of coins), `gold` (coins only, 1–100000, default 10;
greyed out unless `itemId` is blank), `sprite` (blank = the item's own; `null` = none, nothing is drawn on the floor but
it can still be picked up, see "No sprite" in section 8), `notes`

An item lying on the floor, placed from the palette's **Item** button. It has no facing or offsets, but it has a scale
(a placed Item draws at it in play; dropped and spilled items are always 1): in play it lies at its cell's centre. When
the level loads the simulator turns it into a floor item (section 7.4) with uid `placed_<objectId>`, so it can be picked
up and stays picked up for the session; `restart()` puts it back. The editor draws it with the sprite it will have in
play: its own `sprite`, else the catalogue item's sprite, else (coins) the coin sprite for its `gold`, else the
`SB_ITEM_<kind>` placeholder. An Item whose catalogue entry was deleted is skipped in play. It never blocks movement.

### `npc`

*Parameters:* `sprite`, `display`, `rotate`, `movement` (`stay`/`tether`/`room`, default `tether`), `leash` (0–20,
default 3), `room` (a room id, default 0), `speed` (1–10, default 2), `dialogue`, `sway` (default on), `swayHops`,
`artFacing`, tint, `notes`

A friendly character the party talks to. Blocks its cell; nothing can hurt it. See "NPCs" (5b).

### `trap`

*Parameters:* Per `trapType` (section 6)

A hidden trap is not drawn until the party spots it or sets it off (see Concealment in 6.2).
