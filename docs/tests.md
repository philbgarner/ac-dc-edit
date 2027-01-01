[Documentation index](../DOCUMENTATION.md)

## 13b What the unit tests cover

Unit tests (`src/**/*.test.ts`, Node environment) cover:
- brush application, the history stack, serialisation, and clipboard round-trips including lasso masks and link
  remapping;
- selection confinement;
- dice parsing and rolling;
- simulator chains, re-arm, link actions, saves, cycle cut-off and host-sent broadcasts;
- game export → runtime level decoding, version checks and start location (`src/runtime/bundle.test.ts`);
- the runtime event emitter;
- the party model: the one HP pool, damage and lethal damage, healing, clamping, stat events, reset, snapshots and
  validation (`src/runtime/party.test.ts`), and in a session the pool, death and revive, the removed per-character API
  and the load options (`src/runtime/partyHp.session.test.ts`);
- melee: the party attack and monster blows in the simulator (`src/traps/simulate.test.ts`, "party attack"), click kinds
  (`src/runtime/clickTarget.test.ts`) and bump, strafe, interact and click attacks in a session
  (`src/runtime/bumpCombat.session.test.ts`);
- monster engagement and initiative order in the simulator, the encounter tracker's initiative rules
  (`src/runtime/encounter.test.ts`) and the idle-clock rule per play mode (`src/runtime/clock.test.ts`);
- the texture-pack helpers;
- door keys: `keyItemIds` matching (`src/runtime/keys.test.ts`);
- the pack: even/odd slots, holes, capacity, coin merging and the coin cap, `takeCoins`, `holds`, use effects and change
  diffs (`src/runtime/inventory.test.ts`); coin sprites and item `use` normalising (`src/model/items.test.ts`); placed
  items in the simulator; item-sheet light-band brushes (`src/engine/placeholderAtlas.test.ts`);
- throwable potions: `normaliseThrown` and `thrown` on items (`src/model/items.test.ts`), the atlas poison and philter
  with their empty bottles and `applyAtlasThrown` (`src/model/quality.test.ts`), the version 14 migration for them
  (`src/model/serialize.test.ts`), `itemThrowEffect` (`src/runtime/inventory.test.ts`), the simulator's poison impact
  and ticks, charm, following, swapping, breaking the charm, snapshots and patches (`src/traps/simulate.test.ts`,
  "thrown potions"), `throwItem` refusals, event order, a throw in a fight, the encounter ending, swapping, the dropped
  bottle and checkpoints (`src/runtime/throw.session.test.ts`), the hover fields (`src/runtime/hover.test.ts`) and the
  `poison`/`charm` particle presets (`src/runtime/trapFx.test.ts`);
- damage, healing and charges from the host: `dealDamage`, `heal` and `setCharges` in a session, on the party, monsters
  and furniture, in handlers and while paused (`src/runtime/hostDamage.session.test.ts`);
- monsters' separate move and attack waits (`src/traps/simulate.test.ts`, `src/traps/monsterMind.test.ts`) and the
  loading of older ones (`src/model/ops.test.ts`);
- monsters that shoot, keep their distance, cast and flee: in the simulator, with proof that monsters without the
  settings play the same (`src/traps/monsterMind.test.ts`), and what the host hears
  (`src/runtime/monsterMind.session.test.ts`);
- gear: normalising and the totals, slots and resistance maths (`src/model/gear.test.ts`), keeping it through save and
  level files, the pack's `equipped` state (`src/runtime/inventory.test.ts`), the simulator's resisted hits, the party's
  and a monster's (`damageResists`: trap hits, saves, party blows, thrown poison) and, in a session, equipping, combat,
  fluid resistance, dropping and checkpoints (`src/runtime/gear.session.test.ts`);
- quest tokens: the store, op maths, value and requirement parsing and starting tokens (`src/runtime/tokens.test.ts`),
  door `keyTokens` (`keys.test.ts`) and the setter's simulator events.
- the palette check: tolerance clamping, option resolution and validation (`true` = `"level"`, `checkPaletteFor`), the
  CPU reference of the match rule and the palettes (`src/engine/paletteCheck.test.ts`), the `load` option errors, and
  that every level the session rebuilds gets the current check (`src/runtime/paletteCheckSession.test.ts`, with
  `createLiveLevel` mocked).
- sprite effects: the model, schema and clean-up (`src/model/spriteEffects.test.ts`), palette follow
  (`src/model/paletteRemap.test.ts`), save, level file and export round trips, the core param mapping and margins
  (`src/engine/billboardEffects.test.ts`), placements (`src/engine/liveLevel.test.ts`), checkpoint parsing, and the
  seven host methods in a session (`src/runtime/effects.session.test.ts`). The GLSL is checked by eye only.
