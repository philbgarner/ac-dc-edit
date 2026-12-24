[Documentation index](../../DOCUMENTATION.md)

## 8a First-person preview

Preview (**P**) builds a fresh atomic-core game from the document, so simulated effects never modify the document. The
game rules live in `createSession` (`src/runtime/session.ts`), the same code the standalone runtime runs (section 11);
`PreviewMode` only draws the HUD from session events. The camera is `firstPerson` and renders into a 320×200 stage
scaled by the largest integer factor that fits. atomic-core creates its renderer at `window.devicePixelRatio`, so the
editor pins that value to 1 during creation to keep the framebuffer at exactly 320×200.

- **Controls:**
  - **Move:** W/S, ↑/↓.
  - **Strafe:** A/D.
  - **Turn:** Q/E, ←/→.
  - **Attack:** walk into a hostile monster, or press F on a faced one, or click a monster beside you (section 7.5).
    Walking into a peaceful one is blocked ("The goblin is in the way"); F or a click attacks it anyway. There is no
    attack key.
  - **Other:** F, Space or Enter interacts with the faced cell (a left click on it does the same, without picking up
    items; see "Click rules" in section 11.5), . (period) waits a turn in place, R restarts, L goes back to the last
    checkpoint (or logs "No checkpoint yet"), H toggles hidden traps, Esc exits.
  - **Debugger:** P pauses or resumes (and opens the debugger), N steps one turn (pausing first if needed), `` ` ``
    (backquote) shows or hides the debugger. While paused, the movement, turn, interact and wait keys each step that one
    action. While a field in the debugger has focus, Esc only leaves the field and R, H, P, N and the movement keys type
    into it instead.
- **Turns.** Turning in place does not advance the trap simulation.
- **Water.** Fluid from Water sources and `addFluid` moves once per turn (realtime idle ticks included), after the
  turn's effects: first the level's sea rises or falls (section 6.4, `sea`), then open water sources add their levels
  (never above an open drain's cap in its cell; a source with Run for (turns) closes on the turn of its last pour;
  streams from sources set to Display as billboard, wall or ceiling are redrawn each turn from the sources that poured
  and are not saved, so after a restore none shows until a source next pours), open drains remove the excess above their
  cap from their own cell (up to their levels), then the flow steps; flow into a drain's cell can overshoot its cap
  until the next turn (section 6.4, `drain`). Once the flow has settled, each connected pool of a flowing type is
  levelled to one flat surface (the sim stops moving the last thin differences, which would otherwise show as a
  staircase of drawn levels) and is drawn as voxel water: each cell a column at a whole level (7 per floor step), a flat
  top, and a sharp plain-coloured cliff wherever a neighbour is lower. The top shows the fluid's texture for its level
  range (Fluids panel, "Surface textures"), cycling through that band's flow frames every `frameMs` with a per-cell
  offset and tinted by the band's glyph colour. Texture pixels under half alpha show the shade colour beneath at
  `shadeOpacity`, or the floor when the shade is none; no textures = flat shade-colour blocks. Glyph pixels and cliffs
  are opaque, and everything is lit like the floor. Each turn's change eases in over up to 350 ms, so columns tick up
  level by level; a sea eases as one flat sheet. Where a flowing fluid pours over a cliff edge (onto a lower floor or
  into a visible pit) and its surface drops at least its foam's `minDrop` levels onto a cell, that cell's top shows the
  foam and a falling sheet runs down the cliff face between the two, scrolling the foam frames downward; once the fall
  stops, both fade out over 600 ms. Pausing freezes the easing, the flow frames and the foam (frames and fade). Foam
  isn't saved in checkpoints: after a restore it comes back on the next turn the fluid falls. Water stays across
  revisits within the session and is saved in checkpoints (a restore brings it back exactly); restart starts dry.
  Standing in it drowns the party once it is full (in a sea, once the water is over the camera), and acid burns (section
  7.1 step 6). The debugger's Party card shows the party's cell's fluid ("water level 6/7 (0.85 steps)") and, on a level
  with a sea, a Sea line with its fluid, its surface and where it is heading ("water at -1, heading for 0"). Edit mode
  shows no water.
- **Click damages furniture.** A checkbox and a number field (damage per click, whole number, default 1) beside the
  Debug button. While ticked, a left click that would interact with destructible furniture (decorations, destructible
  signs, falling-block pieces) hits it for that much instead (`setClickDamage`, section 11.5): same reach as interact, a
  turn passes, monsters, doors, levers, loot and other furniture are unchanged. For testing breakable walls, eggs and
  damage sprites without the game. Default off, not saved, re-applied to every level and restart.
- **Palette check.** A **Palette check (magenta = off-palette)** checkbox in the preview's top-right buttons (by
  **Debug**), with a 0–16 tolerance slider while it's on, draws every final screen pixel that isn't one of the current
  level's palette colours magenta, exactly as in the editor's 3D view (section 4.2). The check runs on the 320×200 frame
  after lighting, fog, sprites and particles. It is off by default (tolerance 0), isn't saved, and the session
  re-applies it to every level it builds (stairs, teleports, restart, Rebuild, hidden-traps toggle, checkpoint loads),
  so it stays as set until you change it. With the palette-band lighting (`lightingMode: "paletteBands"`) lit and fogged
  pixels come from the pack's light variants and the fog colour is the level background (default `#000000`), so magenta
  is a real finding: an off-palette texture or sprite pixel, a missing light variant, or something that isn't banded
  (shaded corners, a level dimmed by its Ambient light, a placed light, a coloured tripwire line; the default line
  colour `#70541c` is in neither built-in palette). Trap particle colours are matched by hue to the level palette (by
  nearest colour where it has no similar hue), so particles pass. The HUD, pack and minimap are HTML over the game view
  and aren't checked. The pass is atomic-core's (`renderer.setPaletteCheck`); hosts can ask for it with the runtime's
  `paletteCheck` option (section 11.3).
