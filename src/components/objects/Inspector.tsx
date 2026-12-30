import type { EditorStore } from "../../model/store";
import { givesLight, isPlacedLight } from "../../model/lights";
import { LINK_ACTIONS, LINK_EVENTS, type Facing, type Link, type LinkEvent, type PlacedObject } from "../../model/types";
import { dormantOf, getTrapType, isDestructible, isRestPoint, isTriggerType, npcMovementOf, npcRoomOf, paramEdit, paramsFor } from "../../traps/registry";
import { sealCantReopen } from "../../traps/sealPiece";
import { channelOf, footprintCells, objectLabel } from "../../traps/simulate";
import { Panel, Row } from "../controls/Panel";
import { IntInput, TextInput } from "../controls/Inputs";
import { ParamField } from "./ParamField";
import { objectsMatching, spriteTypeOf, type SpriteMatch } from "../../model/ops";
import { Select } from "../controls/Select";
import { FACINGS } from "../../ui/labels";
import base from "../../styles/base.module.css";
import styles from "../../styles/objects.module.css";
import { doorYaw, hasScale, scaleOf } from "../../engine/liveLevel";
import type { AtlasBundle } from "../../engine/placeholderAtlas";
import { fallTarget, levelBelow } from "../../model/pitFall";
import MultiInspector from "./MultiInspector";
import CellStack from "./CellStack";
import { linkLabel, objectEvents, pairOf } from "../../traps/linkEvents";
import { gateInputs, gateWarnings, inputKind, isGate } from "../../traps/gates";
import { hasEffects } from "../../model/spriteEffects";
import ObjectSounds from "../audio/ObjectSounds";
import { canHaveAmbient, objectSfxEvents } from "../../model/sfx";
import EffectStackEditor from "./EffectStackEditor";
import DeathEffectEditor from "./DeathEffectEditor";
import { canHaveDeathEffect } from "../../model/deathEffects";
import { effectiveDisplay } from "../../traps/target";

const ACTION_OPTIONS = LINK_ACTIONS.map((a) => ({ value: a, label: a }));
const EVENT_OPTIONS = LINK_EVENTS.map((ev) => ({ value: ev, label: ev }));
/** Cell-unit offset ↔ whole percent for the inputs. */
const pct = (v?: number) => Math.round((v ?? 0) * 100);

/** A link event's menu label: a button's interact is a press; a pair's second event fires after the first. */
function eventOptionLabel(o: PlacedObject, ev: LinkEvent): string {
  const pair = pairOf(o);
  if (pair && ev === pair[1]) return `${ev} (after ${pair[0]})`;
  if (ev === "interact" && o.trapType === "wallButton") return "interact (press)";
  return ev;
}

/** `links` grouped by target, in first-link order. */
function groupByTarget(links: readonly Link[]): { to: string; links: Link[] }[] {
  const groups = new Map<string, Link[]>();
  for (const l of links) {
    const g = groups.get(l.to);
    if (g) g.push(l);
    else groups.set(l.to, [l]);
  }
  return [...groups].map(([to, ls]) => ({ to, links: ls }));
}

