/**
 * The preview debugger: pause, inspect, tweak and step the running session. Live runtime state
 * goes through the session's debug API (patchMonster/patchObject/setHp/...); authored props go to
 * the session-only prop overlay, and each can be saved back to the project explicitly.
 */
import { useState, type MouseEvent, type ReactNode } from "react";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import type { EditorStore } from "../../model/store";
import type { Facing } from "../../model/types";
import { FLUID_LEVELS_PER_STEP } from "../../model/fluids";
import { equipSlotOf, gearText } from "../../model/gear";
import { COMBAT_STAT_DEFAULTS, PLAY_MODES, type PlayMode, type Session, type SessionSnapshot } from "../../runtime/session";
import { Checkbox } from "../controls/Checkbox";
import { Row } from "../controls/Panel";
import { IntInput, TextInput } from "../controls/Inputs";
import { formatTokenValue, parseTokenValue } from "../../runtime/tokens";
import { EntitiesSection, SelectedSection, type Selection } from "./EntitySections";
import LogSection, { type DebugLogEntry } from "./LogSection";
import type { PropOverlay } from "./propOverlay";
import { DOCKS, type Dock, type PreviewPrefs } from "./usePreviewPrefs";
import { AddRow } from "../controls/AddRow";
import { FACINGS } from "../../ui/labels";
import base from "../../styles/base.module.css";
import styles from "../../styles/preview.module.css";

const DOCK_ICON: Record<Dock, string> = { left: "◧", right: "◨", top: "⬒", bottom: "⬓" };

function Section({ id, title, prefs, onSection, defaultOpen = true, extra, children }: {
  id: string; title: string; prefs: PreviewPrefs; onSection: (id: string, open: boolean) => void; defaultOpen?: boolean; extra?: ReactNode; children: ReactNode;
}) {
  const open = prefs.sections[id] ?? defaultOpen;
  return (
    <div className={base.panel}>
      <div className={`${base.panelHead} ${styles.debugSectionHead}`} onClick={() => onSection(id, !open)}>
        <span>{open ? "▾" : "▸"}</span>
        <span className={base.grow}>{title}</span>
        {extra && <span onClick={(e) => e.stopPropagation()}>{extra}</span>}
      </div>
      {open && <div className={base.panelBody}>{children}</div>}
    </div>
  );
}

export interface DebugPaneProps {
  session: Session | null;
  snap: SessionSnapshot | null;
  overlay: PropOverlay;
  store: EditorStore;
  atlas: AtlasBundle;
  prefs: PreviewPrefs;
  onPrefs: (patch: Partial<PreviewPrefs>) => void;
  onSection: (id: string, open: boolean) => void;
  log: DebugLogEntry[];
  rawLog: DebugLogEntry[];
  selected: Selection;
  onSelect: (s: Selection) => void;
  showHidden: boolean;
  onShowHidden: (on: boolean) => void;
  showMinimap: boolean;
  onShowMinimap: (on: boolean) => void;
  onTogglePause: () => void;
  onStep: () => void;
  onRestart: () => void;
  onOverlay: () => void;
  onShowInEditor: (levelId: string, id: string) => void;
}

/** "water level 6/7 (0.85 steps)" for the party's cell, or "none". */
function fluidLine(session: Pick<Session, "getFluidAt">, x: number, z: number): string {
  let f: { type: string; depth: number; level: number } | null = null;
  try { f = session.getFluidAt(x, z); } catch { return "none"; }
  return f ? `${f.type} level ${f.level}/${FLUID_LEVELS_PER_STEP} (${f.depth.toFixed(2)} steps)` : "none";
}

/** "water at 0.43, heading for 2, tide rising (12 turns)" (floor heights) for the level's sea, or null without one. */
function seaLine(session: Pick<Session, "getSea" | "getTide">): string | null {
  let sea: ReturnType<Session["getSea"]> = null;
  try { sea = session.getSea(); } catch { return null; }
  if (!sea) return null;
  const n = (v: number) => String(Math.round(v * 100) / 100);
  const to = sea.target === null ? ", going away" : sea.target === sea.height ? "" : `, heading for ${n(sea.target)}`;
  const tide = session.getTide();
  return `${sea.type} at ${n(sea.height)}${to}${tide ? `, tide ${tide.phase} (${tide.turnsLeft} turns)` : ""}${sea.host ? " (host)" : ""}`;
}

