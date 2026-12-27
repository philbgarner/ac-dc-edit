[Documentation index](../../DOCUMENTATION.md)

## 7.4a Loot

Interacting with a loot container opens it and **spills everything in it onto the floor**. Contents are rolled once, on
the first open: `gold` from its dice, one gem per point of `gems` (each valued on the OSE gem table: d20 1–4 10 gp, 5–9
50 gp, 10–15 100 gp, 16–19 500 gp, 20 1000 gp), and the item list. The simulator emits `loot` with `entries` (what
spilled) and `spilled` (the same items with their floor positions), and the container is empty from then on: later
interactions emit `loot` with `firstOpen: false`, empty lists and "empty" text. The legacy `gold`/`gems`/`items` fields
are filled only when `firstOpen` is true.

**Where items land.** Items scatter over the half of the container's cell nearest the player, so they lie in front of
it. Walk-over loot (`blocksMove` off) that the player stands on spills into the half of the player's own cell they're
facing. Points keep at least 0.12 cells apart where they fit (and clear of items already lying there) and are random,
from the simulator's rng (`src/traps/scatter.ts`). The preview and runtime toss each item out of the container's middle
in a short arc with one small bounce (`src/runtime/toss.ts`, 350 ms, staggered 40 ms per item).

**Floor items** are positioned in continuous cell units, not on the grid:

```ts
interface FloorItem {
  item: ItemFound;
  x: number;      // cell i spans [i, i+1) and its centre is i + 0.5,
  z: number;      // so the item lies in cell (Math.floor(x), Math.floor(z))
  sourceId?: string; // the container it spilled out of (absent for dropped items)
}
```

Each is drawn as its own billboard (placement id `item:<uid>`) with sub-cell `offsetX`/`offsetZ`, at its sprite's pixel
size (64 sprite pixels = 1 cell, so a 16 px item is a quarter of a cell wide). Like every billboard, each item rests its
lowest opaque pixel on the floor (section 9). The sprite is `ItemFound.sprite`, or the `SB_ITEM_<kind>` placeholder
(`coins`, `treasure`, `consumable`, `key`, `junk`) when it's blank or not in the atlas. Billboards stand upright facing
the camera, so draw item art "lying down", seen from the side. Floor items don't block movement. A floor item with
`noSprite: true` (a placed Item whose sprite is set to none) is not drawn.

`sim.floorItems()` lists them (copies), `sim.pickUp(uids)` removes them, `sim.dropItems(items, cell, dir)` scatters
items over the half of `cell` towards `dir`, and `sim.setFloorAmount(uid, gp)` shrinks a coin pile in place (same uid
and position; its name, value, tier and coin sprite follow, unless it has its own sprite). Floor items persist per level
for the session and reset on `restart()`. **Placed items** (Item objects, section 5) are on the floor from the start:
`createSimulator` adds one per Item object at its cell centre (`placedFloorItems(level, itemById, rng)`), with uid
`placed_<objectId>` and `sourceId` = the object's id; a catalogue item's value is derived (and its quality rolled) as
for loot, a coin pile is `<gold> gp`. A locked container says it's locked and spills nothing. Links into loot change its
lock: `lock`/`close`/`disable` lock it, `toggle` flips it, and `unlock`/`open`/`enable`/`activate` unlock it.
`sim.lootState(id)` reads `{ locked, opened }`. The preview swaps an opened container to its `openedSprite` (or the
`SB_LOOT_OPEN` placeholder).

