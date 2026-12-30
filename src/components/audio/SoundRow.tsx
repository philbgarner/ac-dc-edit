import type { SfxDef } from "../../model/sfx";
import type { EditorStore } from "../../model/store";
import { playInEditor } from "./playInEditor";
import SfxFields from "./SfxFields";
import SoundSelect from "./SoundSelect";
import base from "../../styles/base.module.css";

/** One thing that can make a sound: which one, a Play button and, opened, its settings. */
export default function SoundRow({ store, label, title, def, fallback, none = "None", silent, placed, held, ambient, open, onOpen, onChange }: {
  store: EditorStore;
  label: string;
  title?: string;
  def: SfxDef | undefined;
  /** What plays without one of its own. */
  fallback?: SfxDef;
  none?: string;
  silent?: boolean;
  placed: boolean;
  held: boolean;
  ambient?: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onChange: (def: SfxDef | undefined) => void;
}) {
  const heard = def ?? fallback;
  return (
    <div className={base.fxEntry} title={title}>
      <div className={base.row}>
        <span className={base.grow}>{label}</span>
        <button disabled={!heard?.sound} onClick={() => heard && playInEditor(store, heard)}>Play</button>
        <button disabled={!def?.sound} aria-expanded={open} onClick={() => onOpen(!open)} title="Volume, pitch and filters">{open && def?.sound ? "▾" : "▸"} Settings</button>
      </div>
      <div className={base.row}>
        <SoundSelect store={store} value={def?.sound} none={none} silent={silent} onChange={(sound) => onChange(sound === undefined ? undefined : { ...def, sound })} />
      </div>
      {open && def?.sound && <SfxFields store={store} def={def} placed={placed} held={held} ambient={ambient} onChange={onChange} />}
    </div>
  );
}
