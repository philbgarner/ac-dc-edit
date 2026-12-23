// Runs the Furnish panel's barrow requests: each waits its turn in the queue, is built from the session as it is
// when it starts, and its reply goes into the session as it is when it arrives. A reply whose session, level or
// room is gone, or that was cancelled, is dropped. No React; the store is the host.
import type { Level } from "../model/types";
import { BarrowError, type FurnishRequest, type FurnishResponse } from "./barrowClient";
import { DEFAULT_ROLES, ROLE_IDS, conceptFor, roleIn, type RoleId } from "./concepts";
import { buildFurnishRequest, parseFurnishReply, type FillItem, type FurnishAsk, type FurnishReply } from "./furnish";
import {
  addIdea, addRole, applyChange, applySwap, askForChange, askForIdea, askForRole, askForSwap, currentVersion, draftOf, unlockedItems,
  type FurnishSession,
} from "./furnishSession";
import type { RequestQueue } from "./requestQueue";

export interface FurnishHost {
  readonly furnish: FurnishSession | null;
  setFurnish(s: FurnishSession | null): void;
  levelById(id: string): Level | undefined;
}

/** `again` counts the tries after a failure, so each one uses another seed. */
export type FurnishJob = { again?: number } & (
  | { kind: "idea"; nth: number }
  | { kind: "change"; change: string }
  | { kind: "swap"; itemId: string }
  | { kind: "role"; role: RoleId }
);

export const roomTag = (roomId: number) => `room:${roomId}`;

/** The open session, its level and room, while they are all still the ones asked about. */
function find(host: FurnishHost, sessionId: string, roomId: number): { s: FurnishSession; level: Level } | null {
  const s = host.furnish;
  const level = s && s.id === sessionId ? host.levelById(s.levelId) : undefined;
  return s && level && draftOf(s, roomId) && Object.prototype.hasOwnProperty.call(level.rooms, roomId) ? { s, level } : null;
}

function askFor(s: FurnishSession, level: Level, roomId: number, job: FurnishJob): FurnishAsk {
  switch (job.kind) {
    case "idea": return askForIdea(s, level, roomId, job.nth);
    case "change": return askForChange(s, level, roomId, job.change);
    case "swap": return askForSwap(s, level, roomId, job.itemId);
    case "role": return askForRole(s, level, roomId, job.role);
  }
}

function applyReply(s: FurnishSession, roomId: number, job: FurnishJob, versionId: string, asked: readonly FillItem[], reply: FurnishReply): FurnishSession {
  switch (job.kind) {
    case "idea": return addIdea(s, roomId, reply);
    case "change": return applyChange(s, roomId, versionId, asked, job.change, reply);
    case "swap": return applySwap(s, roomId, versionId, job.itemId, reply);
    case "role": return addRole(s, roomId, reply);
  }
}

/**
 * Queue one request for a room of the open session. Rejects with a BarrowError, leaving the room as it was.
 * Resolves to something to tell the user (a change that replaced nothing), else null, also when there was nothing to do.
 */
export async function requestFurnish(
  host: FurnishHost, queue: RequestQueue, call: (req: FurnishRequest, signal: AbortSignal) => Promise<FurnishResponse>,
  roomId: number, job: FurnishJob, model: () => string = () => "",
): Promise<string | null> {
  const sessionId = host.furnish?.id;
  if (sessionId === undefined) return null;
  return queue.add<string | null>(roomTag(roomId), async (signal) => {
    const start = find(host, sessionId, roomId);
    if (!start) return null;
    const ask = { ...askFor(start.s, start.level, roomId, job), model: model() };
    ask.seed += (job.again ?? 0) * 7;
    if (!ask.roles.length) return null; // the item was removed, or everything is locked by now
    const asked = unlockedItems(draftOf(start.s, roomId));
    const versionId = currentVersion(draftOf(start.s, roomId))?.id ?? "";
    const req = buildFurnishRequest(start.level, roomId, conceptFor(start.level.rooms[roomId]), ask);
    const res = await call(req, signal);
    const now = signal.aborted ? null : find(host, sessionId, roomId);
    if (!now) return null;
    const reply = parseFurnishReply(res.plan, req);
    if (!reply.items.length && job.kind !== "change") throw new BarrowError("bad_output", reply.warnings[0] ?? "it named no objects");
    const next = applyReply(now.s, roomId, job, versionId, asked, { ...reply, warnings: [...res.warnings, ...reply.warnings] });
    if (next === now.s) return job.kind === "change" ? `Nothing changed for "${job.change}". Try other words, or swap single objects.` : null;
    host.setFurnish(next);
    return null;
  });
}

/** The shipped sample reply as an idea for a room, through the same checks (for a barrow without the furnish route). */
export function sampleIdea(s: FurnishSession, level: Level, roomId: number, plan: unknown): FurnishSession {
  if (!draftOf(s, roomId) || !Object.prototype.hasOwnProperty.call(level.rooms, roomId)) return s;
  const concept = conceptFor(level.rooms[roomId]);
  const ask = askForIdea(s, level, roomId, 0);
  // Every role the sample may name, with its usual shapes; repeats are fine here.
  const roles = ROLE_IDS.filter((r) => !ask.keep.some((k) => k.role === r)).map((r) => ({ ...roleIn(concept, r), forms: DEFAULT_ROLES[r].forms }));
  const req = buildFurnishRequest(level, roomId, concept, { ...ask, reject: [], roles });
  req.present = [];
  // buildFurnishRequest caps the roles at barrow's limit; the sample isn't sent anywhere.
  req.roles = roles.map((r) => ({ id: r.id, ask: r.ask, forms: [...r.forms], max: r.max }));
  const reply = parseFurnishReply(plan, req);
  return reply.items.length ? addIdea(s, roomId, { ...reply, warnings: ["sample reply, not the model", ...reply.warnings] }) : s;
}