**Coin sprites.** Coin piles (spilled, placed or dropped) and coin slots in the pack draw a sprite that depends on the
amount. The **Coins** section of the Project tab sets them, in bands like the fluids' surface textures: each band has
the most gp that draws it (**Up to**) and a sprite, and **A lot of coins** is the sprite for any amount above the last
band. Up to 8 bands; with none, every amount draws that one. **Reset** goes back to the item sheet's: up to 29 gp
`items/0010 gold coin`, 79 `items/0030 few gold coins`, 249 `items/0080 some gold coins`, 599 `items/0250 lots of gold
coins`, and above that `items/0600 pile of gold coins`. A sprite that the loaded art doesn't have draws the coin
placeholder (`SB_ITEM_coins`), and the section lists it. A placed pile's own **Sprite** wins. The bands are project-wide
(`Project.coins`, `src/model/coins.ts`), go into the game export and aren't part of undo. `items/1800 bag of ancient
coins` is an ordinary treasure sprite.

**The pack.** The runtime owns the party's inventory (`src/runtime/inventory.ts`; API in section 11.5):

- **Slots.** 16 by default (`inventory: { slotsPerSide }`, default 8 per side), numbered 0–15. Even slots are on the
  left, odd on the right, and `row = Math.floor(slot / 2)`. A new item takes the lowest free slot, so pickups alternate
  left, right, left. Items keep their slot until used or dropped. Every item takes one slot for now (`ItemDef.slots` is
  kept for later bulky items).
- **Coins stack.** A coin slot is an ordinary slot holding one coin entry (`kind: "coins"`, `defId: null`, uid
  `coins_<n>`), whose `amount`/`value` is the gp, `name` is `"<gp> gp"` and `sprite` the coin sprite for it. Each side
  has at most one coin slot, holding up to `coinSlotMax` gp (default 1000). Picked-up coins top up the existing coin
  slots first (lowest slot first), then open a coin slot on a side that has none, at that side's lowest free slot (left
  first). Gp that fits nowhere stays on the floor as a smaller pile (same uid and spot). A coin slot keeps its uid as
  its amount changes; the floor pile's uid is gone once merged.
- **Picking up.** `interact` with items in reach (the player's cell or the faced cell, no closed door in between) picks
  up everything in reach that fits, oldest first, and that is the turn's action: no door, loot or sign is used that turn
  (interact again for that). When nothing in reach fits (a full pack), interact skips the pickup and uses the door, loot
  or sign as usual, so a full pack never jams it. Clicking a reachable floor item picks it up at once, costing **no**
  turn (in combat too; not while paused, when a click is the debugger's inspect, and not while an action is still
  resolving, such as a move animation). **Clicking the faced cell** (or a door, furniture, chest, sign or wall lever in
  it; a door, furniture, chest, sign, floor interact trigger or wall lever or button up to `clickRange` cells away and
  in view is used from where the party stands, without moving or turning) acts like interact except that it never picks
  anything up, so a chest can be opened by click and each spilled item clicked afterwards (see "Click rules" in section
  11.5). The host's `pickUp(uids)` does the same without checking reach. Anything that doesn't fit stays on the floor
  and the log says "Your pack is full"; what was taken is logged as "Picked up …".
- **Using and dropping.** `useItem(uid)` and `dropItem(uid, amount?)` each pass a turn (as a wait), refused while
  paused, busy, dead or loading. Using: a `consumable` with a catalogue `use.heal` adds that many HP to the party's pool
  (capped at maxHp, overflow lost; a party at 0 HP is never healed, so healing never revives), and is used up, logging
  `use.text` (or "You use the \<baseName>.", the name without its article). One with `use.detectMagic` (the Items
  panel's **Detect magic** checkbox) then detects magic as `detectMagic()` does, radius 4 (section 7.2): its finds are
  logged after the use text ("You sense no magic nearby." when there are none) and `magicdetected` fires with
  `source: "item"`; it is used up even when nothing is found. If the item has `use.empty` and that id is in the
  catalogue, an item of that kind (an empty bottle) takes the potion's pack slot, with a new uid (`<potion uid>_empty`);
  otherwise the slot is just freed. An item with both heals the party if it is hurt and detects. Apart from weapons and
  worn items (see **Gear**), nothing else is usable,
  and a Heal item without Detect magic is refused ("unhurt") without a turn when the party is at full HP. Dropping puts
  the item in front of the player as `dropItems` does; a coin slot drops all its gp, or `amount` gp (it empties at 0).
  Keys can't be dropped (so a locked door can't soft-lock the game). In combat either one is the whole turn's action:
  the party doesn't attack, and the monsters act.
- **Throwing.** `throwItem(uid)` throws a `consumable` with a catalogue `thrown` (the atlas `bottle of poison` and
  `philter of love`) at the monster in the faced, adjacent cell (`sim.monsterAt`: alive and released). It always hits:
  there is no to-hit roll and no `skillcheck` event. The potion leaves the pack (an `inventory` event with reason
  `"throw"`), `thrown.text` is logged (or "You throw the \<baseName>."), then `sim.throwAt(id, effect, turn, player)`
  applies the effect (section 7.5): **poison** deals 1d4 (simulator rng) and poisons it for 3 of its turns, and an
  uncharmed monster turns hostile and fights; **charm** charms it for good. Then the empty bottle (`use.empty`, built
  from the catalogue like the drunk potions' bottles, uid `<potion uid>_empty`) lands on the floor in the **monster's**
  cell, on the half nearest the party (`dropItems` placement with the monster cell as the base), tossed from the party's
  cell; it lands there whether or not the monster died, and is ordinary junk that can be picked up. With no `use.empty`
  (or an id the catalogue lacks) nothing lands: the potion's arc is shown, then it is gone. A full pack doesn't matter.
  Refusals pass no turn and log nothing: `"missing"`, `"notThrowable"` (not a consumable with `thrown`), `"noTarget"`
  (no monster faced), `"alreadyCharmed"` (a charm at a charmed monster) and `"busy"` (paused, mid-action, dead or
  loading). The throw passes a turn; in combat it is the whole turn, as for `useItem`.
- **Gear.** A catalogue item with `gear` (section 3b; not a consumable) does something for the party. A **weapon** or
  **worn** item works while equipped: `useItem(uid)` puts it in use (taking off the one in its slot) or takes it off,
  logging "You wield / put away / put on / take off the \<baseName>.", firing `inventory` with reason `"equip"` and
  passing a turn. One weapon and one worn item can be in use. A **carried** item works just by being in the pack, and
  copies of one catalogue item count once (different ones add up; a type is resisted once however many resist it). A
  wielded weapon sets the party's melee damage type and dice (none = the party's own; the party's own `damageBonus`
  still counts). Bonuses are added when a blow is rolled, so the party's stats stay the base values. Dropping equipped
  gear takes it off, a floor item is never equipped, and `restart()` empties the pack. Gear lasts across levels and is
  saved in checkpoints.
- **Spells.** An item with a catalogue `spell` (section 3b), a staff or a scroll say, holds `charges` castings (on the
  `ItemFound`, saved in checkpoints). `castItem(uid)` takes one and passes a turn; the item needn't be wielded. At 0 a
  consumable is used up (leaving its `use.empty`), and any other item stays, spent. **damage**, **poison** and **charm**
  go at a monster in range and sight and always hit, with no save; hostile monsters in sight within `radius` of it are
  hit too (never the party or a peaceful or charmed monster). Damage is one roll for all, halved for those that resist
  its type, and they turn on the party as after a blow; poison and charm then work as for a thrown potion. **heal**
  rolls its dice for the party (refused at full HP) and **detectMagic** works as `detectMagic()`, radius 4 unless set.
- **Keys.** Locked doors' `keyItemIds` are matched against the pack (unless the host passes `hasItem`). Using a key on a
  door doesn't consume it.
- **Lifetime.** The pack persists across levels and empties on `restart()`.

The editor preview shows the pack as two columns of text (left = even slots, right = odd) over the view: click a line to
use it, right-click to drop it. The debugger has an **Inventory** section with Use and Drop buttons. Equipped entries
are marked `(E)` in both.
