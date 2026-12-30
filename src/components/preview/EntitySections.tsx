import { useState } from "react";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import type { EditorStore } from "../../model/store";
import type { Facing, Level, PlacedObject } from "../../model/types";
import type { FurnitureSnapshot, MonsterSnapshot, Session, SessionSnapshot, TrapSnapshot } from "../../runtime/session";
import { enumOptions, isBladeTrap, paramEdit, paramRowKeys, paramsFor, type LevelCellValue, type ParamSchema } from "../../traps/registry";
import { isValidDice, rollDice } from "../../traps/dice";
import { FACING_STEP } from "../../traps/simulate";
import { droppedFurnitureOf, isSealPieceId, sealBlockIdOf } from "../../traps/sealPiece";
import { Checkbox } from "../controls/Checkbox";
import { DamageTypeChecks } from "../controls/DamageTypeChecks";
import { Row } from "../controls/Panel";
import { Select } from "../controls/Select";
import { FloatInput, IntInput, TextInput } from "../controls/Inputs";
import { PaletteColorPicker } from "../controls/PaletteColorPicker";
import { SpritePicker } from "../controls/SpritePicker";
import { normaliseHex } from "../controls/paletteColor";
import { ANY_FLUID, effectiveFluids } from "../../model/fluids";
import { levelCue, musicAreaOptions, musicOf } from "../../model/music";
import { VISUAL_PROP_KEYS, type PropOverlay } from "./propOverlay";
import base from "../../styles/base.module.css";
import styles from "../../styles/preview.module.css";

/** What the debugger has selected: an object (monster, trap, loot, destructible furniture) by id, or a floor item by uid. */
export type Selection = { id: string } | { uid: string } | null;

type Chip = { text: string; tone?: "on" | "warn" | "dead" };

function Chips({ chips }: { chips: Chip[] }) {
  return (
    <>
      {chips.map((c) => (
        <span key={c.text} className={`${styles.stateChip} ${c.tone === "on" ? styles.stateChipOn : c.tone === "warn" ? styles.stateChipWarn : c.tone === "dead" ? styles.stateChipDead : ""}`}>{c.text}</span>
      ))}
    </>
  );
}

const monsterChips = (m: MonsterSnapshot): Chip[] => [
  { text: `HP ${m.state.hp}/${m.state.maxHp}` },
  ...(m.state.dead ? [{ text: "dead", tone: "dead" as const }] : []),
  ...(m.state.engaged ? [{ text: "engaged", tone: "warn" as const }] : []),
  ...(m.state.poisoned > 0 && !m.state.dead ? [{ text: `poisoned ${m.state.poisoned}`, tone: "warn" as const }] : []),
  ...(m.state.casting ? [{ text: "casting", tone: "warn" as const }] : []),
  ...(m.state.fleeing ? [{ text: "fleeing", tone: "warn" as const }] : []),
  ...(m.state.charmed && !m.state.dead ? [{ text: "charmed", tone: "on" as const }] : []),
  ...(!m.state.hostile && !m.state.charmed && !m.state.dead ? [{ text: "peaceful" }] : []),
];

const furnitureChips = (f: FurnitureSnapshot): Chip[] =>
  f.state.destroyed ? [{ text: "destroyed", tone: "dead" }] : [{ text: `HP ${f.state.hp}/${f.state.maxHp}`, ...(f.state.hp < f.state.maxHp ? { tone: "warn" as const } : {}) }];

function trapChips(t: TrapSnapshot): Chip[] {
  if (t.door) return [{ text: t.door.open ? "open" : "closed", tone: t.door.open ? "on" : undefined }, ...(t.door.locked ? [{ text: "locked", tone: "warn" as const }] : [])];
  const s = t.state;
  if (t.trapType === "light") return [{ text: s.on ? "lit" : "out", tone: s.on ? "on" : undefined }];
  return [
    { text: s.enabled ? "armed" : "disabled", tone: s.enabled ? "on" : undefined },
    ...(s.broken ? [{ text: "broken", tone: "dead" as const }] : []),
    // A hidden blade that has swung is seen for good.
    ...(s.revealed && t.object.props.hidden === true ? [{ text: "revealed", tone: "warn" as const }] : []),
    ...(s.spent ? [{ text: "spent", tone: "dead" as const }] : []),
    ...(t.trapType === "lever" ? [{ text: s.on ? "on" : "off" }] : []),
    ...(s.open ? [{ text: "open" }] : []),
    ...(s.activations ? [{ text: `×${s.activations}` }] : []),
  ];
}