export default function Inspector({ store, atlas }: { store: EditorStore; atlas: AtlasBundle | null }) {
  if (store.selectedObjects.length > 1) return <MultiInspector store={store} atlas={atlas} />;
  const o = store.selectedObject;
  const level = store.level;
  if (!o) {
    return (
      <Panel title="Inspector">
        <div className={base.muted}>Nothing selected. Use the Select tool (V) to pick an object (Shift-click adds or removes one, drag from an empty cell to select a rectangle), or Place one from the Objects tab. The Show menu above the map hides whole kinds.</div>
        <div className={base.help}>
          {level.objects.length} objects · {level.links.length} links on this level
        </div>
      </Panel>
    );
  }
  const def = getTrapType(o.trapType);
  const params = paramsFor(o.kind, o.trapType);
  const outgoing = level.links.filter((l) => l.from === o.id);
  const incoming = level.links.filter((l) => l.to === o.id);
  /** The events this object's links can choose besides "any" (its type's, plus per-object legacy ones). */
  const events = objectEvents(o, level.links);
  const nameOf = (id: string) => {
    const t = level.objects.find((k) => k.id === id);
    return t ? `${objectLabel(t)} (${t.x},${t.z})` : "?";
  };
  const gate = isGate(o);
  /** A rest point: its links name ambush templates (no event or action). */
  const restPoint = isRestPoint(o);
  /** Is `id` a rest point (a link from it names an ambush template)? */
  const isRestId = (id: string) => { const k = level.objects.find((t) => t.id === id); return !!k && isRestPoint(k); };
  /** Is `id` a logic gate (links into it are inputs)? */
  const isGateId = (id: string) => isGate(level.objects.find((k) => k.id === id));
  /** A gate input's kind: held by its source, or a pulse of the gate's Pulse turns. */
  const inputKindText = (id: string) => {
    const src = level.objects.find((k) => k.id === id);
    if (src && inputKind(src) === "level") return "held/on";
    const turns = typeof o.props.pulseTurns === "number" ? o.props.pulseTurns : 1;
    return turns === 0 ? "pulse, latched" : `pulse, ${turns} turn${turns === 1 ? "" : "s"}`;
  };
  const spriteKeys = params.filter((p) => p.type === "sprite").map((p) => p.key);
  /**
   * Where the "same type" button sits: beside the Type dropdown, stairs' Direction, or (traps and
   * doors, whose type is the trap kind itself) their first sprite field.
   */
  const typeAnchor = params.some((p) => p.key === "type") ? "type" : o.kind === "stairs" ? "direction" : spriteKeys[0];
  /** Tiny button: copy this object's sprites onto every same-kind object with the same type/name on this level. */
  const spriteToAll = (by: SpriteMatch) => {
    if (!spriteKeys.length) return undefined;
    const n = objectsMatching(level, o, by).length;
    const what = by === "type" ? spriteTypeOf(o) : String(o.props.name ?? "").trim();
    const fields = spriteKeys.length > 1 ? "sprites" : "sprite";
    return (
      <button
        className={base.miniBtn}
        disabled={!n}
        title={n ? `Use this ${fields} on the ${n} other "${what}" ${title.toLowerCase()} object${n === 1 ? "" : "s"} on this level` : `No other ${title.toLowerCase()} objects with this ${by} on this level`}
        onClick={() => store.applySpriteToMatching(o.id, by)}
      >⇶</button>
    );
  };
  /** The same for its scale, by type and (when it has a name) by name. */
  const scaleToAll = (by: SpriteMatch) => {
    const what = by === "type" ? spriteTypeOf(o) : String(o.props.name ?? "").trim();
    if (!what) return null;
    const n = objectsMatching(level, o, by).filter(hasScale).length;
    return (
      <button
        className={base.miniBtn}
        disabled={!n}
        title={n ? `Use this scale on the ${n} other ${title.toLowerCase()} object${n === 1 ? "" : "s"} of ${by} "${what}" on this level` : `No other ${title.toLowerCase()} objects with this ${by} to scale on this level`}
        onClick={() => store.applyScaleToMatching(o.id, by)}
      >{by === "type" ? "⇶" : "N"}</button>
    );
  };
  const title = def ? def.label : { playerStart: "Player start", stairs: "Stairs", decoration: "Furniture", monster: "Monster", npc: "NPC", loot: "Loot", trap: "Trap", item: "Item" }[o.kind];

  return (
    <Panel title={title} extra={<button title="Delete (Del)" onClick={() => store.deleteObject(o.id)}>Delete</button>}>
      <CellStack store={store} />
      {def?.description && <div className={base.help}>{def.description}</div>}
      {givesLight(o) && (level.ambientLight ?? 1) >= 1 && (
        <div className={base.muted}>⚠ This level is fully lit, so lights don't show. Lower its Ambient light (Level tab).</div>
      )}
      {def?.id === "door" && level.cells.solid[o.z * level.width + o.x] ? (
        <div className={base.muted}>⚠ Inside solid rock — dig this cell out.</div>
      ) : def?.id === "door" && !doorYaw(level, o).valid ? (
        <div className={base.muted}>⚠ Needs walls on two opposite sides (and open on the other two).</div>
      ) : null}
      {o.kind === "npc" && npcMovementOf(o) === "room" && npcRoomOf(o) > 0 && level.cells.roomId[o.z * level.width + o.x] !== npcRoomOf(o) && (
        <div className={base.muted}>⚠ This NPC is outside its room: it won't move until it's placed inside.</div>
      )}
      {(def?.id === "broadcast" || def?.id === "receiver") && (() => {
        const other = def.id === "broadcast" ? "receiver" : "broadcast";
        const n = level.objects.filter((k) => k.trapType === other && channelOf(k) === channelOf(o)).length;
        return <div className={base.muted}>{n} {other === "receiver" ? "receiver" : "broadcaster"}{n === 1 ? "" : "s"} on "{channelOf(o)}" in this level.</div>;
      })()}
      <Row label="Name" extra={spriteToAll("name")}>
        <TextInput value={String(o.props.name ?? "")} placeholder={def?.label ?? o.kind} onChange={(v) => store.updateProps(o.id, { name: v })} />
      </Row>
      <Row label="Position">
        <IntInput value={o.x} min={0} max={level.width - 1} onChange={(x) => store.moveObject(o.id, x, o.z)} />
        <IntInput value={o.z} min={0} max={level.height - 1} onChange={(z) => store.moveObject(o.id, o.x, z)} />
      </Row>
      {/* Items lie at the cell centre and don't face anywhere. */}
      {o.kind !== "item" && <Row label="Facing" title={def?.id === "teleport" ? "Direction the player faces after teleporting (R rotates)" : def?.id === "checkpoint" ? "Direction the party faces when restored here (R rotates). With Display as = wall, the glyph is on the opposite wall" : def?.id === "restPoint" ? "Direction the party turns to look when it starts resting, in first person. With Display as = wall, the glyph is on the opposite wall (R rotates)" : "Direction the object faces. Wall-mounted objects sit on the opposite wall (R rotates)"}>
        <Select
          className={base.grow} value={o.facing ?? 0} options={FACINGS.map((label, i) => ({ value: i, label }))}
          onChange={(f) => store.updateObject(o.id, { facing: f as Facing }, "facing")}
        />
      </Row>}
      {hasScale(o) && (
        <Row label="Scale %" title="Sprite size in percent (10 to 400). It grows up from the floor; billboards only" extra={<>{scaleToAll("type")}{scaleToAll("name")}</>}>
          <IntInput value={Math.round(scaleOf(o) * 100)} min={10} max={400} onChange={(v) => store.updateObject(o.id, { scale: v / 100 }, "scale")} />
        </Row>
      )}
      {(o.kind === "decoration" || o.kind === "monster" || o.kind === "loot") && (
        <>
          <Row label="Offset % E / S" title="Visual shift within the cell, in percent of a cell (east, south). Negative = west / north.">
            <IntInput value={pct(o.offsetX)} min={-50} max={50} onChange={(v) => store.updateObject(o.id, { offsetX: v / 100 }, "offset")} />
            <IntInput value={pct(o.offsetZ)} min={-50} max={50} onChange={(v) => store.updateObject(o.id, { offsetZ: v / 100 }, "offset")} />
          </Row>
          <Row label="Offset % up" title="Visual height, in percent of a cell (e.g. 30 sits it on a table)">
            <IntInput value={pct(o.offsetY)} min={-100} max={300} onChange={(v) => store.updateObject(o.id, { offsetY: v / 100 }, "offset")} />
          </Row>
        </>
      )}
      {o.to && (def?.footprint === "area" || def?.footprint === "edge") && (
        <>
          <Row label={def.footprint === "edge" ? "Wire end" : "Area corner"} title="End node. Or drag either node with the Select tool (V).">
            <IntInput value={o.to.x} min={0} max={level.width - 1} onChange={(x) => store.setSpan(o.id, o, { x, z: o.to!.z })} />
            <IntInput value={o.to.z} min={0} max={level.height - 1} onChange={(z) => store.setSpan(o.id, o, { x: o.to!.x, z })} />
          </Row>
          <div className={base.help}>
            {def.footprint === "edge" ? `Wire covers ${footprintCells(o).length} cells.` : `Area: ${footprintCells(o).length} cells.`} Drag the start or end node with the Select tool (V) to reshape.
          </div>
        </>
      )}
      {params.map((p) => (
        <ParamField key={p.key} param={p} value={o.props[p.key]} onChange={(v) => store.updateProps(o.id, paramEdit(o.trapType, p.key, v))} store={store} objectId={o.id} atlas={atlas} extra={p.key === typeAnchor ? spriteToAll("type") : undefined} disabled={p.enabledWhen ? !p.enabledWhen(o) : false} />
      ))}
      {hasEffects(o) && <EffectStackEditor key={o.id} store={store} o={o} />}
      {o.kind === "playerStart" && (typeof o.props.sprite === "string" && o.props.sprite.trim()
        ? <DeathEffectEditor key={`death-${o.id}`} store={store} o={o} />
        : <div className={base.help}>Set a sprite above to give the party a death effect.</div>)}
      {((o.kind === "monster" && effectiveDisplay(level, o) === "billboard") || (o.kind === "decoration" && canHaveDeathEffect(o))) && <DeathEffectEditor key={`death-${o.id}`} store={store} o={o} />}
      {o.kind === "trap" && o.trapType === "pit" && (() => {
        // Where the party falls to (the next level), and the footprint cells that are solid there (it stays in the pit on those).
        const levels = store.project.levels;
        const below = levelBelow(levels, level.id);
        if (!below) return <div className={base.muted}>No level below: the pit only hurts.</div>;
        const solid = footprintCells(o).filter((c) => !fallTarget(levels, level.id, c));
        return (
          <>
            <div className={base.help}>Falls to {below.name}.</div>
            {solid.map((c) => <div key={`${c.x},${c.z}`} className={base.muted}>⚠ Cell ({c.x},{c.z}) is solid on {below.name}: the party stays in the pit.</div>)}
          </>
        );
      })()}
      {sealCantReopen(level, o) && (
        <div className={base.muted}>⚠ Its dropped furniture blocks movement, isn't destructible and the block is linked: once it falls the passage can't be reopened (a link just crushes it and drops a new one). Tick Destructible to let traps break it, or untick Blocks movement so it can be pushed.</div>
      )}

      {o.kind === "stairs" && (
        <div className={base.row}>
          <button onClick={() => store.createReturnStairs(o.id)} title="Place matching stairs at the destination, pointing back here">Create return stairs</button>
          <span className={base.help}>Double-click stairs to jump.</span>
        </div>
      )}

      {o.trapType === "checkpoint" && outgoing.length === 0 && incoming.length === 0 && (
        <div className={base.help}>Checkpoints can't be linked: they save the game when the party comes within range, in sight. Select one to see its range square.</div>
      )}
      {((o.kind === "trap" && !isPlacedLight(o) && (o.trapType !== "checkpoint" || outgoing.length > 0 || incoming.length > 0)) || isDestructible(o)) && (
        <>
          {gate && gateWarnings(level, o).map((w) => <div key={w} className={base.muted}>{w}</div>)}
          <div className={base.palGroup}>
            Links out {o.kind !== "trap" || isTriggerType(def) ? "" : <span className={base.muted}>(effects can chain too)</span>}
          </div>
          {gate && <div className={base.help}>on links fire when it turns true, off links when it turns false; any fires on both.</div>}
          {isDestructible(o) && <div className={base.help}>Fire when it is destroyed. Of furniture, only a piece with Gives light reacts to links into it; links into a dormant monster release it.</div>}
          {(() => {
            const pair = pairOf(o);
            return pair && <div className={base.help}>{pair[0]} links count toward Fire once and Max activations; {pair[1]} links fire only after the {pair[0]} went off.</div>;
          })()}
          {restPoint && <div className={base.help}>Dormant monsters linked here are ambush templates: each ambush spawns a copy of each.</div>}
          {restPoint && outgoing.length === 0 && <div className={base.muted}>No ambush monsters: resting here is always safe.</div>}
          {!restPoint && outgoing.length === 0 && <div className={base.muted}>None. Use the Link tool (K): drag from this onto a target.</div>}
          {restPoint && groupByTarget(outgoing).map((g) => {
            const t = level.objects.find((k) => k.id === g.to);
            return (
              <div key={g.to}>
                <div className={base.row}>
                  <span className={`${base.grow} ${base.listItem}`} onClick={() => store.selectObject(g.to)}>→ {nameOf(g.to)} <span className={base.muted}>(ambush)</span></span>
                  <button onClick={() => store.removeLinks(g.links.map((l) => l.id))} title="Stop copying this monster">✕</button>
                </div>
                {t?.kind === "monster" && dormantOf(t) === "no" && <div className={base.muted}>⚠ {objectLabel(t)} isn't Dormant, so it isn't copied.</div>}
              </div>
            );
          })}
          {!restPoint && groupByTarget(outgoing).map((g) => isGateId(g.to) ? (
            // A link into a gate is an input: no event or action to choose, one input per source.
            <div key={g.to} className={base.row}>
              <span className={`${base.grow} ${base.listItem}`} onClick={() => store.selectObject(g.to)}>→ {nameOf(g.to)} <span className={base.muted}>(input)</span></span>
              <button onClick={() => store.removeLinks(g.links.map((l) => l.id))} title="Stop feeding this gate">✕</button>
            </div>
          ) : (
            <div key={g.to}>
              <div className={base.row}>
                <span className={`${base.grow} ${base.listItem}`} onClick={() => store.selectObject(g.to)}>→ {nameOf(g.to)}</span>
                <button onClick={() => store.addLinkAfter(o.id, g.to)} title="Add another link to this target">+</button>
              </div>
              {g.links.map((l) => (
                <div key={l.id} className={`${base.row} ${styles.linkRow}`}>
                  {(events.length >= 2 || (l.event !== undefined && l.event !== "any")) && (
                    // An event the source no longer offers (a bad value) still shows, so the select isn't blank.
                    <Select
                      value={l.event ?? "any"} title="Which event fires this link" onChange={(event) => store.updateLink(l.id, { event })}
                      options={[...new Set<LinkEvent>(["any", ...events, l.event ?? "any"])].map((ev) => ({ value: ev, label: eventOptionLabel(o, ev) }))}
                    />
                  )}
                  <Select className={base.grow} value={l.action} title="What it does to the target" options={ACTION_OPTIONS} onChange={(action) => store.updateLink(l.id, { action })} />
                  <button onClick={() => store.removeLink(l.id)} title="Remove link">✕</button>
                </div>
              ))}
            </div>
          ))}
          {gate && <div className={base.palGroup}>Inputs</div>}
          {gate && gateInputs(level, o.id).map((from) => (
            <div key={from} className={base.row}>
              <span className={`${base.grow} ${base.listItem}`} onClick={() => store.selectObject(from)}>← {nameOf(from)} <span className={base.muted}>({inputKindText(from)})</span></span>
              <button onClick={() => store.removeLinks(incoming.filter((l) => l.from === from).map((l) => l.id))} title="Remove this input (every link from it)">✕</button>
            </div>
          ))}
          {!gate && incoming.length > 0 && <div className={base.palGroup}>Triggered by</div>}
          {!gate && incoming.map((l) => (
            <div key={l.id} className={base.row}>
              <span className={`${base.grow} ${base.listItem}`} onClick={() => store.selectObject(l.from)}>← {nameOf(l.from)} <span className={base.muted}>({linkLabel(l)})</span></span>
              <button onClick={() => store.removeLink(l.id)} title="Remove link">✕</button>
            </div>
          ))}
          <div className={base.row}>
            <button onClick={() => store.setTool("link")}>Link tool</button>
            {!restPoint && (
              <>
                <span className={base.muted} title="Links into gates are always inputs">new links:</span>
                <Select value={store.linkEvent} title="Event for new links (a source that doesn't offer it gets any)" options={EVENT_OPTIONS} onChange={(event) => store.setLinkDefaults({ event })} />
                <Select value={store.linkAction} title="Action for new links" options={ACTION_OPTIONS} onChange={(action) => store.setLinkDefaults({ action })} />
              </>
            )}
          </div>
        </>
      )}
      {givesLight(o) && !isDestructible(o) && (
        <>
          <div className={base.palGroup}>Switched by</div>
          {incoming.length === 0 && <div className={base.help}>Nothing. With the Link tool (K), drag from a lever, plate or other trigger onto it: activate and toggle switch it, enable, open and unlock light it, disable, close and lock put it out.</div>}
          {incoming.map((l) => (
            <div key={l.id} className={base.row}>
              <span className={`${base.grow} ${base.listItem}`} onClick={() => store.selectObject(l.from)}>← {nameOf(l.from)} <span className={base.muted}>({linkLabel(l)})</span></span>
              <button onClick={() => store.removeLink(l.id)} title="Remove link">✕</button>
            </div>
          ))}
        </>
      )}
      {o.kind === "monster" && (incoming.length > 0 || dormantOf(o) !== "no") && (
        <>
          <div className={base.palGroup}>Triggered by</div>
          {incoming.length === 0 && <div className={base.muted}>⚠ Nothing links to it, so it will never be released. Link a trigger, trap or destructible furniture to it.</div>}
          {incoming.length > 0 && incoming.every((l) => isRestId(l.from))
            ? <div className={base.help}>Ambush template: copies of it attack a resting party.</div>
            : incoming.length > 0 && dormantOf(o) === "no" && <div className={base.help}>Links into a monster only release it while it is Dormant; this one is awake, so they do nothing.</div>}
          {incoming.map((l) => (
            <div key={l.id} className={base.row}>
              <span className={`${base.grow} ${base.listItem}`} onClick={() => store.selectObject(l.from)}>← {nameOf(l.from)} <span className={base.muted}>({isRestId(l.from) ? "ambush" : linkLabel(l)})</span></span>
              <button onClick={() => store.removeLink(l.id)} title="Remove link">✕</button>
            </div>
          ))}
          {dormantOf(o) !== "no" && <div className={base.help}>Select the egg (or other source) first, then with the Link tool (K) drag onto its own cell to link it to the monster under it.</div>}
        </>
      )}
      {(objectSfxEvents(o).length > 0 || canHaveAmbient(o)) && <ObjectSounds key={`sounds-${o.id}`} store={store} o={o} />}
    </Panel>
  );
}
