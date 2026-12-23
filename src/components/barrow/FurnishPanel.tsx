// The docked Furnish panel: a theme and suggestions, up to a few ideas per room drawn as ghosts on the map, and
// ways to keep adjusting them (lock, swap, remove, change in words, rearrange, step back) before Apply. The
// session's rules are in src/llm/furnishSession.ts, the requests in src/llm/furnishRunner.ts.
import { useEffect, useState } from "react";
import type { EditorStore } from "../../model/store";
import { roomCells } from "../../model/ops";
import { Checkbox } from "../controls/Checkbox";
import { Panel, Row } from "../controls/Panel";
import { TextInput } from "../controls/Inputs";
import BarrowSettingsFields from "./BarrowSettingsFields";
import PromptSuggestions from "./PromptSuggestions";
import { useBarrow } from "./useBarrow";
import { BarrowError, FURNISH_ROUTE, SUGGEST_ROUTE, barrowErrorMessage, barrowFurnish, type SuggestContext } from "../../llm/barrowClient";
import { FORM_GLYPHS } from "../../llm/furnishSprites";
import { CP437_CHARS } from "../../engine/asciiGlyphs";
import { conceptFor, type RoleId } from "../../llm/concepts";
import { MAX_CHANGE, MAX_COUNT, MAX_THEME, type FillItem } from "../../llm/furnish";
import { requestFurnish, roomTag, sampleIdea, type FurnishJob } from "../../llm/furnishRunner";
import {
  addShown, currentVersion, draftOf, draftsOf, isPending, pickIdea, rearrange, removeItem, setItem, stepVersion, type FurnishSession, type RoomDraft,
} from "../../llm/furnishSession";
import { lookMarks } from "../../llm/look";
import { ghostGlyph } from "../../llm/proposal";
import { RequestQueue } from "../../llm/requestQueue";
import sampleResponse from "../../llm/fixtures/furnish-response.sample.json";
import { Select } from "../controls/Select";
import { DensityRow, OtherLevelRow, Warnings } from "./BarrowFields";
import base from "../../styles/base.module.css";
import styles from "../../styles/barrow.module.css";

const IDEAS = 3;
/** After one of these the requests behind it would fail the same way. */
const STOPS_ALL = new Set(["unreachable", "model_unreachable", "not_found"]);
const splitAvoid = (text: string) => text.split(",").map((s) => s.trim()).filter((s) => s !== "");

