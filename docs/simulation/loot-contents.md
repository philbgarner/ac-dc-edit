[Documentation index](../../DOCUMENTATION.md)

## 7.4b Loot contents, quality and names

`createSimulator(level, rng, items, { depth, furnitureAt })` takes the item catalogue and the level's depth for quality
rolls (default 1), and optionally `furnitureAt(id)`, where a pushed decoration stands now (undefined = its placed cell;
destructible furniture is damaged there); `placedFloorItems(level, itemById, rng, depth)` and
`itemFromDef(def, uid, rng, depth)` take it too. Rolling happens in the order gold, gems, then items, and builds
`entries: ItemFound[]` (all jitter uses the same rng, after the gold and gem rolls):

1. A coins entry when `gold > 0`: `kind: "coins"`, `amount` and `value` = the gp, `slots` = 1 per 100 gp rounded up (min
   1), tier by gp (under 100 = 1, under 500 = 2, under 2000 = 3, under 10000 = 4, else 5). `"coins"` appears only in
   `ItemFound.kind`, never in `ItemDef.kind`.
2. One entry per gem: name `"a gem"` with `baseName: "gem"` (the gp is not in the name), `value` = the exact gp,
   `valueTier` 10 gp = 1, 50 = 2, 100 = 3, 500 = 4, 1000 = 5, 1 slot.
3. Each id in `itemIds`, in order. Unknown (deleted) ids are skipped; the Inspector shows "missing item".
4. Each name in the legacy `items` text: a case-insensitive catalogue name match uses that definition; otherwise an
   ad-hoc tier 1, 1-slot treasure with `defId: null`, named with an automatic article ("a Mystery thing").

```ts
interface ItemFound {
  uid: string;            // unique per instance for the session ("loot_<containerId>_<n>"), generated once at open time
  defId: string | null;   // catalogue id; null for coins, gems and ad-hoc names
  name: string;           // full display name: "a masterful ☼ceramic vase☼", "gold bars", "a gem"; coins "50 gp"
  baseName?: string;      // the name with no article or quality ("ceramic vase"); absent on coins
  article?: string;       // the article used ("a", "an", "" for none, or a custom one); absent on coins
  quality?: QualityId;    // variable-quality items only: "ordinary" | "wellCrafted" | "finelyCrafted" | "superior" | "exceptional" | "masterful"
  qualityWord?: string;   // variable-quality items only: "masterful" ("" when ordinary)
  qualitySymbol?: string; // variable-quality items only: "☼" ("" when ordinary)
  sprite: string; kind: string;
  valueTier: number;      // show this to the player (recomputed from the rolled value for variable-quality items)
  value: number;          // exact gp (derived or explicit, then the quality's); keep hidden
  slots: number;
  amount?: number;        // coins only
  tint?: string;          // the catalogue item's tint (lowercase #rrggbb), copied onto the instance; absent when it has none (coins, gems, text items, older checkpoints)
  tintStrength?: number;  // 0..1 (absent = 1); only with tint
  effects?: SpriteEffect[]; // the catalogue item's sprite effect stack (section 5); absent when none. Use these for inventory icons; a flat icon may show only the tint
  noSprite?: boolean;     // a placed Item whose own sprite is "none": on the floor but not drawn (see "No sprite", section 8). Skip it if you draw floor items yourself; `sprite` is still the inventory icon
}
```

The look fields travel with the item through pickup, the pack (`inventory`, `inventory` event), `dropItems`, tosses and
checkpoints. `dropItems` and a restored checkpoint clean them (a bad colour or strength is dropped, the stack is cleaned
like `setEffects`). The instance copies the look when it is made, so editing an item later does not change instances
that already exist.

`items` (names) still lists every non-coin, non-gem entry (full names, with articles), so older host code keeps working.

**Item quality.** A catalogue item with `variableQuality` rolls one of six qualities when an instance is created: on a
loot container's first open, or when a placed Item object's level is first loaded. The roll is one draw of the
simulator's rng, after the value's own draw (if any); items without `variableQuality` draw nothing extra. Picking an
item up, dropping it, or leaving the level and coming back never re-rolls it. The instance's `value` is
`max(0, round(base × multiplier + bonus))`, where base is the exact or tier-derived value, and its `valueTier` is
recomputed from that value (≤ 2 gp = 0, < 15 = 1, < 60 = 2, < 300 = 3, < 1500 = 4, else 5), so value hints follow it.

| Quality (`id`) | Word | Symbol | Multiplier | Bonus |
| --- | --- | --- | --- | --- |
| `ordinary` | (none) | (none) | 1 | 0 |
| `wellCrafted` | well-crafted | `-` | 1.1 | 3 |
| `finelyCrafted` | finely-crafted | `+` | 1.2 | 6 |
| `superior` | superior | `*` | 1.333 | 10 |
| `exceptional` | exceptional | `≡` | 1.5 | 15 |
| `masterful` | masterful | `☼` | 2 | 30 |

The chances (percent, `qualityWeights(depth)`) depend on the level's depth (section 4.6; in the runtime, the export's
`Roguelike.depth`). A non-integer or < 1 depth counts as 1, and anything deeper than 8 uses the depth-8 row:

| Depth | Ordinary | Well-crafted | Finely-crafted | Superior | Exceptional | Masterful |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | 90 | 8 | 2 | 0 | 0 | 0 |
| 2 | 80 | 13 | 5 | 2 | 0 | 0 |
| 3 | 70 | 17 | 8 | 4 | 1 | 0 |
| 4 | 58 | 20 | 11 | 7 | 3 | 1 |
| 5 | 46 | 22 | 14 | 10 | 6 | 2 |
| 6 | 35 | 22 | 16 | 13 | 9 | 5 |
| 7 | 25 | 21 | 18 | 15 | 12 | 9 |
| 8+ | 18 | 19 | 18 | 17 | 15 | 13 |

An ordinary roll still reports `quality: "ordinary"` (with an empty word and symbol), so the host knows it was a quality
item.

**Names and articles.** Every item name carries an article, quality or not. The article is the item's `article` when set
(`""` = none, else used as written; a custom plain "a" or "an" is still matched to the next word, since a quality roll
can change that word), otherwise "an" when the next word (the quality word, else the name) starts with a vowel letter,
else "a". With a quality, the article and quality word go outside and the symbol wraps only the item name: "a masterful
☼ceramic vase☼", "an exceptional ≡ceramic vase≡", "a well-crafted -ceramic vase-". An ordinary roll has no word or
symbols: "a ceramic vase". Names are used as written (no case changes), so saved catalogues with capitalised names show
"a Rusty iron key"; set Article to None (or Custom "some") for plural or mass names. Coins have no article ("50 gp").
`itemDisplayName({ baseName, article?, quality? })` builds the name.
