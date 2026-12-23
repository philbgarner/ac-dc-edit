export interface SelectOption<T> { value: T; label: string; disabled?: boolean; title?: string }

interface SelectProps<T> {
  value: T;
  options: readonly SelectOption<T>[];
  onChange: (v: T) => void;
  /** The values differ (multi-select): shows "— mixed —" until one is picked. */
  mixed?: boolean;
  disabled?: boolean;
  title?: string;
  className?: string;
}

/** The DOM value while mixed; can't collide with a real option. */
const MIXED = "\u0000mixed";

/**
 * A drop-down over typed options. A bare <select>, no wrapper: `.row:has(> select:disabled)` dims the
 * row through it. Callers list a saved value that is no longer offered themselves.
 */
export function Select<T extends string | number>({ value, options, onChange, mixed, disabled, title, className }: SelectProps<T>) {
  return (
    <select
      className={className} title={title} disabled={disabled}
      value={mixed ? MIXED : String(value)}
      onChange={(e) => {
        const picked = options.find((o) => String(o.value) === e.target.value);
        if (picked) onChange(picked.value);
      }}
    >
      {mixed && <option value={MIXED} disabled>— mixed —</option>}
      {options.map((o) => <option key={String(o.value)} value={String(o.value)} disabled={o.disabled} title={o.title}>{o.label}</option>)}
    </select>
  );
}
