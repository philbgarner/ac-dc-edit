import { parseProject, unpackProject } from "undersong";
import { isSectionOpen } from "../../model/layoutPrefs";
import { hasBattle, musicAreas, stemSounds, type MusicCue } from "../../model/music";
import { pickFiles } from "../../model/persistence";
import { missingSounds, SOUND_ACCEPT } from "../../model/sound";
import type { EditorStore } from "../../model/store";
import { Checkbox } from "../controls/Checkbox";
import { TextArea, TextInput } from "../controls/Inputs";
import { Row } from "../controls/Panel";
import { Section } from "../controls/Section";
import { Select } from "../controls/Select";
import { addSoundFile } from "./chooseSound";
import { useMusicPreview, type Playing } from "./useMusicPreview";
import base from "../../styles/base.module.css";

const STUDIO = "https://philbgarner.github.io/undersong/";

/** Let the designer pick a file of undersong's studio and import it; `replaceId`: in the place of that piece. */
async function importMusic(store: EditorStore, replaceId?: string) {
  const [file] = await pickFiles(".zip,.json", false);
  if (!file) return;
  try {
    if (/\.json$/i.test(file.name)) {
      store.importMusic(parseProject(await file.text()), null, replaceId);
      return;
    }
    const { project, audio } = await unpackProject(file);
    const bytes = new Map<string, Uint8Array>();
    for (const [id, blob] of audio) bytes.set(id, new Uint8Array(await blob.arrayBuffer()));
    store.importMusic(project, bytes, replaceId);
  } catch (e) {
    store.setStatus(`The music wasn't imported: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/** Add files under exactly the names that a piece misses. */
async function addMissing(store: EditorStore, missing: readonly string[]) {
  const files = await pickFiles(SOUND_ACCEPT);
  const left = new Set(missing);
  for (const file of files) {
    const name = [...left].find((n) => n.toLowerCase() === file.name.toLowerCase());
    if (name === undefined) {
      store.setStatus(`${file.name} isn't one of the missing files (${missing.join(", ")})`);
      continue;
    }
    if (await addSoundFile(store, new File([file], name), () => false)) left.delete(name);
  }
}

/** The Audio tab's Music: the pieces, made in undersong's studio, and what they sound like in the game. */
export default function MusicSection({ store }: { store: EditorStore }) {
  const open = isSectionOpen(store.layout, "audio.music");
  // The tab stays mounted: while it is hidden nothing is drawn, and what plays there stops.
  const shown = open && store.layout.workspace === "audio" && !store.preview;
  return (
    <Section title="Music" summary={store.project.music?.cues.length ?? 0} open={open} onToggle={(on) => store.setSectionOpen("audio.music", on)}>
      {shown && <Pieces store={store} />}
    </Section>
  );
}

function Pieces({ store }: { store: EditorStore }) {
  const { cues = [], defaultCue } = store.project.music ?? {};
  const [playing, listen] = useMusicPreview(store);

  return (
    <>
      <div className={base.help}>
        Music that changes with where the party is and whether it fights. Make it in <a href={STUDIO} target="_blank" rel="noreferrer">undersong's studio</a> and import its file here. Pick a level's music in the Level tab.
      </div>
      <div className={base.help}>The studio's areas are the ones you can pick on rooms and Area triggers. Use one of them for battle. Where areas overlap, their layers add up: the Dungeon window lists the places.</div>
      <button onClick={() => void importMusic(store)} title="A file saved in the studio: .undersong.zip, or .undersong.json without its audio">Import…</button>
      {cues.length > 0 && (
        <Row label="Default music" title="What the levels play that choose nothing else">
          <Select
            className={base.grow} value={defaultCue ?? ""} onChange={(id) => store.setDefaultMusic(id || null)}
            options={[{ value: "", label: "(none: silence)" }, ...cues.map((m) => ({ value: m.cue.id, label: m.cue.name }))]}
          />
        </Row>
      )}
      {cues.map((m) => (
        <Piece key={m.cue.id} store={store} piece={m} playing={playing?.piece.cue.id === m.cue.id ? playing : null} onListen={listen} />
      ))}
    </>
  );
}

function Piece({ store, piece, playing, onListen }: { store: EditorStore; piece: MusicCue; playing: Playing | null; onListen: (p: Playing | null) => void }) {
  const { cue, battle, credits } = piece;
  const { id } = cue;
  const missing = missingSounds(store.project.sounds, stemSounds(piece));
  const fights = hasBattle(piece);

  const remove = () => {
    const levels = store.project.levels.filter((l) => l.music === id).length;
    const sounds = store.soundsOnlyIn(id).length;
    if (window.confirm(`Delete the music "${cue.name}"? ${levels} level(s) chose it and will play the default, and ${sounds} sound file(s) go with it. This can't be undone.`)) store.removeMusicCue(id);
  };
  return (
    <div className={base.fxEntry}>
      <div className={base.row} title="The piece's name">
        <TextInput value={cue.name} onChange={(name) => store.updateMusicCue(id, { name })} validate={(t) => !!t.trim()} />
        <button className={playing ? base.active : ""} onClick={() => onListen(playing ? null : { piece, areas: [], battle: false })}>{playing ? "Stop" : "Play"}</button>
      </div>
      <div className={base.muted}>{cue.bpm} BPM, {cue.stems.length} {cue.stems.length === 1 ? "stem" : "stems"}</div>
      <div className={base.row} title="Hear it as in the game: a change comes on the beat. Switch several areas on to hear them overlap">
        {musicAreas(piece).map((a) => (
          <button
            key={a.name} disabled={!playing} aria-pressed={!!playing?.areas.includes(a.name)} className={playing?.areas.includes(a.name) ? base.active : ""}
            onClick={() => playing && onListen({ ...playing, areas: playing.areas.includes(a.name) ? playing.areas.filter((n) => n !== a.name) : [a.name, ...playing.areas] })}
          >
            {a.label}
          </button>
        ))}
        <button
          disabled={!playing || !fights} aria-pressed={!!playing?.battle} className={playing?.battle ? base.active : ""}
          onClick={() => playing && onListen({ ...playing, battle: !playing.battle })}
        >
          Battle
        </button>
      </div>
      <Row label="Battle music" title="What a fight changes this piece to, on the next bar">
        <Select
          className={base.grow} value={battle ?? ""} onChange={(state) => store.updateMusicCue(id, { battle: state || null })}
          options={[{ value: "", label: "(no change)" }, ...cue.states.filter((s) => s.id !== cue.initial).map((s) => ({ value: s.id, label: s.name }))]}
        />
      </Row>
      {fights && !cue.sections?.length && (
        <Checkbox
          checked={!!piece.battleAlone} onChange={(on) => store.updateMusicCue(id, { battleAlone: on })} label="Battle replaces area layers"
          title="In a fight, only the battle music and what always plays are heard. Off: the battle music is added to the areas' layers"
        />
      )}
      <Row label="Credits" title="Who made it and how it may be used. It goes in the game export's credits">
        <TextArea value={credits ?? ""} rows={2} onChange={(text) => store.updateMusicCue(id, { credits: text })} />
      </Row>
      {missing.length > 0 && (
        <>
          <div className={base.warn}>The project doesn't have {missing.join(", ")}.</div>
          <button onClick={() => void addMissing(store, missing)} title="Pick the files with these names">Add files…</button>
        </>
      )}
      <div className={base.row}>
        <button onClick={() => void importMusic(store, id)} title="Import a new version of this piece. The levels, rooms and triggers that use it keep their choices">Replace…</button>
        <button onClick={remove}>Delete</button>
      </div>
    </div>
  );
}
