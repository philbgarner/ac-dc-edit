import { useState } from "react";
import type { EditorStore } from "../../model/store";
import type { ItemDef, ItemGear, ItemKind, ItemSpell } from "../../model/types";
import { DAMAGE_TYPES, PICKABLE_DAMAGE_TYPES, type DamageType } from "../../model/damage";
import { MAX_GEAR_BONUS } from "../../model/gear";
import { isValidDice } from "../../traps/dice";
import { DETECT_MAGIC_RADIUS } from "../../traps/detectMagic";
import { DEFAULT_SPELL_DAMAGE_TYPE, fullCharges, MAX_SPELL_BURST, MAX_SPELL_CHARGES, MAX_SPELL_NAME, MAX_SPELL_RANGE, spellDice, spellNeedsTarget, spellRange, spellRolls } from "../../model/spells";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { ITEM_KINDS, MAX_ARTICLE, MAX_HEAL, MAX_SLOTS, TIER_LABELS, TIER_VALUES, type ValueTier } from "../../model/items";
import { autoArticle, itemDisplayName } from "../../model/quality";
import { Checkbox } from "../controls/Checkbox";
import { Row } from "../controls/Panel";
import { FloatInput, IntInput, TextInput } from "../controls/Inputs";
import { EffectStackList } from "../objects/EffectStackEditor";
import { PaletteColorPicker } from "../controls/PaletteColorPicker";
import { SpritePicker, SpriteThumb } from "../controls/SpritePicker";
import { Select } from "../controls/Select";
import { NumberRow } from "../controls/NumberRow";
import { Section } from "../controls/Section";
import { isSectionOpen } from "../../model/layoutPrefs";
import base from "../../styles/base.module.css";

const TIERS: ValueTier[] = [0, 1, 2, 3, 4, 5];