/** The id (or floor uid) of whatever is in the cell the player faces. */
export function facedSelection(snap: SessionSnapshot): Selection {
  const d = FACING_STEP[snap.facing];
  const x = snap.x + d.x, z = snap.z + d.z;
  const m = snap.monsters.find((k) => !k.state.dead && k.state.x === x && k.state.z === z);
  if (m) return { id: m.id };
  // Destroyed furniture with no destroyed sprite has vanished: nothing to pick there.
  const shown = snap.furniture.filter((f) => !f.state.destroyed || (typeof f.object.props.destroyedSprite === "string" && f.object.props.destroyedSprite !== ""));
  const o = [...snap.traps, ...snap.loot, ...shown].find((k) => k.object.x === x && k.object.z === z);
  if (o) return { id: o.id };
  const f = snap.floor.find((k) => Math.floor(k.x) === x && Math.floor(k.z) === z);
  return f ? { uid: f.item.uid } : null;
}

export function EntitiesSection({ snap, selected, onSelect }: { snap: SessionSnapshot; selected: Selection; onSelect: (s: Selection) => void }) {
  const [query, setQuery] = useState("");
  const q = query.trim().toLowerCase();
  const match = (...texts: string[]) => !q || texts.some((t) => t.toLowerCase().includes(q));
  const isSel = (id: string) => !!selected && "id" in selected && selected.id === id;
  const item = (key: string, active: boolean, onClick: () => void, label: string, chips: Chip[], where: string) => (
    <div key={key} className={`${base.listItem} ${active ? base.listItemActive : ""}`} onClick={onClick}>
      <span className={base.grow}>{label} <span className={base.muted}>{where}</span></span>
      <Chips chips={chips} />
    </div>
  );
  const monsters = snap.monsters.filter((m) => match(m.name, m.id));
  const traps = snap.traps.filter((t) => match(t.name, t.trapType, t.id));
  const loot = snap.loot.filter((l) => match(l.name, l.id));
  const furniture = snap.furniture.filter((f) => match(f.name, f.id));
  const floor = snap.floor.filter((f) => match(f.item.name, f.item.uid));
  return (
    <>
      <div className={base.row}>
        <input className={base.grow} value={query} placeholder="filter" onChange={(e) => setQuery(e.target.value)} />
        <button onClick={() => onSelect(facedSelection(snap))} title="Select whatever is in the cell you face">Faced</button>
      </div>
      <div className={base.palGroup}>Monsters ({monsters.length})</div>
      <div className={base.list}>
        {monsters.map((m) => item(m.id, isSel(m.id), () => onSelect({ id: m.id }), m.name, monsterChips(m), `(${m.state.x},${m.state.z})`))}
      </div>
      <div className={base.palGroup}>Traps ({traps.length})</div>
      <div className={base.list}>
        {traps.map((t) => item(t.id, isSel(t.id), () => onSelect({ id: t.id }), t.name, trapChips(t), `(${t.object.x},${t.object.z})`))}
      </div>
      <div className={base.palGroup}>Loot ({loot.length})</div>
      <div className={base.list}>
        {loot.map((l) => item(l.id, isSel(l.id), () => onSelect({ id: l.id }), l.name,
          [...(l.state.opened ? [{ text: "opened" }] : []), ...(l.state.locked ? [{ text: "locked", tone: "warn" as const }] : [])], `(${l.object.x},${l.object.z})`))}
      </div>
      {snap.furniture.length > 0 && (
        <>
          <div className={base.palGroup}>Furniture with state ({furniture.length})</div>
          <div className={base.list}>
            {furniture.map((f) => item(f.id, isSel(f.id), () => onSelect({ id: f.id }), f.name, furnitureChips(f), `(${f.object.x},${f.object.z})`))}
          </div>
        </>
      )}
      <div className={base.palGroup}>Floor items ({floor.length})</div>
      <div className={base.list}>
        {floor.map((f) => item(f.item.uid, !!selected && "uid" in selected && selected.uid === f.item.uid, () => onSelect({ uid: f.item.uid }), f.item.name,
          f.reachable ? [{ text: "in reach", tone: "on" }] : [], `(${Math.floor(f.x)},${Math.floor(f.z)})`))}
      </div>
    </>
  );
}

