import { useEffect, useRef, useState } from "react";
import { appliesUnchanged, committedNumber, typedNumber } from "./numberField";
import base from "../../styles/base.module.css";

/** A fractional number field; in-range values apply as typed, the rest clamp on blur. `mixed`: empty, placeholder "mixed" (multi-select). */
export function FloatInput({ value, onChange, min = 0, max = 1, step = 0.01, disabled, mixed }: { value: number; onChange: (v: number) => void; min?: number; max?: number; step?: number; disabled?: boolean; mixed?: boolean }) {
  const display = mixed ? "" : String(value);
  const [text, setText] = useState(display);
  // Resync the text when the value changes from outside (undo, another selection), during render.
  const [shown, setShown] = useState<number | null>(mixed ? null : value);
  const now = mixed ? null : value;
  if (!Object.is(shown, now)) { setShown(now); setText(display); }
  const rule = { min, max, integer: false };
  const commit = (t: string) => {
    const r = committedNumber(t, rule, value, !!mixed);
    if (r.apply !== null) onChange(r.apply);
    if (r.reset) setText(display);
  };
  return (
    <input
      type="number"
      disabled={disabled}
      value={text}
      placeholder={mixed ? "mixed" : undefined}
      min={min}
      max={max}
      step={step}
      onChange={(e) => {
        setText(e.target.value);
        const n = typedNumber(e.target.value, rule, value, !!mixed);
        if (n !== null) onChange(n);
      }}
      onBlur={(e) => commit(e.target.value)}
      onKeyDown={(e) => e.key === "Enter" && commit((e.target as HTMLInputElement).value)}
    />
  );
}

/** Number input that only commits changed, valid, clamped integers (on blur / Enter / arrows). `mixed`: empty, placeholder "mixed" (multi-select). `unset`: the number shown isn't set, so entering that same number sets it. */
export function IntInput({ value, onChange, min = -999, max = 999, disabled, mixed, unset }: { value: number; onChange: (v: number) => void; min?: number; max?: number; disabled?: boolean; mixed?: boolean; unset?: boolean }) {
  const display = mixed ? "" : String(value);
  const [text, setText] = useState(display);
  useEffect(() => setText(display), [display]);
  const rule = { min, max, integer: true };
  // Typing the number already there fires no change event, so digit keys count as typing too.
  const typed = useRef(false);
  const commit = (t: string, enter: boolean) => {
    const r = committedNumber(t, rule, value, appliesUnchanged(!!mixed, !!unset, enter || typed.current));
    typed.current = false;
    if (r.apply !== null) onChange(r.apply);
    if (r.reset) setText(display);
  };
  return (
    <input
      type="number"
      disabled={disabled}
      value={text}
      placeholder={mixed ? "mixed" : undefined}
      min={min}
      max={max}
      onChange={(e) => {
        setText(e.target.value);
        typed.current = true;
        // Apply in-range values immediately (spinner clicks, typing); clamp the rest on blur.
        const n = typedNumber(e.target.value, rule, value, appliesUnchanged(!!mixed, !!unset, true));
        if (n !== null) onChange(n);
      }}
      onBlur={(e) => commit(e.target.value, false)}
      onKeyDown={(e) => {
        if (/^[0-9]$/.test(e.key)) typed.current = true;
        if (e.key === "Enter") commit((e.target as HTMLInputElement).value, true);
      }}
    />
  );
}

/** Text input that commits on blur/Enter, so typing doesn't spam the undo history. `mixed`: empty, placeholder "mixed" until typed in (multi-select). */
export function TextInput({ value, onChange, validate, placeholder, mixed, list }: { value: string; onChange: (v: string) => void; validate?: (v: string) => boolean; placeholder?: string; mixed?: boolean; list?: string }) {
  const display = mixed ? "" : value;
  const [text, setText] = useState(display);
  useEffect(() => setText(display), [display]);
  const ok = !validate || (mixed && text === "") || validate(text);
  const commit = () => {
    if (text === display) return;
    if (ok) onChange(text);
    else setText(display);
  };
  return (
    <input
      className={`${base.grow} ${ok ? "" : base.invalid}`}
      value={text}
      placeholder={mixed ? "mixed" : placeholder}
      list={list}
      onChange={(e) => setText(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => e.key === "Enter" && commit()}
    />
  );
}

/** A textarea that commits on blur (Enter adds a line, as text needs). */
export function TextArea({ value, onChange, rows }: { value: string; onChange: (v: string) => void; rows: number }) {
  const [text, setText] = useState(value);
  // A new value from outside (undo, another edit) replaces the draft.
  const [shown, setShown] = useState(value);
  if (shown !== value) { setShown(value); setText(value); }
  return (
    <textarea
      className={base.grow} rows={rows} value={text}
      onChange={(e) => setText(e.target.value)}
      onBlur={() => { if (text !== value) onChange(text); }}
    />
  );
}
