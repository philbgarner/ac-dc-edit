[Documentation index](../../DOCUMENTATION.md)

## 4.6b From prompt and New project

**From prompt…** The fourth choice in the "+ Level" form asks the local LLM, through `barrow serve`, for a dungeon brief
and builds a level from it. Editor-only: nothing about it is saved, exported or seen by the runtime.
- **barrow.** `barrow serve` must be running (default `http://127.0.0.1:8765`). The modal's **barrow settings** hold its
  URL and an optional model (blank = barrow's configured model); both are kept in this browser's localStorage, never in
  the project. The modal checks `GET /health` when it opens (**Check again** repeats it). When barrow is down, busy, too
  slow or returns unusable output, the modal says so (with the `barrow serve` hint when it can't be reached) and the
  editor keeps working.
- **Fields.** **Prompt** (required), **Theme** (sent as the mood), **Avoid** (a comma list; it also filters the trap
  recipes and monsters offered, and the recipes' own choices: avoiding poison gives acid gas, avoiding fire gives a
  lightning glyph), **Rooms** (2–12), **Density** (sparse, moderate, rich), **Difficulty** (1–3), **New items** (below)
  and **Seed**. **Level size** (starts at the form's, 8–256), **Palette** (VGA 16, Roguelike 32 and each level's
  palette, identical ones listed once) and the default **Floor**, **Wall**, **Ceiling** and **Top** textures; the
  palette and textures start as a copy of the current level's. The size, palette and textures stay editable in the
  result view, where changing them does not ask barrow again; barrow is told the size clamped to 16–128. **Generate**
  sends `POST /v1/dungeon/generate` with the editor's own catalogue (room types, the nine trap recipes, the monster
  types). The result view shows the title, theme, rooms, hazard count, monsters, loot and barrow's warnings,
  with **Create level**, **Regenerate** (a new seed) and **Back**. **Cancel** (or Esc) aborts a running request, and
  stops the layout fit between seeds.
- **New items.** **Generate items for the theme** (1–12, default 8, plus a key) asks barrow for items that suit the
  brief as soon as it arrives (`POST /v1/level/items`; the option is disabled when barrow doesn't list that route). It
  starts ticked only when the project has no treasure or consumable item. The result view lists them to untick, each
  with its sprite, tint, kind, effect and value; **New items** asks again for items only, with a new seed. A failed or
  cancelled item call keeps the brief and offers **Try items again**. The model names the items; code sets the rest:
  - Effects are ones the game has, with fixed amounts: healing 1–4 HP by worth, detect magic, thrown poison, and (rich
    loot only, at most one) thrown charm. A consumable without a usable effect becomes treasure.
  - The highest value is modest for loot none and poor, valuable for modest and priceless for rich (at most one
    priceless item). Treasure has variable quality; bulky items take 2 slots.
  - An effect on the **Avoid** list ("poison", "magic") isn't offered to barrow and is refused in its reply; healing is
    always left when nothing else is.
  - A name the catalogue already has ("fur pile" is "pile of furs") or on the Avoid list is dropped with a warning.
  - An item takes item art of its name when the atlas has it and keeps that art's colours; otherwise it gets an ASCII
    glyph, tinted with the nearest hue in the level's palette as it is when **Create level** is pressed. At most 2 items
    glow or wobble, and all get a dark outline (4.6c, **Outlines**).
  - The ticked items join the project's item catalogue on **Create level** (not an undo step). Discarding the proposal
    or undoing Apply removes placed copies only; the items stay in the Items panel.
- **Layout.** **Create level** runs the BSP generator (corridor width 1, room sizes from the brief's room count) over 8
  seeds (seed … seed + 7) and keeps the layout whose room graph fits the brief best (room count first, then the brief's
  connections). Brief rooms map onto generated rooms breadth-first from the start room and give them their names, types
  and descriptions; brief rooms that don't fit and connections the layout lacks become warnings. The level is created
  like any "+ Level" (start and stairs as in 4.6a; not undoable). Room colours come from the chosen palette, and the
  palette and default textures are part of the level as it is created (no undo steps).
- **Proposal.** The brief's hazards, monsters and loot are not placed yet: the **Proposal** panel (in the Rooms tab,
  which opens) lists them as checkboxes grouped by room, and the checked rows show on the map as accent rings with their
  glyphs (when cells are big enough) and dashed lines for their links. Code picks every cell (the model never sees
  cells): trap recipes use the room's centre, corners, walls or doorways (the two door recipes need a one-wide corridor
  mouth for their locked door); monsters skip the start room; chests go in the rooms farthest from the start. New items
  fill the chests before the catalogue's own items; then some of the rest lie loose on the floor, in the room barrow
  named (none 0, poor 1, modest 2, rich 4), each as its own row. A ticked key gets two rows, **Key** and **Locked
  door**: the door closes the only way into a dead-end room (one with a chest first, then a treasury, then the
  farthest), never one with the start or the stairs, and the key lies where it can be reached without passing that door
  or any other locked one. When no room qualifies (common on small levels) there is no door, and a warning says the key
  is only in the Items panel. Unticking the key unticks its door, and ticking the door ticks its key, also through a
  room's checkbox; **Apply** skips the door when its key wasn't placed or can no longer be reached, and skips an item
  (with its door) that was deleted from the catalogue in the meantime. **Apply** adds the checked rows, rechecked
  against the level as it is then (a row whose cell is now solid or taken is skipped (a walk-over rug or wall hanging,
  `pushable` false, takes only the floor or that one wall face, so it can share a cell with furniture) and named in the
  status line), as one undo step; **Discard** drops the proposal and keeps the level. The proposal is dropped when its
  level is deleted or another project is loaded; on another level, the panel offers **Go there**.
- **Default sprites.** A new monster, decoration or loot copies the sprite and stats of the project's first object of
  the same kind and type that has a sprite. Without one it gets a NetHack-style ASCII glyph (`ascii/NNN`): skeletons and
  zombies `Z`, goblins and orcs `o`, rats `r`, chests `(`, coin piles `$` and so on.

**New project.** **File ▾ > New** opens a dialog for a new project. The open project, its undo history and its autosave
are replaced only on **Create project**, once the new one is complete; cancelling, or a request or layout that fails,
leaves them as they were. **Save current project** saves the open one to a file first. A first launch without an
autosave starts the default project with no dialog.
- **Fields.** **Title**; **Play mode** (default Auto); the first level's size (default 64×64), palette (VGA 16,
  Roguelike 32 or one of the open project's level palettes; default VGA 16) and default textures (default the pack's).
- **Copy settings from the current project** (off by default) copies its graphics, gameplay and fluids, as they are
  when **Create project** is pressed. Ticking it sets **Play mode** to the current project's and unticking sets it back
  to Auto; what the field shows on **Create project** wins. Items, brushes, levels, author, description and per-level
  fluid looks aren't copied. The texture pack is stored apart from the project and stays.
- **Make the first level from a prompt** (off by default) adds the **From prompt…** fields above, with **Generate items
  for the theme**. The brief and its items are shown for review; **Create project** then fits the layout, adds the
  ticked items to the new project's catalogue and opens it with the level as its only one. The hazards, monsters, loot
  and key door arrive as a proposal, and Furnish follows, as for **From prompt…**.
- **Blank title.** The brief's title with a prompt, "Untitled dungeon" without one.