/** A free cell next to (x, z) and the facing that looks at it, for "Go to it". */
function besideCell(level: Level, snap: SessionSnapshot, x: number, z: number): { x: number; z: number; facing: Facing } | null {
  for (let f = 0; f < 4; f++) {
    const d = FACING_STEP[f];
    const nx = x - d.x, nz = z - d.z;
    if (nx < 0 || nz < 0 || nx >= level.width || nz >= level.height || level.cells.solid[nz * level.width + nx]) continue;
    if (snap.monsters.some((m) => !m.state.dead && m.state.x === nx && m.state.z === nz)) continue;
    if (level.objects.some((o) => o.x === nx && o.z === nz && (o.kind === "decoration" || o.kind === "loot") && o.props.blocksMove !== false)) continue;
    return { x: nx, z: nz, facing: f as Facing };
  }
  return null;
}

interface SelectedProps {
  snap: SessionSnapshot;
  selected: Selection;
  session: Session;
  overlay: PropOverlay;
  store: EditorStore;
  atlas: AtlasBundle;
  /** The overlay changed (re-render). */
  onOverlay: () => void;
  onShowInEditor: (levelId: string, id: string) => void;
}

export function SelectedSection({ snap, selected, session, overlay, store, atlas, onOverlay, onShowInEditor }: SelectedProps) {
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
  if (!selected) return <div className={base.muted}>Nothing selected. Click a row above, or (while paused) a billboard in the view.</div>;
  if ("uid" in selected) {
    const f = snap.floor.find((k) => k.item.uid === selected.uid);
    if (!f) return <div className={base.muted}>That item isn't on this floor any more.</div>;
    return (
      <>
        <div><b>{f.item.name}</b> <span className={base.muted}>{f.item.kind} · tier {f.item.valueTier} · {f.item.value} gp · {f.item.slots} slot{f.item.slots === 1 ? "" : "s"}</span></div>
        <div className={base.muted}>At ({f.x.toFixed(2)}, {f.z.toFixed(2)}){f.sourceId ? ` · from ${f.sourceId}` : ""} · {f.reachable ? "in reach" : "out of reach"}</div>
        <div className={base.row}><button onClick={() => tryDo(() => session.pickUp([f.item.uid]))}>Pick up</button></div>
        {err && <div className={styles.debugErr}>{err}</div>}
      </>
    );
  }
  const levelId = snap.levelId;
  const level = levelId ? overlay.level(levelId) : undefined;
  const fu = snap.furniture.find((k) => k.id === selected.id);
  // A falling block's piece isn't a level object: it lives in the session's snapshot only.
  const piece = !!fu && isSealPieceId(fu.id);
  const o = level?.objects.find((k) => k.id === selected.id) ?? (piece ? fu.object : undefined);
  const m = snap.monsters.find((k) => k.id === selected.id);
  const t = snap.traps.find((k) => k.id === selected.id);
  const l = snap.loot.find((k) => k.id === selected.id);
  if (!levelId || !level || !o || (!m && !t && !l && !fu)) return <div className={base.muted}>"{selected.id}" isn't on this level.</div>;
  const id = o.id;
  const at = m ? { x: m.state.x, z: m.state.z } : { x: o.x, z: o.z };

  return (
    <>
      <div className={base.row}>
        <b className={base.grow}>{m?.name ?? t?.name ?? l?.name ?? fu?.name}</b>
        <span className={base.muted}>{o.kind}{o.trapType ? `/${o.trapType}` : ""} · ({at.x},{at.z})</span>
      </div>
      {err && <div className={styles.debugErr}>{err}</div>}

      <div className={base.palGroup}>Runtime</div>
      {m && <MonsterRuntime m={m} level={level} o={o} tryDo={tryDo} session={session} />}
      {t && <TrapRuntime t={t} tryDo={tryDo} session={session} pieces={snap.furniture.filter((k) => sealBlockIdOf(k.id) === t.id)} />}
      {l && (
        <div className={base.muted}>{l.state.opened ? "Opened" : "Not opened yet"} · {l.state.locked ? "locked" : "unlocked"}</div>
      )}
      {fu && fu.object.props.destructible !== true && <div className={base.muted}>Indestructible</div>}
      {fu && fu.object.props.destructible === true && (
        <>
          <Row label="HP" title={`0 destroys it silently (no drops, links or event); max ${fu.state.maxHp}`}>
            <IntInput value={fu.state.hp} min={0} max={fu.state.maxHp} onChange={(hp) => tryDo(() => session.patchObject(id, { hp }))} />
            <span className={base.muted}>/ {fu.state.maxHp}</span>
          </Row>
          <div className={styles.debugButtons}>
            <button onClick={() => tryDo(() => session.patchObject(id, { destroyed: true }))} disabled={fu.state.destroyed} title="Destroy it silently: no drops, links or event">Destroy</button>
            <button onClick={() => tryDo(() => session.patchObject(id, { destroyed: false, hp: fu.state.maxHp }))} disabled={!fu.state.destroyed && fu.state.hp === fu.state.maxHp}>Repair</button>
          </div>
        </>
      )}

      {piece
        ? <div className={base.muted}>Dropped by falling block "{sealBlockIdOf(id)}": edit its Dropped furniture there.</div>
        : <PropsEditor o={o} levelId={levelId} overlay={overlay} store={store} atlas={atlas} onOverlay={onOverlay} tryDo={tryDo} />}

      <div className={base.palGroup}>Actions</div>
      <div className={styles.debugButtons}>
        {t && <button onClick={() => tryDo(() => session.fire(id))} title="Fire it now, as if triggered">Fire</button>}
        {m && <button onClick={() => tryDo(() => session.patchMonster(id, { dead: true }))} disabled={m.state.dead}>Kill</button>}
        {m && <button onClick={() => tryDo(() => session.patchMonster(id, { dead: false, hp: m.state.maxHp }))}>Heal</button>}
        <button
          title="Teleport next to it, facing it"
          onClick={() => {
            const c = besideCell(level, snap, at.x, at.z);
            if (!c) { setErr("No free cell next to it"); return; }
            tryDo(() => session.teleport(levelId, c.x, c.z, c.facing));
          }}
        >Go to it</button>
        <button onClick={() => onShowInEditor(levelId, sealBlockIdOf(id) ?? id)} title="Exit the preview with this object (a spawned piece: its falling block) selected in the editor">Show in editor</button>
      </div>
    </>
  );
}

