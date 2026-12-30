[Documentation index](../../DOCUMENTATION.md)

## 4.6a Rooms and levels

The Rooms panel (Rooms tab) lists the active level's rooms, one line each: colour (from the level's colour palette), id,
name, **Paint** and **⋯**, which opens the room's details under it. **+ Room** adds one.
- **Details:** name, type, open-cell count, **Music** (the music area the room is, from those of the level's piece,
  section 4.9), **Set current selection to room**, **Select** and **Delete room**. A new
  room's colour is `palette[id % palette.length]` of the level palette, so room 1 gets the second colour (`#0000aa` in
  VGA 16).
- **Paint:** sets the brush to this room.
- **Set current selection to room:** gives the open cells of the Marquee or Lasso selection to this room, taking them
  from the rooms they were in, as one undo step. The room keeps its other cells, and selected rock is left alone. Off
  while no cells are selected.
- **Select:** selects the room's open cells.
- **Delete room:** removes the room and resets its cells to the null room (and prunes it from a generated level's room
  graph, below).

**Tint rooms on the map (G)** under the list tints the floors by room colour.

The level tabs in the bottom bar add a level (8–256 per side), switch levels and rename them (double-click). **Delete
level** is in the Level tab, under **Level file**, when there is more than one level. The tab of the level holding the
player start is marked ★.

**Generated levels.** The "+ Level" form has a choice after the size: **Empty** (solid rock, as before), **Rooms (BSP)**
or **Cave**, which run atomic-core's BSP (rooms and corridors) or cellular (cave) generator (`generateLevelContent` in
`src/engine/generateLevel.ts`). It always makes a new level; nothing is overwritten and there is no regenerate button.
- **Knobs.** Both have a **seed** (0–999999, random when the form opens) with **New seed**; the same seed and knobs give
  the same layout. Rooms (BSP) adds **Rooms** min and max side (3–20 and 3–30, swapped if max < min) and **Corridor**
  width (1–3). Cave adds **Fill %** (35–60, the starting rock fill), **Vaulted ceiling** (on by default: ceilings rise
  toward each cave's middle) and **Sunken floor** (off by default: floors dip in hollows). atomic-core's defaults stand
  behind every other option; outer walls are kept.
- **Rooms.** Each generated room becomes an editor room "Room n" (ids 1, 2, … in atomic's room order), type `none` for
  BSP and `cave` for a cave, coloured from the default palette. All BSP corridor cells share one room "Passage" of type
  `corridor` (the next id). A cave has no Passage (atomic keeps only its largest cave, so every open cell has a room).
  Cave heights land in the cells' floor and ceiling steps (−8..8); BSP levels are flat. atomic's floor, wall and ceiling
  types are ignored: the level uses its default textures.
- **Start and stairs.** Down-stairs (a `stairs` object, direction down, no destination) go in the generator's end room,
  and a player start in its start room, on the open cell nearest each room's centre, facing the first open neighbour
  (north, east, south, west). The player start is placed only when no other level in the project has one (that level
  keeps it; the status line says so), and it then makes this the start level. With one room the stairs avoid the start's
  cell; a room with a single open cell gets no stairs. No doors are placed.
- **The graph.** The level keeps the generator's room graph (`Level.graph`, section 3), which is saved, exported
  (`Roguelike.graph`, section 10.2) and read by the host (`getRoomGraph`, `getDungeon().rooms`, section 11.5). The Rooms
  panel shows "Generated graph (seed N)" under the room list. Painting doesn't change the graph; **Delete room** also
  removes it from the graph (its node, every connection to it, and the start or end id if it was one) in the same undo
  step, and deleting the last graph room drops the graph.
- Adding a level isn't undoable (delete the level instead). If generation fails, an alert says why and the form stays
  open.
