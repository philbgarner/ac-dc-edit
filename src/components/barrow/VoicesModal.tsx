// NPC dialogue → "Record voices…": the NPC's lines beside those of a character in barrow. barrow records the ticked
// ones, and the recordings go into the project and onto the lines (src/llm/voiceSession.ts), also with this closed.
import { useEffect, useRef, useState } from "react";
import { startSfx } from "../../audio/sfx";
import type { EditorStore } from "../../model/store";
import type { DialogueFlow } from "../../model/dialogue";
import { soundData } from "../../model/sound";
import { barrowVoiceCast, VOICE_ROUTE } from "../../llm/barrowClient";
import { recordVoices, stopVoices, voiceErrorMessage } from "../../llm/voiceSession";
import { characterFor, parseVoiceCast, voiceRows, wordsOf, type VoiceCast, type VoiceLine, type VoiceRow, type VoiceState } from "../../llm/voices";
import { Checkbox } from "../controls/Checkbox";
import { TextArea } from "../controls/Inputs";
import Modal from "../controls/Modal";
import { Row } from "../controls/Panel";
import { Select } from "../controls/Select";
import BarrowSettingsFields from "./BarrowSettingsFields";
import { useBarrow } from "./useBarrow";
import base from "../../styles/base.module.css";
import styles from "../../styles/barrow.module.css";

const STATE_TEXT: Record<VoiceState, string> = {
  none: "New to barrow", changed: "The words have changed since it was recorded", waiting: "Not recorded yet", ready: "Recorded in barrow: only needs adding",
  current: "Has its recording", other: "Plays another sound",
};
const TICKED: readonly VoiceState[] = ["none", "changed", "waiting", "ready"];

type Edit = Partial<Pick<VoiceRow, "text" | "mood">> & { ticked?: boolean };

const clock = (s: number) => (s < 60 ? "less than a minute" : `about ${Math.round(s / 60)} min`);

function lineProgress(l: VoiceLine): string {
  switch (l.status) {
    case "recording": return `Recording take ${Math.min(l.recorded + 1, l.wanted)} of ${l.wanted}`;
    case "checking": return "Checking the words";
    case "mixing": return "Mixing";
    case "failed": return `Failed: ${l.note}`;
    case "listen": return `Recorded, but listen to it: ${l.note}`;
    case "done": return "Recorded";
    default: return "Waiting";
  }
}

