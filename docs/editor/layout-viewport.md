[Documentation index](../../DOCUMENTATION.md)

## 4 Editor

## 4.1 Layout

The window is divided into these areas:
- **Top bar:** **File ▾** (New, which opens the New project dialog (4.6), Open…, Save, Export for game), **Edit ▾**
  (Cut, Copy, Paste and the editor's font), the project title, Undo and Redo, the six tabs, Textures… and Preview.
- **Tool strip:** the editing tools (see 4.3).
- **Left column:** the active tab.
- **Centre:** a strip with what the map shows (**Show ▾**, **Targets**, **Tilt**, **Tops**, **Palette check**, and the
  level's name and size), above the atomic-core viewport.
- **Right column:** the Inspector.
- **Bottom bar:** the level tabs, **+ Level**, **Dungeon…** (4.8) and a status line, which shows the hovered cell's
  coordinates, solidity, room and heights.

| Tab | Holds |
| --- | --- |
| **Map** | Brush and Brush palette (4.4) |
| **Rooms** | Rooms, **Fill rooms with barrow** (Furnish… and Decorate…), the open Furnish session, the Proposal (4.6) |
| **Objects** | **Place**: a find box, the last four types used (Recent), then every type in groups: Basics, Triggers, Logic gates, Traps, and Magic, sound and other |
| **Level** | The active level's settings (titled with its name), Colour palette, Level file (export, import, delete) (4.6) |
| **Project** | Gameplay, Graphics, Fluids, Items, Coins |
| **Audio** | Sound effects, Sound files, Music (4.9) |

**What switches tabs.** Click a tab, or use Left and Right on a focused one. Picking Brush, Rectangle, Fill or
Eyedropper shows Map, and Place shows Objects, by button or key; the other tools leave the tab alone. A new Proposal or
Furnish session shows Rooms once, and you can leave it open and work in another tab. Hidden tabs keep what was typed in
them, and running barrow requests go on.

**Find box.** It matches words in a type's name or description. Enter picks the first match; Escape clears the box.

The active tab, the open and closed sections and the Recent list are remembered in this browser (localStorage
`sb-editor-layout`), never in the project or in undo.

## 4.2 Viewport

The viewport is an atomic-core `DungeonRenderer` in `topDown` camera mode. Fog is disabled in the editor. Additional
geometry is drawn into the renderer's scene:

- **Rock caps and tops.** Every solid cell shows its top texture (the `topTile` layer, section 4.4; the cap seen from
  above, drawn by atomic-core's top surface at the cell's cap height). A solid cell whose top resolves to None (cell →
  level default → pack role, `topStackAt` in `src/model/cellTops.ts`) keeps a dark instanced "rock" quad instead, so the
  view reads as a block map. The rock quad is an editing marker, not level content, but it sits in `renderer.scene`
  (palette-checked). It sits at the same height a textured cap would (`capY`): the height the rock was given
  (section 4.4, Rock height), else the highest ceiling among the cell's N/S/W/E open neighbours, or the base ceiling for
  a cell with none. Where a top stands higher than the one beside it, the sides between them show the wall texture
  (atomic-core's cap sides), under rock quads as well.
- **Tops (U).** The **Tops** button in the strip above the map, or the **U** key, also draws the open cells' tops (on
  the outside of their ceilings, at each cell's own ceiling height). It is off by default, Tilt follows the same toggle,
  and like Palette check it is kept across level switches and never saved. Open tops cover the floors and objects of the
  straight-down view, so leave it off while editing rooms.
- **Cell overlays.** These are translucent instanced quads drawn without a depth test, used for the room tint, the
  selection, the brush or paste ghost, and area footprints. They go in `renderer.overlayScene`.
- **Object markers.** In the straight-down view, objects are drawn as flat floor decals using their atlas sprite.
  atomic-core billboards rotate only about Y and are edge-on from above. In Tilt mode, the decals are removed and
  objects use the renderer's billboards instead. The flat markers are editing markers and go in `renderer.overlayScene`;
  Tilt's billboards are level content and are checked.
- **Water and sea.** Starting water (section 4.4) and the level's sea (section 6.4, `sea`) are drawn in both the
  straight-down view and Tilt, with the same animated bands as in the preview: the highest sea that starts on, at its
  full height, or where its tide stands on the first turn. One that starts off isn't drawn. Shut doors and blocking
  illusory walls stay dry. It is opaque and hides the floors under it; hide **Effects** in **Show ▾** to see them.
  Hiding **Effects** doesn't hide starting water. Fluid from Water sources shows in the preview only. The surface is
  worked out in `src/engine/editorSea.ts`.
- **SVG layer.** This is positioned with `renderer.worldToScreen`. It draws link arrows (dashed unless the action is
  `activate`), tripwire spans, selection rings, facing ticks (pointing the way the object faces, into the room for a
  wall object), dashed rings on hidden traps, and labels. In the flat (straight-down) view, an object with at least one
  enabled sprite effect gets a small yellow **fx** badge at its top-left (the ×N stack badge sits top-right).
- **Sprite effects.** Tilt's billboards draw their effect stacks live (section 5, "Sprite effects"), animated effects
  included; a dissolve set to play shows at its **Amount** in the editor (it plays in preview and the game). The flat
  view only shows the fx badge.
- **Palette check.** A **Palette check** checkbox in the strip above the map (`PaletteCheckControl`) turns on
  atomic-core's palette check pass: every final screen pixel of the level scene (after lighting, sprites and particles)
  that isn't one of the active level's palette colours (`level.palette`, section 4.6; VGA 16 for a level without one) is
  drawn magenta (`#ff00ff`); it updates as you edit the palette. While it's on, a slider beside it sets the tolerance, 0
  to 16 (the most any one colour channel, 0–255, may differ from a palette colour; 0 is an exact match). Editor overlays
  (the cell overlays and flat object markers above, in `renderer.overlayScene`, and the SVG layer) are drawn after the
  pass and never checked; rock caps, walls, floors, decals, tripwires and Tilt's billboards are. It is off by default
  (tolerance 0), is kept across level switches, and is never saved. Edges at non-integer zoom can show magenta where
  pixels blend; raise the tolerance or untick it. Art isn't recoloured to the level palette: the placeholder art is
  drawn in its own fixed colours (`PAL`), so placeholder sprites show magenta on most level palettes; that is
  expected.

Picking does not use atomic-core's mesh raycast. An all-solid level has no geometry to hit, so the editor intersects the
camera ray with the plane at the cell's cap height (`capY`, a few passes settle which cell's cap the ray meets under
Tilt) and accepts the hit if that cell is solid. Otherwise it intersects the floor plane and refines the result for
raised floors. The hover status line also shows a cell's own top (" · top none", " · top a+b"; nothing when it inherits)
and its top turn.

Geometry rebuilds are coalesced to one per animation frame. During a brush stroke they are throttled to about 8 per
second, with a final rebuild when the stroke ends.

**Camera controls:**
- **Pan:** middle-drag, right-drag, Space+left-drag, or the arrow keys.
- **Zoom:** the mouse wheel zooms toward the cursor.
- **Tilt (T):** toggles a `thirdPerson` oblique camera.
- **Per-level cameras:** camera positions are remembered for each level.
