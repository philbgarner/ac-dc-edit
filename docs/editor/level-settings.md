[Documentation index](../../DOCUMENTATION.md)

## 4.6d Level palette, depth and textures

**Colour palette.** Each level has its own colour palette (`Level.palette`, 1 to 255 colours, VGA 16 for a new level),
shown in the **Colour palette** panel of the Level tab. It is the set of colours the level's colour fields pick from
(background, room colours, the tripwire line colour) and what the palette check tests (section 4.2). Art isn't
recoloured.
- **Swatches:** click one to select it; a colour input and **Remove** appear under the grid. A colour change commits
  when the picker closes (one undo step). **Remove** is disabled on the last colour. **+** adds a colour (disabled at
  255; a duplicate is ignored). **Reset to VGA 16** puts the standard 16 colours back.
- **Image drop:** drop an image file on the panel to replace the palette with the image's colours: every distinct colour
  in reading order (row by row, the first time each is seen), skipping fully transparent pixels and stopping after 255
  colours, with no ranking or reduction (a photo gives its first 255 colours). The image is decoded without colour
  management, so the colours are its exact bytes; an image larger than 4096×4096 is read from its top-left 4096×4096
  part. A non-image, or an image with no opaque pixels, leaves the palette alone; the status line says what was read
  ("Read the first 255 colours" when the cap was hit).
- **Apply to every level** (at the bottom of the panel, asks first; disabled with one level or when every level already
  has this palette) gives every level this palette, as one undo step.
- **Colours follow palette edits.** Changing a swatch rewrites every exact use of the old colour on that level (the
  background, room colours and every registry param of type `"color"`, today the tripwire `lineColor`) to the new
  colour; changing it to a colour already in the palette merges the two. Removing colours, dropping an image, resetting
  to VGA 16 and Apply to every level snap each use of a colour that is gone to its nearest remaining colour (squared RGB
  distance; each level is mapped from its own old palette). Only colours that were in the old palette are touched:
  custom off-palette colours stay as they are. The palette and every recoloured field undo and redo together. The pass
  is `recolourLevel` in `src/model/paletteRemap.ts`; features that store colours elsewhere on an object add a visitor
  with `registerObjectColourVisitor`.

**Ambient light.** How bright the level is without lights in the first-person view, 0 to 100% (`Level.ambientLight`, 0
to 1). 100%, the default, is fully lit. Lower it so placed Lights and furniture with **Gives light** show (section 5,
`decoration`). Open sky cells are as dark as the rest; the sky itself isn't dimmed. **Reset** puts it back to 100%.

**Limit floor steps.** The largest floor height difference the party, monsters and NPCs can walk across, up or
down, in the floor steps the brush paints (`Level.maxStep`, 0 to 128; ticking it starts at 2). Off, the default, is
no limit; 0 is level ground only. A larger step stops the party's move, spends no turn and raises `blocked` (section
11.6a); monsters path round it (section 7.5a). Attacks, talking and interacting still work across the ledge, both ways.
Furniture can be pushed, or roll, down any drop, but not up more than the limit. Painted heights count, not a revealed
pit's sunken floor or the fluid on a cell. Teleports and shoves from rolling or falling blocks ignore the limit.

**Music.** The piece of music the level plays (`Level.music`): the project's default, Silence, or one of the pieces of
the Audio tab (section 4.9). Undoable.

**What plays.** Under the level's piece is a list of its arrangements and single tracks. Tick those the level is to
play, in any mix (`Level.musicPick`). With no tick the piece plays as it was made in the studio. Undoable.
- What belongs to a music area is still heard only while the party is there; the list names the area. A stem that
  nothing in the piece would start plays all the time once it is ticked.
- An arrangement plays its tracks itself, whether they are ticked or not. A track it plays isn't heard a second time by
  itself, and the list says "already in the arrangement".
- Battle music that isn't ticked isn't heard.
- The ticks belong to the piece: with another piece on the level they wait until the first one is back.
- From a level to one with other ticks, the same piece goes on in time.

**Sky.** The Level tab's **Sky** section picks the sky the level shows over cells painted with the brush's **Open sky**
(section 4.4), in the preview and the game. The project holds up to 16 skies, and levels can share one.
- **New** adds an empty sky and shows it on this level; **Rename** and **Delete** act on the one shown. Delete says how
  many levels use it. These aren't undoable; picking a sky, the wall height and the two buttons below are.