type TryDo = (fn: () => unknown) => void;

function MonsterRuntime({ m, level, o, tryDo, session }: { m: MonsterSnapshot; level: Level; o: PlacedObject; tryDo: TryDo; session: Session }) {
  const s = m.state;
  const patch = (p: Parameters<Session["patchMonster"]>[1]) => tryDo(() => session.patchMonster(m.id, p));
  const hitDice = String(o.props.hitDice ?? "1d8");
  return (
    <>
      <Row label="HP / max">
        <IntInput value={s.hp} min={0} max={9999} onChange={(hp) => patch({ hp })} />
        <IntInput value={s.maxHp} min={1} max={9999} onChange={(maxHp) => patch({ maxHp })} />
        <button title={`Roll new HP from its hit dice (${hitDice}); changing hit dice doesn't re-roll by itself`}
          onClick={() => { const hp = Math.max(1, rollDice(hitDice, Math.random)); patch({ maxHp: hp, hp }); }}>Re-roll</button>
      </Row>
      <Row label="Cell x / z">
        <IntInput value={s.x} min={0} max={level.width - 1} onChange={(x) => patch({ x })} />
        <IntInput value={s.z} min={0} max={level.height - 1} onChange={(z) => patch({ z })} />
      </Row>
      <Row label="Poisoned" title="Turns of poison left (1 damage at the start of each of its turns)">
        <IntInput value={s.poisoned} min={0} max={99} onChange={(poisoned) => patch({ poisoned })} />
      </Row>
      <div className={styles.debugButtons}>
        <Checkbox className={base.debugCheck} label="dead" checked={s.dead} onChange={(dead) => patch({ dead })} />
        <Checkbox className={base.debugCheck} label="hostile" checked={s.hostile} onChange={(hostile) => patch({ hostile })} />
        <Checkbox className={base.debugCheck} label="alerted" checked={s.alerted} onChange={(alerted) => patch({ alerted })} title="Has spotted the party" />
        <Checkbox className={base.debugCheck} label="engaged" checked={s.engaged} onChange={(engaged) => patch({ engaged })} title="In the fight" />
        <Checkbox className={base.debugCheck} label="charmed" checked={s.charmed} onChange={(charmed) => patch({ charmed })} title="Follows the party and never attacks (setting it makes it peaceful and ends its fight)" />
      </div>
      <div className={base.muted}>
        {s.behaviour} · AC {String(o.props.armourClass ?? 7)} · dmg {String(o.props.damage ?? "1d4")} · HD {hitDice}
        {m.initiative ? ` · initiative ${m.initiative.score} (rolled ${m.initiative.roll})` : ""}
      </div>
    </>
  );
}

