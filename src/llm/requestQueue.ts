// barrow runs one request at a time, so the Furnish panel's requests wait here in order. A busy answer is
// retried a few times; cancelling aborts the running request and drops waiting ones. Pure (no React, no fetch).
import { BarrowError } from "./barrowClient";

export const BUSY_WAIT_MS = 1500;
export const BUSY_RETRIES = 3;

interface Entry { tag: string; controller: AbortController; start: () => Promise<void>; reject: (e: unknown) => void }

const cancelled = () => new BarrowError("aborted", "Cancelled");

export class RequestQueue {
  onChange?: () => void;
  private active: Entry | null = null;
  private queue: Entry[] = [];
  private wait: (ms: number) => Promise<void>;

  /** `wait` is injected by the tests. */
  constructor(wait: (ms: number) => Promise<void> = (ms) => new Promise((r) => setTimeout(r, ms))) {
    this.wait = wait;
  }

  /** Set (or, with undefined, clear) `onChange`. */
  listen(fn: (() => void) | undefined): void { this.onChange = fn; }

  get running(): string | null { return this.active?.tag ?? null; }
  get waiting(): number { return this.queue.length; }

  /** How many requests with this tag are running or waiting. */
  count(tag: string): number {
    return this.queue.filter((e) => e.tag === tag).length + (this.active?.tag === tag ? 1 : 0);
  }

  /**
   * Run `run` when its turn comes. After a cancel the promise is already rejected, so `run` must do nothing
   * more once its signal is aborted.
   */
  add<T>(tag: string, run: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const controller = new AbortController();
    const { signal } = controller;
    const result = new Promise<T>((resolve, reject) => {
      const start = async () => {
        const aborted = new Promise<never>((_, rej) => signal.addEventListener("abort", () => rej(cancelled()), { once: true }));
        aborted.catch(() => {}); // only ever read through the races below
        try {
          for (let tries = 0; ; tries++) {
            try {
              resolve(await Promise.race([run(signal), aborted]));
              return;
            } catch (e) {
              if (signal.aborted || !(e instanceof BarrowError) || e.code !== "busy" || tries >= BUSY_RETRIES) throw e;
              await Promise.race([this.wait(BUSY_WAIT_MS), aborted]);
            }
          }
        } catch (e) {
          reject(signal.aborted ? cancelled() : e);
        }
      };
      this.queue.push({ tag, controller, start, reject });
    });
    this.next();
    this.onChange?.();
    return result;
  }

  /** Abort the running request and drop the waiting ones with the tag (every request without one). */
  cancel(tag?: string): void {
    const hit = (e: Entry) => tag === undefined || e.tag === tag;
    const dropped = this.queue.filter(hit);
    const abortActive = !!this.active && hit(this.active);
    if (!dropped.length && !abortActive) return;
    this.queue = this.queue.filter((e) => !hit(e));
    if (abortActive) this.active!.controller.abort();
    for (const e of dropped) {
      e.controller.abort();
      e.reject(cancelled());
    }
    this.onChange?.();
  }

  private next(): void {
    if (this.active) return;
    const entry = this.queue.shift();
    if (!entry) return;
    this.active = entry;
    void entry.start().then(() => {
      this.active = null;
      this.next();
      this.onChange?.();
    });
  }
}