- **Images:** a sky is six square images (PNG, JPEG or WebP), one for each of North, East, South, West, Up and Down.
  Up's bottom edge meets North's top, and Down's top edge meets North's bottom. An image over 256 pixels is scaled down
  to 256. They are shown as they are, not matched to the palette, so the palette check marks them. A missing image shows
  the Background colour.
- **Choose several…** takes up to six files and reads the direction from each name: `north`, `east`, `south`, `west`,
  `up`, `down`; `front` (north), `right`, `back`, `left`, `top`, `bottom`; or a cube map's `px`, `nx`, `py`, `ny`, `pz`
  and `nz`. In a cube map `pz` is the front, so it goes to North. The status line lists files it couldn't place.
- **Sky wall height** (0 to 4 rows, `Level.skyWalls`) makes the walls around open sky cells taller. The extra rows use
  the wall texture beside them. At 0, a lowered ceiling beside open sky leaves a gap above its edge.
  Each row closes the gap for 6 steps of lowering.
- **Hide outer walls** (`Level.hideOuterWalls`, off by default, undoable) stops drawing the walls at the edge of the
  map: solid cells in the outermost row or column, with their tops, and the wall drawn where floor reaches the edge. The
  sky or the Background colour shows there instead. It applies in the preview, the game and Tilt; the straight-down view
  keeps them, to edit. They still block movement, sight and clicks, and things mounted on them still show. Rock further
  in is always drawn. The faces are taken out in `src/engine/outerWalls.ts`.
- **Rain** (`Level.rain`, off by default, undoable) falls over the open sky cells; roofed cells stay dry. **Rain
  amount** is the drops in the air per cell of floor and cell of height (1–100, default 12), **Rain speed** the fall in
  cells per second (1–100, default 5) and **Rain colour** a palette colour that follows palette edits. It shows in the
  preview, the game and Tilt, not in the straight-down view. Drops end at the floor or the water on it, thin out
  between Fog near and Fog far, dim with Ambient light (placed lights don't light them) and stop while paused. At most
  60000 are drawn; past that every cell gets fewer. It only changes the look: fire, fluids and monsters don't notice.
  The host can override it with `setRain` (section 11.5). Drawn by `src/engine/rain.ts`.
- **Open sky everywhere** opens every floor cell of the level; **Ceiling everywhere** gives its sky cells a normal
  ceiling again.
- The light fades distant walls to the Background colour but never the sky, so an outdoor level usually wants a
  Background colour that matches the horizon. Sky cells aren't brighter than others.

**Level depth.** The Level tab has a **Level depth** row for the current level (an integer 1–99) with a **Reset to
auto** button. Automatic depth is the level's 1-based position in the level list, so reordering or deleting levels
changes it; a set depth (`Level.depth`) doesn't move. Deeper levels roll better item qualities (section 7.4).

**Floating numbers.** The **Gameplay** panel has a **Floating numbers** tick box (on by default, also for files saved
before it existed) and three colour swatches, **Damage colour**, **Heal colour** and **Neutral colour** (defaults
`#ff5555`, `#55ff55`, `#aaaaaa`, the default VGA palette's light red, light green and light grey). The swatches are
palette pickers over the current level's palette with the "custom..." escape hatch, but the colours are project-wide, so
they do not follow palette edits (a hint says so). Unticking turns off only the automatic numbers; a host's
`showFloatingText` still draws. **Reset** puts the tick box and the colours back. See section 8 for what shows a number.

**Level default textures.** The Level tab has Floor, Wall, Ceiling and Top texture rows for the current level, each a
sprite picker (9.1) with a **Pack default** choice (the default). Top also has **None** (stored as `topTile: null`): the
level draws no tops, except on cells with a top stack of their own (a cell set to None draws none either way). The Top
default sits under a cell's own top stack like the others. A set texture replaces the pack's role for cells with no
texture of their own (tile index 0) in that level only. Painted cells keep their stacks, layered over the level default:
a stack with transparent pixels shows the level default beneath, and a four-layer stack drops the default (a surface
holds at most four layers). Changing a default is undoable and doesn't touch painted cells. A name missing from the
atlas is ignored (the pack default shows). Skirts follow the cell they belong to: a ceiling skirt (where the ceiling
steps) uses the ceiling texture of the higher-ceiling cell, a floor skirt the floor texture of the higher-floor cell,
and a wall skirt (above a short wall face) the open cell's own wall texture, which is normally the level default wall
because the wall brush only paints solid cells. Tile index 0 means the level default, else the pack's role. There is no
separate skirt setting.
