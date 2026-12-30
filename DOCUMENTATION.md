# Atomic Core Editor — Documentation

This document describes the editor's data model, features, trap system, simulator and output formats. It is written for
TypeScript/JavaScript developers who consume the editor's output in a game, typically one built on
[atomic-core](https://github.com/philbgarner/atomic-core). Paths refer to this repository.

The text is in `docs/`. Numbers such as 11.6 are permanent; a letter (11.6b) is one part of a section. To find one
method, event, trap or panel, run `scripts/doc-find.sh <name>`.

## Making levels

- [4, 4.1, 4.2 Editor layout and viewport](docs/editor/layout-viewport.md): tabs, map view, tilt, tops, palette check
- [4.3, 4.4, 4.5, 4.7 Tools](docs/editor/tools.md): tools and keys, brushes, selection, clipboard, undo
- [4.6a Rooms and generated levels](docs/editor/rooms.md): room list, generator knobs, room graph
- [4.6b From prompt and New project](docs/editor/from-prompt.md): levels from a prompt, the proposal, new projects
- [4.6c Decorate and Furnish](docs/editor/decorate-furnish.md): filling rooms with barrow
- [4.6d Level settings](docs/editor/level-settings.md): colour palette, depth, default textures, floating numbers
- [4.8 Dungeon window](docs/editor/dungeon.md): the diagram of the levels, the project check
- [4.9 Audio](docs/editor/audio.md): sound effects, their settings, sounds on objects, sound files, music
- [5a Objects](docs/objects/objects.md): player start, stairs, decorations, monsters, loot, items and their settings
- [5b NPCs](docs/objects/npcs.md): movement, the dialogue flow chart, talking
- [5c, 5d, 5e Sprite effects, death effects, tint](docs/objects/effects-tint.md): effect types and their settings
- [6, 6.1, 6.2, 6.5 Traps: registry, shared settings, links](docs/traps/registry-links.md): damage, save, re-arm,
  hiding, disarming, link actions and events
- [6.3 Triggers](docs/traps/triggers.md): plates, tripwires, levers, quest token triggers, timers, logic gates,
  checkpoints, rest points
- [6.4a Trap effects: hazards](docs/traps/hazards.md): darts, spikes, gas, falling blocks, pits, blades, statues
- [6.4b Trap effects: fluid, walls, doors, magic](docs/traps/fluid-doors-magic.md): water sources, drains, wards,
  illusory walls, doors, quest token setters
- [8a Preview](docs/preview/preview.md): controls, play modes, water, HUD, starting at a checkpoint
- [8b Preview: looks and debugger](docs/preview/visuals-debugger.md): camera, party sprite, numbers, sway, lunges
- [8c Preview: Graphics panel](docs/preview/graphics-panel.md): fog, camera, look limits, tops, bump, AO, underwater
- [9.1 Atlas](docs/editor/atlas.md): placeholder names, glyph pack, item sheet, sprites, Display as, Rotate
- [9, 9.2, 9.3, 9.4, 9.5 Texture pack editor](docs/editor/pixel-editor.md): pixel tools, clipboard, import, height maps
- [14 Known limitations](docs/limitations.md)

## Using the runtime

- [11, 11.1, 11.2, 11.9 Getting started](docs/runtime/start.md): files, a complete page, playing without the runtime
- [11.3 Load options](docs/runtime/load.md): everything `Roguelike.load` takes
- [11.4 Party](docs/runtime/party.md): HP, stats, death, quest tokens
- [11.5a Methods: running the game](docs/runtime/methods-flow.md): `on`, `act`, talks, pause, step, restart, teleport,
  modes, `getState`
- [11.5b Methods: debugging](docs/runtime/methods-debug.md): `inspect`, `patchMonster`, `patchObject`
- [11.5c Methods: checkpoints](docs/runtime/methods-checkpoints.md): restore, respawn, the saved state
- [11.5d Methods: items and party](docs/runtime/methods-items-party.md): pack, throwing, charges, disarming, HP,
  stats, tokens
- [11.5e Methods: clicks](docs/runtime/methods-pointer.md): `clickAt`, `hoverAt`, click damage, click rules
- [11.5f Methods: map, palette, fluid](docs/runtime/methods-map-visuals.md): dungeon handle, room graph, minimap
- [11.5g Methods: effects](docs/runtime/methods-effects.md): sprite effects, death effects, tint, floating text
- [11.5h Methods: damage and healing](docs/runtime/methods-damage.md): `dealDamage`, `heal`, `applyDamage`
- [11.6a Events: world](docs/runtime/events-world.md): levels, traps, skill checks, tokens, fluid, talk, rest, `blocked`
- [11.6b Events: combat](docs/runtime/events-combat.md): damage, HP, death, monsters, furniture, encounters
- [11.6c Events: items and log](docs/runtime/events-items-log.md): loot, inventory, `log`, `sim` and `SimEvent`
- [11.7 Library exports](docs/runtime/exports.md): constants, helpers and types
- [11.8a Recipes: page](docs/runtime/recipes-page.md): controls, saving, potions, party HUD, screenshake
- [11.8b Recipes: UI](docs/runtime/recipes-ui.md): inventory, settings, combat HUD, troubleshooting
- [11.8c Recipes: events](docs/runtime/recipes-events.md): effects, signs, NPCs, quests, death effects
- [11.10 Sound](docs/runtime/audio.md): `setVolume`, `setMuted`, `playSfx`, the `music` event, what plays by itself
- [10.2 Game export file](docs/formats/game-export.md): the `*.game.zip` and its `*.game.json` format
- [7a Simulation: the simulator](docs/simulation/simulator.md): its API, particles, gas exposure, detection
- [7b Simulation: rest and snapshots](docs/simulation/rest-snapshots.md): checkpoints, rest points, saved state
- [7.1, 7.2 Turns and activation](docs/simulation/turns-activation.md): turn order, firing, disarming, detect magic
- [7.3 Effect resolution](docs/simulation/resolution.md): damage, saves, blades, destructible furniture
- [7.4a Loot](docs/simulation/loot.md): spilling, floor items, coins, the pack, throwing
- [7.4b Loot contents](docs/simulation/loot-contents.md): what a container rolls, quality, item names
- [7.5a Monsters](docs/simulation/monsters.md): behaviour, sight, movement, wards, gas, dying
- [7.5b Combat](docs/simulation/combat.md): attacks, dormant monsters, ambushes, engagement, initiative

## Working on the editor

- [1 Architecture](docs/architecture.md): what each module does
- [2 Conventions and units](docs/conventions.md): grid, heights, facings
- [3a, 3d Project and level types](docs/model/document.md): `Project`, `Level`, `Room`, fluids, invariants
- [3b Items](docs/model/items.md): `ItemDef`, value tiers, the atlas catalogue
- [3c Object types](docs/model/objects.md): `PlacedObject`, effect stacks, dialogue, `Link`
- [10, 10.1 Project and level files](docs/formats/project-file.md): the format, versions and migrations
- [10.3 Project and level zips](docs/formats/project-zip.md): what Save and Export level write
- [12, 13a, 13c Development](docs/development.md): persistence, commands, shader smoke test, atomic-core version
- [13b Unit tests](docs/tests.md): what the tests cover

## Changing these docs

- **A new method, event, option or trap:** add a `### ` entry named after it, in backticks, beside its relatives. Before
  the text, an event gives `*Payload:*`, an option `*Default:*` and a trap `*Footprint:*`.
- **A new section:** the next free number, as `## 11.10 Title`, in a file listed above. Never reuse or renumber one.
- **A file over the size limit:** move a part to a new file under the next free letter, and list it here.
- Prose folds at 120 columns. `npx vitest run src/docs.test.ts` checks folding, sizes, links, numbers and this list.
