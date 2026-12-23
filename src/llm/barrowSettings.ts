export interface BarrowSettings { url: string; model: string }
export const DEFAULT_BARROW_URL = "http://127.0.0.1:8765";
export const BARROW_SETTINGS_KEY = "Roguelike.barrow";

export function normaliseBarrowUrl(raw: unknown): string {
  if (typeof raw !== "string") return DEFAULT_BARROW_URL;
  const url = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^\s/]+(:\d+)?(\/[^\s]*)?$/i.test(url)) return DEFAULT_BARROW_URL;
  return url;
}

export function parseBarrowSettings(raw: string | null): BarrowSettings {
  if (raw === null) return { url: DEFAULT_BARROW_URL, model: "" };
  try {
    const o = JSON.parse(raw);
    if (typeof o !== "object" || o === null) return { url: DEFAULT_BARROW_URL, model: "" };
    return {
      url: normaliseBarrowUrl(o.url),
      model: typeof o.model === "string" ? o.model.trim().slice(0, 64) : ""
    };
  } catch {
    return { url: DEFAULT_BARROW_URL, model: "" };
  }
}

export function readBarrowSettings(storage: Pick<Storage, "getItem"> | null = globalThis.localStorage ?? null): BarrowSettings {
  if (!storage) return { url: DEFAULT_BARROW_URL, model: "" };
  try {
    return parseBarrowSettings(storage.getItem(BARROW_SETTINGS_KEY));
  } catch {
    return { url: DEFAULT_BARROW_URL, model: "" };
  }
}

export function writeBarrowSettings(s: BarrowSettings, storage: Pick<Storage, "setItem"> | null = globalThis.localStorage ?? null): void {
  if (!storage) return;
  try {
    storage.setItem(BARROW_SETTINGS_KEY, JSON.stringify({
      url: normaliseBarrowUrl(s.url),
      model: s.model.trim().slice(0, 64)
    }));
  } catch {
    // Swallow errors
  }
}

