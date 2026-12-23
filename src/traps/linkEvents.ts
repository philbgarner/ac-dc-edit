/**
 * Per-link trigger events: which events a trigger offers its links, which one counts toward Fire
 * once / Max activations / the hidden reveal, and the small helpers the editor and the simulator
 * share. Pure (registry and model types only).
 *
 * A trigger type lists its events (TrapTypeDef.events). A link chooses one of them, or "any". An
 * object also offers any other event one of its own links carries (a per-object legacy event, e.g.
 * a pressure plate that was set to interact before per-link events): offered as long as a link
 * carries it.
 */
import { LINK_EVENTS, type Link, type LinkAction, type LinkEvent, type PlacedObject, type TriggerEvent } from "../model/types";
import { getTrapType } from "./registry";
import { hasTokenCondition } from "./tokenTrigger";

type Source = Pick<PlacedObject, "id" | "kind" | "trapType"> & { props?: Readonly<Record<string, unknown>> };

const TRIGGER_EVENT_LIST: readonly TriggerEvent[] = LINK_EVENTS.filter((e): e is TriggerEvent => e !== "any");

/** Is `v` a LinkEvent ("any" included)? */
export function isLinkEvent(v: unknown): v is LinkEvent {
  return typeof v === "string" && (LINK_EVENTS as readonly string[]).includes(v);
}

/** Is `v` a TriggerEvent (a LinkEvent other than "any")? */
export function isTriggerEvent(v: unknown): v is TriggerEvent {
  return v !== "any" && isLinkEvent(v);
}

/** The events `o`'s type offers (none for non-triggers, triggers without a list, and quest token triggers with no condition). */
export function typeEvents(o: Source): readonly TriggerEvent[] {
  if (o.kind !== "trap") return [];
  if (o.trapType === "tokenTrigger" && !hasTokenCondition(o)) return [];
  return getTrapType(o.trapType)?.events ?? [];
}

/**
 * Pressure plates and area triggers pair enter/leave, levers and quest token triggers with a
 * condition on/off: [first, second]. The first
 * counts; the second (the release) fires only after its partner went off. null for other objects.
 */
export function pairOf(o: Source): readonly [TriggerEvent, TriggerEvent] | null {
  if (o.kind !== "trap") return null;
  if (o.trapType === "pressurePlate" || o.trapType === "areaTrigger") return ["enter", "leave"];
  if (o.trapType === "lever") return ["on", "off"];
  if (o.trapType === "tokenTrigger") return hasTokenCondition(o) ? ["on", "off"] : null;
  return null;
}

/** Links whose source is `o`. */
const linksOf = (o: Source, links: readonly Link[]) => links.filter((l) => l.from === o.id);

/**
 * The events `o` offers: its type's list, then any other TriggerEvent one of its own links carries
 * (per-object legacy events), in LINK_EVENTS order.
 */
export function objectEvents(o: Source, links: readonly Link[]): TriggerEvent[] {
  const own = typeEvents(o);
  const carried = new Set<string>();
  for (const l of linksOf(o, links)) if (isTriggerEvent(l.event)) carried.add(l.event);
  return [...own, ...TRIGGER_EVENT_LIST.filter((e) => !own.includes(e) && carried.has(e))];
}

/** The events `o` offers beyond its type's list (per-object legacy events). */
export function legacyEvents(o: Source, links: readonly Link[]): TriggerEvent[] {
  const own = typeEvents(o);
  return objectEvents(o, links).filter((e) => !own.includes(e));
}

/** Does link `l` fire on event `ev`? Absent (an unmigrated link) and "any" fire on every event. */
export function linkListens(l: Pick<Link, "event">, ev: TriggerEvent): boolean {
  return l.event === undefined || l.event === "any" || l.event === ev;
}

/**
 * Does link `l` fire on event `ev`, given whether its target is a logic gate (traps/gates)? A link
 * into a gate is an input: it hears every event, whatever its own event says.
 */
export function linkListensTo(l: Pick<Link, "event">, ev: TriggerEvent, isGateTarget: boolean): boolean {
  return isGateTarget || linkListens(l, ev);
}

/**
 * The event that counts toward Fire once / re-arm, Max activations, the hidden reveal and the
 * trigger look. Pair types: the first event, unless no link listens to it and one listens to the
 * second (a leave-only plate, an off-only lever). Single-event types: their event. undefined for
 * objects without a type list. `isGateTarget`: which link targets are logic gates (their links
 * hear every event, see linkListensTo); default none.
 */
export function countedEvent(o: Source, links: readonly Link[], isGateTarget: (id: string) => boolean = () => false): TriggerEvent | undefined {
  const pair = pairOf(o);
  if (pair) {
    const own = linksOf(o, links);
    if (!own.length || own.some((l) => linkListensTo(l, pair[0], isGateTarget(l.to)))) return pair[0];
    if (own.some((l) => linkListens(l, pair[1]))) return pair[1];
    return pair[0];
  }
  return typeEvents(o)[0];
}

/** The event an old pending link firing (saved without one) fires as: countedEvent, or undefined (all links fire). */
export function mainEvent(o: Source, links: readonly Link[], isGateTarget?: (id: string) => boolean): TriggerEvent | undefined {
  return countedEvent(o, links, isGateTarget);
}

/** The first of "any" and `o`'s events that no link from `o` to `toId` carries; "any" when all are used. */
export function nextUnusedEvent(o: Source, links: readonly Link[], toId: string): LinkEvent {
  const used = new Set<LinkEvent>(linksOf(o, links).filter((l) => l.to === toId).map((l) => l.event ?? "any"));
  return (["any", ...objectEvents(o, links)] as LinkEvent[]).find((e) => !used.has(e)) ?? "any";
}

const OPPOSITE: ReadonlyMap<LinkAction, LinkAction> = new Map<LinkAction, LinkAction>([
  ["open", "close"], ["close", "open"], ["enable", "disable"], ["disable", "enable"], ["lock", "unlock"], ["unlock", "lock"],
]);

/** open↔close, enable↔disable, lock↔unlock; anything else is itself. */
export function oppositeAction(a: LinkAction): LinkAction {
  return OPPOSITE.get(a) ?? a;
}

/** A link's map / Inspector label: its action, prefixed by its event unless that is "any" ("enter: open"). */
export function linkLabel(l: Pick<Link, "event" | "action">): string {
  return l.event === undefined || l.event === "any" ? l.action : `${l.event}: ${l.action}`;
}
