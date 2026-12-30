[Documentation index](../../DOCUMENTATION.md)

## 11.8b Recipes: inventory and combat UI, troubleshooting

**Dialogs and inventory screens.** `game.pause()` while your UI is open, then `game.resume()`. The movement keys then
belong to your UI. Inputs and textareas with focus are already ignored, paused or not.

**Drawing the inventory.** The runtime owns the pack (section 7.4); the page only draws it. Opening a container spills
its contents onto the floor; the player picks items up by clicking them (no turn) or with interact (a turn), and the
runtime puts them in the pack and says so with `inventory`:

```js
const atlas = new SpriteAtlas("assets/items.png", "assets/items.json"); // the same frame names as the runtime's
function drawSlots(items) {
  clearSlots();
  for (const e of items) {
    const cell = slotCell(e.slot);                        // your slot positions
    atlas.drawSprite(ctx, e.sprite, cell.x, cell.y);      // coin slots' sprite follows their amount
    cell.classList.toggle("equipped", !!e.equipped);       // wielded or worn gear; a click takes it off
    cell.onclick = () => game.useItem(e.uid).then((r) => { if (!r.ok) say(r.reason); });
    cell.oncontextmenu = (ev) => { ev.preventDefault(); game.dropItem(e.uid).then((r) => { if (r !== "ok") say(r); }); };
  }
}
drawSlots(game.inventory());
game.on("inventory", (e) => drawSlots(e.items));            // also fires (empty) on restart

game.on("itemclick", (e) => { if (!e.reachable) say("Too far away"); }); // reachable ones are picked up for you

// Keyboard players: list what's within reach (refresh on "floor" and "turn"); interact takes it all.
const nearby = () => game.floorItems({ reachable: true }).map((f) => f.item);
```

**Item names.** `e.name` is the full name, with its article and quality: "a masterful ☼ceramic vase☼", "gold bars", "50
gp". To lay it out yourself (a coloured quality word, say), use the parts: `e.article`, `e.qualityWord`,
`e.qualitySymbol` and `e.baseName` (`e.quality` is the id on variable-quality items, `"ordinary"` … `"masterful"`).
`value` and `valueTier` already include the quality, so value hints need no change. Coins have no parts.

```js
const label = (e) => e.baseName === undefined ? e.name
  : [e.article, e.qualityWord, `${e.qualitySymbol ?? ""}${e.baseName}${e.qualitySymbol ?? ""}`].filter(Boolean).join(" ");
```