function TrapRuntime({ t, tryDo, session, pieces }: { t: TrapSnapshot; tryDo: TryDo; session: Session; pieces: FurnitureSnapshot[] }) {
  const patch = (p: Parameters<Session["patchObject"]>[1]) => tryDo(() => session.patchObject(t.id, p));
  if (t.door) {
    return (
      <div className={styles.debugButtons}>
        <Checkbox className={base.debugCheck} label="open" checked={t.door.open} onChange={(open) => patch({ open })} />
        <Checkbox className={base.debugCheck} label="locked" checked={t.door.locked} onChange={(locked) => patch({ locked })} />
      </div>
    );
  }
  const s = t.state;
  if (t.gate) {
    // A logic gate: its output (set silently, no links) and its inputs.
    return (
      <>
        <div className={styles.debugButtons}>
          <Checkbox className={base.debugCheck} label={`Output ${s.on ? "on" : "off"}`} checked={s.on} onChange={(on) => patch({ on })} title="Levers, gates: set silently (no links fire)" />
        </div>
        {t.gate.inputs.length === 0 && <div className={base.muted}>No inputs</div>}
        {t.gate.inputs.map((i) => (
          <div key={i.from} className={base.muted}>
            {i.name}: {i.on ? "on" : "off"}{i.until !== undefined ? ` (until turn ${i.until})` : ""}
          </div>
        ))}
      </>
    );
  }
  return (
    <>
      <div className={styles.debugButtons}>
        <Checkbox className={base.debugCheck} label="enabled" checked={s.enabled} onChange={(enabled) => patch({ enabled })} />
        {isBladeTrap({ kind: "trap", trapType: t.trapType }) ? <Checkbox className={base.debugCheck} label="broken" checked={s.broken} onChange={(broken) => patch({ broken })} title="Broken by a trap destroyer (permanent)" /> : null}
        <Checkbox className={base.debugCheck} label="spent" checked={s.spent} onChange={(spent) => patch({ spent })} title="A 'once' trap that already went off" />
        <Checkbox className={base.debugCheck} label="on" checked={s.on} onChange={(on) => patch({ on })} title="Levers, gates" />
        <Checkbox className={base.debugCheck} label="open" checked={s.open} onChange={(open) => patch({ open })} title="Drains, legacy door locks" />
        {droppedFurnitureOf(t.object)
          ? <Checkbox className={base.debugCheck} label="Piece in place" checked={s.sealed} onChange={(sealed) => patch({ sealed })} title="Its newest furniture piece is standing (ticking drops a fresh one; unticking removes the newest)" />
          : null}
      </div>
      {droppedFurnitureOf(t.object) && (
        <div className={base.muted}>
          {s.pieces} piece{s.pieces === 1 ? "" : "s"} dropped · standing: {pieces.length ? pieces.map((k) => k.id).join(", ") : "none"}
        </div>
      )}
      <Row label="Activations">
        <IntInput value={s.activations} min={0} max={9999} onChange={(activations) => patch({ activations })} />
      </Row>
      <Row label="Armed at turn" title="A 'reset' trap re-arms on this turn">
        <IntInput value={s.armedAt} min={0} max={999999} onChange={(armedAt) => patch({ armedAt })} />
      </Row>
      {s.pendingAt !== undefined && <div className={base.muted}>Counting down: fires on turn {s.pendingAt}</div>}
      {t.trapType === "rotatingPuzzle" && (
        <Row label="Position">
          <IntInput value={s.position} min={0} max={99} onChange={(position) => patch({ position })} />
        </Row>
      )}
      {s.burnUntil > 0 && (
        <div className={base.muted}>Burning until T{s.burnUntil}</div>
      )}
    </>
  );
}

