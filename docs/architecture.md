[Documentation index](../DOCUMENTATION.md)

## 1 Architecture

The editor is a React 19 + Vite + TypeScript application. Its central design rule is that **the editor document is
authoritative, and atomic-core is a view of it**. Data flows one way, from the document to the engine. Engine textures
are never read back into the document.

| Module | Responsibility |
| --- | --- |
| `src/model/types.ts` | Document types: `Project`, `Level`, `Room`, `PlacedObject`, `Link`, `Brush`. |
| `src/model/ops.ts` | Pure operations: level creation, brush footprints, cell writes, flood fill, clipboard extract/paste, geometry helpers. |
| `src/model/levelSettings.ts` | `NewLevelSettings`, `defaultNewLevelSettings`, `levelSettingsFrom`, `paletteChoices`: the settings a new level is created with from the prompt window. |
| `src/model/levelBuild.ts` | `appendLevel`: adds a level (empty or generated) to a project, for the store and for a new project that isn't open yet. |
| `src/model/newGame.ts` | The New project dialog's form (`NewGameForm`, `newGameOptions`) and `openNewProject`, which replaces the open project with the finished one (section 4.6). |
| `src/model/history.ts` | Undo/redo `Patch` records and the `History` stack. |
| `src/model/store.ts` | `EditorStore`: mutable state container, tool state, selection, revision counters, `useEditor` hook. |
| `src/model/serialize.ts` | Project ⇄ JSON (typed arrays as base64). |
| `src/model/sky.ts` | Skies: types, load clean-up, export file names and matching file names to directions. |
| `src/engine/skyTexture.ts` | Sky images: picked files to stored PNGs, decoding, and the cube texture the view shows. |
| `src/model/persistence.ts` | IndexedDB autosave, file download/upload helpers. |
| `src/model/roomGraph.ts` | Generated levels' room graphs (`Level.graph`): generate-option types, defaults and clamping, load clean-up (`normaliseLevelGraph`), room-delete pruning and the host view (`roomGraphView`). No atomic-core import. |
| `src/model/dungeonLinks.ts`, `projectCheck.ts` | How the levels connect, and what is wrong with it: the Dungeon window (4.8) |
| `src/traps/registry.ts` | Data-driven catalogue of trap, trigger and object types and their parameter schemas. |
| `src/traps/dice.ts` | Dice expression parsing, validation and rolling. |
| `src/traps/simulate.ts` | Pure, deterministic turn-based trap simulator. |
| `src/engine/generateLevel.ts` | "+ Level → Generate": runs atomic-core's BSP or cellular generator and converts the result into cells, rooms, a room graph and the start and stairs cells (`generateLevelContent`). Only the "+ Level" form imports it. |
| `src/engine/generateFromBrief.ts` | "+ Level → From prompt…": runs the BSP generator over 8 seeds sized to a barrow brief, keeps the layout whose room graph fits it best and names its rooms from the brief (`generateFromBrief`). |
| `src/llm/` | Prompt-driven levels with the local barrow API: client and settings, catalogue and NetHack-style ASCII default sprites, room slots, trap recipes, the brief fit, generated items (`itemIdeas.ts`), the key and the dead-end room it opens (`keyDoor.ts`) and the proposal. Editor-only; never imported by the runtime. |
| `src/llm/promptProject.ts` | `buildPromptProject`: a complete new project, its proposal and Furnish hand-off from a fitted brief, built without touching the store. |
| `src/engine/liveLevel.ts` | Document → atomic-core bridge: texture writes, renderer creation, picking, overlays, object markers. |
| `src/engine/placeholderAtlas.ts` | Runtime-generated placeholder sprites; atlas bundle assembly. |
| `src/engine/asciiGlyphs.ts` | Pure names, labels and CP437 table for the built-in ASCII glyph sprites (section 9.1). |
| `scripts/bake-ascii-atlas.mjs` | Bakes the IBM BIOS 8x8 bitmap font into `src/assets/asciiAtlas.png` and `.json` (`npm run bake:ascii`). |
| `src/pixelEditor/*` | Tile drafts, pixel operations, shelf packer, atlas compositing, texture pack persistence and clipboard I/O. |
| `src/export/exportGame.ts` | Game export bundle. |
| `src/export/gameZip.ts` | The export zip: written by the editor, read by the runtime. |
| `src/export/packZip.ts` | The texture pack zip (**Export pack**, **Export all packs**), sharing its reader with the export zip. |
| `src/export/projectZip.ts` | The project and level zips that Save and Export level write (section 10.3). |
| `src/runtime/session.ts` | Framework-free game session (turns, pushes, doors, travel, party, events), shared by the preview and the runtime. |
| `src/runtime/index.ts` | Standalone runtime entry (`Roguelike.load`), built to `dist-runtime/`. |
| `src/runtime/bundle.ts` | Game export → `Level` decoding and start location. |
| `src/runtime/blocker.ts` | What is standing in a cell, and its line. |
| `src/runtime/push.ts`, `src/runtime/events.ts` | Pushable-furniture rules; typed event emitter. |
| `src/runtime/party.ts` | The player's party: one HP pool and its stats (melee and host-defined). |
| `src/audio/context.ts` | `createGameAudio`: the one `AudioContext`, its start at the first click or key, volumes and mute (section 11.10). |
| `src/audio/player.ts` | `createSfxPlayer`: decodes and plays sound effects, with pitch, filters, loops and limits. |
| `src/audio/sfx.ts` | `sfxUrl` and `startSfx`: plain playback in an `<audio>` element, for voices and files that can't be decoded. |
| `src/model/music.ts`, `src/model/musicImport.ts` | The pieces of music and which one a level plays; importing a file of undersong's studio. |
| `src/runtime/musicAreas.ts`, `src/runtime/musicPlayer.ts` | Which music areas the party is in (pure), and playing the pieces with undersong. |
| `src/model/musicOverlaps.ts`, `src/audio/mixHints.ts` | Where music areas overlap on a level, and what may go wrong in the mix there (pure). |
| `src/model/sound.ts`, `src/model/sfx.ts` | The project's sound files; the list of sound events and the settings of a sound. |
| `src/runtime/sfxCues.ts`, `src/runtime/sfxDriver.ts` | Session events to sounds (pure), and playing those and the ambient sounds. |
| `src/components/audio/` | The Audio tab, the Inspector's Sounds group and the editor's own player. |
| `src/components/*` | React UI, one folder per domain: `shell` (top bar, tools, tabs), `paint` (brush), `level` (rooms, level settings, colour palette, level file and tabs), `objects` (Place, Inspector), `project` (gameplay, graphics, fluids, items), `barrow`, `viewport` (map and the strip above it), `preview`, `textures`, `dialogueFlow`, and `controls`, the inputs, sections and menus they share. |
| `src/styles/*.module.css` | The editor's styles, one stylesheet per domain; `base` holds what they share and loads first. |
| `src/model/layoutPrefs.ts` | What this browser remembers of the editor's layout (section 4.1). |
| `src/palette.ts` | Palettes: `PALETTE` (standard VGA 16, the default palette for new levels and the fallback for a level without one), `ROGUELIKE_32` (the fixed 32-colour level palette preset) and `PAL` (the named colour roles of the editor chrome and placeholder art, as fixed hex values); level palette helpers (`levelPalette`, `normalisePalette`, `normaliseHex`, `nearestIn`, `paletteFromPixels`, `roomColor`, `MAX_PALETTE_COLORS` = 255, `DEFAULT_BACKGROUND` = `#000000`). |
| `src/model/paletteRemap.ts` | The follow/snap pass for level palette edits (`recolourLevel`, `colourMapFor`) and its extension hook `registerObjectColourVisitor` (section 4.6). |

State management avoids immutable updates of typed arrays. `EditorStore` mutates the project in place and increments a
version counter, which React observes through `useSyncExternalStore`. For each level, the store also keeps `cells` and
`objects` revision counters. The viewport compares these against its last synchronised values to decide whether to
rewrite textures and rebuild geometry, or only resynchronise objects.
