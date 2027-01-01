import { Checkbox } from "../controls/Checkbox";
import { IntInput } from "../controls/Inputs";
import { useEffect, useReducer, useRef, useState, type PointerEvent as ReactPointerEvent } from "react";
import { shakeFor, type Shake } from "./shake";
import type { EditorStore } from "../../model/store";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { createSession, type LogLine as SessionLogLine, type Session } from "../../runtime/session";
import type { InventoryEntry } from "../../runtime/inventory";
import { isTyping } from "../../runtime/isTyping";
import { startingTokens } from "../../runtime/tokens";
import { partyDefOf } from "../../runtime/party";
import { effectiveMode, levelDepth } from "../../model/ops";
import { effectiveFluids } from "../../model/fluids";
import { equipSlotOf } from "../../model/gear";
import { SIGN_CHANNEL, startingPartyStats } from "../../traps/registry";
import { createGameAudio } from "../../audio/context";
import { startSfx } from "../../audio/sfx";
import { createMusicPlayer } from "../../runtime/musicPlayer";
import { attachSfx } from "../../runtime/sfxDriver";
import { projectMusicBytes, projectPlayer } from "../audio/editorAudio";
import { soundData } from "../../model/sound";
import DebugPane from "./DebugPane";
import Splitter from "./Splitter";
import type { Selection } from "./EntitySections";
import { pushCapped, type DebugLogEntry } from "./LogSection";
import { createPropOverlay } from "./propOverlay";
import { useElementSize } from "./useElementSize";
import { clampPaneSize, isSideDock, usePreviewPrefs } from "./usePreviewPrefs";
import { useSessionSnapshot } from "./useSessionSnapshot";
import { SIGN_OVERLAY_EMPTY, signOverlayReducer, signTooltip, type SignTooltip } from "./signText";
import { npcTooltip, onLastPage, TALK_OVERLAY_EMPTY, talkOverlayReducer, type NpcTooltip } from "./talkText";
import PaletteCheckControl from "../controls/PaletteCheckControl";
import { resolvePaletteCheck } from "../../engine/paletteCheck";
import { partySpriteConfigOf } from "../../model/partySprite";
import type { SkyImages } from "../../engine/skyTexture";
import base from "../../styles/base.module.css";
import styles from "../../styles/preview.module.css";

/** Native preview/game resolution. */
export const PREVIEW_W = 320;
export const PREVIEW_H = 200;
const LOG_LINES = 7;

interface LogLine {
  id: number;
  kind: SessionLogLine["kind"];
  text: string;
}

/**
 * The editor's first-person preview: a HUD over the same game session the standalone runtime uses,
 * plus a dockable debugger pane (pause, inspect, tweak, step). The session plays cloned levels from
 * a prop overlay, so debugger prop edits never touch the project unless saved explicitly.
 */
