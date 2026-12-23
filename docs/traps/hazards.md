[Documentation index](../../DOCUMENTATION.md)

## 6.4a Effect types: hazards

### `darts`

*Footprint:* wall

`count` dice. Each dart rolls `damage`.

### `spikes`

*Footprint:* cell

`from` (`floor`, `ceiling`, `wall`), `rotate` (see section 9, "Rotate").

### `gas`

*Footprint:* cell

`gas` (`poison`, `sleep`, `mist (harmless)`, `acid`), `lethal`, `cloudSize` (**Cloud size (cells)**, 1..49, default 9)
and `fadeTurns` (**Fades over (turns)**, 1..99, default 6), then the usual `damage` (default `2d6` poison), save, rearm,
hidden, disarm and particle params. When it goes off it puffs a cloud of `cloudSize` cells' worth of gas out of its own
cell (the release `effect` event carries `gas`, section 7; it hurts nobody itself). The session spreads the cloud over
the next turns with atomic-core's fluid levelling on a flat field of its own (through open doorways; walls and closed
doors stop it; pits and water don't matter), and it fades by an even share each turn after the one it went off on (that
turn it only spreads), so it is there to hurt on `fadeTurns` turns in all, counting the turn it went off, and gone the
turn after.

Each turn a creature ends on a cell of the cloud with gas at or above `GAS_THRESHOLD` (0.1 of a full cell; thin gas at
the edge counts the same as thick) it rolls the trap's save and on a failure takes the `damage` (sleep gas: the party
falls asleep on a failed save, a log line; monsters get no roll; mist: harmless, no roll); damaging gas (poison, acid)
also hurts destructible furniture in the cloud each turn with the raw roll (section 7.3). Monsters won't walk into gas
(section 7.5). A trap that fires again while its cloud hangs adds a fresh puff to the same cloud and resets its fade.
Two clouds never mix (each cell belongs to one trap's cloud); a level holds at most 15 at once, and a 16th puff takes
over the cloud with the fewest turns left (its gas becomes the new trap's).

A disarmed or disabled trap can't release again, but a cloud it already released keeps hurting until it fades. Drawn as
drifting particles per cell in the gas type's colour, denser where the gas is thicker (`gasCloud` fx, section 7); the
release is a one-shot puff (`gasPuff`), to which the trap's particle direction and speed apply. Not clickable and no
hover. Wards don't block gas. **Changed (gas clouds):** every gas trap now spreads from its one cell, an intended
behaviour change: older area gas traps load as one cell at their anchor (their `area`, end node `to` and `lingerTurns`
are dropped on load, section 10), and the old Lingers setting is gone. In the editor, picking `poison` or `acid` also
sets **Damage type** to match (`sleep` and mist leave it alone); it can be changed afterwards.

### `fallingBlock`

*Footprint:* cell

`furniture` (**Dropped furniture**): what the block leaves in its cell after it falls. `null` ("None") = the block only
deals damage and its cell stays walkable. Otherwise an object with a placed decoration's props plus a name: `name` (used
in the log and `furnituredestroyed`), `type`, `sprite`, `display`, `rotate`, `blocksMove`, `pushable`, `trapDestroyer`,
`destructible`, `hp`, `damagedSprite`, `lowHpSprite`, `lowHpThreshold`, `destroyedSprite`, `dropItemIds`, `fixedFacing`
(the piece is pinned to the block's `facing`), `blocksVision` (sight stops at the piece, see `decoration`; off by
default), `sway`, `swayHops`, `artFacing` and `notes` (the same meanings as on a `decoration` object, section 5; no sign
fields, and `type` can't be `sign`).

A new Falling block defaults to a blocking, indestructible "Fallen block" (`type` `rubble`, blank `sprite`); a missing
`furniture` key also means None. Each piece is ordinary furniture: with `blocksMove` on it blocks like a blocking
decoration; with it off it is pushable, or walked over when `pushable` is false (as on a `decoration`, section 5);
`trapDestroyer` lets it break a blade trap; `destructible` lets damage break it, showing its `damagedSprite`,
`lowHpSprite` (see section 5) and `destroyedSprite` (debris) and dropping its `dropItemIds`, and links from it fire when
it is destroyed. Sprite: the furniture's own `sprite`, else the trap's own `sprite` (with the trap's `rotate`), else the
falling block placeholder `SB_TRAP_fallingBlock` (the runtime's atlas always includes the placeholder sprites; the
editor notes when both sprites are blank); a `null` ("none") furniture sprite draws nothing.

The piece takes the block's `facing` and `scale`. Damage and saves land first; then the party (unless it died) and any
living monster in the cell are pushed to an open orthogonal cell, whether or not the furniture blocks: the cell the
party came from if open, otherwise the first open one in the order N, E, S, W; a monster avoids cells under an enabled
warding glyph (unless it is charmed or ignores wards) while another open cell exists, and is pushed onto one only when
there is no other; floor items stay under the piece. If anyone has nowhere to go, no piece drops (damage still lands)
and the log says "nowhere to go and the passage can't seal".

Then any piece (of this block or another) still standing on the block's cell, at its live position, is crushed
(destroyed through the normal path: `furniture` event with `sourceId` = the block, `furnituredestroyed`, drops and
links, even when indestructible), and **every fall drops a new piece** (full HP; the runtime shows it once the party's
move is done). Pieces that were pushed away stay where they are, so a block dropping pushable furniture keeps supplying
it; set rearm `once` for a single piece. A placed (non-piece) decoration pushed onto the cell isn't crushed: the new
piece shares the cell with it.

Piece ids are numbered: `<blockId>~seal` for the first, then `<blockId>~seal2`, `<blockId>~seal3`, …; each id is unique
and never reused. A piece that is gone and left no debris (destroyed with a blank or none `destroyedSprite`, or removed
by a debugger) is forgotten: `sim.furnitureState(id)` returns undefined for it. A destroyed one is forgotten when its
block next drops a piece, a removed one at once. When a block drops a fresh piece, the debris already on its cell (any
block's pieces) is cleared too, since the new piece covers it (the fall's `seal` event lists these in `cleared` and the
runtime takes them off); debris pushed elsewhere stays.

So a block re-fired forever keeps at most one debris piece and one standing piece on its cell, and its state and
checkpoints stay small. Pieces are never in `level.objects` (the runtime adds them to the level it builds). Re-arm
(`reset`, `always`) and links (`enable`, `disable`, `toggle`) don't remove pieces, and an `activate` link fires the
block as usual. A new Falling block defaults to rearm `reset` (saved blocks keep their rearm). The pieces, their
positions and their damage persist across revisits, rebuilds and checkpoints and are cleared by `restart()`. Old files:
the former `sealsPassage` / `sealSprite` / `sealName` / `sealHp` / `sealBlocks` props are converted when a project,
level file or game export loads: Seals passage on becomes the equivalent `furniture` (name, sprite, blocking kept;
`sealHp` above 0 = destructible with that HP), off (or a block saved before it existed) becomes `null`.

Two behaviour changes: an old destructible piece now drops items and shows its destroyed sprite if those are set (old
files have none), and an old non-blocking piece (`sealBlocks: false`) is now pushable instead of walked through.

### `pit`

*Footprint:* area

`depth` (10 ft units). Rolls `damage` once per depth unit. The level below is always the next level in project order
(`levelOrder`); there is no per-pit setting (a `fallsTo` prop from older saves is dropped on load). **Falls through:**
when the pit hurts the party (it stands in the footprint, however the pit fired), the damage and its log line land
first; then, if the party is alive, it arrives on the level below in the **same cell** it stood on (`levelchange` with
`reason: "fall"`, facing kept). If there is no level below, or that cell is outside it or solid, the party stays in the
pit, having taken the damage.

Only the party falls: monsters and furniture just take the damage. A save that negates the damage (`onSave: "negate"`)
means the party caught the edge and doesn't fall; save or die kills without a fall. The editor's Inspector shows "Falls
to \<level>", warns for each footprint cell that is solid on that level, or says "No level below: the pit only
hurts". **Sunken floor:** in play (preview and runtime) a pit the party can see (not hidden, or hidden but revealed by
spotting or springing it) has its floor drawn 2 height steps (1.0 world units, about a third of the cell) lower, so the
first-person camera eases down while the party stands in it and back up when it steps out; a hidden pit stays level
until it is revealed. Purely visual: saved floor heights, walkability and step rules don't change, and the editor shows
the authored floor. Old projects: existing pits now drop the party wherever the cell below is open.

### `slide`

*Footprint:* cell

`destination`. Sends the victim to another level/cell.

### `axeBlade`

*Footprint:* cell

"Giant Axe Blade". `attackBonus` (hits on d20 + bonus ≥ 11), `anchor` (`ceiling` default, hangs from the ceiling; or
`floor`), and three animation frames: `sprite` (untriggered, recessed), `midSprite` (1/3 extended), `extendedSprite`.
`midSprite` and `extendedSprite` default to `tiles/light0/axe_mid` and `tiles/light0/axe_left`; a blank one (including
in older saved axes) is drawn as that default. A blank `sprite` is invisible in play (see section 8, `SB_BLANK`). It has
no `display` param: it is always a `billboard`, and a saved `display` is ignored. Unlike other billboards it doesn't
turn to face the camera: it keeps the angle of its `facing` (it faces anyone looking along its facing axis and is
edge-on from 90° off), via `forcedYaw` on its placement (see `objectPlacements` in the export section).

`hidden` defaults to false. `brokenSprite` ("Sprite (broken)", default blank) is shown once a trap destroyer has broken
the blade; blank means the recessed look (so a blank `sprite` stays invisible), not a visible wreck; `null` (none) draws
nothing. For all three frames and `sprite`, `null` means "no sprite" (the frame draws nothing, with no fallback to the
default art), unlike blank.

### `serratedDisc`

*Footprint:* wall

"Large Serrated Disc". Same as `axeBlade` without `anchor` (and with its own cycle: it slides out half way, spins for
`spinTurns` turns, hurting whoever is in its cell on each, then stops spinning and slides back in; see section 8), plus
`spinTurns` (int, 1 to 99, default 1: turns it spins before stopping and retracting; below 1 or not a number counts as
1; older saves read the default), and without the default frame art (`midSprite`/`extendedSprite` default to blank). Its
target is the open cell in front of the wall it is mounted on (the wall opposite its `facing`). Drawn as a wall-mounted
billboard pinned to the edge of its faced wall (see section 9, "Display as").

### Notes

Both blades have the `brokenSprite` param, roll the same attack (see 7.3) and animate once triggered: the turn they fire
they show `midSprite`, the next turn `extendedSprite`, then `sprite` again. See section 8.

**Migration.** Saved projects from before these types hold `scythe` traps; `deserializeProject` loads them as
`axeBlade`, keeping their position, facing, links and stats. A saved `display: "floor"` (the scythe's old default) is
dropped so the axe hangs as a billboard; any other saved `display` is kept in props but ignored, since the axe is always
a billboard. A scythe's `hidden: true` is kept, so a migrated blade is still hidden. `anchor`, `midSprite` and
`extendedSprite` are absent on migrated objects and fall back to their defaults.

### `flameWall`

*Footprint:* area

`duration`.

### `statueProjectile`

*Footprint:* wall

`projectile` (`fireball`, `frost`, `lightning`, `acid spit`, `arrow`). In the editor, picking a projectile also
sets **Damage type**: `fireball` fire, `frost` cold, `lightning` lightning, `acid spit` acid, `arrow` piercing.

### `flash`

*Footprint:* cell

`blindTurns` dice.

### `spray`

*Footprint:* cell

`hours` dice. Doubles the wandering-monster chance.

### `needle`

*Footprint:* cell

`lethal` (save or die).