- **Minimap overlay.** A 32×32 minimap (section 11.5), scaled 2× with crisp pixels, sits in the top-left corner of the
  preview area, over the letterbox rather than the game view, and redraws on `turn`, `levelchange` and `floor`. The
  debugger's **minimap** checkbox (next to **hidden**) shows or hides it; it defaults to on and isn't saved.
- **Play mode.** Set in the **Gameplay** panel (saved in the project and exported): **Auto** (the default: realtime
  while exploring, turn-based in combat), **Realtime** or **Turn-based**. In Auto, the idle clock stops as soon as a
  monster engages (section 7.5): the log shows "Combat!" with the initiative order (log kind `combat_initiative`), the
  help line shows "⚔ Combat", and a turn passes only when the player acts until no monster is engaged ("Combat over",
  log kind `combat_over`); then the ticks resume. In Realtime the clock keeps ticking during a fight (an idle tick is a
  wait). Projects saved before the mode setting load as Auto if they had realtime on, and Turn-based if it was off. In
  realtime (and Auto while exploring), while the player stands still, a turn passes every *tick* (250 ms by default).
  Idle ticks are waits, so trap timers, delays and re-arm counts run on the clock. Acting ends the tick early: a move,
  interaction or wait happens at once, everything else gets its turn, and the idle countdown restarts. Moving is never
  delayed, and fast walking just speeds through the turns. A key pressed while the previous action is still resolving is
  queued (one deep, so the newest press wins). Held keys repeat every 150 ms. Turning on the spot isn't a turn and
  doesn't reset the countdown. Turn-based play advances only when the player moves, interacts or waits. While the party
  rests at a rest point (section 7 "Rest points") the idle clock runs in **every** mode, turn-based and Auto in combat
  included, so each rest turn passes after one tick; the rest ending stops it again. Held keys repeat every 150 ms, so
  holding F toggles between resting and getting up. Idle ticks stop while the run is paused or dead, and while an NPC
  talk is open (even mid-rest). The help line under the preview shows the active mode.
