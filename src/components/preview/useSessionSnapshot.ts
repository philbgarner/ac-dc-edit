import { useEffect, useState } from "react";
import type { Session, SessionEvents, SessionSnapshot } from "../../runtime/session";

/** Events after which the snapshot may be stale. */
const REFRESH_ON: (keyof SessionEvents)[] = [
  "turn", "levelchange", "hp", "stat", "monster", "monstermove", "monsterengage", "monsteralert", "monstercast", "encounter",
  "loot", "floor", "inventory", "death", "pause", "inspect", "sim", "tokenchange", "heal",
];
/** While the game runs, refresh at most this often (ms); while paused, on the next frame. */
const RUNNING_INTERVAL_MS = 100;

/**
 * session.inspect(), refreshed after any session event: rAF-throttled, about 10 Hz at most while
 * running and straight away while paused. Null until the session exists (or while `active` is false).
 */
export function useSessionSnapshot(session: Session | null, active: boolean): SessionSnapshot | null {
  const [snap, setSnap] = useState<SessionSnapshot | null>(null);
  useEffect(() => {
    if (!session || !active) return;
    let frame = 0;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let last = 0;
    const refresh = () => {
      frame = 0;
      last = performance.now();
      setSnap(session.inspect());
    };
    const request = () => {
      if (frame || timer !== null) return;
      const wait = session.getState().paused ? 0 : RUNNING_INTERVAL_MS - (performance.now() - last);
      if (wait > 0) timer = setTimeout(() => { timer = null; frame = requestAnimationFrame(refresh); }, wait);
      else frame = requestAnimationFrame(refresh);
    };
    const offs = REFRESH_ON.map((k) => session.on(k, request as (e: SessionEvents[typeof k]) => void));
    request();
    return () => {
      for (const off of offs) off();
      if (frame) cancelAnimationFrame(frame);
      if (timer !== null) clearTimeout(timer);
    };
  }, [session, active]);
  return snap;
}
