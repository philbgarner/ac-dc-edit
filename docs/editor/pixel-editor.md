[Documentation index](../../DOCUMENTATION.md)

## 9 Texture pack and pixel editor

The pack's wall, floor and ceiling roles are the fallback for every level that has no default of its own
(`Level.defaultTextures`, section 4.6); brush stacks layer over the level default, which layers over nothing else.
Skirts take the same textures as the cell they are attached to.

The editor keeps any number of packs and uses one at a time: the one open in the texture pack editor, which is also the
one **Export for game** puts in the zip. Packs are stored in the browser. The project notes which pack it is made with
(`Project.texturePack`, section 3): the one last opened or added in the editor, or, if it has none, the one open when it
is saved, exported or its pack is edited. **Save** puts a copy of that pack in the project's zip, and **Open…** brings
it back (section 10.3).

- **On load** the autosaved project's pack opens with it.
- **Open** asks when the project's pack is saved here but another is open: OK opens it, Cancel makes the open one the
  project's. If the pack isn't saved in this browser, the status line says so. It is found by id, else by name when
  only one pack has that name.
- **Export for game** asks first when the open pack isn't the project's.

**Textures…** opens the texture pack editor. Its tile, canvas, palette and attribute functionality is ported from
ac-dc-edit's atlas editor.

## 9.2 Editing

- **Tools:**
  - **Pencil** (B): left button paints the primary colour, right button the secondary.
  - **Eraser** (E).
  - **Rectangle fill** (R).
  - **Flood fill** (F).
  - **Colour swap** (X): swaps primary and secondary (in the Height view, the height pair).
  - **Colour / Height** (H): toggles the Colour and Height views (section 9.5).
- **Tiles:** create (1–512 px per side), rename, resize (anchored top-left), duplicate, delete, flip horizontally or
  vertically, clear. Resize, duplicate and flip keep the tile's height layer (section 9.5) in step; Clear, Snap to
  palette and colour paste only touch the colours.
- **Snap to palette:** replaces each pixel with the nearest swatch colour (the level palette) by squared RGB distance.
  Alpha is thresholded at 128.
- **Undo/redo:** per tile, 50 steps, Ctrl+Z / Ctrl+Y. A step covers the colours and the height layer.
- **Selecting several tiles:** Ctrl+click adds or removes one, Shift+click selects from the tile being edited to the
  clicked one. Painting and the other tools still change only the tile being edited.
- **Copy to…** (below the tile list) copies the selected tiles, with their heights, bump and attributes, into another
  pack or a new one, and leaves this pack open. A name the other pack has gets a number, so nothing is overwritten. That
  pack's roles don't change.
- **Delete … tiles** deletes the selected tiles, as one step for **Undo delete**.
- **Undo delete** (below the tile list) puts back what the last delete took, in place, with roles, attributes, height
  and undo steps. Ctrl+Z does too when the delete came after the selected tile's last step. It can't be redone.
  It lasts until the dialog closes or another pack opens.
- **Palette:** the active level's colour palette (section 4.6), taken when the pack loads and each time the editor
  opens; the pack's stored palette is ignored. **Level palette** resets the swatches to the active level's palette. The
  default primary and secondary colours are the palette's last and first colours.
- **Attributes:** typed key/value pairs per tile (`string`, `number`, `boolean`), written to the atlas JSON. One name is
  read by the engine: `facing` (`string`, `"left"` or `"right"`) says which way a billboard sprite's art looks, for idle
  sway's sprite flip (section 8 / 9.1) — leave it unset for art that already faces right.

## 9.3 System clipboard

- **Paste into the tile.** Ctrl+V draws a clipboard image into the selected tile at (0, 0), clipped to the tile's size.
  In the Height view it is drawn into the height layer, turned grey (section 9.5).
- **Paste as a new tile.** Shift+Ctrl+V creates a tile sized to the image, at most 512 px per side.
- **Buttons.** The Paste buttons use `navigator.clipboard.read()`, which may require permission.
- **Copy.** Ctrl+C or **Copy** writes the tile to the clipboard as `image/png`.

## 9.4 Import and export

- **Pack** (top left) lists the saved packs with their tile counts. Picking one saves the open pack, then opens and
  applies the other. **Name** renames the open pack.