- **NPC talks.** Hovering an NPC shows its name in the tooltip, with "Click to talk" when a click would open a talk now
  (a line's condition holds, no fight, no talk open) or "Out of reach" (muted) when it would talk but can't be clicked
  from here. A talk (click, interact or walking into it; section 5, "NPCs") opens an overlay over the bottom of the
  view: the NPC's name, the current page, a page counter `n/total` and **Next ▸**; on the last page one button per
  choice (numbered), or **Close** when the line has none. Keys while it is open: Enter or Space for the next page, 1–4
  to choose (last page only), Escape to close the talk (it doesn't leave the preview then). Only the box takes the
  pointer. A read sign's text is cleared when a talk opens. The game holds while it is open (no turns, no idle ticks,
  actions refused). Pausing (P, or N to step) ends the talk first; a level change, restart, checkpoint load or death
  closes it. The overlay is editor-only: a game draws its own talk UI from the runtime's events.
- **Graphics panel.** (Project tab. The camera offset, wall offset, Draw tops in play, Bump amount and AO are in its
  **Fine tuning** section.) Fog near/far (in cells) set the palette light bands. **Camera pitch** (degrees down, 0 to
  90, default 12) tilts the first-person view so the ceiling doesn't feel too close. **Camera right / up / back** (three
  fields, in tenths of a cell; saved as `cameraOffsetX/Y/Z` in cells) move the first-person camera away from the default
  eye, in the camera's own frame (relative to facing, so it turns with the party): right is positive, up is positive,
  back is positive, and 0,0,0 is the unchanged view. The default eye is 0.66 cell high and 0.5 cell behind the party's
  cell centre; the panel shows the real eye position under the fields. Right and back are limited to -1..1 cell and the
  eye stays between 0.1 and 2.9 cells high (so up is -0.5..2.2). There is no collision: a large offset can put the
  camera in a wall or outside the map. Pitch is a separate setting. Fog near/far, pitch, the camera offset, the wall
  offset and the camera motion fields are all saved in the project (project-wide, no per-level override) and carried
  into the game export and runtime. The host can override the offset with `createRuntime({ graphics: { cameraOffsetY:
  0.3 } })`. A player start with a **Sprite** (section 5) shows the party as a billboard once the offset pulls the view
  back (0.4 or more) or aside (0.8 or more). **Draw tops in play** (`drawTops`, default on, absent = on) draws the cell
  tops (section 4.4) in the preview and the game. Tops are one-sided (facing up), so the plain first-person view never
  sees them; they only show with a camera raised above the ceiling, where the party's own cell top covers the view.
  Untick it for a raised camera that should look into the level. The host can override it with `graphics: { drawTops }`
  in `load` and with `setTopsVisible(on)` (section 11.5). **Bump amount** (`bumpAmount`, a percent field 0–200, default
  100; saved as 0..2, absent = 1) scales how strongly the texture pack's height maps (section 9.5) light the 3D views:
  100% = as painted, 0 = off. It applies in the edit view (live), the preview and the game. Only `'shaded'` lighting
  uses it, and the project always renders shaded. The host can override it with `graphics: { bumpAmount }` in `load` and
  with `setBumpAmount(n)` (section 11.5). **AO** (ambient occlusion; "corner shading" in the files and the runtime:
  `cornerShading`, a percent field 0–100, default 0; saved as 0..1, absent = 0) darkens the corners where walls meet, on
  the walls, the floor and the ceiling. It fades out half a cell from the corner, so the middle of a wall, a one-wide
  corridor and outward corners don't change. It applies in the preview and the game, not in the edit view. The host can
  override it with `graphics: { cornerShading }` in `load` and with `setCornerShading(n)` (section 11.5). **Mipmaps**
  (`mipmaps`, default off, absent = off) draws distant walls, floors, ceilings, steps, doors and decals from half- and
  quarter-size copies of their textures, blended, so they shimmer less as the party moves and look softer. Near
  surfaces, billboards and fluids don't change. It applies in the preview and the game, not in the edit view. The host
  can override it with `graphics: { mipmaps }` in `load` and with `setMipmaps(on)` (section 11.5). **Underwater view**
  (`underwater`, 0–100%, stored 0..1, default 100%, 0 = off) and **Underwater sway** (`underwaterSway`, default on) set
  how the view looks while the camera is below a flowing fluid's surface: tinted in the fluid's shade colour, murky
  about 3 cells away, swaying slowly, with a water line where the surface cuts the picture. With the default camera that
  takes 28 levels of fluid (four floor steps). The host can override them with `graphics: { underwater, underwaterSway
  }` in `load` and with `setUnderwater(amount, { sway })` (section 11.5).
