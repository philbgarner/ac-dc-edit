// Recording an NPC's lines with barrow: starts the batch, follows it, then takes the finished recordings into the
// project and gives them to the lines. It goes on when its window is closed. No React.
import type { EditorStore } from "../model/store";
import { normaliseDialogue } from "../model/dialogue";
import { soundUses } from "../model/sound";
import type { BarrowSettings } from "./barrowSettings";
import { BarrowError, barrowErrorMessage, barrowVoiceAudio, barrowVoiceProgress, barrowVoiceStart, barrowVoiceStop } from "./barrowClient";
import { isFinished, parseVoiceProgress, voiceFile, voiceOrders, wordsOf, type VoiceProgress, type VoiceRow } from "./voices";

export interface VoiceSession {
  levelId: string;
  objectId: string;
  npc: string;
  character: string;
  running: boolean;
  /** Null until barrow has answered. */
  progress: VoiceProgress | null;
  /** How it went, once it is over. */
  message: string;
  failed: boolean;
}

export interface VoiceSetup { settings: BarrowSettings; levelId: string; objectId: string; npc: string; character: string; rows: readonly VoiceRow[] }

const POLL_MS = 1000;
/** A recording takes minutes: barrow may miss this many questions in a row. */
const MAX_MISSED = 10;

/** barrow's own words where the general message is about its text model. */
export function voiceErrorMessage(e: unknown, url: string): string {
  if (e instanceof BarrowError && e.code === "busy") return "barrow is already recording something. Wait for it, or stop it there, and try again.";
  if (e instanceof BarrowError && (e.code === "bad_output" || e.code === "timeout")) return `Recording didn't work: ${e.message}`;
  return barrowErrorMessage(e, url);
}

export async function recordVoices(
  store: EditorStore, setup: VoiceSetup, opts: { fetch?: typeof fetch; wait?: (ms: number) => Promise<void> } = {},
): Promise<void> {
  if (store.voices?.running) return;
  const { settings, levelId, objectId, npc, character, rows } = setup;
  const wait = opts.wait ?? ((ms: number) => new Promise<void>((done) => setTimeout(done, ms)));
  const client = opts.fetch ? { fetch: opts.fetch } : {};
  const { project } = store;
  let session: VoiceSession = { levelId, objectId, npc, character, running: true, progress: null, message: "", failed: false };
  const tell = (patch: Partial<VoiceSession>) => {
    session = { ...session, ...patch };
    store.voices = session;
    if (patch.message) store.setStatus(`${npc}: ${patch.message}`);
    else store.changed();
  };
  tell({});
  try {
    const orders = voiceOrders(rows);
    let progress = parseVoiceProgress(await barrowVoiceStart(settings, character, orders, client));
    let missed = 0;
    while (progress.running) {
      tell({ progress });
      await wait(POLL_MS);
      try {
        progress = parseVoiceProgress(await barrowVoiceProgress(settings, client));
        missed = 0;
      } catch (e) {
        if (++missed > MAX_MISSED) throw e;
      }
    }
    tell({ progress });
    const wanted = new Set(orders.map((o) => o.id));
    const finished = progress.lines.filter((l) => isFinished(l) && wanted.has(l.id));
    const files = new Map<string, string>();
    for (const l of finished) files.set(l.id, await barrowVoiceAudio(settings, character, l.id, client));
    if (store.project !== project) return tell({ running: false, failed: true, message: "another project was opened, so its recordings weren't added. They are kept in barrow." });
    const added = take(store, setup, files);
    tell({ running: false, failed: added.lines < rows.length, message: outcome(added.lines, rows.length, progress, added.problem) });
  } catch (e) {
    tell({ running: false, failed: true, message: voiceErrorMessage(e, settings.url) });
  }
}

/** Put the files among the project's sounds and give them to the lines. */
function take(store: EditorStore, { levelId, objectId, rows }: VoiceSetup, files: ReadonlyMap<string, string>): { lines: number; problem: string } {
  const npc = store.levelById(levelId)?.objects.find((o) => o.id === objectId && o.kind === "npc");
  if (!npc) return { lines: 0, problem: "the NPC is gone" };
  const now = normaliseDialogue(npc.props.dialogue).lines;
  const voices = new Map<string, { voice: string; voiceFor?: string }>();
  let problem = "";
  for (const [id, data] of files) {
    const mine = rows.filter((r) => r.id === id && now.some((l) => l.id === r.lineId)).map((r) => r.lineId);
    if (!mine.length) continue;
    const file = voiceFile(id);
    // A new take replaces the old one, unless something else plays that file too.
    const uses = soundUses(store.project.levels).filter((s) => s === file).length;
    const own = now.filter((l) => l.voice === file && mine.includes(l.id)).length;
    const name = store.addSound({ name: file, data: `data:audio/ogg;base64,${data}` }, uses <= own);
    if (name) for (const r of rows) if (mine.includes(r.lineId)) voices.set(r.lineId, { voice: name, ...(wordsOf(r.text) === r.words ? {} : { voiceFor: r.words }) });
    else problem = store.status;
  }
  store.setLineVoices(levelId, objectId, voices);
  return { lines: voices.size, problem };
}

function outcome(done: number, asked: number, progress: VoiceProgress, problem: string): string {
  const listen = progress.lines.filter((l) => l.status === "listen").length;
  const why = problem || (progress.error === "stopped" ? "stopped" : progress.error || progress.lines.find((l) => l.status === "failed")?.note || "");
  const parts = [`${done} of ${asked} line${asked === 1 ? "" : "s"} now ${done === 1 ? "has its" : "have their"} recording`];
  if (done < asked && why) parts.push(why);
  if (listen) parts.push(`listen to the ${listen === 1 ? "one" : listen} marked below`);
  return `${parts.join(": ")}.`;
}

/** The recording that is going on ends, and the lines finished by then are used. */
export async function stopVoices(store: EditorStore, settings: BarrowSettings, opts: { fetch?: typeof fetch } = {}): Promise<void> {
  try {
    await barrowVoiceStop(settings, opts);
  } catch (e) {
    store.setStatus(voiceErrorMessage(e, settings.url));
  }
}
