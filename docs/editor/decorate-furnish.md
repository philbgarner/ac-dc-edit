[Documentation index](../../DOCUMENTATION.md)

## 4.6c Decorate and Furnish

**Decorate…** The **Decorate…** button (Rooms tab, **Fill rooms with barrow**) asks barrow (`POST /v1/level/decorate`)
for monsters, loot, items and traps for the active level's rooms (no furniture: that is **Furnish…**, below; the
request's `decorations` list is always empty, and a decoration in a reply is dropped), with the same barrow settings,
health check, failure messages and Cancel as **From prompt…**. It is disabled while a proposal is open, so two proposals
never overlap. Editor-only, like **From prompt…**.
- **Fields.** **Prompt**, **Theme**, **Avoid** (a comma list that filters the catalogue sent and is checked again on the
  reply), **Density**, **Difficulty**, **Max placements** (1–200: the most objects and traps the plan may add; until you
  type a number it is one per 12, 5 or 3 open cells of the ticked rooms for sparse, moderate or rich, at least 12),
  **Allow traps** (on: the nine trap recipes are offered) and **Seed**, plus a **Rooms** checklist of the level's
  rooms with open cells. Up to 12 rooms go in one call (the first 12 by id are ticked); decorate a bigger level in
  several passes.
- **Big requests.** Above 24 placements barrow answers with kinds and counts of up to 60 (loot, consumables and junk;
  other items and `near:` hints stay at 3), raises the counts when the model stops short, and keeps monsters to a sixth.
  Items named for a piece of loot go in its first 3 copies. Of a key or a treasure, a plan adds only one.
- **What is sent.** Each ticked room's name, type, description, open-cell count, connections to the other ticked rooms
  (from the room graph, else from touching cells), whether its text may change, and its valid placement hints (`center`,
  `corner`, `wall`, `doorway`, `floor`, and `near:<object id>` for up to 4 existing objects in or within 2 cells of it).
  The existing objects in those rooms go along as fixed context (named monsters, NPCs and loot first, at most 40). A
  large request is trimmed (shorter notes, then no traps, then 20 objects, then shorter room descriptions); the modal
  lists what was trimmed. The model never sees cells: it names a room and a hint, and code picks a free cell.
- **Open areas.** A room made of several spaces, such as a crypt's alcoves or a cavern's caves, is filled area by area,
  the emptiest first, with monsters kept apart and the passages left clear. The areas are the peaks of each cell's
  distance to the nearest wall (`src/llm/areas.ts`), so painted rooms of any shape work.
- **Where things go.** Additions with a `wall`, `corner`, `center` or `floor` hint are placed by the furnishing placer
  (`src/llm/placer.ts`): spread along walls and corners rather than piled into one, different for each seed, with
  blocking pieces kept off the room's entrances and never cutting off part of the room. `near:` hints go to the free
  cell nearest the named object. If the placer finds no spot, the nearest free cell that keeps the way clear is used; a
  blocking piece with no such cell is left out with a warning.
- **Existing objects are never changed.** The plan can only add: nothing is moved, renamed or replaced, additions only
  go in cells free of any object, and an addition whose name matches an existing object's name is dropped. New text goes
  only to rooms still named "Room n" without a description, and a room type only replaces `none`.
- **Proposal.** The checked plan shows in the **Proposal** panel (room names and descriptions first, then the additions
  by room) and as ghosts on the map; **Apply** adds the checked rows and room texts as one undo step, rechecked against
  the level as it is then. Everything the reply gets wrong (unknown rooms, kinds, ids or hints, avoided ids, too many
  placements) is dropped and listed under the panel's warnings.
- **Sample reply.** When barrow has no decorate endpoint (its `/health` doesn't list the route, or the call answers
  404), **Use the sample reply** runs a shipped sample plan, remapped onto the ticked rooms, through the same checks;
  its warnings start with "sample reply, not the model". The contract barrow implements is shown by
  `src/llm/fixtures/decorate-request.sample.json` and `src/llm/fixtures/decorate-response.sample.json`.

**Furnish…** The **Furnish…** button (Rooms tab, **Fill rooms with barrow**) opens a panel under it that furnishes the
active level's rooms by theme, one room per call to barrow (`POST /v1/level/furnish`). What it proposes shows as ghosts
on the map until you apply it. It is disabled while another proposal is open, and **Decorate…** is disabled while it is
open. Editor-only: sessions, versions and suggestions are never saved; what you apply are ordinary `decoration` objects
with a `name`.
- **Theme and suggestions.** Type a theme or click a suggestion to fill the box (nothing is sent; **↶** brings back what
  you typed). Three suggestions come from a built-in list at once; **↻** replaces one and **New ideas** replaces the
  row, asking barrow (`POST /v1/level/suggest`) to phrase new ones and falling back to the built-in list when it
  can't. **Avoid** is a comma list, **Density** sets how full the rooms get. A new theme only affects new ideas.
