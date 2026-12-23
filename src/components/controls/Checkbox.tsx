import type { ReactNode } from "react";

interface CheckboxProps {
  checked: boolean;
  onChange: (on: boolean) => void;
  /** With a label the box is wrapped in a <label>. Never use that form as the first child of a `.row` (its 92 px label rule would apply). */
  label?: ReactNode;
  title?: string;
  ariaLabel?: string;
  disabled?: boolean;
  /** The values differ (multi-select): shown as the in-between state. */
  mixed?: boolean;
  /** Give up focus after a click: a focused box counts as typing, which mutes the shortcuts. */
  dropFocus?: boolean;
  className?: string;
}

/** The one checkbox of the editor (rawInputs.test.ts keeps it that way). */
export function Checkbox({ checked, onChange, label, title, ariaLabel, disabled, mixed, dropFocus, className }: CheckboxProps) {
  const labelled = label !== undefined;
  const box = (
    <input
      type="checkbox"
      checked={checked}
      disabled={disabled}
      title={labelled ? undefined : title}
      aria-label={ariaLabel}
      className={labelled ? undefined : className}
      ref={(el) => { if (el) el.indeterminate = !!mixed; }}
      onChange={(e) => onChange(e.target.checked)}
      onPointerUp={dropFocus ? (e) => { const el = e.currentTarget; setTimeout(() => el.blur(), 0); } : undefined}
    />
  );
  return labelled ? <label className={className} title={title}>{box} {label}</label> : box;
}