const NAME_PARAM: ParamSchema = { key: "name", label: "Name", type: "text", default: "" };

function PropsEditor({ o, levelId, overlay, store, atlas, onOverlay, tryDo }: {
  o: PlacedObject; levelId: string; overlay: PropOverlay; store: EditorStore; atlas: AtlasBundle; onOverlay: () => void; tryDo: TryDo;
}) {
  const params = [NAME_PARAM, ...paramsFor(o.kind, o.trapType)];
  const keys = overlay.overriddenKeys(levelId, o.id);
  const set = (key: string, v: unknown) => tryDo(() => {
    for (const [k, value] of Object.entries(paramEdit(o.trapType, key, v))) overlay.setProp(levelId, o.id, k, value);
    onOverlay();
  });
  const save = (ks: string[]) => tryDo(() => {
    const props = Object.fromEntries(ks.map((k) => [k, o.props[k]]));
    if (!store.updateObjectPropsOn(levelId, o.id, props, ks.length === 1 ? `edit ${ks[0]} (preview)` : "edit properties (preview)"))
      throw new Error("That object isn't in the project any more");
    onOverlay();
  });
  const revert = (ks?: string[]) => {
    if (ks) for (const k of ks) overlay.revert(levelId, o.id, k);
    else overlay.revert(levelId, o.id);
    onOverlay();
  };
  return (
    <>
      <div className={base.row}>
        <span className={`${base.palGroup} ${base.grow}`}>Authored props {keys.length ? `(${keys.length} changed)` : ""}</span>
        {keys.length > 0 && <button onClick={() => save(keys)} title="Write every changed prop of this object back to the project (undoable)">Save all</button>}
        {keys.length > 0 && <button onClick={() => revert()} title="Back to the project's values">Revert all</button>}
      </div>
      <div className={base.help}>Session only until saved. Gameplay props apply from the next turn.</div>
      {params.map((p) => {
        const changed = keys.includes(p.key);
        const visual = VISUAL_PROP_KEYS.has(p.key);
        const rowKeys = paramRowKeys(o.trapType, p.key, keys);
        return (
          <div key={p.key} className={changed ? styles.debugChanged : undefined}>
            <Row label={`${changed ? "● " : ""}${p.label}`} title={p.help}>
              <PropInput p={p} value={o.props[p.key]} onChange={(v) => set(p.key, v)} store={store} atlas={atlas} levelId={levelId} />
              {changed && <button title="Save to project (undoable in the editor)" onClick={() => save(rowKeys)}>⤒</button>}
              {changed && <button title="Revert to the project's value" onClick={() => revert(rowKeys)}>↺</button>}
            </Row>
            {changed && visual && <div className={base.help}>Rebuild the level to see this.</div>}
          </div>
        );
      })}
    </>
  );
}

