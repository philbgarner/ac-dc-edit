/** The sound effects of a running game: the session's events to the player, and the objects' ambient sounds. */
import type { GameAudio } from "../audio/context";
import type { SfxHandle, SfxPlayer } from "../audio/player";
import { DEFAULT_SFX_RANGE, distanceGain, sfxEvent, type ProjectSfx, type SfxDef, type SfxEventId } from "../model/sfx";
import type { Session, SessionEvents, SoundSource } from "./session";
import { createCueMapper, CUE_EVENTS, type SfxCue } from "./sfxCues";

export interface SfxDriver { destroy(): void }

/** Ambient sounds at once: the loudest. */
export const MAX_AMBIENT = 8;
const AMBIENT_FADE = 0.25;
/** After these an ambient sound may be nearer or further, or have come or gone. */
const REFRESH_ON = [
  "levelchange", "turn", "monstermove", "npcmove", "monster", "monsterreleased", "light", "furnituredestroyed", "furnituremove", "rest",
] as const satisfies readonly (keyof SessionEvents)[];

interface Playing { handle: SfxHandle; def: SfxDef; loop: boolean; /** It couldn't start (yet). */ failed: boolean }

/** Play what the session's events and objects ask for, until destroy(). `sfx`: the project's sounds, read at each event. */
export function attachSfx(
  session: Pick<Session, "on" | "getState" | "soundSource" | "soundObjects">,
  { sfx, audio, player }: { sfx: () => ProjectSfx | undefined; audio: GameAudio; player: SfxPlayer },
): SfxDriver {
  const mapper = createCueMapper((id) => session.soundSource(id)?.trapType);
  const held = new Map<SfxEventId, Playing>();
  const ambient = new Map<string, Playing>();
  let destroyed = false;
  let queued = false;

  const start = (def: SfxDef, gain: number, loop: boolean): Playing => {
    const p: Playing = { handle: player.play(def, { gain, loop }), def, loop, failed: false };
    void p.handle.started.then((ok) => { if (!ok) p.failed = true; });
    return p;
  };

  const gainAt = (at: { x: number; z: number }, def: SfxDef) => {
    const { x, z } = session.getState();
    return distanceGain(Math.hypot(at.x - x, at.z - z), def.range ?? DEFAULT_SFX_RANGE);
  };

  function cue({ event, objectId, at, hold }: SfxCue) {
    if (hold === "stop") {
      // One that doesn't loop plays out.
      const p = held.get(event);
      if (!p?.loop) return;
      held.delete(event);
      p.handle.stop();
      return;
    }
    const source: SoundSource | null = objectId === undefined ? null : session.soundSource(objectId);
    if (hold) {
      held.get(event)?.handle.stop();
      held.delete(event);
    }
    const def = source?.sounds?.[event] ?? sfx()?.[event];
    if (!def?.sound) return;
    const place = sfxEvent(event).party ? null : (at ?? source);
    const gain = place ? gainAt(place, def) : 1;
    if (gain <= 0) return;
    if (hold) held.set(event, start(def, gain, def.loop === true));
    else player.play(def, { gain });
  }

  function refresh() {
    queued = false;
    if (destroyed) return;
    const { levelId } = session.getState();
    const near: { key: string; def: SfxDef; gain: number }[] = [];
    for (const id of session.soundObjects()) {
      const source = session.soundSource(id);
      const def = source?.sounds?.ambient;
      if (!source?.live || !def) continue;
      const gain = gainAt(source, def);
      if (gain > 0) near.push({ key: JSON.stringify([levelId, id, def]), def, gain });
    }
    // The loudest as heard, with their own volume.
    near.sort((a, b) => b.gain * (b.def.volume ?? 1) - a.gain * (a.def.volume ?? 1));
    const wanted = new Map(near.slice(0, MAX_AMBIENT).map((n) => [n.key, n]));
    for (const [key, p] of ambient) if (!wanted.has(key)) {
      p.handle.stop(AMBIENT_FADE);
      ambient.delete(key);
    }
    for (const [key, { def, gain }] of wanted) {
      const p = ambient.get(key);
      if (p) p.handle.set(def, gain);
      else ambient.set(key, start(def, gain, true));
    }
  }
  const queueRefresh = () => {
    if (queued || destroyed) return;
    queued = true;
    queueMicrotask(refresh);
  };

  const offs = [
    ...CUE_EVENTS.map((type) => session.on(type, (e: SessionEvents[typeof type]) => { for (const c of mapper.on(type, e)) cue(c); })),
    ...REFRESH_ON.map((type) => session.on(type, queueRefresh)),
    audio.onRunning(() => {
      // The loops asked for before the first click or key start now.
      for (const [event, p] of held) if (p.failed && p.loop) held.set(event, start(p.def, 1, true));
      for (const [key, p] of ambient) if (p.failed) ambient.delete(key);
      queueRefresh();
    }),
  ];

  return {
    destroy() {
      if (destroyed) return;
      destroyed = true;
      for (const off of offs) off();
      held.clear();
      ambient.clear();
      player.stopAll();
    },
  };
}
