[Documentation index](../../DOCUMENTATION.md)

## 3b Items and value tiers

```ts
interface ItemDef {                        // Project.items (project v3; older files load as [])
  id: string;                              // stable; atlas items use slugs like "item_0030_ceramic_vase"
  name: string;
  sprite: string;                          // atlas name; "" = host fallback by kind (catalogue sprites can't be "none"; a placed Item's own sprite can, see "No sprite" in section 8)
  kind: "treasure" | "consumable" | "key" | "junk";
  valueTier: 0 | 1 | 2 | 3 | 4 | 5;        // player-facing value hint
  slots: number;                           // inventory slots, integer 1–4 (2 = bulky)
  value?: number;                          // exact gp, hidden from the player; absent = derived from the tier
  notes?: string;
  use?: ItemUse;                           // what using it does (consumables); absent = can't be used
  thrown?: ItemThrown;                     // what throwing it at the faced monster does (consumables); absent = can't be thrown
  gear?: ItemGear;                         // what it does as gear (section 7.4); absent = nothing; ignored on consumables
  spell?: ItemSpell;                       // the magic in it (section 7.4); absent = none
  variableQuality?: boolean;               // rolls a quality when an instance spawns (section 7.4); absent = never
  article?: string;                        // absent = automatic "a"/"an"; "" = none; else used as written ("some")
}

interface ItemUse {                        // room for later effects (a token, a channel)
  heal?: number;                           // HP points added to the party's pool, capped at maxHp (integer 1–99)
  empty?: string;                          // catalogue id of the item left in the pack slot once it is used up (an empty bottle); absent = nothing is left
  text?: string;                           // the log line when used (trimmed, max 200 chars); blank = "You use the <name>."
  detectMagic?: boolean;                   // using it detects magic (radius 4, section 7.4); kept only when true
}

interface ItemSpell {                      // castItem(uid): any kind of item, gear too (section 7.4)
  effect: "damage" | "poison" | "charm" | "heal" | "detectMagic";
  name?: string;                           // the spell's own name (trimmed, max 40 chars)
  dice?: string;                           // damage, poison, heal; absent = 1d6 (poison 1d4)
  damageType?: DamageType;                 // damage only; absent = magic
  range?: number;                          // cells to the target (1–12); absent = 6
  radius?: number;                         // burst round the target (0–4, absent = 0); detectMagic: its reach (0–12, absent = 4)
  charges?: number;                        // castings a new item holds (1–99); absent = 1
  text?: string;                           // the log line (max 200 chars); blank = "You cast <spell> from the <item>."
}

interface ItemThrown {                     // throwItem(uid) at the faced monster (section 7.4)
  effect: "poison" | "charm";              // poison: 1d4, then poisoned 3 of its turns; charm: follows the party for good, never attacks
  text?: string;                           // the log line when thrown (trimmed, max 200 chars); blank = "You throw the <name>."
}                                          // the item's use.empty is what lands on the floor afterwards

interface ItemGear {                       // weapons and worn items work while equipped; carried ones from the pack
  slot: "weapon" | "worn" | "carried";     // one weapon and one worn item can be in use at a time
  damage?: string;                         // weapons only: the dice a melee hit rolls while wielded ("1d8"); absent = the party's own
  damageType?: DamageType;                 // weapons only: the party's melee type while wielded; absent = its own
  resist?: DamageType;                     // damage of this type to the party is halved
  attackBonus?: number;                    // added to the party's to-hit roll (-9..9, never 0)
  damageBonus?: number;                    // added to the party's melee damage (-9..9, never 0)
  acBonus?: number;                        // positive = better: lowers the party's descending AC (-9..9, never 0)
}
```

**Value tiers** (gp used when `value` is absent; the roll jitters it by ±25% with the simulator's rng; tier 0 rolls 0 or
1): 0 junk = 0, 1 trivial = 5, 2 modest = 25, 3 valuable = 100, 4 rich = 500, 5 priceless = 2500. Loading normalises
items (tier clamped 0–5, slots 1–4, unknown kind becomes `treasure`, missing id generated; `use.heal` rounded and
clamped to 1–99, `use.text` trimmed to 200 chars, `use.detectMagic` kept only when `true`, `use.empty` trimmed and kept
only when non-empty (an unknown id is kept, and drinking it just removes the potion), and a `use` with none of them is
dropped (a `use` holding only `empty` is kept); `thrown` kept only when it's an object whose `effect` is `"poison"` or
`"charm"` (anything else drops the whole `thrown`), with `thrown.text` trimmed to 200 chars and dropped when blank;
`variableQuality` kept only when `true`; `article` kept only when it's a string, trimmed and capped at 20 chars, `""`
kept). `gear` is kept only when it is an object with a known `slot`: unknown damage types and zero or non-number bonuses
are dropped, bonuses are rounded and clamped to -9..9, and `damage` (readable dice only) and `damageType` are kept on
weapons only. `spell` is kept only when it is an object with a known `effect`: unreadable dice, defaults and fields the
effect doesn't use are dropped, and numbers are rounded and clamped.

