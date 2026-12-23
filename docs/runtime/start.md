[Documentation index](../../DOCUMENTATION.md)

## 11 Runtime: playing the export in a game

The runtime is a standalone JavaScript library that plays a **Export for game** bundle in any web page. It needs no
framework, bundler or build step on the host side. Include one `<script>` tag, call `Roguelike.load(...)`, and control
the game from your own code.

The runtime renders only the 320×200 first-person view. Everything else belongs to the host page: HUD, menus, settings,
cutscenes, dialogue and game-over screens. The page learns what happens in the game through **events** and steers it
through **methods** (`pause`, `resume`, `send`, `teleport`, `restart`, `setHp`, `setStat`, …). The player is a party of
one or more characters whose HP the runtime tracks (section 11.4). Broadcast traps are the main bridge: a level designer
places a Broadcast on channel `"boss-intro"`, and the host page decides what that channel means.

**Try it first.** Open `examples/basic.html` straight from disk (double-click it). It plays `examples/dungeon.json` with
no build and no server. `examples/runtime.html` is a fuller demo with file pickers for your own export and texture pack,
a broadcast "cutscene" and a channel sender. Unlike `basic.html`, it must be served over HTTP from the repository root
after `npm run build:runtime`.

## 11.1 Getting the files

Build the runtime from this repository:

```bash
npm run build:runtime   # also part of npm run build
```

This writes `dist-runtime/`:

| File | Use |
| --- | --- |
| `Roguelike-runtime.iife.js` | Classic `<script>` file. Defines the global `window.Roguelike`. |
| `Roguelike-runtime.js` | The same as an ES module (`import { load } from "./Roguelike-runtime.js"`). |
| `Roguelike-runtime.d.ts` | TypeScript declarations for the public runtime API (from `types/Roguelike-runtime.d.ts`). |
| `*.map` | Source maps (optional, for debugging). |

three, atomic-core, the Roguelike tile atlas and the placeholder sprites are bundled in, so the script file is the only
code dependency.

From the editor, export:

- **Export for game** → `mygame.game.json` (required).
- **Textures → Export pack** → `pack.png` + `pack.json` (only if the project uses a custom texture pack), plus
  `pack.height.png` when a tile has a height (pass it as `texturePack.height`).
- Any sound files your Broadcast traps reference (for example `alarm.ogg`), copied into a folder of your choice.

A typical host project layout:

```
my-game/
├── index.html
├── main.js                     # your code
├── lib/Roguelike-runtime.iife.js
├── data/mygame.game.json
├── data/pack.png
├── data/pack.json
└── sfx/alarm.ogg
```

**Serve the folder over HTTP.** The runtime `fetch`es the game and pack JSON, which browsers block on `file://` pages.
Any static server works, for example `npx serve my-game` or `python3 -m http.server`. Relative URLs passed to the
runtime resolve against the page, like any other `fetch`.

To run from `file://` instead, as `examples/basic.html` does, load the export as a script that assigns it to a global,
and pass the object rather than a URL. Leave out `texturePack` (it is fetched), or pass `data:` URLs for it:

```html
<!-- mygame.js contains:  window.MY_GAME = { "format": "Roguelike-game", ... };  -->
<script src="Roguelike-runtime.iife.js"></script>
<script src="mygame.js"></script>
<script>
  Roguelike.load(window.MY_GAME, { container: document.getElementById("game") });
</script>
```

## 11.2 A complete page