- water: the fluid types, bands, looks and migration (`src/model/fluids.test.ts`), save and export round trips
  (`src/model/serialize.test.ts`, `src/runtime/bundle.test.ts`), the fluid world, host add/remove, hazards and save
  encoding (`src/runtime/fluid.test.ts`), checkpoint fluid parsing (`src/runtime/checkpoint.test.ts`), the fall detector
  behind the foam (`src/runtime/fluidFalls.test.ts`), Water source streams' heights and edges
  (`src/runtime/fluidPours.test.ts`), the session wiring (`src/runtime/fluid.session.test.ts`), drowning, acid,
  `fluidchange`, the host fluid API and fluid in checkpoints (`src/runtime/fluidHazards.session.test.ts`), the sea's
  choice, movement and host input (`src/runtime/sea.test.ts`), the sea in a session: arrival, links, tides, `setSea`,
  `seachange` and checkpoints (`src/runtime/sea.session.test.ts`) and the core look mapping and easing
  (`src/engine/fluidLook.test.ts`), the water and sea on the editor's map (`src/engine/editorSea.test.ts`). The voxel
  surface itself (foam included) needs WebGL: it is checked by `scripts/fxcheck` (bands, flow frames, foam frames and
  pause, and a source's stream) and by eye.
- rain: its settings (`src/model/rain.test.ts`), where the drops go (`src/engine/rain.test.ts`) and `setRain`
  (`src/runtime/rain.session.test.ts`). The shader is checked by eye.
- hiding the walls at the edge of the map (`src/engine/outerWalls.test.ts`).
- picking a map cell under the pointer at any floor or wall height (`src/engine/pickCell.test.ts`), and billboards
  drawing from their own level's atlas after a texture-pack edit (`src/engine/liveLevel.test.ts`).
- tides: the cycle, the easing and bad settings (`src/runtime/tide.test.ts`), and in a session the water, the quest
  token, triggers on it, `tidechange`, `getTide`, other levels, checkpoints and `setSea`
  (`src/runtime/sea.session.test.ts`).
- endings and monster drops: in the simulator (`src/traps/simulate.test.ts`, "monster drops"), what the host hears
  (`src/runtime/ending.session.test.ts`), and what the project check makes of them (`src/model/projectCheck.test.ts`).
- the public type contract, `types/Roguelike-runtime.d.ts`, against the source: checked by `tsc`, not by the test run
  (`src/runtime/contract.test.ts`).
- corner shading: which corners of a floor, ceiling or wall darken (`src/engine/cornerShading.test.ts`), the clamp
  (`src/model/ops.test.ts`), and the host methods and load option (`src/runtime/cornerShading.session.test.ts`). The
  shader is checked by `scripts/fxcheck` and by eye.
- mipmaps: atomic-core's smaller texture levels (`src/engine/mipLevels.test.ts`: averages, clear pixels, no bleeding
  between sprites, normals), and the host methods and load option (`src/runtime/mipmaps.session.test.ts`). The shader's
  blending needs WebGL and is checked by eye.
- underwater view: strength, colour and the camera's cell (`src/model/underwater.test.ts`), and `setUnderwater`,
  `getUnderwater`, the `underwater` event and the load options (`src/runtime/underwater.session.test.ts`). The picture
  needs WebGL and is checked by eye.
- looking up and down: limits, clamping, key speed and drag distance (`src/model/cameraPitch.test.ts`), the key and drag
  listeners (`src/runtime/lookInput.test.ts`), and `setCameraPitch`, what resets or keeps it and the load options
  (`src/runtime/look.session.test.ts`);
- placed lights: atomic-core's light map (`src/engine/cellLighting.test.ts`: walls, diagonal gaps, doors, shared
  corners, falloff), a light's settings and the link actions (`src/model/lights.test.ts`), light state, links and
  snapshots in the simulator (`src/traps/lights.test.ts`), and `setLight`, `getLights`, the `light` event, pushing,
  destruction and checkpoints in a session (`src/runtime/lights.session.test.ts`). `scripts/fxcheck` checks the picture.
- sounds: names, data URLs and namesakes (`src/model/sound.test.ts`), the autosave's separate record, project file,
  export and zip round trips, the store's edits and the project check (the test files of those modules);
- sound effects: settings, events and distance (`src/model/sfx.test.ts`), on a fake `AudioContext` the unlock, volumes
  and mute (`src/audio/context.test.ts`) and the player (`src/audio/player.test.ts`), which event makes which sound
  (`src/runtime/sfxCues.test.ts`), ambient and held loops (`src/runtime/sfxDriver.test.ts`), and in a session the `door`
  events (`src/runtime/doors.session.test.ts`), `fired` and the places of sounds (`src/runtime/sfx.session.test.ts`).
  What they sound like is checked by ear;