- **Rules applied** (also in the export):
  - Decorations and loot with `blocksMove`, and all monsters, clear `IS_WALKABLE` and set `IS_BLOCKED` on their cell. A
    monster's blocked cell moves with it, and a slain monster's cell is freed again.
  - An `illusoryWall` on an open cell follows its look (`IllusionLook`): **`wall`** is written as solid (rendered as
    wall, its texture painted on the cell's wall surface, preview and export only), `IS_BLOCKED` with `blocksMovement`
    on (the default), `IS_WALKABLE | IS_LIGHT_PASSABLE` with it off; **`barrier`** stays solid 0 (nothing drawn) with
    `IS_BLOCKED | IS_LIGHT_PASSABLE` (sight and light pass); **`open`** is open floor. `patchObject` with `enabled` and
    links restore the matching flags (blocking furniture on the cell, such as a blocking piece a falling block dropped,
    or a live monster keeps it blocked with light passing; the party's own cell is never blocked: the wall or barrier
    blocks once the party leaves). `LiveLevel.setIllusion(x, z, look, level, occupant?)` draws a look: `look` is an
    `IllusionLook` (`"wall" | "barrier" | "open"`; it was a boolean `active` before).
  - Destroyed furniture doesn't block: a level built with a decoration whose props carry `destroyed: true` (as the
    runtime's rebuilds do) leaves its cell open. In play `LiveLevel.setObjectBlocking(id, false)` frees a destroyed
    piece's (live) cell for walking and sight, and `removeObject(id)` does the same for a vanished piece or a slain
    monster; both recompute the cell from what is still on it: a shown blocking illusory wall keeps it opaque
    (`IS_BLOCKED`), a see-through barrier, another blocking object or a live monster keeps it blocked with light passing
    (`IS_BLOCKED | IS_LIGHT_PASSABLE`, as at load), and the party's own cell is never blocked.
    `setObjectBlocking(id, true)` undoes an earlier `false`; a piece the level was built with as destroyed needs a
    rebuild to block again (the debugger's revive does this). `addObject(o)` adds a billboard mid-session and recomputes
    its cell (a falling block's dropped piece blocks, or not, like any decoration); an id taken out earlier with
    `removeObject` comes back afresh (its old look and blocking override are dropped).
    `setIllusion(x, z, look, level, occupant?)` no longer takes a `sealed` argument, and `setSealed` is gone (a falling
    block's seal is now a furniture piece).
- **HUD.** It shows the party's HP (`HP 20/20`; the maximum is the Player start's HP), the level name, the turn counter,
  and the last seven simulator events. The help line says to walk into or click a monster beside you to attack it. The
  party's HP reaching 0, or a lethal event, ends the run until restart: the death line reads "YOU DIED — R to restart",
  plus "· L to load checkpoint" once a checkpoint has been taken. Taking one logs "Checkpoint: \<name>".
- **Start at a checkpoint.** The top bar's ▶ Preview is a split button: its ▾ caret lists every checkpoint in every
  level, grouped by level ("Name (x, z)", or "Checkpoint (x, z)" for a blank name). Picking one starts a **fresh**
  preview (start tokens, empty pack, full HP) on the checkpoint's cell, facing the way it faces (its Facing, which for a
  wall-displayed checkpoint points away from its glyph's wall); it fires on arrival, so dying there goes back to it.
  With no checkpoints placed the caret is disabled ("No checkpoints placed"). Escape or a click outside closes the menu.
  This is editor-only: the runtime has no "start at a checkpoint" call (a host restores a saved one instead).
- **Travel.** Stepping onto stairs that have a destination, receiving a `teleport` event, or falling through a pit
  (section 6.4) rebuilds the preview at the destination. Simulator state is kept per level for the session.
- **Sunken pits.** A visible (or revealed) pit's floor is drawn 2 height steps lower in play, so the camera eases down
  into it while the party stands there (atomic-core's camera follows the floor height of the party's cell). It is
  automatic inside `liveLevel` (`sinkPitFloors`, with `sunkenPitCells` in `src/model/pitFall.ts`); there is no host
  call.