The following `index.html` and `main.js` form a small but complete game shell. It has an HP bar, a message log, a
cutscene overlay driven by broadcasts, a pause menu on Esc, and a game-over screen.

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <title>My Roguelike game</title>
  <style>
    body { margin: 0; background: #000; color: #eee; font: 16px monospace; }
    #game { width: 100vw; height: 100vh; display: flex; align-items: center; justify-content: center; }
    #hud { position: fixed; top: 8px; left: 8px; }
    #log { position: fixed; bottom: 8px; left: 8px; opacity: 0.8; }
    .screen { position: fixed; inset: 0; display: none; place-items: center; background: #000d; }
    .screen.show { display: grid; }
  </style>
</head>
<body>
  <div id="game"></div>
  <div id="hud"><span id="hp"></span> · <span id="level"></span></div>
  <div id="log"></div>
  <div id="cutscene" class="screen"><p id="cutscene-text"></p></div>
  <div id="menu" class="screen"><button id="resume">Resume</button></div>
  <div id="gameover" class="screen"><button id="again">Try again</button></div>

  <script src="lib/Roguelike-runtime.iife.js"></script>
  <script src="main.js"></script>
</body>
</html>
```

```js
// main.js
const $ = (id) => document.getElementById(id);
const show = (id, on) => $(id).classList.toggle("show", on);

Roguelike.load("data/mygame.game.json", {
  container: $("game"),
  texturePack: { image: "data/pack.png", json: "data/pack.json" }, // add height: "data/pack.height.png" if the pack has one
  sfxBase: "sfx/",
  // Handlers here are attached before the first level loads, so they see it.
  on: {
    levelchange: (e) => { $("level").textContent = e.name; },
    hp: (e) => { $("hp").textContent = `HP ${e.hp}/${e.maxHp}`; },
  },
}).then((game) => {
  const s = game.getState();
  $("hp").textContent = `HP ${s.hp}/${s.maxHp}`;

  // Message log
  game.on("log", (e) => {
    const line = document.createElement("div");
    line.textContent = e.text;
    $("log").append(line);
    while ($("log").childElementCount > 5) $("log").firstChild.remove();
  });

  // Broadcast channels authored in the editor drive the story.
  game.on("broadcast", async (e) => {
    if (e.channel === "boss-intro") {
      game.pause();
      $("cutscene-text").textContent = e.message ?? "Something stirs in the dark…";
      show("cutscene", true);
      await new Promise((r) => setTimeout(r, 3000));
      show("cutscene", false);
      game.resume();
    }
    if (e.channel === "victory") {
      game.pause();
      location.href = "credits.html";
    }
  });

  // Pause menu
  addEventListener("keydown", (e) => {
    if (e.code !== "Escape") return;
    const open = !$("menu").classList.contains("show");
    show("menu", open);
    open ? game.pause() : game.resume();
  });
  $("resume").onclick = () => { show("menu", false); game.resume(); $("resume").blur(); };

  // Game over
  game.on("death", () => show("gameover", true));
  $("again").onclick = async () => {
    show("gameover", false);
    $("again").blur();
    await game.restart();
  };
}).catch((err) => {
  $("game").textContent = `Couldn't start the game: ${err.message}`;
});
```

While the game is paused or dead, the built-in movement keys are ignored, so the page can use them for its own menus. (A
debugging page can pass `pausedKeys: "step"` instead, so each key press while paused runs one action with `step()`; see
section 11.5 for `step`, `inspect` and the `patch*` methods.) Pausing also freezes the runtime's own visual animations,
such as the monsters' idle sway, until you resume. Blur buttons after clicking them (as above). Otherwise a focused
button also reacts to Space or Enter.

## 11.9 Without the runtime

Each `levels[i]` is still a standard atomic-core `DungeonMapFile`, so a game can load one with `importDungeonMap` and
copy its textures into a game of the same size. The export's `objectPlacements` don't include placed Item objects: those
are floor items the simulator creates (section 7.4); find them in `Roguelike.objects` (`kind: "item"`). The
`rendererOptions.paletteBands.brushes` hold `ITEM_BRUSHES`, which only matter if your atlas has the item sheet and its
band copies. `src/runtime/session.ts` and `src/engine/liveLevel.ts` show the full path. Trap logic can be reimplemented
from `Roguelike.objects`/`links` and section 7.