- music: clean-up, choices and areas (`src/model/music.test.ts`), importing (`src/model/musicImport.test.ts`), the
  areas at a cell (`src/runtime/musicAreas.test.ts`), what the player sends undersong, also with the real engine
  (`src/runtime/musicPlayer.test.ts`), the filter under water (`src/audio/muffle.test.ts`), the `music` event
  (`src/runtime/music.session.test.ts`), and the Dungeon window's overlaps and hints
  (`src/model/musicOverlaps.test.ts`, `src/audio/mixHints.test.ts`);
- skies: clean-up, file names and matching (`src/model/sky.test.ts`), the autosave's separate record
  (`src/model/persistence.test.ts`), save, level file, export and zip round trips (`src/model/serialize.test.ts`,
  `src/model/levelFile.test.ts`, `src/export/exportGame.test.ts`, `src/export/gameZip.test.ts`,
  `src/runtime/bundle.test.ts`), the store's edits (`src/model/store.test.ts`), and the cell data and sky wall paint
  (`src/engine/liveLevel.test.ts`). Which image shows in which direction is checked by `scripts/fxcheck`.
- project and level zips: round trips, missing files, a level's sounds on import (`src/export/projectZip.test.ts`);
- floating numbers: the pure text, layout, curve and stagger queue (`src/engine/floatingText.test.ts`), the `numberFade`
  effect (`src/engine/billboardEffects.test.ts`), the driver's placement bookkeeping (`src/engine/liveLevel.test.ts`),
  the settings (`src/model/ops.test.ts`, `src/runtime/bundle.test.ts`), the credit (`src/export/exportGame.test.ts`) and
  the session paths, one number per hit or miss, and the host method (`src/runtime/floatingText.session.test.ts`). The
  GLSL is checked by `scripts/fxcheck` and by eye.
- party death effect: the player start's `deathEffect` (`src/model/partySprite.test.ts`,
  `src/model/deathEffects.test.ts`, `src/model/serialize.test.ts`, `src/model/paletteRemap.test.ts`,
  `src/export/exportGame.test.ts`, `src/runtime/bundle.test.ts`), the driver's `keep` option
  (`src/engine/liveLevel.test.ts`) and the session flow, `partyremoved` and the waiting methods on the fake live level
  (`src/runtime/partyDeath.session.test.ts`). `LiveLevel.playPartyDeath` itself needs WebGL: it is checked by
  `scripts/fxcheck` and by eye.
- death effects: the model, schema, clean-up and progress (`src/model/deathEffects.test.ts`), palette follow
  (`src/model/paletteRemap.test.ts`), save and level file clean-up, the core param mapping, margins and registration
  (`src/engine/billboardEffects.test.ts`), the death driver and click-through picks (`src/engine/liveLevel.test.ts`),
  held corpse cells in the simulator (`src/traps/simulate.test.ts`), checkpoint parsing, and the session flow,
  `monsterremoved` and the host methods (`src/runtime/deathEffects.session.test.ts`); furniture: `canHaveDeathEffect`
  and load cleaning (`src/model/deathEffects.test.ts`, `src/model/serialize.test.ts`), the driver's `stay` end
  (`src/engine/liveLevel.test.ts`), `holdFurniture` (`src/traps/simulate.test.ts`), furniture-id overrides in
  checkpoints (`src/runtime/checkpoint.test.ts`) and the session flow, `furnitureremoved`, interruptions, overrides and
  falling-block pieces (`src/runtime/furnitureDeath.session.test.ts`). The GLSL is checked by the `scripts/fxcheck`
  smoke test and by eye.
- rolling furniture: costs, settings, side cells and the editor's path (`src/traps/roll.test.ts`), the shove that avoids
  the path (`src/traps/sealPush.test.ts`), the roll phase in the simulator (`src/traps/simulate.roll.test.ts`), and
  `furnituremove`, the party's shove, pushing, leaving, checkpoints, rebuilds and pausing in a session
  (`src/runtime/roll.session.test.ts`). The sprite's glide needs WebGL: it is checked by eye.
- tint: `tintOf` and the runtime merge (`src/model/tint.test.ts`), the registry params (`src/traps/registry.test.ts`),
  placements (`src/engine/liveLevel.test.ts`), decal tint faces (`src/engine/decals.test.ts`), `setTint` on billboards
  and decals and its checkpoint round trip (`src/runtime/tint.session.test.ts`), the exported props
  (`src/export/exportGame.test.ts`)
