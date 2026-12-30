import { useEffect, useId, useRef } from "react";
import type { EditorStore } from "../../model/store";
import { TextInput } from "../controls/Inputs";
import { chooseSound, soundUseCount } from "./chooseSound";
import { playInEditor } from "./playInEditor";

/** A sound as text: one of the project's, a file in public/sfx/ or a URL. */
export function SoundField({ store, value, onChange, mixed }: { store: EditorStore; value: string; onChange: (sound: string) => void; mixed?: boolean }) {
  const list = useId();
  const latest = useRef({ value, onChange });
  useEffect(() => { latest.current = { value, onChange }; });
  const choose = async () => {
    const name = await chooseSound(store, (file) => soundUseCount(store, file) <= (latest.current.value.trim() === file ? 1 : 0));
    if (name) latest.current.onChange(name);
  };
  return (
    <>
      <TextInput value={value} onChange={onChange} mixed={mixed} list={list} />
      <datalist id={list}>{(store.project.sounds ?? []).map((s) => <option key={s.name} value={s.name} />)}</datalist>
      <button disabled={mixed || !value.trim()} onClick={() => playInEditor(store, { sound: value.trim() })}>Play</button>
      <button onClick={() => void choose()} title="Add a sound file to the project and use it here">Choose file…</button>
    </>
  );
}