export default function FurnishPanel({ store }: { store: EditorStore }) {
  const barrow = useBarrow();
  const { settings, healthOk, hasRoute } = barrow;
  const [queue] = useState(() => new RequestQueue());
  const [, redraw] = useState(0);
  const [theme, setTheme] = useState(store.furnish?.theme ?? "");
  const [change, setChange] = useState("");
  /** The last failure, with the job to try again, or (no retry) a plain message. */
  const [notice, setNotice] = useState<{ text: string; roomId: number; retry?: FurnishJob } | null>(null);
  const [batch, setBatch] = useState<{ total: number; done: number } | null>(null);
  /** Ideas asked for per room, so a retry after a failure uses a new seed. */
  const [asked] = useState(() => new Map<number, number>());

  useEffect(() => {
    queue.listen(() => redraw((n) => n + 1));
    return () => {
      queue.listen(undefined);
      queue.cancel();
    };
  }, [queue]);

  const s = store.furnish;
  const level = s && store.levelById(s.levelId);
  if (!s || !level) return null;

  /** Always edits the session as it is now, never this render's copy. */
  const edit = (f: (s: FurnishSession) => FurnishSession) => { if (store.furnish) store.setFurnish(f(store.furnish)); };
  const roomOf = (id: number) => (Object.prototype.hasOwnProperty.call(level.rooms, id) ? level.rooms[id] : undefined);
  const commitTheme = (text = theme) => {
    const t = text.trim().slice(0, MAX_THEME);
    edit((now) => (now.theme === t ? now : { ...now, theme: t }));
  };

  const ask = async (roomId: number, job: FurnishJob): Promise<boolean> => {
    commitTheme();
    setNotice(null);
    try {
      const told = await requestFurnish(store, queue, (req, signal) => barrowFurnish(settings, req, { signal }), roomId, job, () => settings.model);
      if (told) setNotice({ text: told, roomId });
      return true;
    } catch (e) {
      if (e instanceof BarrowError && e.code === "aborted") return false;
      setNotice({ text: `${roomOf(roomId)?.name ?? "Room"}: ${barrowErrorMessage(e, settings.url)}`, roomId, retry: job });
      if (e instanceof BarrowError && STOPS_ALL.has(e.code)) queue.cancel();
      return false;
    }
  };
  const askIdea = (roomId: number) => {
    const nth = asked.get(roomId) ?? 0;
    asked.set(roomId, nth + 1);
    return ask(roomId, { kind: "idea", nth });
  };
  const retry = (roomId: number, job: FurnishJob) => void (job.kind === "idea" ? askIdea(roomId) : ask(roomId, { ...job, again: (job.again ?? 0) + 1 }));
  const askIdeas = (roomId: number) => { for (let i = 0; i < IDEAS; i++) void askIdea(roomId); };

  const drafts = draftsOf(s);
  const waiting = (roomId: number) => queue.count(roomTag(roomId)) > 0;
  const emptyRooms = drafts.filter((d) => !d.versions.length && !waiting(d.roomId));
  const furnishAll = () => {
    setBatch({ total: emptyRooms.length, done: 0 });
    void Promise.all(emptyRooms.map((d) => askIdea(d.roomId).then(() => setBatch((b) => b && { ...b, done: b.done + 1 })))).then(() => setBatch(null));
  };

  const apply = (roomIds: number[]) => {
    // Whatever these rooms were still waiting for would draw over what is now on the map.
    for (const id of roomIds) queue.cancel(roomTag(id));
    store.applyFurnish(roomIds);
  };
  const close = () => {
    if (drafts.some(isPending) && !confirm("Close Furnish? Ideas that weren't applied are lost.")) return;
    store.setFurnish(null);
  };
  const activate = (roomId: number) => {
    edit((now) => ({ ...now, activeRoomId: roomId }));
    if (store.level.id === s.levelId) store.setSelection(roomCells(level, roomId));
  };

  const otherLevel = store.level.id !== s.levelId;
  const noRoute = healthOk && !hasRoute(FURNISH_ROUTE);
  const hasTheme = theme.trim() !== "";
  const canAsk = hasTheme && !noRoute;
  const whyNot = noRoute ? "This barrow can't furnish yet; update it" : !hasTheme ? "Type a theme or click a suggestion first" : undefined;
  const pending = drafts.filter(isPending).map((d) => d.roomId);
  const draft = draftOf(s, s.activeRoomId);
  const room = roomOf(s.activeRoomId);
  const context = (items: string[], only?: number): SuggestContext => ({
    level: level.name, theme: theme.trim(), items,
    rooms: drafts.filter((d) => only === undefined || d.roomId === only).flatMap((d) => { const r = roomOf(d.roomId); return r ? [{ name: r.name, type: r.type }] : []; }),
  });
  const suggestions = {
    avoid: s.avoid, shown: s.shown, queue, settings, canAsk: healthOk && hasRoute(SUGGEST_ROUTE),
    onShown: (texts: string[]) => edit((now) => addShown(now, texts)),
  };
  const sendChange = () => {
    const words = change.trim();
    if (words && draft) void ask(draft.roomId, { kind: "change", change: words });
  };

  return (
    <Panel title={`Furnish: ${level.name}`} extra={<button onClick={close} title="Close Furnish (what you applied stays)">Close</button>}>
      {otherLevel && <OtherLevelRow text={`These ideas are for level ${level.name}`} onGo={() => store.setActiveLevel(s.levelId)} />}
      <Row label="Theme" title="Who uses these rooms, or what they're like">
        <input
          className={base.grow} value={theme} maxLength={MAX_THEME} placeholder="prehistoric hunters' winter camp"
          onChange={(e) => setTheme(e.target.value)} onBlur={() => commitTheme()} onKeyDown={(e) => e.key === "Enter" && commitTheme()}
        />
      </Row>
      <PromptSuggestions {...suggestions} kind="theme" value={theme} context={context([])} onPick={(t) => { setTheme(t); commitTheme(t); }} />
      {drafts.some((d) => d.versions.length > 0 && d.theme !== theme.trim()) && <div className={base.muted}>New ideas will use the new theme</div>}
      <Row label="Avoid" title="Comma list of things to leave out">
        <TextInput value={s.avoid.join(", ")} placeholder="skulls, gold" onChange={(v) => edit((now) => ({ ...now, avoid: splitAvoid(v) }))} />
      </Row>
      <DensityRow value={s.density} title="How full the rooms get" onChange={(density) => edit((now) => ({ ...now, density }))} />
      <div className={styles.chipRow}>
        {drafts.map((d) => (
          <button
            key={d.roomId} className={`${styles.promptChipText} ${d.roomId === s.activeRoomId ? base.active : ""}`} style={{ maxWidth: "100%" }}
            title={d.applied ? "Applied" : waiting(d.roomId) ? "Waiting for barrow" : d.versions.length ? "Has ideas" : "No ideas yet"}
            onClick={() => activate(d.roomId)}
          >
            {waiting(d.roomId) ? "…" : d.applied ? "✓" : d.versions.length ? "●" : "○"} {roomOf(d.roomId)?.name ?? `Room ${d.roomId}`}
          </button>
        ))}
        {drafts.length === 0 && <span className={base.muted}>This level has no rooms to furnish. Paint a room first, then open Furnish again.</span>}
      </div>
      <div className={base.row}>
        <button disabled={!canAsk || !emptyRooms.length || !!batch} title={whyNot ?? "One idea for each room without any"} onClick={furnishAll}>Furnish all empty rooms</button>
        {batch && <span className={base.muted}>Room {Math.min(batch.done + 1, batch.total)} of {batch.total}</span>}
        <span className={base.grow} />
        {(queue.running || batch) && <button title="Cancel everything still waiting (finished rooms stay)" onClick={() => queue.cancel()}>Stop</button>}
      </div>
      {notice && (
        <div className={base.row}>
          <span className={`${base.grow} ${base.warn}`} role="alert">{notice.text}</span>
          {notice.retry && <button disabled={waiting(notice.roomId)} onClick={() => retry(notice.roomId, notice.retry!)}>Try again</button>}
        </div>
      )}
      {noRoute && (
        <div className={base.row}>
          <span className={`${base.grow} ${base.warn}`}>This barrow can't furnish yet; update it</span>
          {draft && <button title="Show the shipped sample idea in this room (no model)" onClick={() => edit((now) => sampleIdea(now, level, draft.roomId, sampleResponse.plan))}>Use the sample</button>}
        </div>
      )}
      {draft && room && (
        <div className={styles.proposalGroup}>
          <div className={styles.chipRow}>
            <strong>{room.name}</strong>
            <span className={base.muted}>· {room.type === "none" ? "no type" : room.type} · {roomCells(level, room.id).length} cells</span>
          </div>
          <div className={styles.chipRow}>
            {draft.ideas.map((id, n) => {
              const v = draft.versions.find((o) => o.id === id);
              return (
                <button
                  key={id} className={`${styles.ideaButton} ${!draft.applied && currentVersion(draft)?.id === id ? base.active : ""}`}
                  title={v?.items.slice(0, 3).map((i) => i.name).join(", ") || "Nothing"} onClick={() => edit((now) => pickIdea(now, draft.roomId, n))}
                >
                  {n + 1}
                </button>
              );
            })}
            <button disabled={!canAsk || waiting(draft.roomId)} title={whyNot ?? (waiting(draft.roomId) ? "Waiting for barrow" : `Ask for ${IDEAS} ideas; the first shows as soon as it's ready`)} onClick={() => askIdeas(draft.roomId)}>
              {waiting(draft.roomId) ? "Thinking…" : draft.ideas.length ? "More ideas" : "Get ideas"}
            </button>
          </div>
          {currentVersion(draft) && <RoomIdea store={store} draft={draft} waiting={waiting(draft.roomId)} whyNot={whyNot} edit={edit} ask={(job) => void ask(draft.roomId, job)} />}
          {currentVersion(draft) && !draft.applied && (
            <>
              <Row label="Change" title="Rewrites the unlocked objects to follow the words">
                <input
                  className={base.grow} value={change} maxLength={MAX_CHANGE} placeholder="make it the chieftain's"
                  onChange={(e) => setChange(e.target.value)} onKeyDown={(e) => e.key === "Enter" && canAsk && !waiting(draft.roomId) && sendChange()}
                />
                <button disabled={!canAsk || !change.trim() || waiting(draft.roomId)} title={whyNot} onClick={sendChange}>Change</button>
              </Row>
              <PromptSuggestions {...suggestions} kind="change" value={change} context={context(currentVersion(draft)!.items.map((i) => i.name), draft.roomId)} onPick={setChange} />
            </>
          )}
          <div className={styles.chipRow}>
            <button disabled={!isPending(draft)} title="Same objects, new places (no model)" onClick={() => edit((now) => rearrange(now, draft.roomId))}>Rearrange</button>
            <button disabled={draft.current <= 0} title="The version before" aria-label="The version before" onClick={() => edit((now) => stepVersion(now, draft.roomId, -1))}>◀</button>
            <span className={base.muted}>{draft.current + 1}/{draft.versions.length}</span>
            <button disabled={draft.current >= draft.versions.length - 1} title="The version after" aria-label="The version after" onClick={() => edit((now) => stepVersion(now, draft.roomId, 1))}>▶</button>
            {draft.applied && <button title="Show this version again, placed around what is on the map" onClick={() => edit((now) => stepVersion(now, draft.roomId, 0))}>Show again</button>}
            <span className={base.grow} />
            <button disabled={otherLevel || !isPending(draft)} title="Put this room's furniture on the map (one undo step)" onClick={() => apply([draft.roomId])}>Apply room</button>
            <button disabled={otherLevel || !pending.length} title="Put every room's furniture on the map (one undo step)" onClick={() => apply(pending)}>Apply all</button>
          </div>
          <Warnings items={draft.warnings} />
        </div>
      )}
      <BarrowSettingsFields settings={settings} onChange={barrow.setSettings} health={barrow.health} onRecheck={barrow.recheck} />
    </Panel>
  );
}