export default function DebugPane(props: DebugPaneProps) {
  const { session, snap, overlay, store, prefs, onPrefs, onSection } = props;
  const [channel, setChannel] = useState("");
  const sea = session ? seaLine(session) : null;
  const [err, setErr] = useState<string | null>(null);
  const tryDo = (fn: () => unknown) => {
    try {
      const r = fn();
      if (r instanceof Promise) r.catch((e: unknown) => setErr(e instanceof Error ? e.message : String(e)));
      setErr(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    }
  };
  const selectId = (id: string) => props.onSelect({ id });

  // Buttons and checkboxes mustn't keep focus: Space/Enter would press them again instead of playing.
  const dropFocus = (e: MouseEvent) => {
    const t = e.target as HTMLElement;
    const el = t.closest("button") ?? (t instanceof HTMLInputElement && t.type === "checkbox" ? t : null);
    if (el) setTimeout(() => el.blur(), 0);
  };

  const level = snap?.levelId ? overlay.level(snap.levelId) : undefined;
  const paused = snap?.paused ?? false;
  const busy = snap?.busy ?? false;
  const teleport = (x: number, z: number, facing: Facing) => {
    if (snap?.levelId) tryDo(() => session?.teleport(snap.levelId!, x, z, facing));
  };

  return (
    <div className={styles.debugPane} onClickCapture={dropFocus}>
      <div className={styles.debugHead}>
        <b className={base.grow}>Debugger</b>
        {DOCKS.map((d) => (
          <button key={d} className={prefs.dock === d ? base.active : ""} title={`Dock ${d}`} onClick={() => onPrefs({ dock: d })}>{DOCK_ICON[d]}</button>
        ))}
        <button title="Close the debugger (`)" onClick={() => onPrefs({ open: false })}>✕</button>
      </div>

      <div className={styles.debugControls}>
        <button className={paused ? base.active : ""} onClick={props.onTogglePause} title="Pause / resume (P)">
          {paused ? (busy ? "Pausing…" : "▶ Resume") : "⏸ Pause"}
        </button>
        <button onClick={props.onStep} disabled={!paused || busy} title="Run one turn (a wait; in realtime, one idle tick) and stay paused (N)">Step (N)</button>
        <button onClick={props.onRestart} title="Restart from the start (R)">Restart</button>
        <button
          className={overlay.needsRebuild ? base.active : ""}
          onClick={() => tryDo(async () => { overlay.clearRebuild(); props.onOverlay(); await session?.rebuild(); })}
          title="Rebuild the level view (shows changed sprites and other visual props)"
        >Rebuild</button>
        <Checkbox className={base.debugCheck} title="Draw hidden traps (H)" checked={props.showHidden} onChange={(on) => props.onShowHidden(on)} label="hidden" />
        <Checkbox className={base.debugCheck} title="Show the minimap in the corner of the preview" checked={props.showMinimap} onChange={(on) => props.onShowMinimap(on)} label="minimap" />
      </div>
      {paused && <div className={base.help}>Paused: movement keys step one action at a time; click a billboard to select it.</div>}
      {snap && (
        <div className={styles.debugControls}>
          <select value={snap.mode} onChange={(e) => tryDo(() => session?.setMode(e.target.value as PlayMode))} title="Play mode (this preview only)">
            {PLAY_MODES.map((m) => <option key={m} value={m}>{m}</option>)}
          </select>
          <span className={base.muted}>tick</span>
          <IntInput value={snap.tickMs} min={16} max={5000} onChange={(ms) => session?.setTickMs(ms)} />
          <span className={base.muted}>ms</span>
        </div>
      )}
      {err && <div className={styles.debugErr}>{err}</div>}

      {!snap || !session ? <div className={base.muted}>Loading…</div> : (
        <div className={styles.debugSections}>
          <Section id="session" title="Session" prefs={prefs} onSection={onSection}>
            <div>{snap.levelName ?? "(loading)"} <span className={base.muted}>{snap.levelId}</span></div>
            <div>
              T{snap.turn} · {snap.mode}{snap.realtime ? " (realtime now)" : ""}{snap.combat ? " · combat" : ""}
              {snap.dead ? " · dead" : ""}{snap.loading ? " · loading" : ""}{snap.busy ? " · busy" : ""}
            </div>
            <Row label="x / z / facing" title="Editing teleports the player there">
              <IntInput value={snap.x} min={0} max={(level?.width ?? 1000) - 1} onChange={(x) => teleport(x, snap.z, snap.facing)} />
              <IntInput value={snap.z} min={0} max={(level?.height ?? 1000) - 1} onChange={(z) => teleport(snap.x, z, snap.facing)} />
              <select value={snap.facing} onChange={(e) => teleport(snap.x, snap.z, +e.target.value as Facing)}>
                {FACINGS.map((f, i) => <option key={f} value={i}>{f}</option>)}
              </select>
            </Row>
            {snap.initiative.length > 0 && (
              <>
                <div className={base.palGroup}>Initiative</div>
                <div className={base.list}>
                  {snap.initiative.map((e) => (
                    <div key={e.id} className={base.listItem} onClick={e.kind === "monster" ? () => selectId(e.id) : undefined}>
                      <span className={base.grow}>{e.kind === "party" ? "Party" : e.name}</span>
                      <span className={base.muted}>{e.score} (rolled {e.roll})</span>
                    </div>
                  ))}
                </div>
              </>
            )}
          </Section>

          <Section id="party" title="Party" prefs={prefs} onSection={onSection}>
            {(() => {
              const { hp, maxHp, ...stats } = snap.stats;
              const own = (k: string) => Object.prototype.hasOwnProperty.call(stats, k);
              const extra = Object.keys(stats).filter((k) => !Object.prototype.hasOwnProperty.call(COMBAT_STAT_DEFAULTS, k));
              return (
                <div className={styles.debugCard}>
                  <div className={base.row}>
                    <b className={base.grow}>Party</b>
                    {hp <= 0 && <span className={`${styles.stateChip} ${styles.stateChipDead}`}>down</span>}
                    <button onClick={() => tryDo(() => session.setHp(maxHp))}>Full heal</button>
                  </div>
                  <Row label="HP / max">
                    <IntInput value={hp} min={0} max={9999} onChange={(v) => tryDo(() => session.setHp(v))} />
                    <IntInput value={maxHp} min={1} max={9999} onChange={(v) => tryDo(() => session.setStat("maxHp", v))} />
                  </Row>
                  <Row label="Fluid" title="The fluid on the party's cell (7 levels per floor step; level 7 drowns)">
                    <span className={base.muted}>{fluidLine(session, snap.x, snap.z)}</span>
                  </Row>
                  {sea && (
                    <Row label="Sea" title="The level's sea: its fluid, the floor height of its surface now and where it is heading">
                      <span className={base.muted}>{sea}</span>
                    </Row>
                  )}
                  <Row label="Gear" title="The party's gear, on top of the stats below">
                    <span className={base.muted}>{gearText(session.getGear())}</span>
                  </Row>
                  {(Object.keys(COMBAT_STAT_DEFAULTS) as (keyof typeof COMBAT_STAT_DEFAULTS)[]).map((k) => (
                    <Row key={k} label={k} title={own(k) ? undefined : `Default ${COMBAT_STAT_DEFAULTS[k]}`}>
                      <IntInput value={own(k) ? stats[k]! : COMBAT_STAT_DEFAULTS[k]} onChange={(v) => tryDo(() => session.setStat(k, v))} />
                      {!own(k) && <span className={base.muted}>default</span>}
                    </Row>
                  ))}
                  {extra.map((k) => (
                    <Row key={k} label={k}>
                      <IntInput value={stats[k]!} min={-99999} max={99999} onChange={(v) => tryDo(() => session.setStat(k, v))} />
                    </Row>
                  ))}
                  <AddRow placeholder="new stat name" button="Add stat" onAdd={(t) => tryDo(() => session.setStat(t.trim(), 0))} />
                </div>
              );
            })()}
          </Section>

          <Section id="tokens" title="Tokens" prefs={prefs} onSection={onSection}>
            {Object.keys(snap.tokens).length === 0 && <div className={base.muted}>No tokens set.</div>}
            {Object.entries(snap.tokens).map(([k, v]) => (
              <div key={k} className={base.row}>
                <span className={base.grow} title={k}>{k}</span>
                <TextInput value={formatTokenValue(v)} onChange={(t) => tryDo(() => session.setToken(k, parseTokenValue(t)))} />
                <button title="Delete this token" onClick={() => tryDo(() => session.setToken(k, undefined))}>✕</button>
              </div>
            ))}
            <AddRow placeholder="new token name" button="Add token" onAdd={(t) => tryDo(() => session.setToken(t, true))} />
          </Section>

          <Section id="inventory" title={`Inventory (free ${session.freeSlots()} / ${session.freeSlots() + snap.inventory.length})`} prefs={prefs} onSection={onSection}>
            {snap.inventory.length === 0 && <div className={base.muted}>The pack is empty.</div>}
            {snap.inventory.map((e) => (
              <div key={e.uid} className={base.row} title={e.uid}>
                <span className={base.muted}>{e.slot} {e.side === "left" ? "L" : "R"}</span>
                <span className={base.grow}>{e.equipped ? "(E) " : ""}{e.kind === "coins" ? `${e.amount ?? e.value} gp` : e.name}{e.charges === undefined ? "" : ` [${e.charges}]`}</span>
                <span className={base.muted}>{e.kind}</span>
                <button
                  disabled={paused || busy}
                  title="Use it, or equip and take off gear (passes a turn; not while paused)"
                  onClick={() => tryDo(() => session.useItem(e.uid).then((r) => { if (!r.ok) setErr(`${e.name}: ${r.reason}`); }))}
                >{e.equipped ? "Take off" : equipSlotOf(e.kind, store.project.items.find((d) => d.id === e.defId)?.gear) ? "Equip" : "Use"}</button>
                <button
                  disabled={paused || busy || !(e.defId && store.project.items.find((d) => d.id === e.defId)?.thrown)}
                  title="Throw it at the faced monster (items with Thrown set; passes a turn; not while paused)"
                  onClick={() => tryDo(() => session.throwItem(e.uid).then((r) => { if (!r.ok) setErr(`${e.name}: ${r.reason}`); }))}
                >Throw</button>
                <button
                  disabled={paused || busy || !e.charges}
                  title="Cast its spell at the nearest hostile monster, or on the party (items with a Spell and charges left; passes a turn; not while paused)"
                  onClick={() => tryDo(() => session.castItem(e.uid).then((r) => { if (!r.ok) setErr(`${e.name}: ${r.reason}`); }))}
                >Cast</button>
                <button
                  disabled={paused || busy}
                  title="Drop it in front of you (all of a coin slot; passes a turn; not while paused)"
                  onClick={() => tryDo(() => session.dropItem(e.uid).then((r) => { if (r !== "ok") setErr(`${e.name}: ${r}`); }))}
                >Drop</button>
              </div>
            ))}
          </Section>

          <Section id="entities" title="Entities" prefs={prefs} onSection={onSection}>
            <EntitiesSection snap={snap} selected={props.selected} onSelect={props.onSelect} />
          </Section>

          <Section id="selected" title="Selected" prefs={prefs} onSection={onSection}>
            <SelectedSection
              snap={snap} selected={props.selected} session={session} overlay={overlay} store={store} atlas={props.atlas}
              onOverlay={props.onOverlay} onShowInEditor={props.onShowInEditor}
            />
          </Section>

          <Section id="log" title="Event log" prefs={prefs} onSection={onSection}>
            <LogSection log={props.log} raw={props.rawLog} onSelect={selectId} />
          </Section>

          <Section id="channels" title="Channels" prefs={prefs} onSection={onSection} defaultOpen={false}>
            {snap.channels.length === 0 && <div className={base.muted}>No channels on this level.</div>}
            {snap.channels.map((c) => (
              <div key={c} className={base.row}>
                <span className={base.grow}>{c}</span>
                <button onClick={() => tryDo(() => session.send(c))} title="Fire every receiver on this channel">Send</button>
              </div>
            ))}
            <div className={base.row}>
              <input className={base.grow} value={channel} placeholder="any channel" onChange={(e) => setChannel(e.target.value)} />
              <button disabled={!channel.trim()} onClick={() => tryDo(() => session.send(channel.trim()))}>Send</button>
            </div>
          </Section>
        </div>
      )}
    </div>
  );
}
