import { useState } from "react";
import { givesLight } from "../../model/lights";
import { objectsMatching, spriteTypeOf } from "../../model/ops";
import { canHaveAmbient, normaliseObjectSounds, objectSfxEvents, sfxEvent, type ObjectSounds as Sounds, type SfxDef } from "../../model/sfx";
import type { EditorStore } from "../../model/store";
import type { PlacedObject } from "../../model/types";
import SoundRow from "./SoundRow";
import base from "../../styles/base.module.css";

/** The Inspector's Sounds group: the object's own sounds for its events, and its ambient sound (`props.sounds`). */
export default function ObjectSounds({ store, o }: { store: EditorStore; o: PlacedObject }) {
  const [open, setOpen] = useState<string | null>(null);
  if (store.preview) return null; // the Inspector stays mounted behind it: a loop playing here has to stop
  const sounds: Sounds = normaliseObjectSounds(o.props.sounds) ?? {};
  const set = (id: keyof Sounds, def: SfxDef | undefined) => {
    const { [id]: _old, ...rest } = sounds;
    store.setObjectSounds(o.id, def ? { ...rest, [id]: def } : rest);
  };
  const others = objectsMatching(store.level, o, "type").length;
  const what = spriteTypeOf(o);
  return (
    <>
      <div className={base.palGroup}>Sounds</div>
      {objectSfxEvents(o).map((id) => {
        const ev = sfxEvent(id);
        return (
          <SoundRow
            key={id} store={store} label={ev.label} def={sounds[id]} fallback={store.project.sfx?.[id]} none="Project's sound" silent placed={!ev.party} held={!!ev.held}
            open={open === id} onOpen={(on) => setOpen(on ? id : null)} onChange={(def) => set(id, def)}
          />
        );
      })}
      {canHaveAmbient(o) && (
        <SoundRow
          store={store} label="Ambient" title="Loops while the party is near" def={sounds.ambient} placed held={false} ambient
          open={open === "ambient"} onOpen={(on) => setOpen(on ? "ambient" : null)} onChange={(def) => set("ambient", def)}
        />
      )}
      {canHaveAmbient(o) && <div className={base.help}>The ambient sound loops while the party is near.{givesLight(o) && " It stops while the light is out."}</div>}
      <button
        disabled={!others} onClick={() => store.applySoundsToMatching(o.id, "type")}
        title={others ? `Give these sounds to the ${others} other "${what}" object${others === 1 ? "" : "s"} on this level` : "No other objects of this type on this level"}
      >Sounds to all others of its type</button>
    </>
  );
}
