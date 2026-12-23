import { damageTypeList, type DamageType } from "../../model/damage";
import { Checkbox } from "./Checkbox";
import base from "../../styles/base.module.css";

interface Props {
  label: string;
  title?: string;
  /** The types offered, in order. */
  options: readonly string[];
  /** The saved value (any shape; cleaned with damageTypeList). */
  value: unknown;
  onChange: (v: DamageType[]) => void;
  /** Multi-select: the objects' lists differ. */
  mixed?: boolean;
}

/** A list of damage types as tick boxes (the Inspector and the preview debugger). */
export function DamageTypeChecks({ label, title, options, value, onChange, mixed }: Props) {
  const on = mixed ? [] : damageTypeList(value);
  return (
    <div title={title}>
      {label !== "" && <div className={base.palGroup}>{label}{mixed ? " (mixed: ticking sets this on all)" : ""}</div>}
      <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
        {options.map((t) => (
          <Checkbox
            key={t} label={t} checked={(on as readonly string[]).includes(t)} mixed={mixed}
            onChange={(ticked) => onChange(ticked ? damageTypeList([...on, t]) : on.filter((x) => x !== t))}
          />
        ))}
      </div>
    </div>
  );
}
