import { useState } from "react";
import type { EditorStore } from "../../model/store";
import type { PlacedObject } from "../../model/types";
import {
  EFFECT_SCHEMA, EFFECT_TYPES, MAX_EFFECTS, defaultEffect, effectsOf, isEffectType, moveEffectTo, nextEffectId, normaliseEffects,
  patchEffectParams, removeEffect, setEffectEnabledIn, type EffectParamSpec, type EffectTypeSpec, type SpriteEffect,
} from "../../model/spriteEffects";
import { Checkbox } from "../controls/Checkbox";
import { Row } from "../controls/Panel";
import { FloatInput, IntInput } from "../controls/Inputs";
import { PaletteColorPicker } from "../controls/PaletteColorPicker";
import { Select } from "../controls/Select";
import { ItemButtons } from "../controls/ItemButtons";
import base from "../../styles/base.module.css";

/** Step of a float setting's input: finer for small ranges. */
const stepOf = (spec: { min: number; max: number }) => (spec.max - spec.min <= 1 ? 0.01 : spec.max - spec.min <= 2 ? 0.05 : 0.1);

/** One setting's input, built from the schema. */
function EffectField({ spec, value, onChange, palette }: { spec: EffectParamSpec; value: unknown; onChange: (v: unknown) => void; palette: readonly string[] }) {
  const label = "unit" in spec && spec.unit ? `${spec.label} (${spec.unit})` : spec.label;
  switch (spec.kind) {
    case "int":
      return <Row label={label}><IntInput value={typeof value === "number" ? value : spec.default} min={spec.min} max={spec.max} onChange={onChange} /></Row>;
    case "float":
      return <Row label={label}><FloatInput value={typeof value === "number" ? value : spec.default} min={spec.min} max={spec.max} step={stepOf(spec)} onChange={onChange} /></Row>;
    case "colour":
      return <Row label={label}><PaletteColorPicker value={typeof value === "string" ? value : spec.default} onChange={(h) => h !== undefined && onChange(h)} palette={palette} /></Row>;
    case "choice":
      return (
        <Row label={label}>
          <Select className={base.grow} value={typeof value === "string" ? value : spec.default} options={spec.options.map((v) => ({ value: v, label: v }))} onChange={onChange} />
        </Row>
      );
    case "bool":
      return <Row label={label}><Checkbox checked={value === true} onChange={onChange} /></Row>;
  }
}

/**
 * The settings fields of one effect, built from its schema (`schema`: EFFECT_SCHEMA or
 * DEATH_EFFECT_SCHEMA params), in schema order. `onChange` gets the key and its new raw value; the
 * caller cleans it (patchEffectParams / patchDeathParams).
 */
export function EffectParamFields({ schema, params, palette, onChange }: {
  schema: EffectTypeSpec["params"];
  params: Readonly<Record<string, unknown>>;
  palette: readonly string[];
  onChange: (key: string, value: unknown) => void;
}) {
  return (
    <>
      {Object.entries(schema).map(([key, p]) => (
        <EffectField key={key} spec={p} value={params[key]} palette={palette} onChange={(v) => onChange(key, v)} />
      ))}
    </>
  );
}

/**
 * The sprite effect stack of one billboard object (`props.effects`): add, switch on/off, reorder,
 * remove and tune effects. Every change writes the whole cleaned stack as one undo step.
 */
export default function EffectStackEditor({ store, o }: { store: EditorStore; o: PlacedObject }) {
  const write = (clean: SpriteEffect[]) => {
    if (clean.length) store.updateProps(o.id, { effects: clean }, "edit effects");
    else {
      const { effects: _gone, ...rest } = o.props;
      void _gone;
      store.updateObject(o.id, { props: rest }, "edit effects");
    }
  };
  return <EffectStackList palette={store.activePalette} stack={effectsOf(o)} onWrite={write} />;
}

/** The same editor over any stack (an item def's): `onWrite` gets the whole cleaned stack ([] = none left). */
export function EffectStackList({ palette, stack, onWrite }: { palette: readonly string[]; stack: readonly SpriteEffect[]; onWrite: (clean: SpriteEffect[]) => void }) {
  const [open, setOpen] = useState<ReadonlySet<string>>(() => new Set());
  const write = (next: readonly SpriteEffect[]) => onWrite(normaliseEffects(next));
  const toggleOpen = (id: string) => setOpen((s) => {
    const n = new Set(s);
    if (n.has(id)) n.delete(id); else n.add(id);
    return n;
  });
  const add = (type: string) => {
    if (!isEffectType(type) || stack.length >= MAX_EFFECTS) return;
    const e = defaultEffect(type, nextEffectId(stack));
    setOpen((s) => new Set(s).add(e.id));
    write([...stack, e]);
  };

  return (
    <>
      <div className={base.palGroup}>Effects</div>
      {stack.length > 0 && (
        <div className={base.help}>
          Applied top to bottom: each effect works on the result of the ones above it (wobble then outline: the outline follows the wobble; outline then wobble: the outline wobbles too; dissolve then outline: the holes are outlined).
        </div>
      )}
      {stack.map((e, i) => {
        const spec = EFFECT_SCHEMA[e.type];
        const folded = !open.has(e.id);
        return (
          <div key={e.id} className={base.fxEntry}>
            <div className={base.row}>
              <button className={base.miniBtn} title={folded ? "Show settings" : "Hide settings"} onClick={() => toggleOpen(e.id)}>{folded ? "▸" : "▾"}</button>
              <Checkbox checked={e.enabled} title="On / off (settings are kept)" onChange={(on) => write(setEffectEnabledIn(stack, e.id, on))} />
              <span className={`${base.grow} ${e.enabled ? "" : base.muted}`}>{spec.label}</span>
              <ItemButtons
                mini
                up={{ title: "Move up (applied earlier)", disabled: i === 0, onClick: () => write(moveEffectTo(stack, e.id, i - 1)) }}
                down={{ title: "Move down (applied later)", disabled: i === stack.length - 1, onClick: () => write(moveEffectTo(stack, e.id, i + 1)) }}
                remove={{ title: "Remove", onClick: () => write(removeEffect(stack, e.id)) }}
              />
            </div>
            {!folded && (
              <div className={base.fxSettings}>
                <EffectParamFields schema={spec.params} params={e.params} palette={palette} onChange={(key, v) => write(patchEffectParams(stack, e.id, { [key]: v }))} />
              </div>
            )}
          </div>
        );
      })}
      <div className={base.row}>
        <Select<string>
          className={base.grow}
          value=""
          disabled={stack.length >= MAX_EFFECTS}
          title={stack.length >= MAX_EFFECTS ? `At most ${MAX_EFFECTS} effects` : "Add an effect at the end of the stack"}
          options={[{ value: "", label: "Add effect…" }, ...EFFECT_TYPES.map((t) => ({ value: t, label: EFFECT_SCHEMA[t].label }))]}
          onChange={add}
        />
      </div>
    </>
  );
}
