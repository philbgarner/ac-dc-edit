import type { ReactNode } from "react";
import type { EditorStore } from "../../model/store";
import { DEFAULT_DROPPED_FURNITURE, DROPPED_FURNITURE_PARAMS, enumOptions, type ParamSchema, type LevelCellValue } from "../../traps/registry";
import { droppedFurnitureOf, FALLING_BLOCK_PLACEHOLDER, sealPieceOf, usesPlaceholderPiece } from "../../traps/sealPiece";
import { diceRange, isValidDice } from "../../traps/dice";
import { formatTokenValue, isTokenValue, parseTokenRequirements, parseTokenValue, usedTokenKeys, type TokenValue } from "../../runtime/tokens";
import { altLook, spriteForObject, spriteForPlacedItem, type AtlasBundle } from "../../engine/placeholderAtlas";
import { FloatInput, IntInput, TextInput } from "../controls/Inputs";
import { Row } from "../controls/Panel";
import { Checkbox } from "../controls/Checkbox";
import { DamageTypeChecks } from "../controls/DamageTypeChecks";
import { SpritePicker, SpriteThumb } from "../controls/SpritePicker";
import { PaletteColorPicker } from "../controls/PaletteColorPicker";
import { normaliseHex } from "../controls/paletteColor";
import { ANY_FLUID, effectiveFluids } from "../../model/fluids";
import { levelCue, musicAreaOptions, musicOf } from "../../model/music";
import { DialogueField } from "../dialogueFlow/DialogueField";
import { Select } from "../controls/Select";
import { SoundField } from "../audio/SoundField";
import { AddRow } from "../controls/AddRow";
import base from "../../styles/base.module.css";

interface ParamFieldProps {
  param: ParamSchema;
  value: unknown;
  onChange: (v: unknown) => void;
  store: EditorStore;
  objectId: string;
  atlas: AtlasBundle | null;
  /** Shown after the field's input (enum and sprite fields), e.g. a small action button. */
  extra?: ReactNode;
  /** Greyed out: the value doesn't apply right now (ParamSchema.enabledWhen). Enum, bool and int fields. */
  disabled?: boolean;
  /** Sprite fields: what a blank value draws, when it isn't the object's own placeholder (nested dropped furniture). */
  blank?: { label: string; sprite: string };
  /** The selected objects' values differ (multi-select Inspector): the field shows "mixed" until set. */
  mixed?: boolean;
}

