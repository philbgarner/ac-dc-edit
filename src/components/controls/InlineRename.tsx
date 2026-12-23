import { useRef } from "react";

/**
 * A name edited in place: Enter or leaving the field ends with the new name; Escape, a blank or an
 * unchanged name ends with null. `onDone` runs once.
 */
export function InlineRename({ value, onDone, className }: { value: string; onDone: (name: string | null) => void; className?: string }) {
  const cancelled = useRef(false);
  const finished = useRef(false);
  const finish = (name: string | null) => {
    if (finished.current) return;
    finished.current = true;
    onDone(name);
  };
  return (
    <input
      className={className}
      autoFocus
      defaultValue={value}
      onClick={(e) => e.stopPropagation()}
      onFocus={(e) => e.target.select()}
      onBlur={(e) => {
        if (cancelled.current) return;
        const name = e.target.value.trim();
        finish(name !== "" && name !== value ? name : null);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") e.currentTarget.blur();
        else if (e.key === "Escape") { cancelled.current = true; finish(null); }
      }}
    />
  );
}