/** The version on show: who and what it's made of, then one row per object. */
function RoomIdea({ store, draft, waiting, whyNot, edit, ask }: {
  store: EditorStore; draft: RoomDraft; waiting: boolean; whyNot: string | undefined;
  edit: (f: (s: FurnishSession) => FurnishSession) => void; ask: (job: FurnishJob) => void;
}) {
  const v = currentVersion(draft)!;
  const id = draft.roomId;
  const level = store.levelById(store.furnish!.levelId)!;
  const rows = new Map(store.llmProposal?.rows.map((r) => [r.key, r]));
  const free = conceptFor(level.rooms[id]).roles.filter((r) => !v.items.some((i) => i.role === r.role));
  const set = (item: FillItem, patch: Parameters<typeof setItem>[3]) => edit((s) => setItem(s, id, item.id, patch));
  if (draft.applied) return <div className={base.muted}>Applied: {v.items.filter((i) => i.on).map((i) => i.name).join(", ") || "nothing"}. Pick an idea, or ask for more, to add to the room.</div>;
  return (
    <>
      <div className={base.muted}>{[v.people, v.materials].filter(Boolean).join(" · ")}</div>
      {v.items.map((item) => {
        const row = rows.get(`${id}:${item.id}`);
        const first = row?.objects[0];
        const look = first ? lookMarks(first.props) : null;
        return (
          <div key={item.id} className={first ? undefined : styles.furnishDim}>
            <div className={styles.furnishItem}>
              <Checkbox checked={item.on} title="Show and place this" ariaLabel={`Use ${item.name}`} onChange={(on) => set(item, { on })} />
              <span className={styles.proposalGlyph}>{first ? ghostGlyph(first) : CP437_CHARS[FORM_GLYPHS[item.form]]}</span>
              <TextInput value={item.name} onChange={(name) => set(item, { name })} />
              <button title="Remove" aria-label="Remove" onClick={() => edit((s) => removeItem(s, id, item.id))}>✕</button>
            </div>
            <div className={`${styles.furnishItem} ${styles.furnishControls}`}>
              <button className={item.locked ? base.active : ""} aria-pressed={item.locked} title={item.locked ? "Locked: changes, swaps and new ideas keep it" : "Lock: keep it through changes, swaps and new ideas"} onClick={() => set(item, { locked: !item.locked })}>
                {item.locked ? "🔒" : "🔓"}
              </button>
              <button disabled={item.count <= 1} title="One fewer" aria-label="One fewer" onClick={() => set(item, { count: item.count - 1 })}>−</button>
              <span>{item.count}</span>
              <button disabled={item.count >= MAX_COUNT} title="One more" aria-label="One more" onClick={() => set(item, { count: item.count + 1 })}>+</button>
              <button disabled={waiting || item.locked || !!whyNot} title={whyNot ?? (item.locked ? "Unlock it to swap it" : "Swap for something else that does the same job")} aria-label="Swap" onClick={() => ask({ kind: "swap", itemId: item.id })}>⟳</button>
              {(item.stripped || look?.label) && (
                <button
                  className={item.stripped ? base.active : ""} aria-pressed={!!item.stripped}
                  title={item.stripped ? "Look stripped. Click to restore it" : `${look!.label}. Click to strip this look`}
                  aria-label={item.stripped ? "Restore look" : "Strip look"} onClick={() => set(item, { stripped: !item.stripped })}
                >
                  {item.stripped ? "plain" : <><span className={styles.lookSwatch} style={{ background: look!.tint ?? "transparent" }} />{look!.marks}</>}
                </button>
              )}
              {item.on && row?.note && <span className={`${base.muted} ${styles.furnishNote}`}>{row.note}</span>}
            </div>
          </div>
        );
      })}
      {free.length > 0 && (
        <Select<RoleId | "">
          value="" disabled={waiting || !!whyNot} title={whyNot ?? "Ask barrow for one more object with this job"} onChange={(role) => role && ask({ kind: "role", role })}
          options={[{ value: "", label: "+ Add role" }, ...free.map((r) => ({ value: r.role, label: r.role }))]}
        />
      )}
    </>
  );
}
