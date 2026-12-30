[Documentation index](../../DOCUMENTATION.md)

## 11.8a Recipes: controls, saving, party and HUD

**Rising water puzzle: open the drain before you drown.** Author a small sunken room with a Water source (7 levels per
turn, drowning `2d4`, Starts flowing off) that a pressure plate opens (an `open` link), a door that closes behind the
party, and drains in the floor linked (`open`) to a lever (a drain keeps only its own cell dry and the pool drains as
water flows into it, so use several in a big room). The host can warn as the water climbs and react to drowning:

```js
game.on("fluidchange", (e) => {
  if (e.party && e.party.level >= 5) ui.toast("The water is at your chin!");
});
game.on("drowning", (e) => ui.flashBlue());
game.on("damage", (e) => {
  if (e.damageType === "drowning" && e.hp <= 4) ui.toast("Find the lever!");
});
// Scripted water from the host: fill a 2-cell circle, deep enough to drown, at 1d4 a turn.
game.addFluid(10, 6, "water", 1, { radius: 2, drowns: "1d4" });
console.log(game.getFluidAt(10, 6)); // { type: "water", depth: 1, level: 7 }
game.removeFluid(); // dry the level again
```

**UI canvas over the game.** When the host's UI canvas sits above the game canvas, the runtime never sees clicks on
floor items. Forward clicks inside the 3D viewport (skip the host's own widgets) with `clickAt`.

```js
uiCanvas.addEventListener("click", (e) => {
  const r = game.getCanvas().getBoundingClientRect();
  const inView = e.clientX >= r.left && e.clientX < r.right && e.clientY >= r.top && e.clientY < r.bottom;
  if (inView && !overMyWidget(e)) game.clickAt(e.clientX, e.clientY);
});
uiCanvas.addEventListener("pointermove", (e) => {
  const t = overMyWidget(e) ? null : game.hoverAt(e.clientX, e.clientY); // read-only: no event, turn or log
  uiCanvas.style.cursor = t?.reachable ? "pointer" : "default";
  // t.kind === "object": t.what is "sign" | "door" | "lever" | "button" | "tripwire" | "trap" | ...; a trap with t.disarmable clicks to disarm
});
```

**Your own controls (touch buttons, gamepad).** Pass `keys: false` and call `act()` yourself. `act` resolves `false`
when the action was ignored (paused, dead, loading, or the previous move still animating).

```html
<button data-act="moveForward">▲</button>
<button data-act="turnLeft">⟲</button>
<button data-act="turnRight">⟳</button>
<button data-act="interact">Use</button>
<script>
  Roguelike.load("data/mygame.game.zip", { container: document.getElementById("game"), keys: false })
    .then((game) => {
      for (const b of document.querySelectorAll("[data-act]"))
        b.addEventListener("click", () => game.act(b.dataset.act));

      // Minimal gamepad polling: d-pad up/left/right, A = interact.
      const map = { 12: "moveForward", 13: "moveBackward", 14: "turnLeft", 15: "turnRight", 0: "interact" };
      const held = new Set();
      (function poll() {
        const pad = navigator.getGamepads()[0];
        if (pad) for (const [i, action] of Object.entries(map)) {
          const down = pad.buttons[i]?.pressed;
          if (down && !held.has(i)) game.act(action);
          down ? held.add(i) : held.delete(i);
        }
        requestAnimationFrame(poll);
      })();
    });
</script>
```

**Rebinding keys.** `keys` is merged over `Roguelike.DEFAULT_KEYS`, using `KeyboardEvent.code` values. Rebinding an
action replaces its default keys.

```js
Roguelike.load(url, {
  container,
  keys: { moveForward: ["KeyZ", "ArrowUp"], interact: ["KeyX"], wait: ["Period"] },
});
```

**The page talks back to the level.** Place a Receiver on a channel in the editor and link it to a door, trap or
anything else. Then fire it from your code, for example after a dialogue choice or a puzzle in your own UI:

```js
dialogue.onChoice("open-the-gate", () => game.send("gate"));
```

`game.fire(objectId)` fires one specific object instead. The ids are visible in the editor's inspector, and in
`game.bundle.levels[i].Roguelike.objects`.

**Save and load (checkpoints).** Store each checkpoint as it's taken, offer it on death, and bring it back on the next
visit:

```js
const SAVE_KEY = "mygame.checkpoint";
game.on("checkpoint", (e) => {
  localStorage.setItem(SAVE_KEY, JSON.stringify(game.getLastCheckpoint()));
  ui.toast(`Saved at ${e.name}`);
});
game.on("partyremoved", () => {
  // The party sprite's death effect has ended (at once when it has none): show game over now.
  // (A "death" handler works too; respawn() then waits for the animation.)
  // Offer "Load checkpoint" only when there is one; otherwise "Restart".
  ui.showGameOver({ canLoad: game.getLastCheckpoint() !== null });
});
// "Try again": the last checkpoint, or a restart when there is none. Safe from the death handler too.
ui.onTryAgain(async () => {
  const did = await game.respawn();          // "checkpoint" or "restart"
  ui.toast(did === "checkpoint" ? "Loaded checkpoint" : "Restarted");
});
game.on("levelchange", (e) => {
  if (e.reason === "checkpoint") ui.setTokens(game.getTokens()); // optional: restore also fires tokenchange per changed key
});

// On page load, after Roguelike.load(...) resolved:
const saved = localStorage.getItem(SAVE_KEY);
if (saved) {
  try {
    await game.restoreCheckpoint(JSON.parse(saved));
  } catch (err) {
    // An outdated save (the levels changed since) or a corrupt one: nothing changed, start fresh.
    localStorage.removeItem(SAVE_KEY);
    console.warn(err.message);
  }
}
```

The `inventory` event (reason `"checkpoint"`) and the `hp`/`stat` events redraw the pack and the party as usual.

**Your own music.** The runtime plays the music chosen in the editor. To play your own by the same areas and fights,
pass `music: false` and follow the `music` event (section 11.10):

```js
Roguelike.load(src, {
  music: false,
  on: { music: (e) => myPlayer.play(e.battle ? "battle" : (e.area ?? "calm"), e.name) },
});
```

**Credits.** Show the export's credit lines somewhere, such as on the title screen: they name the makers of its art and
music.

```js
creditsBox.textContent = (game.bundle.credits ?? []).join("\n\n");
```

**Per-level logic.** Use `levelchange` for titles or saving progress:

```js
game.on("levelchange", (e) => {
  title.textContent = e.name;
  if (e.reason === "stairs") localStorage.setItem("checkpoint", e.to);
});
```

**Moving the player from the page.** For example, a "continue" option that starts at a checkpoint level:

```js
const checkpoint = localStorage.getItem("checkpoint");
if (checkpoint) {
  const level = game.bundle.levels.find((l) => l.Roguelike.levelId === checkpoint);
  if (level) await game.teleport(checkpoint, 2, 2); // x, z of a known open cell
}
```

**Disarm button.** Show a Disarm button when something in reach can be disarmed (a left click on a trap in reach does
the same as the button). Poll `disarmable()` when the situation changes (a turn, a new level, a trap just spotted), and
call `disarm()` on click. A failed attempt still costs a turn and may set the trap off (`triggered`); the log line comes
with it. For your own skill roll, pass `{ result }`.

```js
const btn = document.querySelector("#disarm");
function refreshDisarm() {
  const traps = game.disarmable();
  btn.hidden = traps.length === 0;
  btn.textContent = traps.length ? `Disarm ${traps[0].label}` : "Disarm";
}
["turn", "levelchange", "trapdetected", "trapdisarmed"].forEach((name) => game.on(name, refreshDisarm));
btn.onclick = async () => {
  const skill = Math.random() < 0.5; // optional: your own roll, e.g. a thief's skill; omit to use the trap's Disarm chance
  const r = await game.disarm(undefined, { result: skill });
  if (!r.ok && r.reason !== "failed") console.log("Can't disarm:", r.reason);
};
game.on("trapdisarmed", (e) => { if (e.success) cheer(e.name); else if (e.triggered) shake(game.getCanvas()); });
refreshDisarm();
```

**Healing, potions and other host systems.** HP lives in the runtime, but the page may change it. Potions with a Heal
effect in the item catalogue need nothing from the host (`useItem` adds the points to the party's pool, capped at max
HP, and leaves the empty bottle in the pack slot); other effects can be the page's own:

```js
inventory.onEquip("gauntlets", () => game.setStat("attackBonus", game.getStats().attackBonus + 2));
```

An item with **Gear** set in the catalogue does this without host code: `useItem` equips it and the runtime adds its
bonuses.

**Throwing potions.** Items with Thrown set (the atlas `bottle of poison` and `philter of love`) are thrown, not drunk:
route a click on one in your inventory UI to `throwItem`, and show the refusal. The throw goes at whatever monster the
party faces; listen for `potionthrown` for a splash effect or sound (the runtime already draws the particles, tosses the
bottle and logs the lines):

```js
const thrownOf = (e) => e.defId && game.items.find((d) => d.id === e.defId)?.thrown;
async function clickPackItem(e) {
  const r = thrownOf(e) && !game.items.find((d) => d.id === e.defId)?.use?.heal ? await game.throwItem(e.uid) : await game.useItem(e.uid);
  if (!r.ok) toast({ noTarget: "Face a monster first", alreadyCharmed: "It's already charmed" }[r.reason] ?? r.reason);
}
game.on("potionthrown", (e) => {
  if (e.effect === "poison") floatText(e.x, e.z, e.dead ? "Slain!" : `-${e.amount}`);
  else floatText(e.x, e.z, "♥");
});
```

**A party HUD.** Draw from the `hp` event and from `getState()` at start:

```js
const draw = (e) => { $("hp").textContent = `HP ${e.hp}/${e.maxHp}`; };
draw(game.getState());
game.on("hp", draw);
game.on("damage", (e) => { if (e.lost > 0) flash("portrait", e.lost); });
game.on("death", () => show("gameover", true));
```

**Screenshake on a hit.** `damage` only fires for an actual hit (a miss fires `combat` instead), so every one is worth a
shake; scale it by `amount` so big hits land harder. `PreviewMode.tsx` in the editor does the same thing on its own
stage element, as the reference implementation (its sizing is `shakeFor` in `src/components/preview/shake.ts`):

```js
let shakeFrame = null;
function shake(el, ms = 180, amplitudePx = 3) {
  if (shakeFrame) cancelAnimationFrame(shakeFrame);
  const start = performance.now();
  (function step() {
    const t = performance.now() - start;
    if (t >= ms) { el.style.transform = ""; shakeFrame = null; return; }
    const amp = amplitudePx * (1 - t / ms);
    const x = (Math.random() * 2 - 1) * amp, y = (Math.random() * 2 - 1) * amp;
    el.style.transform = `translate(${x}px, ${y}px)`; // stack with any existing scale transform
    shakeFrame = requestAnimationFrame(step);
  })();
}
// 1–9 damage: a light tap growing to a firm jolt; 10+ in one strike (or lethal): a strong shake.
function shakeFor(amount, lethal) {
  if (lethal || amount >= 10) return { ms: 450, amplitudePx: 10 };
  const t = Math.min(1, Math.max(0, (amount - 1) / 8));
  return { ms: Math.round(150 + 110 * t), amplitudePx: 2 + 3 * t };
}
game.on("damage", (e) => {
  const { ms, amplitudePx } = shakeFor(Math.max(e.amount, ...e.hits.map((h) => h.amount)), e.lethal);
  shake(game.getCanvas(), ms, amplitudePx);
});
```