- **New pack** starts an empty pack and **Duplicate pack** copies the open one. Both open the new pack.
- **Import pack…** takes a zip from **Export pack** or **Export all packs** (or a game's `.game.zip`), or the same loose
  files as **Import atlas…**, and adds each pack as a new one with its tile names and roles unchanged. It is named after
  its JSON in the zip, or the loose PNG, with a number when that name is taken. A single pack opens. With several, the
  open pack stays open, unless it is empty (the first one opens) or the project's own pack was missing and is among them
  (it opens).
- **Delete pack** asks first, then deletes the open pack and all its tiles, and opens the next one (an empty pack if it
  was the last). It can't be undone. Levels that named its tiles lose those textures.
- **Import images…** creates one tile per image file.
- **Import atlas…** accepts a PNG and its TexturePacker-style JSON, selected together (or one pack's zip), plus
  optionally the pack's `<pack>.height.png` (any PNG whose name ends in `.height.png`). Each frame becomes a tile, and
  `frames[*].attributes`, `frames[*].bump` and `meta.RoguelikeRoles` are restored. With a height PNG, each frame's rect
  is cut from it into the tile's height layer; a tile whose height rect is entirely transparent gets none. Names are
  kept, so a frame named `tiles/light0/brick_wall_stone` replaces that built-in tile; an image extension is dropped, and
  a name the pack already has gets a number. The roles are only taken when the pack was empty.
- **Export pack** downloads `<pack>.pack.zip` (`src/export/packZip.ts`), which holds `<pack>.png` and `<pack>.json`. The
  JSON is a TexturePacker hash. Each frame carries an extra `attributes` object, and `meta.RoguelikeRoles` records the
  surface roles. Tiles are shelf-packed with 2 px padding. When any tile has a height layer the zip also holds
  `<pack>.height.png` (the heights in the same frame layout; tiles without one are transparent), each such tile's frame
  carries `bump`, and `meta.RoguelikeHeight` names the height file.
- **Export all packs** downloads every pack that has tiles in one `texture-packs-<date>.zip`, as a backup: packs are
  only stored in the browser. Packs with the same name get a number. It says which packs it left out.

Changes autosave to IndexedDB. **Apply**, or closing the modal with unapplied changes, rebuilds the atlas and every live
view.

## 9.5 Height maps (bump lighting)

Each pack tile can have an optional greyscale **height** layer, the same size as the tile: white = high, black or
transparent (alpha < 128) = low. The editor turns heights into normals (a Sobel filter that wraps at the tile's edges, 2
texels of rise from black to white at bump 1) and atomic-core lights every atlas surface with them from a torch half a
tile above the camera: walls, floors, ceilings, skirts, cell tops, doors and wall/floor/ceiling decals. Billboards,
fluid surfaces and parallax are never bumped. Tiles without a height stay flat and look exactly as before; a pack with
no heights renders with the unchanged shader.

- **Views.** Three buttons above the canvas: **Colour** (paint the colours), **Height** (paint the height with the same
  tools; the swatches become eight greys from black to white, with their own primary/secondary pair, default
  white/black) and **Lit** (read only: the colour tile shaded by its normals as a head-on wall lit from above; "No
  height: flat" without one). H toggles Colour and Height.
- **First stroke.** A tile has no height until the first stroke, fill, paste or import in the Height view; undo removes
  it again.
- **Import height…** (Height view) makes the tile's height from an image: drawn at (0, 0) clipped to the tile, each
  pixel turned grey (0.299 R + 0.587 G + 0.114 B) with alpha 255 where the image's alpha is at least 128,
  else 0. **Clear height** removes the height (with undo).
- **Bump** (right column, 0–4 in steps of 0.25, default 1; disabled until the tile has a height): how strongly this
  tile's height tilts its normals. It is baked into the normals, and multiplied by the project's **Bump amount**
  (Graphics panel, section 8).
- **Built-in tiles.** Heights exist only on pack tiles. To bump a built-in sheet tile (for example
  `tiles/light0/brick_wall_stone`), import it into the pack: a pack tile of the same name overrides the built-in, and
  its normals land on the same place.
- **Persistence.** The height layer (`heightMapBlob`) and `bump` are saved with each tile in IndexedDB; older packs load
  with no heights.
- **Overlays and decals.** A painted overlay stack blends its normals by each overlay's alpha, like its colour. A decal
  is its own face, so its pixels show its own bump (flat without a height), hiding the surface's bump under its opaque
  pixels. A door pane's normals flip from behind.
