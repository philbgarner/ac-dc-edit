[Documentation index](../../DOCUMENTATION.md)

## 8c Preview: the Graphics panel

**Graphics panel.** (Project tab. The camera offset, wall offset, Draw tops in play, Bump amount and AO are in its
**Fine tuning** section.) Fog near/far (in cells) set the palette light bands. **Camera pitch** (degrees down, 0 to 90,
default 12) tilts the first-person view so the ceiling doesn't feel too close. **Look up/down** (`lookControls`, default
on, absent = on) lets the player tilt the view in play; **Look up limit** and **Look down limit** (`lookUpLimit`,
`lookDownLimit`, degrees 0–90, defaults 45 and 60) bound it and `setCameraPitch` (section 11.5), widened to include
Camera pitch. **Camera right / up / back** (three fields, in tenths of a cell; saved as `cameraOffsetX/Y/Z` in cells)
move the first-person camera away from the default eye, in the camera's own frame (relative to facing, so it turns with
the party): right is positive, up is positive, back is positive, and 0,0,0 is the unchanged view. The default eye is
0.66 cell high and 0.5 cell behind the party's cell centre; the panel shows the real eye position under the fields.
Right and back are limited to -10..10 cells and the eye stays between 0.1 and 10 cells high (so up is -0.5..9.3). There
is no collision: a large offset can put the camera in a wall or outside the map. Nothing further from the camera than
twice Fog far is drawn, so a distant camera may need a larger Fog far. Pitch is a separate setting. Fog near/far,
pitch, the camera offset, the wall offset and the camera motion fields are all saved in the project (project-wide, no
per-level override) and carried into the game export and runtime. The host can override the offset with `createRuntime({
graphics: { cameraOffsetY: 0.3 } })`. A player start with a **Sprite** (section 5) shows the party as a billboard once
the offset pulls the view back (0.4 or more) or aside (0.8 or more). **Draw tops in play** (`drawTops`, default on,
absent = on) draws the cell tops (section 4.4) in the preview and the game. Tops are one-sided (facing up), so the plain
first-person view never sees them; they only show with a camera raised above the ceiling, where the party's own cell top
covers the view. Untick it for a raised camera that should look into the level. The host can override it with `graphics:
{ drawTops }` in `load` and with `setTopsVisible(on)` (section 11.5). **Bump amount** (`bumpAmount`, a percent field
0–200, default 100; saved as 0..2, absent = 1) scales how strongly the texture pack's height maps (section 9.5) light
the 3D views: 100% = as painted, 0 = off. It applies in the edit view (live), the preview and the game. Only `'shaded'`
lighting uses it, and the project always renders shaded. The host can override it with `graphics: { bumpAmount }` in
`load` and with `setBumpAmount(n)` (section 11.5). **AO** (ambient occlusion; "corner shading" in the files and the
runtime: `cornerShading`, a percent field 0–100, default 0; saved as 0..1, absent = 0) darkens the corners where walls
meet, on the walls, the floor and the ceiling. It fades out half a cell from the corner, so the middle of a wall, a
one-wide corridor and outward corners don't change. It applies in the preview and the game, not in the edit view. The
host can override it with `graphics: { cornerShading }` in `load` and with `setCornerShading(n)` (section 11.5).
**Mipmaps** (`mipmaps`, default off, absent = off) draws distant walls, floors, ceilings, steps, doors and decals from
half- and quarter-size copies of their textures, blended, so they shimmer less as the party moves and look softer. Near
surfaces, billboards and fluids don't change. It applies in the preview and the game, not in the edit view. The host can
override it with `graphics: { mipmaps }` in `load` and with `setMipmaps(on)` (section 11.5). **Underwater view**
(`underwater`, 0–100%, stored 0..1, default 100%, 0 = off) and **Underwater sway** (`underwaterSway`, default on) set
how the view looks while the camera is below a flowing fluid's surface: tinted in the fluid's shade colour, murky about
3 cells away, swaying slowly, with a water line where the surface cuts the picture. With the default camera that takes
28 levels of fluid (four floor steps). The host can override them with `graphics: { underwater, underwaterSway }` in
`load` and with `setUnderwater(amount, { sway })` (section 11.5).
