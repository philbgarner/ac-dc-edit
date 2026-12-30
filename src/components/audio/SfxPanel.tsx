import { useState } from "react";
import { isSectionOpen } from "../../model/layoutPrefs";
import { pickFiles } from "../../model/persistence";
import { SFX_EVENTS, SFX_GROUPS, type SfxEventId } from "../../model/sfx";
import { SOUND_ACCEPT, soundSize, soundUses } from "../../model/sound";
import type { EditorStore } from "../../model/store";
import { Checkbox } from "../controls/Checkbox";
import { Section } from "../controls/Section";
import { addSoundFile, confirmDeleteSound, soundUseCount } from "./chooseSound";
import { playInEditor } from "./playInEditor";
import SoundRow from "./SoundRow";
import base from "../../styles/base.module.css";

const sizeText = (bytes: number) => (bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`);

/** The Audio tab: what each event of the game sounds like, and the project's sound files. */
export default function SfxPanel({ store }: { store: EditorStore }) {
  const [onlyAssigned, setOnlyAssigned] = useState(false);
  const [open, setOpen] = useState<SfxEventId | null>(null);
  const sfx = store.project.sfx ?? {};
  const sounds = store.project.sounds ?? [];
  const effectsOpen = isSectionOpen(store.layout, "audio.sfx");
  const filesOpen = isSectionOpen(store.layout, "audio.files");
  // The tab stays mounted: while it or the preview hides it, its long lists aren't drawn and what plays there stops.
  const shown = store.layout.workspace === "audio" && !store.preview;
  const groups = SFX_GROUPS.map((group) => ({ group, events: SFX_EVENTS.filter((e) => e.group === group && (!onlyAssigned || sfx[e.id])) })).filter((g) => g.events.length);

  return (
    <>
      <Section title="Sound effects" summary={Object.keys(sfx).length} open={effectsOpen} onToggle={(on) => store.setSectionOpen("audio.sfx", on)}>
        {shown && effectsOpen && (
          <>
            <div className={base.help}>What each event sounds like. Select an object to give it sounds of its own.</div>
            <div><Checkbox checked={onlyAssigned} onChange={setOnlyAssigned} label="Only assigned" title="Hide the events that have no sound" /></div>
            {!groups.length && <div className={base.muted}>No event has a sound yet.</div>}
            {groups.map(({ group, events }) => (
              <div key={group}>
                <div className={base.palGroup}>{group}</div>
                {events.map((e) => (
                  <SoundRow
                    key={e.id} store={store} label={e.label} def={sfx[e.id]} placed={!e.party} held={!!e.held}
                    open={open === e.id} onOpen={(on) => setOpen(on ? e.id : null)} onChange={(def) => store.setSfx(e.id, def ?? null)}
                  />
                ))}
              </div>
            ))}
          </>
        )}
      </Section>
      <Section title="Sound files" summary={sounds.length} open={filesOpen} onToggle={(on) => store.setSectionOpen("audio.files", on)}>
        {shown && filesOpen && <SoundFiles store={store} />}
      </Section>
    </>
  );
}

function SoundFiles({ store }: { store: EditorStore }) {
  const sounds = store.project.sounds ?? [];
  const uses = new Map<string, number>();
  for (const name of soundUses(store.project)) uses.set(name, (uses.get(name) ?? 0) + 1);

  const add = async () => {
    // One that something plays isn't replaced: the new one gets a number.
    for (const file of await pickFiles(SOUND_ACCEPT)) await addSoundFile(store, file, (name) => soundUseCount(store, name) === 0);
  };
  return (
    <>
      <button onClick={() => void add()} title="Add sound files to the project. Export for game puts those that are used in the zip">Add files…</button>
      {!sounds.length && <div className={base.muted}>No sounds yet.</div>}
      {sounds.map((s) => {
        const n = uses.get(s.name) ?? 0;
        return (
          <div key={s.name} className={base.fxEntry}>
            <div className={base.row}>
              <span className={base.grow} title={s.name}>{s.name}</span>
              <button onClick={() => playInEditor(store, { sound: s.name })}>Play</button>
              <button onClick={() => { if (confirmDeleteSound(store, s.name)) store.removeSound(s.name); }} title="Delete the file from the project">Delete</button>
            </div>
            <div className={base.muted}>{sizeText(soundSize(s.data))} · used {n === 1 ? "once" : `${n} times`}</div>
          </div>
        );
      })}
    </>
  );
}
