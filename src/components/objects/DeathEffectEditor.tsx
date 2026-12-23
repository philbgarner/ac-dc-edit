import { useState } from "react";
import type { EditorStore } from "../../model/store";
import type { PlacedObject } from "../../model/types";
import {
  DEATH_DURATION, DEATH_EFFECT_SCHEMA, DEATH_EFFECT_TYPES, cleanDeathDuration, deathEffectOf, defaultDeathEffect, isDeathEffectType,
  patchDeathParams, type DeathEffect,
} from "../../model/deathEffects";
import { DEATH_EFFECT_HELP } from "../../traps/registry";
import { Row } from "../controls/Panel";
import { IntInput } from "../controls/Inputs";
import { EffectParamFields } from "./EffectStackEditor";
import { Select } from "../controls/Select";
import base from "../../styles/base.module.css";

const LABEL = "edit death effect";

/**
 * A death effect (`props.deathEffect`) on a monster, the player start or destructible billboard
 * furniture: None or one of the seven types, its duration and
 * that type's settings. Every change writes the whole cleaned effect as one undo step; None removes
 * the key.
 */
export default function DeathEffectEditor({ store, o }: { store: EditorStore; o: PlacedObject }) {
  const effect = deathEffectOf(o);
  const [open, setOpen] = useState(true);
  const palette = store.activePalette;

  const write = (next: DeathEffect | null) => {
    if (next) store.updateProps(o.id, { deathEffect: next }, LABEL);
    else {
      const { deathEffect: _gone, ...rest } = o.props;
      void _gone;
      store.updateObject(o.id, { props: rest }, LABEL);
    }
  };
  const pick = (type: string) => write(isDeathEffectType(type) ? defaultDeathEffect(type) : null);

  return (
    <>
      <div className={base.palGroup}>Death effect</div>
      <div className={base.row}>
        {effect && (
          <button className={base.miniBtn} title={open ? "Hide settings" : "Show settings"} onClick={() => setOpen((v) => !v)}>{open ? "▾" : "▸"}</button>
        )}
        <Select<string>
          className={base.grow} value={effect?.type ?? ""} title="Plays on its sprite when it is slain or destroyed" onChange={pick}
          options={[{ value: "", label: "None" }, ...DEATH_EFFECT_TYPES.map((t) => ({ value: t, label: DEATH_EFFECT_SCHEMA[t].label }))]}
        />
      </div>
      {effect && open && (
        <div className={base.fxSettings}>
          <Row label="Duration (ms)">
            <IntInput value={effect.durationMs} min={DEATH_DURATION.min} max={DEATH_DURATION.max} onChange={(v) => write({ ...effect, durationMs: cleanDeathDuration(v) })} />
          </Row>
          <EffectParamFields
            schema={DEATH_EFFECT_SCHEMA[effect.type].params}
            params={effect.params}
            palette={palette}
            onChange={(key, v) => write(patchDeathParams(effect, { [key]: v }))}
          />
        </div>
      )}
      <div className={base.help}>{DEATH_EFFECT_HELP}</div>
    </>
  );
}
