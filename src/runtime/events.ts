/** A tiny typed event emitter (no DOM), shared by the preview and the standalone runtime. */
export type Handler<T> = (payload: T) => void;

export interface Emitter<M> {
  /** Subscribe; returns an unsubscribe function. */
  on<K extends keyof M>(type: K, fn: Handler<M[K]>): () => void;
  /** Subscribe for a single event. */
  once<K extends keyof M>(type: K, fn: Handler<M[K]>): () => void;
  off<K extends keyof M>(type: K, fn: Handler<M[K]>): void;
  emit<K extends keyof M>(type: K, payload: M[K]): void;
  clear(): void;
}

export function createEmitter<M>(onError?: (err: unknown, type: keyof M) => void): Emitter<M> {
  const handlers = new Map<keyof M, Set<Handler<never>>>();
  const self: Emitter<M> = {
    on(type, fn) {
      let set = handlers.get(type);
      if (!set) handlers.set(type, (set = new Set()));
      set.add(fn as Handler<never>);
      return () => self.off(type, fn);
    },
    once(type, fn) {
      const off = self.on(type, (p) => {
        off();
        fn(p);
      });
      return off;
    },
    off(type, fn) {
      handlers.get(type)?.delete(fn as Handler<never>);
    },
    emit(type, payload) {
      // Copy so handlers can unsubscribe (or subscribe) while we iterate.
      for (const fn of [...(handlers.get(type) ?? [])]) {
        try {
          (fn as Handler<M[typeof type]>)(payload);
        } catch (err) {
          // A broken host handler mustn't stop the turn being processed.
          if (onError) onError(err, type);
          else console.error(err);
        }
      }
    },
    clear() {
      handlers.clear();
    },
  };
  return self;
}