function PropInput({ p, value, onChange, store, atlas, levelId }: { p: ParamSchema; value: unknown; onChange: (v: unknown) => void; store: EditorStore; atlas: AtlasBundle; levelId: string }) {
  switch (p.type) {
    case "damageTypes":
      return <div className={base.grow}><DamageTypeChecks label="" title={p.help} options={p.options ?? []} value={value} onChange={onChange} /></div>;
    case "bool":
      return <Checkbox checked={value === undefined ? p.default === true : value === true} onChange={onChange} />;
    case "int":
      return <IntInput value={typeof value === "number" ? value : (p.default as number)} min={p.min} max={p.max} onChange={onChange} />;
    case "float":
      return <FloatInput value={typeof value === "number" ? value : (p.default as number)} min={p.min} max={p.max} step={p.step} onChange={onChange} />;
    case "enum":
      return (
        <select className={base.grow} value={String(value ?? p.default)} onChange={(e) => onChange(e.target.value)}>
          {enumOptions(p, value).map((k) => <option key={k.value} value={k.value}>{k.label}</option>)}
        </select>
      );
    case "fluid": {
      const types = effectiveFluids(store.project);
      const v = String(value ?? p.default);
      return (
        <select className={base.grow} value={v} onChange={(e) => onChange(e.target.value)}>
          {!types.some((t) => t.id === v) && !(p.anyOption === true && v === ANY_FLUID) && <option value={v}>{p.anyOption ? `${v} (missing type, never fires)` : `${v} (missing type, uses water)`}</option>}
          {p.anyOption && <option value={ANY_FLUID}>Any fluid</option>}
          {types.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
        </select>
      );
    }
    case "dice":
      return <TextInput value={String(value ?? p.default)} onChange={onChange} validate={isValidDice} />;
    case "musicArea": {
      const name = musicOf(value);
      const piece = levelCue(store.project.music, store.levelById(levelId) ?? {});
      return <Select className={base.grow} value={name} options={musicAreaOptions(piece, name)} onChange={onChange} />;
    }
    case "text": case "sound":
      return <TextInput value={String(value ?? "")} onChange={onChange} />;
    case "color":
      return <PaletteColorPicker value={normaliseHex(value) ?? (p.optional ? undefined : normaliseHex(p.default))} onChange={(h) => (h !== undefined ? onChange(h) : p.optional && onChange(""))} palette={store.activePalette} allowNone={p.optional} noneLabel="None" />;
    case "sprite": {
      // none (null) draws nothing in play; blank is the placeholder or default art.
      const none = value === null;
      return (
        <SpritePicker
          store={store} atlas={atlas} names={atlas.spriteNames} value={none ? "" : String(value ?? "")} onChange={onChange}
          blankLabel="(placeholder)" title={p.label} none={p.noNone ? undefined : { active: none, onPick: () => onChange(null) }}
        />
      );
    }
    case "itemList": {
      const ids = Array.isArray(value) ? value.filter((x): x is string => typeof x === "string") : [];
      return <span className={base.grow}>{ids.length ? ids.map((i) => store.itemById(i)?.name ?? `${i}?`).join(", ") : <span className={base.muted}>none</span>}</span>;
    }
    case "item":
      return <span className={base.grow}>{typeof value === "string" && value ? store.itemById(value)?.name ?? `${value}?` : <span className={base.muted}>{p.blankLabel ?? "(coins)"}</span>}</span>;
    case "tokenMap": {
      const n = value && typeof value === "object" ? Object.keys(value).length : 0;
      return <span className={base.grow}>{n ? `${n} token${n === 1 ? "" : "s"}` : <span className={base.muted}>none</span>}</span>;
    }
    case "levelCell": {
      const v = value as LevelCellValue | null | undefined;
      return <span className={base.grow}>{v ? `${store.levelById(v.levelId)?.name ?? "missing level"} (${v.x}, ${v.z})` : <span className={base.muted}>not set</span>}</span>;
    }
    case "furniture": {
      // Read-only here: edit a falling block's Dropped furniture in the editor.
      const f = value && typeof value === "object" && !Array.isArray(value) ? (value as Record<string, unknown>) : null;
      return <span className={base.grow}>{f ? `Furniture: ${typeof f.name === "string" && f.name.trim() ? f.name.trim() : String(f.type ?? "furniture")}` : <span className={base.muted}>None</span>}</span>;
    }
  }
}