- level palettes: the palette helpers (`src/palette.test.ts`), the follow/snap pass (`src/model/paletteRemap.test.ts`),
  the store's palette edits and grouped undo (`src/model/store.test.ts`), save, level file and export round trips,
  particle ramp matching (`src/runtime/trapFx.test.ts`), checkpoint parsing, and `getPalette` / `setPalette` /
  `levelchange.palette` in a session (`src/runtime/palette.session.test.ts`).
- warding glyphs: the pure rules (`src/traps/ward.test.ts`), the registry type and monster param
  (`src/traps/registry.test.ts`), simulator movement, attacks, engagement, placement, shoves and snapshots
  (`src/traps/ward.sim.test.ts`)
- gas clouds: the pure helpers (`src/traps/gas.test.ts`), the checkpoint parser (`src/runtime/gasSave.test.ts`), the gas
  world's puff, spread, fade, doors, slots and save/load (`src/runtime/gasCloud.test.ts`), the release, exposure and
  monster avoidance (`src/traps/simulate.test.ts`), the fx presets (`src/runtime/trapFx.test.ts`), version 5
  (`src/runtime/checkpoint.test.ts`), the session turn, doors, checkpoints and restart
  (`src/runtime/gas.session.test.ts`) and the load migration (`src/model/serialize.test.ts`,
  `src/model/levelFile.test.ts`, `src/runtime/bundle.test.ts`)
- NPC dialogue: the flow normaliser and its old-array conversion, taking older charts' safe lines off Start and its
  equivalence with the old rule, line picking and problems (`src/model/dialogue.test.ts`), comparators, gates, node
  clean-up, the condition text migration and its equivalence with the old parser
  (`src/model/dialogueCondition.test.ts`), quest tokens in the text (`src/model/dialogueText.test.ts`), branches
  (`src/model/dialogueBranch.test.ts`, on the chart in `src/components/dialogueFlow/flowBranch.test.ts`, in a session in
  `src/runtime/npcBranch.session.test.ts`), the flow chart edits (`src/model/dialogueEdit.test.ts`), free spots, choices
  block placement and Arrange (`src/model/dialogueLayout.test.ts`), what a dropped wire does
  (`src/components/dialogueFlow/flowDrop.test.ts`) and which block is under it
  (`src/components/dialogueFlow/dropPoint.test.ts`), flow → React Flow nodes, edges and ids
  (`src/components/dialogueFlow/flowView.test.ts`), wire routing (routes, lanes, spreading shared lanes and clear routes
  on hand-placed blocks in `src/components/dialogueFlow/wireRoute.test.ts`, the nodes and pins it reads in
  `src/components/dialogueFlow/flowRoutes.test.ts`, and the wire type and arrowhead in `flowView.test.ts`), talks in a
  session with both forms (`src/runtime/npcTalk.session.test.ts`), the load round trip (`src/model/serialize.test.ts`,
  `src/model/levelFile.test.ts`), and that nothing the runtime entry imports reaches `@xyflow`, React or
  `src/components` (`src/runtime/noEditorDeps.test.ts`);
- quest token triggers: what one sees (`src/traps/tokenTrigger.test.ts`), its events, pair and gate input
  (`src/traps/linkEvents.test.ts`, `src/traps/gates.test.ts`), `checkTokens`, snapshots and gates
  (`src/traps/simulate.test.ts`), and turns, talks, arrivals, loops, restart and checkpoints in a session
  (`src/runtime/tokenTrigger.session.test.ts`);
- the Dungeon window: exits, connections and rows of levels (`src/model/dungeonLinks.test.ts`), every problem the
  project check finds and where the party can get to (`src/model/projectCheck.test.ts`), going to an object on another
  level (`src/model/store.test.ts`);
- generated levels: option clamping, graph clean-up, pruning and the host view (`src/model/roomGraph.test.ts`), the BSP
  and cave conversion with real atomic-core, determinism, the Passage, heights, start and stairs
  (`src/engine/generateLevel.test.ts`), `addLevel` with a generated level and room deletes that prune the graph with
  undo (`src/model/store.test.ts`), save, level file and export round trips (`src/model/serialize.test.ts`,
  `src/model/levelFile.test.ts`, `src/runtime/bundle.test.ts`), graph connections in `getDungeon()`
  (`src/engine/liveLevel.test.ts`) and `getRoomGraph` in a session (`src/runtime/roomGraph.session.test.ts`);

`src/engine/liveLevel.test.ts` runs the document → atomic-core bridge against the real engine. It checks cell data,
movement collision, the preview rules, and an export → `importDungeonMap` round-trip.
