[Documentation index](../DOCUMENTATION.md)

## 12 Persistence

IndexedDB database `Roguelike-dc-edit`, object store `projects`:

| Key | Content | Written |
| --- | --- | --- |
| `autosave` | Serialised project JSON string, without the skies and sounds | 800 ms after the last change |
| `autosaveSkies` | The project's skies with their images (an empty list = none) | With `autosave`, only when the skies changed |
| `autosaveSounds` | The project's sounds, the same way | With `autosave`, only when the sounds changed |
| `texturePack:<id>` | One per texture pack: pack name, palette (ignored on load: the swatches are the active level's palette), roles, and tiles as PNG blobs with attributes (plus an optional height PNG blob and `bump` per tile, section 9.5) | 400 ms after the last change, on Apply, and before another pack opens |
| `activeTexturePack` | The id of the pack in use | With each pack save, and when another pack opens |
| `texturePack` | The single pack of older versions. Copied into the list once, when there is no `activeTexturePack`, and otherwise left alone; deleted along with its copy | Never |

The autosave is restored on load. Persistence is per browser profile. Use project files, which hold their texture
pack (section 10.3), to move work between machines or collaborators.

## 13a Development

```bash
npm run dev      # Vite dev server
npm run build    # tsc -b && vite build && npm run build:runtime
npm run build:runtime  # runtime only → dist-runtime/, then refreshes examples/ (scripts/build-examples.mjs)
npm test         # vitest run
npm run fxcheck  # death-effect, floating-number, voxel-water and bump-lighting shader smoke test in a running headless Chromium (below)
```

**Shader smoke test (`scripts/fxcheck/`).** vitest can't compile GLSL, so every new billboard effect shader is checked
in a real (headless) browser:
1. `npm run build:runtime` (refreshes `examples/Roguelike-runtime.iife.js`).
2. Start a headless Chromium with remote debugging, e.g. Playwright's headless shell:
   `chrome-headless-shell --no-sandbox --use-gl=angle --use-angle=swiftshader --enable-unsafe-swiftshader --allow-file-access-from-files --remote-debugging-port=9333 about:blank`.
3. `npm run fxcheck`: `fixture.mjs` writes `scripts/fxcheck/dungeon.js` (gitignored) from `examples/dungeon.json` plus
   seven static, peaceful monsters on the start level, one per death effect, and a destructible barrel with a 3000 ms
   shatter and an `ascii/219` destroyed sprite in the next free column west of the number monsters (blank sprite: the
   `SB_MONSTER` placeholder; `FXCHECK_SPRITE=<name>` uses an atlas sprite, checked against `src/assets/tileAtlas.json`).
   `cdp.mjs` then opens `check.html` over the DevTools protocol (Node's own WebSocket; real time, since
   `--virtual-time-budget` never lets the game finish loading): the page hooks `compileShader` / `linkProgram`, loads
   the runtime, and for each monster teleports the party two cells north of it facing south, kills it with
   `patchMonster(id, { hp: 0 })`, waits half its duration and pauses (freezing the animation) while `cdp.mjs` saves
   `scripts/fxcheck/shot_<i>_<type>.png` (gitignored). After the death effects the page checks the floating numbers:
   `showFloatingText` twice on a living monster (snapped mid-fade as `shot_7_numbers.png`), then on a monster killed
   with a 400 ms dissolve, snapped after its removal (`shot_8_dying.png`: its number must still be on screen). The
   fixture puts those two monsters in free columns west of the death row. Then the barrel: `applyDamage` destroys it and
   the page snaps it mid-shatter (`shot_16_furniture.png`: the intact barrel shattering, no debris yet); it fails unless
   `furnituredestroyed` fires and `furnitureremoved` fires only after the effect, with `effect: "shatter"` and
   `interrupted: false`. Last, the page destroys that game and loads a second one from the same export with the camera
   back and up (`cameraOffsetY` 1.5, `cameraOffsetZ` 1) and the player start given the `ascii/064` sprite and a 1200 ms
   dissolve, takes the party to 0 HP with `setHp(0)` and snaps the party sprite mid-effect (`shot_9_party.png`); it
   fails unless `partyremoved` fires with `effect: "dissolve"` and `interrupted: false`. Then a third game pours water
   into a walled basin with a sunken middle (`addFluid`, half a floor step per cell on each of two turns; water with a
   pale-blue solid-block band from level 1 and cyan DF-style wave glyphs cycling every 250 ms from level 7, over a
   dark-blue shade, and white `ascii/176`–`178` foam cycling every 250 ms): after the first turn, while the water pours
   into the pit, it snaps three times unpaused (`shot_17_foamA` … `19_foamC`; `cdp.mjs` fails unless the pit shows the
   foam, neutral grey pixels that the settled water shot lacks, and its frames change between some pair) and twice
   paused 300 ms apart (`shot_20_foamPauseA`, `shot_21_foamPauseB`; they must match). Then it pauses mid-ease and snaps
   twice 300 ms apart (`shot_11_pauseA.png`, `shot_12_pauseB.png`; `cdp.mjs` fails unless the game area matches, i.e.
   the easing and flow froze), snaps the settled water (`shot_10_water.png`; a rim pixel and a deep pixel must differ:
   two level bands), then snaps three times unpaused (`shot_13_flowA` … `15_flowC`; the deep water must change between
   some pair: the flow frames swap). Look at `shot_10_water.png`: flat tops, the texture switch on cell edges, plain
   cliff sides. Last, a fourth game checks bump lighting (section 9.5): `fixture.mjs` also writes `FXCHECK_BUMP_GAME`,
   the start level with the same walled box (no water) whose walls all use the Wall role, renamed `fx_bump_wall`; the
   page builds a texture pack of that one 16x16 brick tile with a height (white bricks, black mortar) as data/blob URLs
   and passes it as `texturePack: { image, json, height }`. The party faces the box's north wall at distance 1: it snaps
   `shot_22_bumpOn`, calls `setBumpAmount(0)` and snaps `shot_23_bumpOff`; `cdp.mjs` fails unless the two differ inside
   the `BUMPPX` box and a `NORMAL_MAP` atlas shader (with `uBumpAmount`) compiled. Before it, a pour game checks Water
   source streams: `fixture.mjs` also writes `FXCHECK_POUR_GAME`, the start level with the same walled box, flat (floor
   and ceiling 0), holding a hidden Water source set to Display as ceiling (one level a turn, the water game's foam
   look) at the box's third row, and the camera level (pitch 0). The party stands two cells south of it facing north:
   the page snaps `shot_24_pourNone`, takes a turn, then snaps `shot_25_pourA` and `shot_26_pourB` unpaused; `cdp.mjs`
   fails unless `pourNone` and `pourA` differ in over 300 pixels inside the `POURPX` box (the stream's upper part, above
   the water on the floor: "no stream from the ceiling source") and `pourA` and `pourB` in over 20 there ("the stream
   doesn't animate"), or when a snap is missing. Look at `shot_25_pourA.png`: a foam stream from the ceiling to the
   water. The bump game also checks corner shading: from two cells off the box's north-west corner it snaps
   `shot_27_cornerOff`, calls `setCornerShading(1)` and snaps `shot_28_cornerOn`; `cdp.mjs` fails unless the wall
   darkens at the corner and its middle stays the same, pixel for pixel. The run fails on any shader compile or link
   failure, no effect shader compiled, the `numberFade` shader never compiled, `showFloatingText` returning false for a
   live monster or true for an unknown target, or fewer than seven `monsterremoved` events, or the voxel water shader
   (`uVoxelShade`) never compiled. The sky check loads a level whose north-west corner is open to the sky up to the
   map's edge, with six images the page makes, each one colour with a darker right half. It looks north, east, south,
   west, up and down (`shot_29_sky_north` … `shot_34_sky_down`), and `cdp.mjs` fails unless each direction shows its own
   image, unmirrored and the right way up. The light check loads a dark level of two rooms with a closed door between
   them, a torch and a monster in the west one. It snaps each room with the torch lit and out (`shot_35_light_west_lit`
   … `shot_38_light_east_out`), then the east room with the door open (`shot_39_light_east_open`). `cdp.mjs` fails
   unless putting the torch out darkens its room, the monster included, and lightens nothing, the east room stays the
   same pixel for pixel, and the open door lets light in. Look at the screenshots: each must show its effect mid-play.
   The palette check is off (`#…check` turns it on; it paints off-palette pixels magenta). SwiftShader is slow: allow a
   minute or two.

## 13c Engine dependency

atomic-core is installed from GitHub (`github:philbgarner/atomic-core#v1.0.34`, which has the underwater pass
(`renderer.setUnderwater`, `underwaterState`, `VoxelFluidSurfaceHandle.setLensCut`), mipmaps on solid surfaces,
`VoxelFluidSurfaceHandle.setPours` (Water source streams), and has the billboard effects API (`registerBillboardEffect`,
`ObjectPlacement.effects` / `tint` / `tintStrength`, the `effectClock` renderer option) used for sprite effects and
tint, a 256-colour palette check, `renderer.getCameraPosition()` (the camera's tweened base position and yaw) used to
place the party sprite, the `firstPersonOffset` renderer option and `setFirstPersonOffset()` used for the camera offset,
the door panes lit from the side they are seen from, the per-cell `floorRotation` / `wallRotation` / `ceilRotation`
surface paint used for cell texture rotation, and the `cameraPitch`, `renderSize` and `canvas` renderer options and the
palette check pass: the `paletteCheck` option, `renderer.setPaletteCheck(palette | null, tolerance?)` and
`renderer.overlayScene` for unchecked editor overlays, used through `src/engine/paletteCheck.ts` and
`LiveLevel.setPaletteCheck`; the session runs atomic-core turn-based and keeps its own realtime idle clock in
`src/runtime/clock.ts`). `vite.config.js` aliases it to the ESM build, because the package's `browser` export condition
resolves to an IIFE bundle.

undersong, which plays the music, is pinned the same way (`github:philbgarner/undersong#v0.5.0`). It is released by a
tag on its repository; npm builds its `dist` on install. To move to another release, change the tag in `package.json`,
and in `package-lock.json` the tag, the version and the commit in `resolved`, by hand, and run `npm ci`. Don't keep the
lock file that `npm install` writes: it drops `@emnapi` entries that newer versions of npm need, and `npm ci` then fails
in the GitHub Pages build.