A game can add items of its own to the catalogue without the editor: the `items` load option (section 11.3).

**The atlas catalogue.** New projects start with one catalogue item per item-sheet frame (`atlasCatalogue` in
`src/model/quality.ts`, built from `src/assets/items.json`; 164 items). The five coin frames (`gold coin`,
`few`/`some`/`lots of`/`pile of gold coins`) are left out: they draw coin piles and coin slots, which are gp, not items.
`bag of ancient coins` is an ordinary item. A frame `items/<gp> [{v} ]<name>` gives `name` (without the prefix or
`{v}`), `value` = the gp, `valueTier` from the value (≤ 2 gp = 0, < 15 = 1, < 60 = 2, < 300 = 3, < 1500 = 4, else 5),
`variableQuality` from `{v}`, `sprite` = the frame name, 1 slot, and id `item_<gp>_<name slug>`. Its `kind` is `key`
when the name ends in "key", `consumable` for a "healing potion" (`use.heal` tiny 1, small 2, medium 3, large 4, text
"You drink the potion.", and `use.empty` the matching empty bottle item: `empty glass vial`, `empty small bottle`,
`empty medium bottle`, `empty large bottle`), `consumable` for the two throwable potions (`bottle of poison`:
`thrown.effect` "poison" and `use.empty` the `empty medium bottle`; `philter of love`: `thrown.effect` "charm" and
`use.empty` the `empty philter bottle`; their `use` holds only `empty`, so they can't be drunk; the ids are in
`ATLAS_THROW`), `junk` at ≤ 3 gp, else `treasure`. Its `article` is `""` when the head noun (the last word, or the word
before " of ") is plural (ends in "s" but not "ss") or armor/armour/attire, else automatic. The list is sorted by name,
then value. Projects saved before version 5 are migrated to it when they load (section 10.1).

Any item can have a **Spell** (None / Damage / Poison / Charm / Heal / Detect magic), which adds **Spell name**,
**Charges**, **Spell dice**, **Spell type**, **Range**, **Burst** or **Reach**, and **Cast text** rows, as the effect
needs them; the list line shows its charges (`x6`). A weapon's **Damage** row takes the dice it rolls.

The **Items** panel (Project tab) edits the catalogue; it has an **Add** and an **Atlas items** button (adds the atlas
items whose sprite and id the catalogue doesn't use yet, in one change; disabled when none are missing), and item edits
are not part of undo history, like the Gameplay settings. The list shows `{v}` for variable-quality items.
Under **Name** are **Article** (Automatic / None / Custom, with a text box for Custom) and **Variable quality** (a tick
box) rows, and an example line ("a ceramic vase · a masterful ☼ceramic vase☼", the second only for variable items).
A **consumable** item also shows **Heal** (HP points shared out; 0 = no healing), **Becomes** (the empty bottle
`use.empty`), **Detect magic** and **Use text** rows, which write `use`, then **Thrown** (None / Poison / Charm, writing
`thrown`; None removes it) and, when it is set, **Throw text** (`thrown.text`). An item that isn't consumable shows
**Gear** (None / Weapon / Worn / Carried) and, when set, **Damage type** (weapons only; "(the party's own)" writes
none), **Resists** (any damage type, drowning included), **To hit**, **Damage bonus** and **AC bonus** rows, which write
`gear`; the list line shows the slot. Under **Sprite** are **Tint** (swatch picker with None and custom), **Tint
strength** (shown with a tint) and the **Effects** stack editor (the same as the Inspector's): the look is copied onto
each item instance when it is made, so after editing it restart the level to see it in play. Tint and effects are not
drawn on the list thumbnail, and do not follow level palette edits. The usage line counts loot containers' `itemIds` and
placed Item objects. The sprite picker lists the item sheet's frames (`items/<gp> <name>`, see 9.1) but not their
light-band copies.
