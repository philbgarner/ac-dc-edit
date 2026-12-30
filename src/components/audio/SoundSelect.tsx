import { useEffect, useRef } from "react";
import { soundData } from "../../model/sound";
import type { EditorStore } from "../../model/store";
import { Select } from "../controls/Select";
import { chooseSound, soundUseCount } from "./chooseSound";
import base from "../../styles/base.module.css";

/** Not a sound's name: those end in a file type. */
const SILENT = "silent";

/** One of the project's sounds, or a file to add to them. `value`: undefined = none, "" = silent. */
export default function SoundSelect({ store, value, none, silent, onChange }: {
  store: EditorStore;
  value: string | undefined;
  /** What choosing none is called. */
  none: string;
  /** Offer "Silent". */
  silent?: boolean;
  onChange: (sound: string | undefined) => void;
}) {
  // The settings can change while the file is picked and read.
  const latest = useRef({ value, onChange });
  useEffect(() => { latest.current = { value, onChange }; });
  const sounds = store.project.sounds ?? [];

  const choose = async () => {
    // A new version of its own file takes that one's place; one that something else plays stays.
    const name = await chooseSound(store, (file) => soundUseCount(store, file) <= (latest.current.value === file ? 1 : 0));
    if (name) latest.current.onChange(name);
  };
  return (
    <>
      <Select
        className={base.grow} value={value === "" ? SILENT : value ?? ""}
        options={[
          { value: "", label: none },
          ...(silent ? [{ value: SILENT, label: "Silent" }] : []),
          ...(value && soundData(sounds, value) === undefined ? [{ value, label: `${value} (missing)` }] : []),
          ...sounds.map((s) => ({ value: s.name, label: s.name })),
        ]}
        onChange={(v) => onChange(v === "" ? undefined : v === SILENT ? "" : v)}
      />
      <button onClick={() => void choose()} title="Add a sound file to the project and use it here">Choose file…</button>
    </>
  );
}
