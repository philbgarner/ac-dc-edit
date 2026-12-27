[Documentation index](../../DOCUMENTATION.md)

## 11.8c Recipes: effects, signs, NPCs and quests

**Fade a released monster in with dissolve.** A dormant monster appearing out of thin air (`monsterreleased`) can
materialise instead of popping in. Play `"in"` runs on the game's clock (it stops with `pause()`); remove the effect
when it's done. (A slain monster is removed from play at once, so it can't dissolve out; dissolve debris or a monster
you remove yourself instead.)

```js
game.on("monsterreleased", (e) => {
  const fx = game.addEffect(e.id, { type: "dissolve", params: { play: "in", durationMs: 800, edgeColour: "#55ffff" } });
  if (fx) setTimeout(() => game.removeEffect(e.id, fx), 900);
});
```

To drive a dissolve yourself, leave `play` at `"none"` and patch `amount` (0 = all there, 1 = gone) from a loop:

```js
const fx = game.addEffect("chest1", { type: "dissolve" });
const t0 = performance.now();
(function step(now) {
  const amount = Math.min(1, (now - t0) / 1500);
  game.patchEffect("chest1", fx, { amount });
  if (amount < 1) requestAnimationFrame(step);
})(t0);
```

**Outline the faced monster.** Keep one outline on whatever monster stands in the faced cell, moving it after every
turn:

```js
const STEP = [[0, -1], [1, 0], [0, 1], [-1, 0]]; // north, east, south, west
let outlined = null; // { id, fx }
function outlineFaced() {
  const st = game.getState();
  const [dx, dz] = STEP[st.facing];
  const m = game.inspect().monsters.find((k) => !k.state.dead && k.state.x === st.x + dx && k.state.z === st.z + dz);
  if (outlined && outlined.id === m?.id) return;
  if (outlined) game.removeEffect(outlined.id, outlined.fx);
  outlined = m ? { id: m.id, fx: game.addEffect(m.id, { type: "outline", params: { width: 1, colour: "#ffff55" } }) } : null;
}
game.on("turn", outlineFaced);
game.on("levelchange", () => { outlined = null; outlineFaced(); });
```

**Show a sign's text.** Signs broadcast their Note on the reserved channel `sign` (section 11.6).

```js
game.on("broadcast", (e) => {
  if (e.channel === Roguelike.SIGN_CHANNEL) showTextBox(e.message); // e.sourceId = the sign's object id
});
```

**Talking to NPCs.** The runtime picks the line and holds the game; the page draws the box. Listen to `talk`, show its
pages one at a time, then its choices (or a Next or Close button when there are none: `continueTalk()` goes on to the
line that follows, if any), and close your box on `talkend` (a level change, restart, restore or death closes the talk
too). A choice's token change arrives as `tokenchange` after `talkchoice`, so a quest log keeps up by itself.

```js
let view = null, page = 0;
game.on("talk", (e) => { view = e; page = 0; drawTalk(); });         // e.via: "click" | "interact" | "bump" | "jump"
game.on("talkend", () => { view = null; hideTalk(); });
game.on("talkchoice", (e) => console.log(`chose "${e.label}"`, e.token)); // before its tokenchange
function drawTalk() {
  const last = page >= view.pages.length - 1;
  showTalkBox(view.name, view.pages[page], last
    ? (view.choices.length ? view.choices.map((c) => ({ label: c.label, onClick: () => game.answerTalk(c.index) }))
                           : [{ label: view.continues ? "Next" : "Close", onClick: () => game.continueTalk() }])
    : [{ label: "Next", onClick: () => { page++; drawTalk(); } }]);
}
```

While the talk is open `act()` resolves `false` and the clock is stopped, so your own key handler can use Enter or the
number keys for the box. `pause()` keeps the talk open (call `endTalk()` first if your pause menu should close it).
`getTalk()` returns the open line, for a box drawn late (after a reload of your UI).

**Shops.** Give a choice the Action Buy or Sell in the dialogue editor, and open your own window on `talkaction`:

```js
game.on("talkaction", (e) => {
  if (e.action !== "buy" && e.action !== "sell") return;
  game.pause();
  openShop(e.action, e.npcId, { onClose: () => game.resume() }); // your own window
});
function pay(price) {                              // the pack can have two coin slots
  const purse = game.inventory().filter((i) => i.kind === "coins");
  if (purse.reduce((gp, i) => gp + i.amount, 0) < price) return false;
  for (const { uid, amount } of purse) {
    const part = Math.min(amount, price);
    if (part > 0) game.takeItem(uid, part);
    price -= part;
  }
  return true;
}
function buy(itemId, price) {
  const got = game.giveItem(itemId);               // null: the pack is full
  if (got && !pay(price)) game.takeItem(got.uid);  // too expensive: back on the shelf
}
function sell(uid, price) {
  if (game.takeItem(uid)) game.giveCoins(price);   // returns less than the price when the purse is full
}
```

**Drive a quest log and save progress.** Every token change reaches the host as `tokenchange` (and as a `broadcast` on
the reserved channel `quest`).

```js
game.on("tokenchange", (e) => updateQuestLog(e.key, e.value)); // e.value is undefined when cleared
// or: game.on("broadcast", (e) => { if (e.channel === Roguelike.QUEST_CHANNEL) log(e.message); });

localStorage.tokens = JSON.stringify(game.getTokens());           // save
const resumed = await Roguelike.load(url, { container, tokens: JSON.parse(localStorage.tokens) }); // resume
```

**Pick the death by damage type.** `setDeathEffect` inside a `monster` handler for the killing blow picks that kill's
death effect (the runtime reads it right after the handlers run). Here the last `combat` event says what hit it:

```js
let lastHit = null;
game.on("combat", (e) => { if (e.by === "party") lastHit = e; });
game.on("monster", (e) => {
  if (!e.dead) return;
  const fire = lastHit?.target === e.id && /fire/.test(lastHit.text);
  game.setDeathEffect(e.id, fire
    ? { type: "burn", durationMs: 1200, params: { colour: "#ff5555" } }
    : { type: "slice", params: { angle: -30, gap: 8 } });
});
```

**Drop loot when the corpse is gone.** `monsterremoved` fires once the sprite has gone (after the animation, or at once
for none), with where it died:

```js
game.on("monsterremoved", (e) => {
  if (e.interrupted) return; // the party left mid-animation
  spawnLootAt(e.x, e.z, e.name);
});
```

**Shatter furniture broken by fire.** Destructible billboard furniture takes death effects too: set one in a
`furnituredestroyed` handler for that piece, and `furnitureremoved` fires once the debris is down and its drops are on
the floor:

```js
game.on("furnituredestroyed", (e) => {
  if (/fire/.test(e.text)) game.setDeathEffect(e.id, { type: "burn", durationMs: 1000 });
});
game.on("furnitureremoved", (e) => log(`${e.name} is ${e.effect === "none" ? "broken" : "gone"}`));
```