- **Rooms.** Every room with open cells except corridors: ○ no ideas, … waiting, ● has ideas, ✓ applied. Clicking one
  makes it active and selects its cells. **Furnish all empty rooms** asks for one idea per room without any; **Stop**
  cancels what is still waiting. Requests run one at a time and a busy barrow is retried.
- **Ideas.** **Get ideas** asks for three, one after another; the first shows as soon as it arrives, the numbered
  buttons switch between them, and **More ideas** adds three. Names from earlier ideas are not repeated.
- **Adjusting.** Per object: a checkbox hides it, the lock keeps it through changes, swaps and new ideas, the name and
  count can be edited, **⟳** swaps it for something else with the same job, **✕** removes it. **+ Add role** asks for
  one more object. **Change** replaces the unlocked objects following your words; changes stack ("poorer", then "damaged
  by fire"), and an object barrow offers no replacement for stays. **Rearrange** only moves the unlocked things (no
  model). An object keeps its place while you lock, hide, edit or remove others. A hidden object is left alone
  by **Change**. A deleted room leaves the panel, and an undo brings it back with its ideas. **◀ ▶** step through the
  room's last 20 versions.
- **Apply room** and **Apply all** place what is shown, each as one undo step. An applied room keeps its versions but
  draws no ghosts; picking a version or **Show again** proposes it again around what is on the map. Undo takes the
  furniture off the map again and leaves the room marked applied. Ghosts follow edits to the map; a deleted room leaves
  the session, and deleting the level or loading a project closes it. **Close** asks first when something wasn't
  applied.
- **Concepts and roles.** `src/llm/concepts.ts` says what each room type needs as roles (`rest`, `heat`, `light`,
  `storage`, `surface`, `seating`, `wall`, `floor`, `work`, `detail`, `signature`): what to ask for, which shapes may
  fill it and where it stands (seats around the table or hearth, storage beside the bed, rugs under the table). Code
  picks the roles by density (required ones first; at most 3 in a room under 12 cells) and the cells (`placer.ts`); the
  model only names an object for each role. A room without a type uses its name ("Throne room") with a general set. The
  number of pieces that take floor space is limited by room size and density; the panel says what was left out and why.
  Rugs and hangings can be walked over.
- **Sprites.** The first match wins: a project decoration with the same name and a sprite, then an atlas sprite of that
  name (word order, plurals and digits don't matter: "pile of furs" is "fur pile"); the same two for the last two words
  of the name, then the last word; the sprite of a project object of the type the name ends in ("oak table"); else an
  ASCII glyph for the shape.
- **Colours and effects.** barrow also names each object's real `colour` (`#rrggbb`) and its `effects` (`glow`, `wobble`
  or none). Only pieces drawn as ASCII glyphs are tinted; sprite art keeps its own colours but can glow and wobble. Rugs
  and hangings are decals, so they get the tint and no effects. The colour is matched to the level's palette keeping its
  hue (`nearestHue` in `src/palette.ts`: greys match greys by lightness, other colours match by hue first), unlike the
  nearest colour by RGB distance that palette remaps use, which turns dark browns grey. Very dark palette colours
  (black) are never a tint, and a white match means untinted. Furniture never gets an outline: that marks what the party
  can interact with (see **Outlines** below). A glow takes the piece's matched colour. At most 2 pieces per room glow or
  wobble, counting decorations already there that do; locked pieces go first. A piece that takes its look from one of
  your project's objects keeps that object's tint and effects instead (not its outline), outside that limit. Each row
  shows a colour swatch with marks (✦ glow, ≈ wobble); click it to strip the piece's whole look (**plain**), and again
  to restore it. A locked piece stays stripped, a swap brings a new look, and after Apply the Inspector edits the `tint`
  and `effects` as usual. Map ghosts stay accent-coloured.
- **Outlines.** What **From prompt…** and **Decorate…** add for the party to deal with (monsters, chests, floor items)
  gets a 1 px outline in the level palette's nearest colour to black. One that copies a styled project object keeps that
  object's own outline. Traps, levers, doors and furniture get none. Generated items carry the outline in the item
  catalogue, so they keep it when dropped or spilled; for an older catalogue item only the placed copy has it.
- **After From prompt….** When the new level's proposal is applied or discarded (at once when it has no rows), Furnish
  opens on that level with the brief's theme (else the typed theme, else the prompt), Avoid and Density filled in. It
  asks for nothing by itself. **From prompt…** has the same clickable suggestions under its prompt.
- **Without the endpoint.** A barrow whose `/health` lists no furnish route gets a note and **Use the sample**, which
  runs `src/llm/fixtures/furnish-response.sample.json` through the same checks.
