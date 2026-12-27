/**
 * Realtime pacing for a session, independent of atomic-core's own realtime
 * mode: an idle clock that passes a turn every `tickMs` while the player stands
 * still, and that any player action resets ("acting ends the tick early").
 * Framework-free and timer-injectable so it can be unit-tested.
 */

export const MIN_TICK_MS = 16;

export const clampTickMs = (ms: number) => (Number.isFinite(ms) ? Math.max(MIN_TICK_MS, ms) : MIN_TICK_MS);

/** What decides whether idle ticks run. */
export interface ClockConditions {
  mode: "auto" | "realtime" | "turnBased";
  /** A level is loaded and playable. */
  current: boolean;
  paused: boolean;
  dead: boolean;
  destroyed: boolean;
  /** A fight is on (see ./encounter). */
  combat: boolean;
  /** The party is resting at a rest point: its turns tick in every mode, at the rest point's own turn time. */
  resting?: boolean;
  /** A modal holds the game (an open NPC talk, or any later modal): no idle ticks, even while resting. */
  modalOpen?: boolean;
}

/**
 * Should the realtime idle clock run? Never while nobody can play or a modal (a talk) is open; always while resting;
 * otherwise "realtime" always, "auto" only outside combat, "turnBased" never.
 */
export function clockShouldRun(c: ClockConditions): boolean {
  if (!c.current || c.paused || c.dead || c.destroyed || c.modalOpen) return false;
  if (c.resting) return true;
  return c.mode === "realtime" || (c.mode === "auto" && !c.combat);
}

export interface TurnClockOptions {
  tickMs: number;
  /** An idle tick elapsed. The clock re-arms itself afterwards (if still running). */
  onIdleTick: () => void;
  setTimeout?: (fn: () => void, ms: number) => unknown;
  clearTimeout?: (handle: unknown) => void;
}

export interface TurnClock {
  readonly running: boolean;
  readonly tickMs: number;
  /** Start counting (no-op if already running). */
  start(): void;
  stop(): void;
  /** A turn just happened: restart the countdown from now (only while running). */
  reset(): void;
  /** Takes effect from the next time the clock is armed. */
  setTickMs(ms: number): void;
}

export function createTurnClock(opts: TurnClockOptions): TurnClock {
  const set = opts.setTimeout ?? ((fn, ms) => globalThis.setTimeout(fn, ms));
  const clear = opts.clearTimeout ?? ((h) => globalThis.clearTimeout(h as ReturnType<typeof setTimeout>));
  let tickMs = clampTickMs(opts.tickMs);
  let running = false;
  let handle: unknown = null;

  const disarm = () => {
    if (handle !== null) clear(handle);
    handle = null;
  };
  const arm = () => {
    disarm();
    handle = set(() => {
      handle = null;
      if (!running) return;
      opts.onIdleTick();
      // onIdleTick may have reset/stopped the clock; only re-arm if nothing did.
      if (running && handle === null) arm();
    }, tickMs);
  };

  return {
    get running() { return running; },
    get tickMs() { return tickMs; },
    start() {
      if (running) return;
      running = true;
      arm();
    },
    stop() {
      running = false;
      disarm();
    },
    reset() {
      if (running) arm();
    },
    setTickMs(ms) {
      tickMs = clampTickMs(ms);
    },
  };
}

/** A one-deep input buffer: the newest press replaces any older waiting one. */
export interface ActionQueue<T> {
  /** Queue an item; the item it replaced (if any) is returned so its caller can be told. */
  push(item: T): T | undefined;
  take(): T | undefined;
  /** Empty the queue, returning what was in it. */
  clear(): T | undefined;
  readonly size: number;
}

export function createActionQueue<T>(): ActionQueue<T> {
  let slot: T | undefined;
  return {
    push(item) {
      const old = slot;
      slot = item;
      return old;
    },
    take() {
      const v = slot;
      slot = undefined;
      return v;
    },
    clear() {
      const v = slot;
      slot = undefined;
      return v;
    },
    get size() { return slot === undefined ? 0 : 1; },
  };
}