export default function PreviewMode({ store, atlas, skies }: { store: EditorStore; atlas: AtlasBundle; skies: ReadonlyMap<string, SkyImages> }) {
  const start = store.preview!;
  const stageRef = useRef<HTMLDivElement>(null);
  const areaRef = useRef<HTMLDivElement>(null);
  const sessionRef = useRef<Session | null>(null);
  const skiesRef = useRef(skies);
  const [session, setSession] = useState<Session | null>(null);
  const [overlay] = useState(() => createPropOverlay((id) => store.levelById(id)));
  const [, setOverlayRev] = useState(0);
  // The player start's party stats: one HP pool, AC, attack bonus and damage (read once: the session
  // keeps them for the whole preview, restarts included).
  const [startStats] = useState(() => startingPartyStats(store.project.levels));
  const [hp, setHp] = useState<{ hp: number; maxHp: number }>(() => ({ hp: startStats.hp, maxHp: startStats.hp }));
  const [log, setLog] = useState<LogLine[]>([]);
  const [turn, setTurn] = useState(0);
  const [dead, setDead] = useState(false);
  /** A checkpoint has been taken this preview (L restores it). */
  const [hasCheckpoint, setHasCheckpoint] = useState(false);
  const [levelName, setLevelName] = useState(store.levelById(start.levelId)?.name ?? "");
  const [showHidden, setShowHidden] = useState(false);
  const [combat, setCombat] = useState(false);
  const [pack, setPack] = useState<InventoryEntry[]>([]);
  const [showMinimap, setShowMinimap] = useState(true);
  /** Palette check (magenta = off-palette pixel, Roguelike palette): this preview only, default on, never saved. */
  const [paletteCheck, setPaletteCheck] = useState({ on: false, tolerance: 0 });
  const paletteCheckRef = useRef(paletteCheck);
  paletteCheckRef.current = paletteCheck;
  /** Click damage (hits destructible furniture instead of interacting): this preview only, default off, never saved. */
  const [clickDamage, setClickDamage] = useState({ on: false, amount: 1 });
  const clickDamageRef = useRef(clickDamage);
  clickDamageRef.current = clickDamage;
  const minimapRef = useRef<HTMLCanvasElement>(null);
  const [pause, setPause] = useState({ paused: false, busy: false });
  const pausedRef = useRef(false);
  const mode = effectiveMode(store.project.gameplay);
  const [win, setWin] = useState({ w: window.innerWidth, h: window.innerHeight });
  const lineId = useRef(0);
  const [shake, setShake] = useState({ x: 0, y: 0 });
  const shakeFrame = useRef<number | null>(null);
  const { prefs, update: updatePrefs, setSection } = usePreviewPrefs();
  const prefsOpenRef = useRef(prefs.open);
  prefsOpenRef.current = prefs.open;
  const [debugLog, setDebugLog] = useState<{ log: DebugLogEntry[]; raw: DebugLogEntry[] }>({ log: [], raw: [] });
  const turnRef = useRef(0);
  const [selected, setSelected] = useState<Selection>(null);
  const area = useElementSize(areaRef);
  const snap = useSessionSnapshot(session, prefs.open);
  /** The last read sign's text, shown over the view for a few seconds (the log keeps the line too). */
  const [signRead, dispatchSign] = useReducer(signOverlayReducer, SIGN_OVERLAY_EMPTY);
  /** The sign under the pointer (native HUD pixels), from hoverAt once per animation frame. */
  const [tooltip, setTooltip] = useState<{ tip: SignTooltip | NpcTooltip; x: number; y: number } | null>(null);
  /** The open NPC talk (the "talk" event's line) and the page shown. */
  const [talk, dispatchTalk] = useReducer(talkOverlayReducer, TALK_OVERLAY_EMPTY);
  const talkRef = useRef(talk);
  talkRef.current = talk;
  const hoverFrame = useRef<number | null>(null);
  const hoverPoint = useRef<{ x: number; y: number } | null>(null);

  const stopShake = () => {
    if (shakeFrame.current !== null) cancelAnimationFrame(shakeFrame.current);
    shakeFrame.current = null;
    setShake({ x: 0, y: 0 });
  };

  // Reference screenshake recipe (DOCUMENTATION.md §11.8): a brief, decaying, randomised jitter
  // on the stage's own transform, stacked with its existing scale. Triggered below on "damage"
  // (misses fire "combat", not "damage", so they don't shake). Paused means frozen: no shake.
  const triggerShake = ({ ms, amplitudePx }: Shake) => {
    if (pausedRef.current) return;
    if (shakeFrame.current !== null) cancelAnimationFrame(shakeFrame.current);
    const start = performance.now();
    const step = () => {
      if (pausedRef.current) { stopShake(); return; }
      const t = performance.now() - start;
      if (t >= ms) {
        setShake({ x: 0, y: 0 });
        shakeFrame.current = null;
        return;
      }
      const amp = amplitudePx * (1 - t / ms);
      setShake({ x: (Math.random() * 2 - 1) * amp, y: (Math.random() * 2 - 1) * amp });
      shakeFrame.current = requestAnimationFrame(step);
    };
    shakeFrame.current = requestAnimationFrame(step);
  };

  useEffect(() => {
    const onResize = () => setWin({ w: window.innerWidth, h: window.innerHeight });
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  // One session for the whole preview (it rebuilds the level itself on stairs/teleports/restart).
  useEffect(() => {
    const container = stageRef.current;
    if (!container) return;
    const audio = createGameAudio();
    const player = projectPlayer(store, audio);
    const session = createSession({
      container,
      // Session-only copies: debugger prop edits stay out of the project until saved.
      levels: (id) => overlay.level(id),
      tiles: store.project.tiles,
      skies: (id) => skiesRef.current.get(id),
      items: store.project.items,
      music: store.project.music,
      depthOf: (id) => levelDepth(store.project.levels, id),
      levelOrder: store.project.levels.map((l) => l.id),
      graphics: store.project.graphics,
      atlas,
      start,
      party: partyDefOf(startStats),
      tokens: startingTokens(store.project.levels),
      mode: effectiveMode(store.project.gameplay),
      tickMs: store.project.gameplay.tickMs,
      fluids: effectiveFluids(store.project),
      coins: store.coins,
      clickRange: store.project.gameplay.clickRange,
      floatingNumbers: store.project.gameplay.floatingNumbers,
      floatingColours: { damage: store.project.gameplay.floatingDamageColour, heal: store.project.gameplay.floatingHealColour, neutral: store.project.gameplay.floatingNeutralColour },
      pausedKeys: "step",
      playSound: (sound) => player.playFile(sound),
      paletteCheck: resolvePaletteCheck(paletteCheckRef.current.on, paletteCheckRef.current.tolerance),
      partySprite: partySpriteConfigOf(store.project.levels.flatMap((l) => l.objects).find((o) => o.kind === "playerStart")?.props),
    });
    const effects = attachSfx(session, { sfx: () => store.project.sfx, audio, player });
    const addLine = (text: string) => setLog((prev) => [...prev, { id: lineId.current++, kind: "info" as const, text }].slice(-LOG_LINES));
    const musicBus = audio.bus("music");
    const music = musicBus && createMusicPlayer({
      context: musicBus.context as AudioContext,
      output: musicBus,
      cue: (id) => store.project.music?.cues.find((m) => m.cue.id === id),
      bytes: projectMusicBytes(store),
      onMissing: (name) => addLine(`The music's "${name}" couldn't be played (not among the project's sounds?)`),
    });
    session.on("underwater", (e) => music?.setUnder(e.under));
    session.on("music", (e) => {
      music?.play(e);
      if (store.project.music) addLine(`Music: ${[e.name || "silence", e.stems ? `only ${e.stems.map((id) => store.project.music?.cues.find((m) => m.cue.id === e.cue)?.cue.stems.find((s) => s.id === id)?.name ?? id).join(" + ")}` : "", e.areas.length ? `area ${[...e.areas].reverse().join(" + ")}` : "", e.battle ? "battle" : ""].filter(Boolean).join(", ")}`);
    });
    sessionRef.current = session;
    session.setClickDamage(clickDamageRef.current.on ? clickDamageRef.current.amount : null);
    setSession(session);
    // The runtime caches the minimap and re-renders it only after a change, so redrawing is cheap.
    const redrawMinimap = () => {
      const ctx = minimapRef.current?.getContext("2d");
      if (!ctx) return;
      const map = session.getMinimap();
      ctx.clearRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      if (map) ctx.drawImage(map, 0, 0);
    };
    // A turn's effects (doors opened by levers) settle after "turn" fires: redraw once they have.
    const redrawMinimapSoon = () => queueMicrotask(redrawMinimap);
    session.on("log", (l) => {
      const text = l.text.startsWith("Sound \"") ? `${l.text} (missing from public/sfx/?)` : l.text;
      const id = lineId.current++;
      setLog((prev) => [...prev, { id, kind: l.kind, text }].slice(-LOG_LINES));
      setDebugLog((d) => ({ ...d, log: pushCapped(d.log, { id, turn: turnRef.current, kind: l.kind, text, raw: false }) }));
    });
    // Sim-driven log lines are followed by their raw "sim" event: borrow its sourceId so clicking
    // the line selects the object, and keep the raw event for the debugger's "raw" view.
    session.on("sim", (e) => {
      const ev = e.event;
      const id = lineId.current++;
      setDebugLog((d) => {
        let log = d.log;
        if (ev.sourceId) {
          // Only the last few lines: the matching log line was emitted just before this event.
          for (let i = log.length - 1; i >= Math.max(0, log.length - 4); i--) {
            if (log[i].sourceId || log[i].text !== ev.text) continue;
            log = log.map((k, n) => (n === i ? { ...k, sourceId: ev.sourceId } : k));
            break;
          }
        }
        return { log, raw: pushCapped(d.raw, { id, turn: e.turn, kind: ev.kind, text: ev.text, sourceId: ev.sourceId, raw: true }) };
      });
    });
    // The runtime picks up a reachable clicked item by itself (no turn); just say when it's too far.
    session.on("itemclick", (e) => {
      if (!e.reachable) setLog((prev) => [...prev, { id: lineId.current++, kind: "info" as const, text: `${e.item.name}: too far away` }].slice(-LOG_LINES));
    });
    // The pack overlay redraws from every "inventory" event (restart sends an empty one).
    session.on("inventory", (e) => setPack(e.items));
    // The party's one HP pool.
    session.on("hp", (e) => setHp({ hp: e.hp, maxHp: e.maxHp }));
    session.on("death", () => setDead(true));
    // A read sign's text goes on screen (a blank sign sends no broadcast); the log line stays as well.
    session.on("broadcast", (e) => {
      if (e.channel === SIGN_CHANNEL && e.message) dispatchSign({ type: "read", text: e.message, now: performance.now() });
    });
    // A game would end here; the preview shows the ending as it does a sign's text, and plays on.
    session.on("ending", (e) => dispatchSign({ type: "read", text: [e.name || "The end", e.message].filter(Boolean).join("\n\n"), now: performance.now() }));
    // An NPC talk: the overlay shows its pages, then its choices (the sign text makes way).
    let voice: ReturnType<typeof startSfx> | null = null;
    const hush = () => { voice?.stop(); voice = null; };
    session.on("talk", (e) => {
      dispatchSign({ type: "clear" });
      dispatchTalk({ type: "open", view: e });
      hush();
      const file = e.voice;
      if (!file) return;
      voice = startSfx(soundData(store.project.sounds, file) ?? file);
      void voice.started.then((ok) => {
        if (!ok) setLog((prev) => [...prev, { id: lineId.current++, kind: "info" as const, text: `Voice "${file}" couldn't be played (not among the project's sounds?)` }].slice(-LOG_LINES));
      });
    });
    session.on("talkend", () => { hush(); dispatchTalk({ type: "close" }); });
    // A game would open its shop here.
    session.on("talkaction", (e) => {
      setLog((prev) => [...prev, { id: lineId.current++, kind: "info" as const, text: `${e.name}: action "${e.action}" goes to the game` }].slice(-LOG_LINES));
    });
    session.on("turn", (e) => { turnRef.current = e.turn; setTurn(e.turn); redrawMinimapSoon(); });
    session.on("floor", redrawMinimap);
    // The session logs "Combat!" with the initiative order ("combat_initiative") and "Combat over" ("combat_over").
    session.on("encounter", (e) => setCombat(e.state !== "end"));
    session.on("levelchange", (e) => {
      // Level change, restart, respawn and checkpoint loads all rebuild the level: no sign text or tooltip carries over.
      dispatchSign({ type: "clear" });
      setTooltip(null);
      setLevelName(e.name);
      redrawMinimap();
      if (e.reason === "restart") { turnRef.current = 0; setTurn(0); setDead(false); setPack([]); setHasCheckpoint(false); }
      // A restored checkpoint: its turn, alive, no fight (the "inventory" event brings the pack back).
      if (e.reason === "checkpoint") { turnRef.current = e.turn; setTurn(e.turn); setDead(false); }
    });
    // The session logs "Checkpoint: <name>" itself.
    session.on("checkpoint", () => setHasCheckpoint(true));
    session.on("pause", (e) => {
      pausedRef.current = e.paused;
      setPause({ paused: e.paused, busy: e.busy });
      if (e.paused) { stopShake(); dispatchSign({ type: "clear" }); setTooltip(null); }
    });
    session.on("inspect", (e) => {
      if (e.reason === "settled") setPause((p) => (p.busy ? { ...p, busy: false } : p));
      if (e.reason === "patch") redrawMinimap();
      // While paused, clicking a billboard selects it in the debugger.
      if (e.reason === "click") {
        setSelected(e.uid ? { uid: e.uid } : e.id ? { id: e.id } : null);
        if (!prefsOpenRef.current) updatePrefs({ open: true });
      }
    });
    // Screenshake reference (section 8): "damage" only fires on an actual hit (a miss is a
    // "combat" event instead), so every one of these is something to shake for.
    // Sized by the hardest single strike in the hit (shakeFor: 10+ or lethal = strong shake).
    session.on("damage", (e) => triggerShake(shakeFor(Math.max(e.amount, e.lost), e.lethal)));
    session.ready.catch((e: Error) => store.setStatus(`Preview failed: ${e.message}`));
    return () => {
      hush();
      effects.destroy();
      music?.dispose();
      audio.destroy();
      session.destroy();
      sessionRef.current = null;
      setSession(null);
      setPack([]);
      stopShake();
      dispatchSign({ type: "clear" });
      dispatchTalk({ type: "close" });
      setTooltip(null);
      if (hoverFrame.current !== null) cancelAnimationFrame(hoverFrame.current);
      hoverFrame.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [atlas]);

  // The read text fades out (CSS) and is dropped when its time is up.
  useEffect(() => {
    const shown = signRead.shown;
    if (!shown) return;
    const seq = signRead.seq;
    const t = window.setTimeout(() => dispatchSign({ type: "expire", seq, now: performance.now() }), Math.max(0, shown.until - performance.now()));
    return () => window.clearTimeout(t);
  }, [signRead]);

  /**
   * Sign tooltip: probe hoverAt at most once per animation frame (it runs the renderer's pick), only
   * over the game canvas, and not while paused or loading (hoverAt is null then).
   */
  const hoverSign = () => {
    hoverFrame.current = null;
    const s = sessionRef.current;
    const p = hoverPoint.current;
    const stage = stageRef.current;
    if (!s || !p || !stage || pausedRef.current) { setTooltip(null); return; }
    const h = s.hoverAt(p.x, p.y);
    const tip = signTooltip(h) ?? npcTooltip(h);
    if (!tip) { setTooltip(null); return; }
    // The stage is drawn scaled: convert the page point to native HUD pixels.
    const r = stage.getBoundingClientRect();
    const k = r.width / PREVIEW_W || 1;
    setTooltip({ tip, x: (p.x - r.left) / k, y: (p.y - r.top) / k });
  };
  const onStagePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    if (!(e.target instanceof HTMLCanvasElement)) { hoverPoint.current = null; setTooltip(null); return; }
    hoverPoint.current = { x: e.clientX, y: e.clientY };
    if (hoverFrame.current === null) hoverFrame.current = requestAnimationFrame(hoverSign);
  };
  const onStagePointerLeave = () => {
    hoverPoint.current = null;
    if (hoverFrame.current !== null) cancelAnimationFrame(hoverFrame.current);
    hoverFrame.current = null;
    setTooltip(null);
  };

  const togglePause = () => {
    const s = sessionRef.current;
    if (!s) return;
    if (s.getState().paused) s.resume();
    else {
      s.endTalk(); // the preview doesn't keep a talk open across a pause
      s.pause();
      updatePrefs({ open: true });
    }
  };
  /** N: pause if running (opening the debugger), then run one turn. */
  const stepOnce = () => {
    const s = sessionRef.current;
    if (!s) return;
    if (!s.getState().paused) {
      s.endTalk();
      s.pause();
      updatePrefs({ open: true });
    }
    void s.step();
  };
  const infoLine = (text: string) => setLog((prev) => [...prev, { id: lineId.current++, kind: "info" as const, text }].slice(-LOG_LINES));
  /**
   * Pack overlay: click uses an item (or throws it at the faced monster, when it has a Thrown effect
   * and nothing to drink; or casts its spell, see below), right-click drops it (each passes a turn); refusals go to the HUD log.
   */
  const USE_REFUSALS = { missing: "not in the pack", notUsable: "can't be used", unhurt: "nobody is hurt", busy: "not now" } as const;
  const THROW_REFUSALS = { missing: "not in the pack", notThrowable: "can't be thrown", noTarget: "no target", alreadyCharmed: "already charmed", busy: "not now" } as const;
  const DROP_REFUSALS = { missing: "not in the pack", key: "keys can't be dropped", busy: "not now" } as const;
  const CAST_REFUSALS = {
    missing: "not in the pack", notCastable: "holds no spell", noCharges: "no charges left", noTarget: "no target in sight", alreadyCharmed: "already charmed",
    unhurt: "nobody is hurt", busy: "not now",
  } as const;
  const clickPack = (e: InventoryEntry, shift: boolean) => {
    const def = e.defId ? store.project.items.find((d) => d.id === e.defId) : undefined;
    const drinkable = !!def?.use && (def.use.heal !== undefined || def.use.detectMagic === true);
    // A scroll is cast; gear with a spell (a staff) with Shift, as a plain click wields it.
    if (def?.spell && (shift || (!drinkable && !def.thrown && !equipSlotOf(e.kind, def.gear)))) {
      void sessionRef.current?.castItem(e.uid).then((r) => { if (!r.ok) infoLine(`${e.name}: ${CAST_REFUSALS[r.reason]}`); });
      return;
    }
    // Gear is equipped, even one that can also be thrown (it goes first in useItem, as in the host's click).
    if (def?.thrown && !drinkable && !equipSlotOf(e.kind, def.gear)) {
      void sessionRef.current?.throwItem(e.uid).then((r) => { if (!r.ok) infoLine(`${e.name}: ${THROW_REFUSALS[r.reason]}`); });
      return;
    }
    void sessionRef.current?.useItem(e.uid).then((r) => { if (!r.ok) infoLine(`${e.name}: ${USE_REFUSALS[r.reason]}`); });
  };
  const rightClickPack = (e: InventoryEntry) => {
    void sessionRef.current?.dropItem(e.uid).then((r) => { if (r !== "ok") infoLine(`${e.name}: ${DROP_REFUSALS[r]}`); });
  };

  const restart = () => {
    setLog([]);
    void sessionRef.current?.restart();
  };
  /** L: back to the last checkpoint (fresh log line if there's none yet). */
  const loadCheckpoint = () => {
    const s = sessionRef.current;
    if (!s) return;
    if (!s.getLastCheckpoint()) { infoLine("No checkpoint yet"); return; }
    s.restoreCheckpoint().catch((e: unknown) => infoLine(`Couldn't load the checkpoint: ${e instanceof Error ? e.message : String(e)}`));
  };
  const showInEditor = (levelId: string, id: string) => {
    store.setActiveLevel(levelId);
    store.selectObject(id);
    store.stopPreview();
  };

  // Esc exits, R restarts, L loads the last checkpoint, H toggles hidden traps, P pauses, N steps, ` toggles the debugger.
  // While typing in the debugger, Esc only leaves the field and the other keys are the field's.
  const keys = useRef({ togglePause, stepOnce, restart, loadCheckpoint, prefsOpen: prefs.open });
  keys.current = { togglePause, stepOnce, restart, loadCheckpoint, prefsOpen: prefs.open };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) {
        if (e.code === "Escape") { e.preventDefault(); (e.target as HTMLElement).blur(); }
        return;
      }
      if (store.modalOpen) return; // a window over the preview (the sprite picker)
      // An open talk takes the keys: Enter/Space page on (and to a line that follows), 1-4 choose (last page), Escape closes it.
      const t = talkRef.current;
      const s = sessionRef.current;
      if (t.view && s && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const n = /^Digit([1-4])$/.exec(e.code);
        if (e.code === "Escape") { e.preventDefault(); s.endTalk(); return; }
        if (e.code === "Enter" || e.code === "Space" || e.code === "NumpadEnter") {
          e.preventDefault();
          if (onLastPage(t) && t.view.continues) s.continueTalk();
          else dispatchTalk({ type: "next" });
          return;
        }
        if (n && onLastPage(t)) { e.preventDefault(); s.answerTalk(Number(n[1]) - 1); return; }
      }
      if (e.code === "Escape") { e.preventDefault(); store.stopPreview(); return; }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const k = keys.current;
      if (e.code === "KeyR") k.restart();
      else if (e.code === "KeyL") k.loadCheckpoint();
      else if (e.code === "KeyH") setShowHidden((v) => !v);
      else if (e.code === "KeyP") { e.preventDefault(); k.togglePause(); }
      else if (e.code === "KeyN") { e.preventDefault(); k.stepOnce(); }
      else if (e.code === "Backquote") { e.preventDefault(); updatePrefs({ open: !k.prefsOpen }); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    void sessionRef.current?.setShowHidden(showHidden);
  }, [showHidden]);

  // A sky that finishes decoding after the level was built needs a new build to show.
  useEffect(() => {
    if (skiesRef.current === skies) return;
    skiesRef.current = skies;
    const s = sessionRef.current;
    if (s) s.ready.then(() => s.rebuild()).catch(() => {}); // a failed first build is reported already
  }, [skies]);

  // The session keeps the check across every level build (level change, restart, rebuild, checkpoint).
  useEffect(() => {
    sessionRef.current?.setPaletteCheck(resolvePaletteCheck(paletteCheck.on, paletteCheck.tolerance));
  }, [paletteCheck]);

  // The session keeps click damage across levels, restarts and checkpoints.
  useEffect(() => {
    sessionRef.current?.setClickDamage(clickDamage.on ? clickDamage.amount : null);
  }, [clickDamage]);

  // Largest whole-number scale that fits the stage area (beside the debugger, when it's open).
  const areaW = area.w || win.w;
  const areaH = area.h || win.h;
  const scale = Math.max(1, Math.floor(Math.min((areaW - 16) / PREVIEW_W, (areaH - 60) / PREVIEW_H)));
  const cls = (k: LogLine["kind"]) =>
    k === "damage" ? styles.hudDamage : k === "trigger" ? styles.hudTrigger : k === "state" || k === "teleport" || k === "broadcast" ? styles.hudState : k === "message" ? styles.hudMessage : "";

  const side = isSideDock(prefs.dock);
  const paneSize = clampPaneSize(prefs.size, side ? win.w : win.h);
  const paneFirst = prefs.dock === "left" || prefs.dock === "top";

  const stageArea = (
    <div key="area" ref={areaRef} className={styles.previewArea}>
      {/* Outside the scaled stage, in the letterbox: never over the player's view. */}
      <canvas
        ref={minimapRef} width={32} height={32} className={styles.previewMinimap}
        style={{ display: showMinimap ? undefined : "none" }}
      />
      <div className={styles.previewSizer} style={{ width: PREVIEW_W * scale, height: PREVIEW_H * scale }}>
        <div
          className={styles.previewStage}
          style={{ width: PREVIEW_W, height: PREVIEW_H, transform: `translate(${shake.x}px, ${shake.y}px) scale(${scale})` }}
          onPointerMove={onStagePointerMove} onPointerLeave={onStagePointerLeave}
        >
          <div ref={stageRef} style={{ position: "absolute", inset: 0 }} />
          <div className={styles.hud}>
            <div className={styles.hudTop}>
              <span>{`HP ${hp.hp}/${hp.maxHp}`}</span>
              <span>{levelName}</span>
              <span>T{turn}</span>
            </div>
            {pack.length > 0 && (
              <div className={styles.hudPack}>
                {pack.map((e) => (
                  <div
                    key={e.uid} className={styles.hudPackItem} title={`${e.name} (slot ${e.slot}): click to use, cast or equip, Shift+click to cast from gear, right-click to drop`}
                    onClick={(ev) => clickPack(e, ev.shiftKey)}
                    onContextMenu={(ev) => { ev.preventDefault(); rightClickPack(e); }}
                  >{e.equipped ? "(E) " : ""}{e.kind === "coins" ? `${e.amount ?? e.value} gp` : e.name}{e.charges === undefined ? "" : ` [${e.charges}]`}</div>
                ))}
              </div>
            )}
            {pause.paused && <div className={styles.hudPaused}>{pause.busy ? "PAUSING…" : `PAUSED · T${turn}`}</div>}
            <div className={styles.hudLog}>
              {log.map((l) => <div key={l.id} className={cls(l.kind)}>{l.text}</div>)}
            </div>
            {signRead.shown && <div key={signRead.seq} className={styles.hudSign}>{signRead.shown.text}</div>}
            {tooltip && (
              <div
                className={styles.hudTooltip}
                style={{
                  ...(tooltip.x < PREVIEW_W / 2 ? { left: tooltip.x + 6 } : { right: PREVIEW_W - tooltip.x + 6 }),
                  ...(tooltip.y < PREVIEW_H / 2 ? { top: tooltip.y + 8 } : { bottom: PREVIEW_H - tooltip.y + 4 }),
                }}
              >
                <div>{tooltip.tip.text}</div>
                {tooltip.tip.hint && <div className={tooltip.tip.hint === "Click to read" || tooltip.tip.hint === "Click to talk" ? styles.hudTooltipHint : styles.hudTooltipMuted}>{tooltip.tip.hint}</div>}
              </div>
            )}
            {talk.view && (
              <div className={styles.hudTalk}>
                <div className={styles.hudTalkHead}>
                  <span>{talk.view.name}</span>
                  {talk.view.pages.length > 1 && <span>{talk.page + 1}/{talk.view.pages.length}</span>}
                </div>
                <div className={styles.hudTalkText}>{talk.view.pages[talk.page]}</div>
                <div className={styles.hudTalkButtons}>
                  {!onLastPage(talk) ? (
                    <button className={styles.hudTalkBtn} onClick={() => dispatchTalk({ type: "next" })}>Next ▸</button>
                  ) : talk.view.choices.length ? (
                    talk.view.choices.map((c) => (
                      <button key={c.index} className={styles.hudTalkBtn} onClick={() => sessionRef.current?.answerTalk(c.index)}>{c.index + 1}. {c.label}</button>
                    ))
                  ) : talk.view.continues ? (
                    <button className={styles.hudTalkBtn} onClick={() => sessionRef.current?.continueTalk()}>Next ▸</button>
                  ) : (
                    <button className={styles.hudTalkBtn} onClick={() => sessionRef.current?.endTalk()}>Close</button>
                  )}
                </div>
              </div>
            )}
            {dead && <div className={styles.hudDead}>YOU DIED — R to restart{hasCheckpoint ? " · L to load checkpoint" : ""}</div>}
          </div>
        </div>
      </div>
      <div className={styles.previewButtons}>
        <PaletteCheckControl
          on={paletteCheck.on} tolerance={paletteCheck.tolerance}
          onChange={(on, tolerance) => setPaletteCheck({ on, tolerance })}
        />
        <label title="Left-click destructible furniture (and destructible signs) to damage it instead of interacting; same reach as interact">
          <Checkbox checked={clickDamage.on} onChange={(on) => setClickDamage((c) => ({ ...c, on }))} />
          {" "}Click damages furniture{" "}
        </label>
        {/* Keeps its own text while typing (clear and retype works); commits clamped whole numbers. */}
        <span title="Damage per click (whole number, 1 or more)" style={{ display: "inline-block", width: "4em" }}>
          <IntInput value={clickDamage.amount} min={1} max={999} onChange={(n) => setClickDamage((c) => ({ ...c, amount: n }))} />
        </span>
        <button className={prefs.open ? base.active : ""} onClick={() => updatePrefs({ open: !prefs.open })} title="Show or hide the debugger (`)">
          {pause.paused ? "⏸ " : ""}Debug (`)
        </button>
        <button onClick={() => store.stopPreview()}>Exit preview (Esc)</button>
      </div>
      <div className={styles.previewHelp}>
        {pause.paused ? "⏸ Paused (keys step) · " : combat ? "⚔ Combat (turn-based) · " : ""}
        {mode === "auto" ? `Auto (${store.project.gameplay.tickMs} ms ticks exploring) · ` : mode === "realtime" ? `Realtime (${store.project.gameplay.tickMs} ms ticks) · ` : "Turn-based · "}W/S move · A/D strafe · Q/E turn · F/Space interact · walk into or click a monster beside you to attack it · click a door or object within {store.project.gameplay.clickRange ?? 3} cells to use it · hover a sign to see its text, click to read it · click an item to pick it up (no turn) · click a reachable trap to disarm it · with "Click damages furniture" on, clicks hit destructible furniture · pack: click to use, cast or equip, Shift+click to cast from gear, right-click to drop · . wait · R restart · L checkpoint · H {showHidden ? "hide" : "show"} hidden traps · P pause · N step · ` debugger · {PREVIEW_W}×{PREVIEW_H} ×{scale}
      </div>
    </div>
  );

  const pane = prefs.open && (
    <div key="pane" className={styles.debugDock} style={side ? { width: paneSize } : { height: paneSize }}>
      <DebugPane
        session={session} snap={snap} overlay={overlay} store={store} atlas={atlas}
        prefs={prefs} onPrefs={updatePrefs} onSection={setSection}
        log={debugLog.log} rawLog={debugLog.raw}
        selected={selected} onSelect={setSelected}
        showHidden={showHidden} onShowHidden={setShowHidden}
        showMinimap={showMinimap} onShowMinimap={setShowMinimap}
        onTogglePause={togglePause} onStep={stepOnce} onRestart={restart}
        onOverlay={() => setOverlayRev((n) => n + 1)}
        onShowInEditor={showInEditor}
      />
    </div>
  );
  const splitter = prefs.open && <Splitter key="split" dock={prefs.dock} size={paneSize} onResize={(size) => updatePrefs({ size })} />;

  return (
    <div className={base.preview} data-ui="preview" style={{ flexDirection: side ? "row" : "column" }}>
      {paneFirst ? [pane, splitter, stageArea] : [stageArea, splitter, pane]}
    </div>
  );
}