Track anything of your own (value hints, "carried for N turns") by `uid`: items keep theirs in the pack, and a coin slot
keeps its uid while its amount changes (the floor pile's uid is gone once merged).

**Settings screens.** The play mode can be switched live, for example with a select whose options are `auto`, `realtime`
and `turnBased`:

```js
modeSelect.value = game.getMode();
modeSelect.onchange = (e) => game.setMode(e.target.value);
speedSlider.oninput = (e) => game.setTickMs(Number(e.target.value)); // ms per turn
```

The volumes can be changed live too. Don't pass `sound: false` for this: it turns the effects off for the whole game.

```js
effectsSlider.oninput = (e) => game.setVolume("effects", Number(e.target.value)); // 0 to 1
musicSlider.oninput = (e) => game.setVolume("music", Number(e.target.value));
muteBox.onchange = (e) => game.setMuted(e.target.checked);
```

Music starts at the first click or key press on the page, as browsers allow none before. A title screen with a Start
button gives you that click.

Scaling follows the container size automatically. `scale: "fit"` gives smooth (non-integer) scaling, and `"none"` keeps
the view at 320×200 with no inline styles, so a page that already scales a wrapper (e.g. `transform: scale(3)` on an
overscan div) can place it with its own CSS:

```css
.sb-runtime-canvas { position: relative; left: 40px; top: 25px; } /* inside a 400×250 overscan area */
```

**Combat UI: vignette and initiative bar.** In the default `"auto"` mode the game is realtime until a monster engages,
then turn-based until the fight is over. Use `encounter` to frame the view and show who acts when, and
`getState().initiative` to redraw after a reload. A `score` callback can weigh in a host stat such as agility (here a
party stat the host set with `stats: { agility: 2 }` or `setStat`):

```js
let game;
game = await Roguelike.load(url, {
  container,
  initiative: {
    dice: "1d20",
    score: (e, roll) => roll + (e.kind === "party"
      ? (game?.getStats().agility ?? 0)
      : Number(e.props.agility ?? 0)), // e.props is the monster's placed props; e.hitDice and e.name work too
    ties: "party",
  },
});

const drawBar = (order) => {
  initiativeBar.replaceChildren(...order.map((e) => {
    const chip = document.createElement("span");
    chip.textContent = e.kind === "party" ? "You" : e.name;
    chip.title = `rolled ${e.roll}, score ${e.score}`;
    return chip;
  }));
};
game.on("encounter", (e) => {
  vignette.classList.toggle("on", e.state !== "end");
  drawBar(e.order);                    // empty on "end"
  if (e.state === "start") playSting("battle");
});
game.on("monsterengage", (e) => console.log(e.text)); // "The goblin attacks!" / "... breaks off"
drawBar(game.getState().initiative);
```

The order lists the party once (id `"party"`) and each engaged monster by object id. The monsters ranked above the party
take their opening strike right after the `"start"` handlers run, as one ordinary turn (with its own `turn` event).

**A melee HUD.** There is no menu to draw: the party attacks by walking into a monster, pressing interact on one or
clicking it. Show the rolls and the damage from the events:

```js
const game = await Roguelike.load(url, { container, stats: { ac: 5 } });  // armour from your character sheet
game.on("combat", (e) => textBox.print(e.text));          // "You miss the goblin (5 vs 12)", "The goblin attacks you — misses (…)"
game.on("monster", (e) => textBox.print(e.text));         // "You hit the goblin for 4 (17 vs 12) (4/8 HP)"
game.on("damage", (e) => { if (e.lost > 0) portrait.flinch(); hpOrb.set(e.hp, e.maxHp); });
game.on("death", () => showDeath());
```

**Host migration (single-player combat).** Pages written for the two-character combat menu need these changes (each
removed piece fails loudly, so `load()` tells you the first one):

- Drop the `party` and `combatSides` load options (and `trapDamageShare`). The party is one HP pool: pass `maxHp`, `hp`
  and `stats` if the export's player start values don't suit (section 11.4).
- Drop the menu UI and its calls (`getCombatMenu`, `openCombatMenu`, `closeCombatMenu`, `chooseAction`, `cancelPick`)
  and the `combatmenu`, `combataction` and `combatpassive` handlers. Remove `combat1`–`combat6`, `combatMenu` and
  `combatCancel` from any `keys` map.
- Read the party from `getState()` / `getStats()` instead of `getParty()` / `getCharacter()`, and call `setHp(n)` /
  `setStat(stat, value)` without a character id.
- `hp`, `stat`, `damage` and `death` have no `character`; `damage` has `lost` instead of `hits`, and no `flinch`. One HP
  orb follows the `hp` event.
- Stored checkpoints from the old build (version 1) can't be restored: start a fresh game.

**Debugging.** Every raw simulator event arrives on `sim`:

```js
game.on("sim", (e) => console.debug(e.turn, e.event.kind, e.event.text, e.event));
```

**Check that your art obeys the palette.** Load with `paletteCheck: true` and walk around: every pixel that isn't one of
the current level's palette colours is drawn magenta (`#ff00ff`), so look for magenta. Pass your own palette as an
array, and allow a little drift with `paletteTolerance` (0–16):

```js
Roguelike.load("game.json", { container, texturePack, paletteCheck: true });
Roguelike.load("game.json", { container, texturePack, paletteCheck: ["#000000", "#2d1625", "#ffffff"], paletteTolerance: 4 });
```

Leave it out of the shipped page. The editor's 3D view and preview have the same check as a checkbox (sections 4.2 and
8).

**Leaving the game.** `game.destroy()` removes the canvas and its listeners, for example before returning to a title
screen. Call `Roguelike.load` again to start a new game.

**As an ES module.** The same API is available as named exports:

```html
<script type="module">
  import { load, DEFAULT_KEYS } from "./lib/Roguelike-runtime.js";
  const game = await load("data/mygame.game.zip", { container: document.getElementById("game") });
  game.on("broadcast", (e) => console.log("broadcast", e.channel));
</script>
```

**Troubleshooting.**

| Symptom | Cause |
| --- | --- |
| `Failed to fetch` / CORS error | The page is opened from `file://`. Serve it over HTTP (section 11.1). |
| "version 1 is too old for the runtime" | The export predates the runtime. Re-export it from the editor. |
| Placeholder or missing textures | The texture pack wasn't passed, or its tile names differ from the ones in the project. |
| Sound "couldn't be played" in the `log` events | Wrong `sfxBase` or file name. Browsers also block audio until the first key press or click. |
| Clicking a door or object does nothing | It must be within `clickRange` cells (Gameplay panel, default 3) and in view (walls, closed doors and furniture with Blocks vision block sight). A monster is attacked only from one of the party's four orthogonal neighbours (farther ones log "Too far to attack"), wall levers and buttons (and wall-display signs) are clicked on their mount wall from their open side, a sign with Read on adjacent is read by stepping beside it, not by a click, and clicks are dropped while an action resolves. "Out of reach" means out of range or out of view. |
| Keys do nothing | The game is paused or dead, or an input field has focus. Check `game.getState()`. |
| Clicking items, doors or furniture does nothing | Something is on top of the canvas. Give overlays `pointer-events: none` (or turn them off over the game view). Clicks are also dropped (not queued) while an action is resolving, dead or loading, and while paused they only select for `inspect`. Right-click only picks up floor items; it never interacts. The canvas has no context menu. |
| `setHp`/`setStat` throws "…was removed: the party has one HP pool" | The page still passes a character id; call `setHp(n)` / `setStat(stat, value)` (section 11.4). |
| `load` rejects with "the "party" option was removed" (or `combatSides`, `trapDamageShare`) | A page written for the two-character combat menu; see "Host migration (single-player combat)" in 11.8. |