export function ParamField({ param, value: rawValue, onChange, store, objectId, atlas, extra, disabled, blank: blankOverride, mixed }: ParamFieldProps) {
  const p = param;
  const value = mixed ? undefined : rawValue;
  switch (p.type) {
    case "damageTypes":
      return <DamageTypeChecks label={p.label} title={p.help} options={p.options ?? []} value={value} onChange={onChange} mixed={mixed} />;
    case "bool":
      return (
        <Row label={p.label} title={p.help}>
          <Checkbox checked={value === true} disabled={disabled} onChange={onChange} mixed={mixed} />
        </Row>
      );
    case "int":
      return (
        <Row label={p.label} title={p.help}>
          <IntInput value={typeof value === "number" ? value : (p.default as number)} min={p.min} max={p.max} onChange={onChange} disabled={disabled} mixed={mixed} />
        </Row>
      );
    case "float":
      return (
        <Row label={p.label} title={p.help}>
          <FloatInput value={typeof value === "number" ? value : (p.default as number)} min={p.min} max={p.max} step={p.step} onChange={onChange} disabled={disabled} mixed={mixed} />
        </Row>
      );
    case "enum":
      return (
        <Row label={p.label} title={p.help} extra={extra}>
          <Select className={base.grow} value={String(value ?? p.default)} options={enumOptions(p, value)} onChange={onChange} disabled={disabled} mixed={mixed} />
        </Row>
      );
    case "fluid": {
      // A fluid type from the project's list; a saved id that is no longer there plays as water (shown, not rewritten).
      const types = effectiveFluids(store.project);
      const v = String(value ?? p.default);
      const known = types.some((t) => t.id === v) || (p.anyOption === true && v === ANY_FLUID);
      return (
        <Row label={p.label} title={p.help ?? "Fluid types are set in the Fluids panel"} extra={extra}>
          <Select
            className={base.grow} value={v} onChange={onChange} disabled={disabled} mixed={mixed}
            options={[
              ...(!mixed && !known ? [{ value: v, label: p.anyOption ? `${v} (missing type, never fires)` : `${v} (missing type, uses water)` }] : []),
              ...(p.anyOption ? [{ value: ANY_FLUID, label: "Any fluid" }] : []),
              ...types.map((t) => ({ value: t.id, label: t.name })),
            ]}
          />
        </Row>
      );
    }
    case "color": {
      // #rrggbb picked from the level palette, or any hex through "custom...".
      // An optional colour (tint) can be unset: its "None" cell stores "".
      const hex = normaliseHex(value) ?? (p.optional ? undefined : normaliseHex(p.default));
      return (
        <Row label={p.label} title={p.help}>
          <PaletteColorPicker value={hex} onChange={(h) => (h !== undefined ? onChange(h) : p.optional && onChange(""))} palette={store.activePalette} mixed={mixed} disabled={disabled} allowNone={p.optional} noneLabel="None" />
        </Row>
      );
    }
    case "dice": {
      const range = mixed ? null : diceRange(String(value ?? ""));
      // A blank-able dice field (a rest point's Heal): blank is valid and reads "full".
      const blank = !mixed && !!p.allowBlank && !String(value ?? "").trim();
      return (
        <Row label={p.label} title={p.help ?? "Dice: NdM±K, e.g. 2d6, 1d4+1, or a flat number"}>
          <TextInput value={String(value ?? p.default)} onChange={onChange} validate={(t) => (!!p.allowBlank && !t.trim()) || isValidDice(t)} mixed={mixed} />
          <span className={base.muted}>{blank ? p.blankLabel ?? "full" : range ? `${range[0]}–${range[1]}` : ""}</span>
        </Row>
      );
    }
    case "text": {
      const tokenErrors = (p.key === "keyTokens" || p.key === "condition") && !mixed ? parseTokenRequirements(value).errors : [];
      return (
        <>
          <Row label={p.label} title={p.help}>
            <TextInput value={String(value ?? "")} onChange={onChange} mixed={mixed} />
          </Row>
          {tokenErrors.length > 0 && <div className={base.warn}>Can't read: {tokenErrors.join(", ")} (use name, name=value or name&gt;=n)</div>}
        </>
      );
    }
    case "sound":
      return (
        <Row label={p.label} title={p.help}>
          <SoundField store={store} value={String(value ?? "")} onChange={onChange} mixed={mixed} />
        </Row>
      );
    case "musicArea": {
      const name = musicOf(value);
      return (
        <Row label={p.label} title={p.help} extra={extra}>
          <Select className={base.grow} value={name} options={musicAreaOptions(levelCue(store.project.music, store.level), name)} onChange={onChange} disabled={disabled} mixed={mixed} />
        </Row>
      );
    }
    case "tokenMap": {
      const map: Record<string, TokenValue> = value && typeof value === "object" && !Array.isArray(value)
        ? Object.fromEntries(Object.entries(value).filter(([, v]) => isTokenValue(v)))
        : {};
      return <TokenMapField label={p.label} help={p.help} map={map} onChange={onChange} used={usedTokenKeys(store.project.levels)} />;
    }
    case "sprite": {
      // Blank = the object's placeholder; show the sprite that will actually be drawn.
      const o = store.level.objects.find((k) => k.id === objectId);
      const blank = o && { ...o, props: { ...o.props, [p.key]: "" } };
      // Blades: the extra frames' blank choice is their own placeholder, not the untriggered sprite.
      const bladeFrame = p.key === "midSprite" ? 1 : p.key === "extendedSprite" ? 2 : undefined;
      // A placed Item's blank sprite is its catalogue item's (or the coin pile's) own art.
      const has = (n: string) => !!atlas?.packed.getByName(n);
      const blankSprite = blankOverride ? blankOverride.sprite : !blank ? "" : (blank.kind === "item" ? spriteForPlacedItem(blank, (id) => store.itemById(id), has, store.coins)
        : spriteForObject(blank, altLook(blank)?.key === p.key, bladeFrame, { editor: true })) ?? "";
      const isAxe = o?.trapType === "axeBlade";
      // Blank is not "none": none (null) draws nothing, blank draws the default art or placeholder.
      const blankLabel = blankOverride ? blankOverride.label
        : isAxe ? (bladeFrame ? "(default art)" : "(nothing at rest)") : o?.trapType === "tripwire" ? "(line)" : o?.kind === "item" ? "(item's own)" : "(placeholder)";
      const noSprite = !mixed && value === null;
      return (
        <Row label={p.label} title={p.help ?? "Atlas sprite name (blank = placeholder)"} extra={extra}>
          <SpritePicker
            store={store} atlas={atlas} names={atlas?.spriteNames ?? []} value={noSprite ? "" : String(value ?? "")} onChange={onChange}
            blankLabel={blankLabel} blankSprite={blankSprite} title={p.label} mixed={mixed}
            none={p.noNone ? undefined : { active: noSprite && !mixed, onPick: () => onChange(null) }}
          />
        </Row>
      );
    }
    case "itemList": {
      const ids = Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
      return (
        <div title={p.help}>
          <Row label={p.label}>
            <Select
              className={base.grow} value="" onChange={(id) => id && onChange([...ids, id])}
              options={[
                { value: "", label: mixed ? "mixed (adding sets this list on all)" : store.project.items.length ? "Add item..." : "(no items; use the Items panel)" },
                ...store.project.items.map((i) => ({ value: i.id, label: i.name })),
              ]}
            />
          </Row>
          {ids.map((id, n) => {
            const def = store.itemById(id);
            return (
              <div key={`${id}:${n}`} className={base.row}>
                {def ? <SpriteThumb atlas={atlas} name={def.sprite} size={20} /> : null}
                <span className={base.grow}>{def ? def.name : <span className={base.warn}>missing item</span>}</span>
                {def && <span className={base.muted}>T{def.valueTier} · {def.slots}sl</span>}
                <button onClick={() => onChange(ids.filter((_, k) => k !== n))} title="Remove">✕</button>
              </div>
            );
          })}
        </div>
      );
    }
    case "item": {
      const id = typeof value === "string" ? value : "";
      const def = id ? store.itemById(id) : undefined;
      return (
        <Row label={p.label} title={p.help}>
          {def ? <SpriteThumb atlas={atlas} name={def.sprite} size={20} /> : null}
          <Select
            className={base.grow} value={id} onChange={onChange} mixed={mixed}
            options={[
              { value: "", label: p.blankLabel ?? "(coins)" },
              ...(id && !def ? [{ value: id, label: "missing item" }] : []),
              ...store.project.items.map((i) => ({ value: i.id, label: i.name })),
            ]}
          />
        </Row>
      );
    }
    case "room": {
      // A room of this level; a saved id that isn't one is listed (and stays selected) until changed.
      const rooms = Object.values(store.level.rooms).sort((a, b) => a.id - b.id);
      const v = typeof value === "number" ? value : 0;
      const known = v === 0 || rooms.some((r) => r.id === v);
      return (
        <Row label={p.label} title={p.help}>
          <Select
            className={base.grow} value={v} onChange={onChange} disabled={disabled}
            options={[
              { value: 0, label: "(none)" },
              ...(known ? [] : [{ value: v, label: `(missing room ${v})` }]),
              ...rooms.map((r) => ({ value: r.id, label: `${r.id}: ${r.name || r.type}` })),
            ]}
          />
        </Row>
      );
    }
    case "dialogue":
      return <DialogueField store={store} objectId={objectId} value={value} onChange={onChange} />;
    case "furniture":
      return <FurnitureField param={p} value={value} onChange={onChange} store={store} objectId={objectId} atlas={atlas} />;
    case "levelCell": {
      const v = value as LevelCellValue | null | undefined;
      const lvl = v ? store.levelById(v.levelId) : undefined;
      return (
        <Row label={p.label} title={p.help}>
          <span className={base.grow}>
            {v ? (lvl ? `${lvl.name} (${v.x}, ${v.z})` : <span className={base.warn}>missing level</span>) : <span className={base.muted}>not set</span>}
          </span>
          <button onClick={() => store.beginPick(objectId, p.key)} title="Click a cell on the map (any level)">Pick</button>
          {v && <button onClick={() => onChange(null)} title="Clear">✕</button>}
        </Row>
      );
    }
  }
}

/**
 * A falling block's Dropped furniture: None (`null`) or Furniture, then (with Furniture) a placed
 * decoration's fields plus Name, each greyed out by its enabledWhen against the furniture's own props.
 */
function FurnitureField({ param: p, value, onChange, store, objectId, atlas }: Pick<ParamFieldProps, "param" | "value" | "onChange" | "store" | "objectId" | "atlas">) {
  const block = store.level.objects.find((k) => k.id === objectId);
  const f = block ? droppedFurnitureOf({ ...block, props: { ...block.props, furniture: value } }) : null;
  const piece = block && f ? sealPieceOf({ ...block, props: { ...block.props, furniture: f } }) : null;
  const trapSprite = typeof block?.props.sprite === "string" ? block.props.sprite.trim() : "";
  const shown = piece && typeof piece.props.sprite === "string" ? piece.props.sprite : "";
  const blanks: Record<string, { label: string; sprite: string }> = {
    sprite: trapSprite ? { label: "(trap's sprite)", sprite: trapSprite } : { label: "(placeholder)", sprite: FALLING_BLOCK_PLACEHOLDER },
    damagedSprite: { label: "(normal sprite)", sprite: shown },
    lowHpSprite: { label: "(normal sprite)", sprite: shown },
    destroyedSprite: { label: "(disappears)", sprite: "" },
  };
  return (
    <div title={p.help}>
      <Row label={p.label} title={p.help}>
        <Select
          className={base.grow} value={f ? "furniture" : "none"} onChange={(k) => onChange(k === "none" ? null : structuredClone(DEFAULT_DROPPED_FURNITURE))}
          options={[{ value: "none", label: "None" }, { value: "furniture", label: "Furniture" }]}
        />
      </Row>
      {f && (
        <>
          <div className={base.palGroup}>Dropped furniture</div>
          {DROPPED_FURNITURE_PARAMS.map((q) => (
            <ParamField
              key={q.key} param={q} value={f[q.key]} store={store} objectId={objectId} atlas={atlas}
              onChange={(v) => onChange({ ...f, [q.key]: v })}
              disabled={q.enabledWhen ? !q.enabledWhen({ props: f }) : false}
              blank={blanks[q.key]}
            />
          ))}
          {block && usesPlaceholderPiece({ ...block, props: { ...block.props, furniture: f } }) && (
            <div className={base.help}>Uses the placeholder sprite; set a Sprite so it shows with a custom atlas.</div>
          )}
        </>
      )}
    </div>
  );
}

/** The player start's starting tokens: one row per key (value text goes through parseTokenValue), plus the keys the project uses. */
function TokenMapField({ label, help, map, onChange, used }: { label: string; help?: string; map: Record<string, TokenValue>; onChange: (v: Record<string, TokenValue>) => void; used: string[] }) {
  const keys = Object.keys(map);
  const has = (key: string) => Object.prototype.hasOwnProperty.call(map, key.trim());
  const add = (key: string) => { if (key.trim() && !has(key)) onChange({ ...map, [key.trim()]: true }); };
  const unused = used.filter((k) => !Object.prototype.hasOwnProperty.call(map, k));
  return (
    <div title={help}>
      <div className={base.palGroup}>{label}</div>
      {keys.length === 0 && <div className={base.muted}>No starting tokens.</div>}
      {keys.map((k) => (
        <div key={k} className={base.row}>
          <span className={base.grow} title={k}>{k}</span>
          <TextInput value={formatTokenValue(map[k])} onChange={(t) => onChange({ ...map, [k]: parseTokenValue(t) })} />
          <button onClick={() => { const next = { ...map }; delete next[k]; onChange(next); }} title="Remove">✕</button>
        </div>
      ))}
      <AddRow placeholder="new token name" button="Add" onAdd={add} canAdd={(t) => !has(t)} enter />
      <div className={base.help}>Values: true/false, a number or text.</div>
      <div className={base.palGroup}>Used in this project</div>
      {unused.length === 0 ? <div className={base.muted}>{used.length ? "All already added." : "No setters or token doors yet."}</div> : (
        <div className={base.list}>
          {unused.map((k) => (
            <div key={k} className={base.listItem} onClick={() => add(k)} title="Add as a starting token">
              <span className={base.grow}>{k}</span>
              <span className={base.muted}>add</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