export default function VoicesModal({ store, objectId, npc, flow, onClose }: { store: EditorStore; objectId: string; npc: string; flow: DialogueFlow; onClose: () => void }) {
  const { settings, setSettings, health, healthOk, hasRoute, recheck } = useBarrow();
  const able = hasRoute(VOICE_ROUTE);
  const [cast, setCast] = useState<VoiceCast | null>(null);
  const [problem, setProblem] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [edits, setEdits] = useState<Record<string, Edit>>({});
  const playing = useRef<ReturnType<typeof startSfx> | null>(null);
  useEffect(() => () => playing.current?.stop(), []);

  const session = store.voices;
  const running = !!session?.running;
  const mine = session?.objectId === objectId ? session : null;

  // Read again when a recording ends: the lines' states have changed.
  useEffect(() => {
    if (!healthOk || !able || running) return;
    const c = new AbortController();
    barrowVoiceCast(settings, { signal: c.signal })
      .then((v) => { if (!c.signal.aborted) { setCast(parseVoiceCast(v)); setProblem(""); } })
      .catch((e) => { if (!c.signal.aborted) setProblem(voiceErrorMessage(e, settings.url)); });
    return () => c.abort();
  }, [healthOk, able, running, settings]);

  const characters = cast?.characters ?? [];
  const name = picked ?? (running && mine ? mine.character : characterFor(npc, flow, characters));
  const character = characters.find((c) => c.name === name);
  const rows = (character ? voiceRows(flow, character, store.project.sounds ?? []) : []).map((r) => {
    const { ticked, ...typed } = edits[r.lineId] ?? {};
    return { ...r, ...typed, ticked: ticked ?? TICKED.includes(r.state) };
  });
  const chosen = rows.filter((r) => r.ticked);
  const tooLong = chosen.find((r) => cast && r.text.length > cast.maxLine);
  const silent = chosen.find((r) => !wordsOf(r.text));
  const onlyAdding = chosen.length > 0 && chosen.every((r) => r.state === "ready" && r.text === r.known?.text && r.mood === r.known.mood);
  const edit = (lineId: string, patch: Edit) => setEdits((all) => ({ ...all, [lineId]: { ...all[lineId], ...patch } }));

  const start = () => {
    if (!character) return;
    playing.current?.stop();
    setEdits({});
    void recordVoices(store, { settings, levelId: store.level.id, objectId, npc, character: character.name, rows: chosen });
  };
  const play = (sound: string) => {
    playing.current?.stop();
    const data = soundData(store.project.sounds, sound);
    if (data) playing.current = startSfx(data);
  };
  const left = mine?.progress?.secondsLeft;
  const blocked = running ? "" : !character ? "" : tooLong ? `${tooLong.lineId} is too long: at most ${cast!.maxLine} characters` : silent ? `${silent.lineId} has nothing to say` : "";

  return (
    <Modal
      title={`Voices: ${npc}`} className={styles.voicesModal} onClose={onClose}
      footer={running
        ? <>
            <span className={base.grow}>{mine ? `Recording, ${Math.round((mine.progress?.progress ?? 0) * 100)}%${left ? `, ${clock(left)} left` : ""}. You can close this and go on working.` : `Recording ${session!.npc}'s lines first.`}</span>
            <button onClick={() => void stopVoices(store, settings)} title="The lines finished so far are used, and barrow keeps its takes for the next time">Stop</button>
          </>
        : <>
            <span className={`${base.grow} ${blocked ? base.warn : ""}`}>{blocked}</span>
            <button disabled={!chosen.length || !!blocked || !healthOk} onClick={start}>
              {onlyAdding ? "Add" : "Record"} {chosen.length} line{chosen.length === 1 ? "" : "s"}
            </button>
          </>}
    >
      <div className={styles.promptBody}>
        <BarrowSettingsFields settings={settings} onChange={setSettings} health={health} onRecheck={recheck} />
        {healthOk && !able && <div className={base.warn}>This barrow is from before it could record for the editor. Stop &quot;barrow serve&quot; and start it again.</div>}
        {problem && <div className={base.warn}>{problem}</div>}
        {cast && characters.length === 0 && <div className={base.warn}>barrow has no characters yet. Make one there: F6 for voices, then F7 for the cast.</div>}
        {characters.length > 0 && (
          <Row label="Character" title="Who speaks these lines. Characters, with their voice and sound, are made in barrow (F6, then F7)">
            <Select
              className={base.grow} disabled={running} value={name ?? ""} onChange={(v) => { setPicked(v); setEdits({}); }}
              options={[...(name ? [] : [{ value: "", label: "Pick one…" }]), ...characters.map((c) => ({ value: c.name, label: `${c.name} (${[c.voice, c.mood, `${c.takes} takes`].filter(Boolean).join(", ")})` }))]}
            />
          </Row>
        )}
        {mine?.message && <div className={mine.failed ? base.warn : ""} role="status">{mine.message}</div>}
        {character && rows.length === 0 && <div className={base.muted}>No line has anything to say yet.</div>}
        {rows.length > 0 && <div className={base.help}>Change what is said without changing the text on screen. Tags such as &lt;chuckle&gt;, &lt;laugh&gt;, &lt;sigh&gt; and &lt;gasp&gt; are acted out.</div>}
        {rows.map((r) => {
          const now = running && mine ? mine.progress?.lines.find((l) => l.id === r.id) : undefined;
          const voice = flow.lines.find((l) => l.id === r.lineId)?.voice;
          const again = r.state === "current" && r.ticked;
          return (
            <div key={r.lineId} className={styles.voiceRow}>
              <Checkbox checked={r.ticked} disabled={running} ariaLabel={`Record ${r.lineId}`} onChange={(ticked) => edit(r.lineId, { ticked })} />
              <div className={base.grow}>
                <div className={base.row}>
                  <span className={`${base.grow} ${(now?.status ?? r.known?.status) === "listen" || r.state === "changed" || now?.status === "failed" ? base.warn : base.muted}`}>
                    {r.lineId}: {now ? lineProgress(now) : again ? "New takes, in place of its recording" : STATE_TEXT[r.state]}
                    {!now && r.known?.status === "listen" && (r.state === "current" || r.state === "ready") && `. Listen to it: ${r.known.note}`}
                  </span>
                  <Select
                    title="Mood" disabled={running} value={r.mood} onChange={(mood) => edit(r.lineId, { mood, ticked: true })}
                    options={[{ value: "", label: character?.mood ? `Usual (${character.mood})` : "Usual" }, ...(cast?.moods ?? []).map((m) => ({ value: m, label: m }))]}
                  />
                  <button disabled={!voice || !soundData(store.project.sounds, voice)} onClick={() => play(voice!)}>Play</button>
                </div>
                <TextArea rows={2} value={r.text} onChange={(text) => edit(r.lineId, { text, ticked: true })} />
                {r.tokens && <div className={base.help}>The text on screen has quest tokens, which a recording can&apos;t follow: check the words.</div>}
              </div>
            </div>
          );
        })}
      </div>
    </Modal>
  );
}
