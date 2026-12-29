[Documentation index](../../DOCUMENTATION.md)

## 4.3 Tools

| Key | Tool | Behaviour |
| --- | --- | --- |
| B | Brush | Drag to apply the working brush. Samples are joined with Bresenham lines. |
| R | Rectangle | Drag a rectangle; the brush is applied to all of its cells on release. |
| F | Fill | 4-connected flood fill over cells sharing the clicked cell's solidity and room id. |
| I | Eyedropper | Loads the clicked cell's mode, room, heights, textures and texture rotations into the brush. |
| M | Marquee | Rectangular selection. Shift adds to the selection. |
| L | Lasso | Freeform selection. Cells whose projected centre lies inside the polygon are selected. Shift adds. |
| V | Select | Click an object to select it; drag it to move it. Shift-click adds or removes an object. Drag from an empty cell to select every shown object whose cell is in the rectangle (Shift adds). Dragging a selected object moves the whole selection. |
| O | Place | Place the object type chosen in the Objects tab. With one object selected, a click places a copy of it; with several, it stamps a copy of the group with the last selected object on the clicked cell. |
| K | Link | Drag from a source object onto a target to create a link using the current default action. Monsters and NPCs are never sources (a drag from a shared cell starts at the other object there), and NPCs can't be targets. |
| A | Area | With an area trap selected, paint cells into its footprint (Alt removes them). With a tripwire selected, set its far end. |

**Other shortcuts:**
- **Brush:** 1/2/3 select dig, wall or floor mode. `[` and `]` change the brush size.
- **View:** G toggles the room tint.
- **Objects:** Shift+R rotates the selected objects (items have no facing).
- **Multi-selection:** with 2+ objects selected, the Inspector lists them by type (click a type to keep only those) and
  shows only the fields they all share; a change applies to all of them as one undo step, and differing values show
  "mixed". Links are edited one object at a time.
- **NPCs:** the Objects tab's NPC entry (☺) places a friendly character (section 5, "NPCs"). Selecting one NPC outlines
  where it may amble in its colour: the edge cells of its tether square (Leash cells round its placed cell, clipped to
  the level), or, for Room movement, the edge cells of its room (the tether square again when the room has no cells).
  Nothing is drawn for Stay or a leash of 0.
- **Filter chips:** the **Show ▾** menu above the map, which counts the kinds shown ("Show 9/10"), has chips (All, None,
  Start, Stairs, Furniture, Monsters, NPCs, Loot, Items, Triggers, Gates, Effects) that hide whole kinds: their icons,
  3D sprites, links and target areas aren't drawn, and they can't be clicked, selected, linked or picked. Gates holds
  the logic gates (AND, OR, NOT); timers and receivers stay under Triggers. The chips are an editor preference kept in
  the browser, not in the project.