/** The project's item catalogue (Project.items); loot containers pick from it by id. */
export default function ItemsPanel({ store, atlas }: { store: EditorStore; atlas: AtlasBundle | null }) {
  const items = store.project.items;
  const [selId, setSelId] = useState<string | null>(null);
  const sel = items.find((i) => i.id === selId) ?? null;
  const missingAtlas = store.missingAtlasItems().length;
  const set = (patch: Partial<ItemDef>) => sel && store.updateItem(sel.id, patch);
  const setGear = (patch: Partial<ItemGear>) => sel?.gear && set({ gear: { ...sel.gear, ...patch } });
  const setSpell = (patch: Partial<ItemSpell>) => sel?.spell && set({ spell: { ...sel.spell, ...patch } });
  const used = sel ? store.itemUsage(sel.id) : 0;

  return (
    <Section
      title="Items" summary={items.length} open={isSectionOpen(store.layout, "project.items")} onToggle={(open) => store.setSectionOpen("project.items", open)}
      extra={
        <>
          <button onClick={() => { setSelId(store.addItem().id); store.setSectionOpen("project.items", true); }} title="Add a new item">Add</button>
          <button
            disabled={!missingAtlas}
            onClick={() => store.addAtlasItems()}
            title={missingAtlas
              ? `Add the ${missingAtlas} item-atlas item${missingAtlas === 1 ? "" : "s"} the catalogue doesn't have yet (matched by sprite and id)`
              : "Every item-atlas item is already in the catalogue"}
          >Atlas items</button>
        </>
      }
    >
      {!items.length && <div className={base.help}>No items yet. Add some, then pick them in a loot container's Items list.</div>}
      <div className={base.list}>
        {items.map((i) => (
          <div key={i.id} className={`${base.listItem} ${i.id === selId ? base.listItemActive : ""}`} onClick={() => setSelId(i.id)}>
            <SpriteThumb atlas={atlas} name={i.sprite} size={24} />
            <span className={base.grow}>{i.name}</span>
            <span className={base.muted}>{i.variableQuality ? "{v} · " : ""}{i.gear && i.kind !== "consumable" ? i.gear.slot : i.kind}{i.spell ? ` · x${fullCharges(i.spell)}` : ""} · T{i.valueTier} · {i.slots}sl</span>
          </div>
        ))}
      </div>
      {sel && (
        <>
          <Row label="Name"><TextInput value={sel.name} onChange={(v) => set({ name: v })} /></Row>
          <Row label="Article" title="Automatic = &quot;a&quot; or &quot;an&quot; from the next word; None for plural or mass names (&quot;gold bars&quot;); Custom is used as written (&quot;some&quot;, &quot;a pair of&quot;)">
            <Select
              className={base.grow}
              value={sel.article === undefined ? "auto" : sel.article === "" ? "none" : "custom"}
              options={[{ value: "auto", label: "Automatic (a / an)" }, { value: "none", label: "None" }, { value: "custom", label: "Custom" }]}
              onChange={(k) => set({ article: k === "auto" ? undefined : k === "none" ? "" : autoArticle(sel.name) })}
            />
            {sel.article !== undefined && sel.article !== "" && (
              <TextInput value={sel.article} validate={(v) => v.trim().length > 0 && v.trim().length <= MAX_ARTICLE} onChange={(v) => set({ article: v })} />
            )}
          </Row>
          <Row label="Variable quality" title="Rolls a quality when it spawns; deeper levels roll better ones">
            <Checkbox checked={!!sel.variableQuality} onChange={(on) => set({ variableQuality: on })} />
          </Row>
          <div className={base.help}>
            {itemDisplayName({ baseName: sel.name, article: sel.article })}
            {sel.variableQuality && ` · ${itemDisplayName({ baseName: sel.name, article: sel.article, quality: "masterful" })}`}
          </div>
          <Row label="Sprite" title="Atlas sprite (blank = the game's fallback by kind)">
            <SpritePicker
              store={store} atlas={atlas} names={atlas?.spriteNames ?? []} value={sel.sprite} onChange={(v) => set({ sprite: v })}
              blankLabel="(none)" blankSprite="" title="Item sprite"
            />
          </Row>
          <Row label="Tint" title="Multiplies the sprite's colours; copied onto every instance (floor, spilled loot, the host's inventory payload). A placed Item's own tint replaces it">
            <PaletteColorPicker
              value={sel.tint} onChange={(h) => set(h === undefined ? { tint: undefined, tintStrength: undefined } : { tint: h })}
              palette={store.activePalette} allowNone noneLabel="None"
            />
          </Row>
          {sel.tint && (
            <Row label="Tint strength" title="0 to 1: how far the sprite's colours move to the tint (1 = full)">
              <FloatInput value={sel.tintStrength ?? 1} min={0} max={1} step={0.05} onChange={(v) => set({ tintStrength: v })} />
            </Row>
          )}
          <EffectStackList palette={store.activePalette} stack={sel.effects ?? []} onWrite={(clean) => set({ effects: clean.length ? clean : undefined })} />
          <div className={base.help}>The host decides what it can draw: an inventory icon may show only the tint. Edits show in play after restarting the level.</div>
          <Row label="Kind">
            <Select<ItemKind> className={base.grow} value={sel.kind} options={ITEM_KINDS.map((k) => ({ value: k, label: k }))} onChange={(kind) => set({ kind })} />
          </Row>
          {sel.kind === "consumable" && (
            <>
              <NumberRow
                label="Heal" title="Using it adds this many HP to the party's pool, capped at max HP (0 = no healing; with no Detect magic either, it can't be used)" unit="HP"
                value={sel.use?.heal ?? 0} min={0} max={MAX_HEAL} onChange={(v) => set({ use: { ...sel.use, heal: v } })}
              />
              <Row label="Becomes" title="What's left in the pack when it is used up (an empty bottle). Blank = nothing">
                <Select
                  className={base.grow} value={sel.use?.empty ?? ""} onChange={(id) => set({ use: { ...sel.use, empty: id || undefined } })}
                  options={[
                    { value: "", label: "(nothing)" },
                    ...[...items].filter((i) => i.id !== sel.id).sort((a, b) => Number(b.kind === "junk") - Number(a.kind === "junk")).map((i) => ({ value: i.id, label: i.name })),
                    ...(sel.use?.empty && !items.some((i) => i.id === sel.use?.empty) ? [{ value: sel.use.empty, label: `${sel.use.empty} (missing)` }] : []),
                  ]}
                />
              </Row>
              <Row label="Detect magic" title="Using it detects magic within 4 cells in sight: opens illusory walls revealed by detect magic, spots hidden magical traps and sees through magical illusory monsters">
                <Checkbox checked={sel.use?.detectMagic === true} onChange={(on) => set({ use: { ...sel.use, detectMagic: on } })} />
              </Row>
              <Row label="Use text" title="The log line when it's used (blank = &quot;You use the <name>.&quot;)">
                <TextInput value={sel.use?.text ?? ""} placeholder={`You use the ${sel.name}.`} onChange={(v) => set({ use: { ...sel.use, text: v } })} />
              </Row>
              <Row label="Thrown" title="Throwing it at the faced monster: Poison (1d4, then 1 a turn for 3 of its turns) or Charm (it follows the party for good and never attacks). Becomes is what lands on the floor">
                <Select<"" | "poison" | "charm">
                  className={base.grow}
                  value={sel.thrown?.effect ?? ""}
                  options={[{ value: "", label: "None" }, { value: "poison", label: "Poison" }, { value: "charm", label: "Charm" }]}
                  onChange={(effect) => set({ thrown: effect ? { ...sel.thrown, effect } : undefined })}
                />
              </Row>
              {sel.thrown && (
                <Row label="Throw text" title="The log line when it's thrown (blank = &quot;You throw the <name>.&quot;)">
                  <TextInput value={sel.thrown.text ?? ""} placeholder={`You throw the ${sel.name}.`} onChange={(v) => sel.thrown && set({ thrown: { ...sel.thrown, text: v } })} />
                </Row>
              )}
            </>
          )}
          {sel.kind !== "consumable" && (
            <>
              <Row label="Gear" title="Weapon and Worn work while equipped (one of each; using the item equips it). Carried works from the pack">
                <Select<"" | ItemGear["slot"]>
                  className={base.grow}
                  value={sel.gear?.slot ?? ""}
                  options={[{ value: "", label: "None" }, { value: "weapon", label: "Weapon" }, { value: "worn", label: "Worn" }, { value: "carried", label: "Carried" }]}
                  onChange={(slot) => set({ gear: slot ? { ...sel.gear, slot } : undefined })}
                />
              </Row>
              {sel.gear && (
                <>
                  {sel.gear.slot === "weapon" && (
                    <Row label="Damage" title="The dice a melee hit rolls while wielded, such as 1d8 or 2d4+1 (blank = the party's own)">
                      <TextInput value={sel.gear.damage ?? ""} placeholder="(the party's own)" validate={(v) => v.trim() === "" || isValidDice(v)} onChange={(v) => setGear({ damage: v.trim() || undefined })} />
                    </Row>
                  )}
                  {sel.gear.slot === "weapon" && (
                    <Row label="Damage type" title="The type of the party's melee damage while wielded">
                      <Select<string>
                        className={base.grow}
                        value={sel.gear.damageType ?? ""}
                        options={[
                          { value: "", label: "(the party's own)" },
                          ...[...new Set<string>([...PICKABLE_DAMAGE_TYPES, ...(sel.gear.damageType ? [sel.gear.damageType] : [])])].map((d) => ({ value: d, label: d })),
                        ]}
                        onChange={(d) => setGear({ damageType: d ? (d as DamageType) : undefined })}
                      />
                    </Row>
                  )}
                  <Row label="Resists" title="Damage of this type to the party is halved, rounded down, at least 1. Doesn't stack">
                    <Select<string>
                      className={base.grow}
                      value={sel.gear.resist ?? ""}
                      options={[{ value: "", label: "None" }, ...DAMAGE_TYPES.map((d) => ({ value: d as string, label: d }))]}
                      onChange={(d) => setGear({ resist: d ? (d as DamageType) : undefined })}
                    />
                  </Row>
                  <NumberRow label="To hit" unit="" title="Added to the party's to-hit roll" value={sel.gear.attackBonus ?? 0} min={-MAX_GEAR_BONUS} max={MAX_GEAR_BONUS} onChange={(v) => setGear({ attackBonus: v })} />
                  <NumberRow label="Damage bonus" unit="" title="Added to the party's melee damage" value={sel.gear.damageBonus ?? 0} min={-MAX_GEAR_BONUS} max={MAX_GEAR_BONUS} onChange={(v) => setGear({ damageBonus: v })} />
                  <NumberRow label="AC bonus" unit="" title="Positive is better: it lowers the party's AC" value={sel.gear.acBonus ?? 0} min={-MAX_GEAR_BONUS} max={MAX_GEAR_BONUS} onChange={(v) => setGear({ acBonus: v })} />
                </>
              )}
            </>
          )}
          <Row label="Spell" title="The magic in it, cast from the pack: at a monster in sight (Damage, Poison, Charm) or on the party (Heal, Detect magic). Each casting takes a charge">
            <Select<"" | ItemSpell["effect"]>
              className={base.grow}
              value={sel.spell?.effect ?? ""}
              options={[
                { value: "", label: "None" }, { value: "damage", label: "Damage" }, { value: "poison", label: "Poison" }, { value: "charm", label: "Charm" },
                { value: "heal", label: "Heal" }, { value: "detectMagic", label: "Detect magic" },
              ]}
              onChange={(effect) => set({ spell: effect ? { ...sel.spell, effect } : undefined })}
            />
          </Row>
          {sel.spell && (
            <>
              <Row label="Spell name" title="The spell's own name, used in the log">
                <TextInput value={sel.spell.name ?? ""} placeholder="fire bolt" validate={(v) => v.trim().length <= MAX_SPELL_NAME} onChange={(v) => setSpell({ name: v })} />
              </Row>
              <NumberRow
                label="Charges" unit="" title="Castings a new one holds. With none left a consumable is used up (it leaves its Becomes item); anything else stays, spent"
                value={fullCharges(sel.spell)} min={1} max={MAX_SPELL_CHARGES} onChange={(v) => setSpell({ charges: v })}
              />
              {spellRolls(sel.spell.effect) && (
                <Row label="Spell dice" title="The damage or healing it rolls, such as 2d6">
                  <TextInput value={sel.spell.dice ?? ""} placeholder={spellDice({ effect: sel.spell.effect })} validate={(v) => v.trim() === "" || isValidDice(v)} onChange={(v) => setSpell({ dice: v.trim() || undefined })} />
                </Row>
              )}
              {sel.spell.effect === "damage" && (
                <Row label="Spell type" title="The type of its damage">
                  <Select<DamageType>
                    className={base.grow} value={sel.spell.damageType ?? DEFAULT_SPELL_DAMAGE_TYPE}
                    options={DAMAGE_TYPES.map((d) => ({ value: d, label: d }))} onChange={(damageType) => setSpell({ damageType })}
                  />
                </Row>
              )}
              {spellNeedsTarget(sel.spell.effect) && (
                <>
                  <NumberRow label="Range" unit="cells" title="How far away its target can be" value={spellRange(sel.spell)} min={1} max={MAX_SPELL_RANGE} onChange={(v) => setSpell({ range: v })} />
                  <NumberRow label="Burst" unit="cells" title="Hostile monsters this close to the target are hit too (0 = the target only)" value={sel.spell.radius ?? 0} min={0} max={MAX_SPELL_BURST} onChange={(v) => setSpell({ radius: v })} />
                </>
              )}
              {sel.spell.effect === "detectMagic" && (
                <NumberRow label="Reach" unit="cells" title="How far it detects magic" value={sel.spell.radius ?? DETECT_MAGIC_RADIUS} min={0} max={MAX_SPELL_RANGE} onChange={(v) => setSpell({ radius: v })} />
              )}
              <Row label="Cast text" title="The log line when it's cast (blank = &quot;You cast <spell> from the <item>.&quot;)">
                <TextInput value={sel.spell.text ?? ""} placeholder={`You cast ${sel.spell.name ?? "it"} from the ${sel.name}.`} onChange={(v) => setSpell({ text: v })} />
              </Row>
            </>
          )}
          <Row label="Value tier" title="The player-facing value hint">
            <Select<ValueTier> className={base.grow} value={sel.valueTier} options={TIERS.map((t) => ({ value: t, label: `${t} - ${TIER_LABELS[t]}` }))} onChange={(valueTier) => set({ valueTier })} />
          </Row>
          <Row label="Slots" title="Inventory slots; 2 = bulky">
            <IntInput value={sel.slots} min={1} max={MAX_SLOTS} onChange={(v) => set({ slots: v })} />
          </Row>
          <Row label="Exact value" title="Hidden from the player. Blank = derived from the tier when rolled">
            <TextInput
              value={sel.value === undefined ? "" : String(sel.value)}
              placeholder={`~${TIER_VALUES[sel.valueTier]} gp (from tier)`}
              validate={(v) => v.trim() === "" || (/^\d+$/.test(v.trim()))}
              onChange={(v) => set({ value: v.trim() === "" ? undefined : parseInt(v, 10) })}
            />
            <span className={base.muted}>gp</span>
          </Row>
          <Row label="Notes"><TextInput value={sel.notes ?? ""} onChange={(v) => set({ notes: v })} /></Row>
          <div className={base.help}>
            Used {used} time{used === 1 ? "" : "s"} (loot containers and placed items).
            {used > 0 && " Deleting it leaves a \"missing item\" warning there, and placed copies vanish from play."}
          </div>
          <div className={base.row}>
            <button onClick={() => { const d = store.duplicateItem(sel.id); if (d) setSelId(d.id); }}>Duplicate</button>
            <button
              onClick={() => {
                if (used > 0 && !window.confirm(`"${sel.name}" is used ${used} time(s) by loot or placed items. Delete anyway?`)) return;
                store.removeItem(sel.id);
                setSelId(null);
              }}
            >Delete</button>
          </div>
        </>
      )}
    </Section>
  );
}
