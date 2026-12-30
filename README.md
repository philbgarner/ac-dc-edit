# Atomic Core Editor

The level editor and game runtime for [atomic-core](https://github.com/philbgarner/atomic-core), a library for first-person, grid-based dungeon crawlers. Build levels in the browser, play them in the built-in preview, then load the exported game in your own page.

- **Levels:** start from solid rock and carve rooms, corridors and heights, or generate a layout. A project holds any number of levels, joined by stairs. The map is drawn by the same renderer the game uses.
- **Traps and triggers:** plates, levers, tripwires, timers and logic gates link to darts, gas, pits, falling blocks, doors, water and more, in chains.
- **Monsters, NPCs, loot and items:** turn-based combat, branching dialogue, an item catalogue, chests and quest tokens.
- **Preview:** a first-person view at 320x200 with a debugger.
- **Runtime:** one script, no framework. `Roguelike.load()` plays an exported game on a canvas and tells your page what happens through events. See [Getting started with the runtime](docs/runtime/start.md) and `examples/basic.html`.

The runtime's global name and file format are called `Roguelike`, from the project this editor grew out of.

**Try it in the browser:** https://philbgarner.github.io/ac-dc-edit/ (the latest `master`, put there by `.github/workflows/pages.yml`). Your work stays in your browser, apart from that of a copy you run yourself: move a project between them with **Save** and **Open**.

## Getting started

Requirements: Node.js 22.12 or later, npm.

```bash
git clone https://github.com/philbgarner/ac-dc-edit.git
cd ac-dc-edit
npm install
npm run dev        # http://localhost:5173
```

| Command           | Purpose                                     |
| ----------------- | ------------------------------------------- |
| `npm run dev`     | Development server with hot reload          |
| `npm run build`   | Type-check, build the editor and the runtime |
| `npm run preview` | Serve the production build                  |
| `npm test`        | Unit tests (Vitest)                         |

Objects sharing a cell show a ×N badge on the map, and the Inspector lists the stack (top first) with a "Send to top" button.

Work is autosaved to the browser's IndexedDB. Use **Save** to write a portable project file and **Export for game** to get one zip with the game and its textures, which the runtime loads as it is.

## Documentation

See [DOCUMENTATION.md](DOCUMENTATION.md) for the data model, editor features, trap system, preview simulator, texture pack, and export format.

## Art

The repository has no tile or item art, so levels show placeholder sprites and ASCII glyphs. Use **Textures…** to add your own, or put a packed tile sheet at `src/assets/tileAtlas.png` with its frames in `tileAtlas.json`. Don't commit art you may not redistribute, or a runtime built with it: `npm run build` puts the sheet inside `examples/Roguelike-runtime.iife.js`.

## Prompts

**From prompt**, **Decorate** and **Furnish** need barrow, a separate local language model server that isn't part of this repository. Without it, the rest of the editor works as usual.

## License

The code is under the [MIT license](LICENSE), (c) 2026 Phil Garner and contributors.

The IBM VGA font and the ASCII glyph sprites are by VileR ([Ultimate Oldschool PC Font Pack](https://int10h.org/oldschool-pc-fonts/)), under CC BY-SA 4.0. The built runtime contains the glyphs, so games that ship it must credit them too. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