- **Preview:** P starts it from the player start; Shift+P starts it from the hovered cell.
- **History:** Ctrl+Z undoes; Ctrl+Y or Ctrl+Shift+Z redoes.
- **Clipboard:** Ctrl+C, Ctrl+X and Ctrl+V copy, cut and paste (also in **Edit ▾**). With a cell selection they copy the
  cells and their objects; with no cell selection and objects selected, they copy just those objects (links between them
  come along, the player start doesn't). Ctrl+V pastes whichever was copied last.
- **Selection:** Ctrl+A selects all. Delete or Backspace fills the selection with rock, or deletes the selected objects.
- **File:** Ctrl+S saves the project.
- **Esc:** cancels the active mode, in this order: destination pick, paste, selection, object selection.
- **Stairs:** double-clicking a stairs object switches to its destination level.

## 4.4 Brushes

```ts
interface Brush {
  id: string; name: string;
  mode: "dig" | "wall" | "floor";
  size: number;                 // 1–9
  shape: "square" | "circle";   // circle trims corners for sizes > 2
  room:   { enabled: boolean; value: number }; // value 0 = null room
  floorH: { enabled: boolean; value: number };
  ceilH:  { enabled: boolean; value: number };
  floorTile: { enabled: boolean; value: string[] }; // texture stack, bottom first ([] = level default)
  wallTile:  { enabled: boolean; value: string[] };
  ceilTile:  { enabled: boolean; value: string[] };
  floorRot?: { enabled: boolean; value: 0 | 1 | 2 | 3 | "random" }; // clockwise quarter turns; project 13
  wallRot?:  { enabled: boolean; value: 0 | 1 | 2 | 3 | "random" };
  ceilRot?:  { enabled: boolean; value: 0 | 1 | 2 | 3 | "random" };
  topTile?:  { enabled: boolean; value: string[] | null }; // top texture: a stack ([] = level default), or null = None; absent = disabled
  topRot?:   { enabled: boolean; value: 0 | 1 | 2 | 3 | "random" };
  water?:    { enabled: boolean; value: number }; // starting water, 0–252 drawn levels (0 = dry); absent = disabled
  topH?:     { enabled: boolean; value: number | null }; // rock top height in ceiling steps, or null = automatic; absent = disabled
}
```

- **Modes.** `dig` sets `solid = 0`. `wall` sets `solid = 1`. `floor` writes only to cells that are already open.
- **Opt-in attributes.** Each attribute is written only if it is enabled. The panel shows a disabled room, texture or
  rotation as **keep** (leave the cells' own alone); the heights have tick boxes. **Room** set to none (value 0) assigns
  the null room.
- **Textures.** One line per surface (Floor, Ceiling, Wall, Top): **keep**, **level default** (an enabled empty
  stack), **none** (Top only) or its layers ("2 layers", listed under the line to pick, reorder and remove), a **+**
  that adds a layer, and the rotation. **keep** remembers the layers; choosing them again brings them back.
- **Heights.** Floor and ceiling heights apply in `dig` and `floor` modes only. **Open sky** paints cells with no
  ceiling (`ceilH` -128): the level's sky shows above them (section 4.6d). Unticking it paints a normal ceiling. While a
  paint tool is active the map tints the sky cells, and the status line reads "ceil sky" over one.
- **Rock height.** In `wall` mode, **Ceiling** sets how high the top of the rock sits, in the same steps as a ceiling
  height: + lowers it, - raises it. Give rock the ceiling height of the room beside it and their tops line up. Where a
  top stands over its neighbours its sides show the cell's wall texture, also from inside, over the walls around open
  sky. **Automatic** goes back to following the highest ceiling beside it, which all rock does until it is given a
  height. The status line reads "top height -4". Digging the cell out, and filling with rock, make it automatic again.
- **Starting water.** **Water** (`dig` and `floor` modes) sets how much water stands on the cells when the game starts,
  in drawn levels over each cell's own floor: 7 = one floor step, deep enough to drown in; 0 = dry; at most 252. The map
  shows it (section 4.2) and the status line reads "water 7". In play it stands as painted until the first turn, then
  runs downhill and levels out like any other water. Under a sea on arrival it levels out first, so the sea leaves it
  all behind (section 6.4, `sea`). It is always the fluid type `water`, and drowns for `1d6` until a Water source or
  `setDrowning` sets other dice. A `wall` brush, and filling with rock, take it away. It is poured once, the first time
  the level is shown: a pool that was drained stays dry on a revisit or a restored checkpoint, and a restart fills it.
- **Texture rotation.** The Floor and Ceiling rotations (`dig` and `floor` modes) turn the open cells' textures; the
  Wall rotation turns the cells a `wall` brush fills, or for `dig` and `floor` brushes the solid cells bordering the
  painted ones (also when the wall texture is **keep**). Each is 0°, 90°, 180° or 270° clockwise as seen looking at the
  surface, or Random, which gives every painted cell its own turn. One stroke uses one random seed, so going over a cell
  again in the same drag keeps its turn; a new stroke rerolls. A wall rotation turns every side of the wall. Skirts
  (step faces) and decals never turn with the cell. The top-down view shows a turned floor; wall and ceiling turns show
  in the hover status line and the first-person view. The brush fields are optional: older brushes load with them
  disabled, and a bad saved value becomes 0.
- **Top texture.** The **Top** line sets the cap seen from above. Unlike the other surfaces it goes on **every cell
  under the brush, solid or open, in every mode**: a `floor` brush also writes it to solid cells (only the top; they
  stay solid, and nothing else changes on them). **level default** = back to the level default; **none** = no cap on
  these cells, whatever the level or pack default says (stored as 255). The eyedropper picks up a cell's top (None
  included) and turn on solid and open cells. Older brushes load with both disabled.
- **Footprint.** The footprint is centred on the cursor. Even sizes extend down and to the right.
- **Brush palette.** The palette is a named list of brushes stored in the project. Loading a brush copies it into the
  working brush. Saving under the current name overwrites; saving under a new name adds an entry.

**Selection confinement.** While a marquee or lasso selection exists, the brush, rectangle and fill tools only modify
selected cells. Flood fill does not cross the selection boundary, and does nothing if started outside it. The ghost
preview is clipped to match. The restriction ends when the selection is cleared.

## 4.5 Selection and clipboard

Copy produces a `Clipboard`. This is the selection's bounding rectangle, holding a mask, per-layer values, the objects
inside the selection (stored relative to the rectangle), and any links whose two ends are both inside.

Pasting works as follows:
- **Placement:** the paste follows the cursor as a ghost and is committed with a click.
- **Cell values:** masked cells receive the copied values, so lasso shapes paste exactly.
- **Ids:** objects and links get fresh ids, and links are remapped to them.
- **Player start:** player starts are never duplicated.
- **Rooms:** pasted room ids are created on the target level if missing, which supports copying between levels.

Cut is copy followed by delete. Delete fills the selection with rock (solid, null room, zero heights) and removes the
objects inside it.

## 4.7 Undo

Each `Patch` stores:
- **Cell edits:** sparse before/after values per layer.
- **Objects, links and rooms:** whole-array snapshots before and after.

A complete brush stroke undoes as one step. The history holds 200 entries, and deleting a level discards that level's
entries. Undo and redo switch the view to the affected level.
