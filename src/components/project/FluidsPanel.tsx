/**
 * The project's fluid types (the Project tab, under Graphics): water, sand, mud and acid plus custom
 * types, each with its surface textures (level bands, flow frames and glyph colours), shade colour
 * (or none) and opacity, flow speed, Flows and contact damage (dice and damage type). Water sources pick
 * one as "Fills with". Project-wide, like the gameplay settings (not part of undo history).
 */
import { useState } from "react";
import type { EditorStore } from "../../model/store";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { defaultFluidDamageType, fluidDamageType, isBuiltinFluid, MAX_FLUID_TYPES } from "../../model/fluids";
import { isValidDice } from "../../traps/dice";
import { PICKABLE_DAMAGE_TYPES, type DamageType } from "../../model/damage";
import { Checkbox } from "../controls/Checkbox";
import { Row } from "../controls/Panel";
import { TextInput } from "../controls/Inputs";
import { FluidLookFields } from "./FluidBandList";
import { Select } from "../controls/Select";
import { Section } from "../controls/Section";
import { isSectionOpen } from "../../model/layoutPrefs";
import base from "../../styles/base.module.css";

export default function FluidsPanel({ store, atlas }: { store: EditorStore; atlas: AtlasBundle | null }) {
  const types = store.fluids;
  const [open, setOpen] = useState<string | null>(null);
  const full = types.length >= MAX_FLUID_TYPES;
  const add = () => {
    const id = store.addFluidType();
    if (!id) return;
    setOpen(id);
    store.setSectionOpen("project.fluids", true); // the new type opens for editing
  };
  return (
    <Section
      title="Fluids" summary={types.length} open={isSectionOpen(store.layout, "project.fluids")} onToggle={(on) => store.setSectionOpen("project.fluids", on)}
      extra={<button disabled={full} onClick={add} title={full ? `At most ${MAX_FLUID_TYPES} fluid types` : "Add a custom fluid type"}>Add</button>}
    >
      {types.map((t) => {
        const builtin = isBuiltinFluid(t.id);
        const expanded = open === t.id;
        return (
          <div key={t.id}>
            <div className={base.row}>
              <button onClick={() => setOpen(expanded ? null : t.id)} title={expanded ? "Collapse" : "Edit this fluid"}>{expanded ? "▾" : "▸"}</button>
              <span style={{ display: "inline-block", width: 12, height: 12, background: t.shadeColour ?? "transparent", border: t.shadeColour ? undefined : "1px dashed #888", boxSizing: "border-box", flex: "none" }} />
              <TextInput value={t.name} validate={(v) => !!v.trim()} onChange={(v) => store.setFluidType(t.id, { name: v })} />
              <span className={base.muted}>{t.id}</span>
              {builtin
                ? <button onClick={() => store.removeFluidType(t.id)} title="Back to this built-in type's defaults">Reset</button>
                : <button onClick={() => window.confirm(`Remove the fluid type "${t.name}"? Water sources using it pour water instead.`) && store.removeFluidType(t.id)} title="Remove this custom type">✕</button>}
            </div>
            {expanded && (
              <div style={{ paddingLeft: 12 }}>
                <FluidLookFields store={store} atlas={atlas} look={t} flows={t.flows} onChange={(patch) => store.setFluidType(t.id, patch)} />
                <Row label="Flows" title="On: runs downhill and levels out (water, acid). Off: stays in the cell it is put in (sand, mud)">
                  <Checkbox checked={t.flows} onChange={(on) => store.setFluidType(t.id, { flows: on })} />
                </Row>
                <Row label="Contact damage" title="Dice per turn while the party stands in it at any depth (blank = none). Acid burns 1d4 by default">
                  <TextInput value={t.damage ?? ""} placeholder="none" validate={(v) => v.trim() === "" || isValidDice(v.trim())} onChange={(v) => store.setFluidType(t.id, { damage: v.trim() })} />
                </Row>
                <Row label="Contact type" title="The contact damage's type, reported on the damage event">
                  <Select<string>
                    value={fluidDamageType(t)}
                    options={[...new Set<string>([...PICKABLE_DAMAGE_TYPES, fluidDamageType(t)])].map((d) => ({ value: d, label: d }))}
                    onChange={(d) => store.setFluidType(t.id, { damageType: d === defaultFluidDamageType(t.id) ? undefined : (d as DamageType) })}
                  />
                </Row>
                <Row label="When full" title="A cell full to the top drowns the party, in every fluid. The Water source sets the dice">
                  <span className={base.muted}>drowning</span>
                </Row>
              </div>
            )}
          </div>
        );
      })}
      <div className={base.help}>
        Water sources pour one of these. The fluid draws as blocks, one flat top per cell at a whole level, with your textures on top, chosen by level, tinted by the band's colour and cycling through their flow frames, over the shade colour where their pixels are transparent. No textures = flat blocks of the shade colour. Flowing fluids foam where they fall at least the set number of levels, with a sheet down the cliff face, and the foam fades when the fall stops. Seen in the preview. Levels can override the look in the Level tab.
      </div>
    </Section>
  );
}
