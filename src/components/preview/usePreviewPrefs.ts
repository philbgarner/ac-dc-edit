/**
 * The preview debugger's layout preferences, kept in localStorage: whether the pane is open, which
 * side it docks to, its size and which sections are expanded. Parsing is defensive (anything
 * unexpected falls back to the defaults) and unit-tested.
 */
import { useCallback, useEffect, useState } from "react";

export const PREFS_KEY = "Roguelike.previewDebug";
export const DOCKS = ["left", "right", "top", "bottom"] as const;
export type Dock = (typeof DOCKS)[number];
/** Smallest pane size in px; the largest is 60% of the window along the dock axis. */
export const MIN_PANE = 220;
export const MAX_PANE_FRACTION = 0.6;

export interface PreviewPrefs {
  open: boolean;
  dock: Dock;
  /** Width (left/right) or height (top/bottom) in px. */
  size: number;
  /** Section id → expanded. Missing = the section's default. */
  sections: Record<string, boolean>;
}

export const DEFAULT_PREFS: PreviewPrefs = { open: false, dock: "right", size: 340, sections: {} };

/** Is the dock along the horizontal axis (pane beside the game)? */
export const isSideDock = (d: Dock) => d === "left" || d === "right";

/** Clamp a pane size to MIN_PANE..60% of the window's extent along the dock axis (`viewport`). */
export function clampPaneSize(size: number, viewport: number): number {
  const max = Math.max(MIN_PANE, Math.floor(viewport * MAX_PANE_FRACTION));
  const n = Number.isFinite(size) ? Math.round(size) : DEFAULT_PREFS.size;
  return Math.max(MIN_PANE, Math.min(max, n));
}

/** Prefs from a stored string (or anything else): every field validated, defaults for the rest. */
export function parsePrefs(raw: unknown): PreviewPrefs {
  let v: unknown = raw;
  if (typeof raw === "string") {
    try { v = JSON.parse(raw); } catch { v = null; }
  }
  if (!v || typeof v !== "object" || Array.isArray(v)) return { ...DEFAULT_PREFS, sections: {} };
  const o = v as Record<string, unknown>;
  const sections: Record<string, boolean> = {};
  if (o.sections && typeof o.sections === "object" && !Array.isArray(o.sections))
    for (const [k, s] of Object.entries(o.sections as Record<string, unknown>)) if (typeof s === "boolean") sections[k] = s;
  return {
    open: typeof o.open === "boolean" ? o.open : DEFAULT_PREFS.open,
    dock: (DOCKS as readonly unknown[]).includes(o.dock) ? (o.dock as Dock) : DEFAULT_PREFS.dock,
    // Window-relative clamping happens at layout time; here only the floor and sanity.
    size: typeof o.size === "number" && Number.isFinite(o.size) ? Math.max(MIN_PANE, Math.min(4000, Math.round(o.size))) : DEFAULT_PREFS.size,
    sections,
  };
}

export const serializePrefs = (p: PreviewPrefs): string => JSON.stringify(p);

function readStored(): string | null {
  try { return localStorage.getItem(PREFS_KEY); } catch { return null; }
}

export function usePreviewPrefs() {
  const [prefs, setPrefs] = useState<PreviewPrefs>(() => parsePrefs(readStored()));
  useEffect(() => {
    try { localStorage.setItem(PREFS_KEY, serializePrefs(prefs)); } catch { /* private mode etc.: session-only prefs */ }
  }, [prefs]);
  const update = useCallback((patch: Partial<PreviewPrefs>) => setPrefs((p) => ({ ...p, ...patch })), []);
  const setSection = useCallback((id: string, open: boolean) => setPrefs((p) => ({ ...p, sections: { ...p.sections, [id]: open } })), []);
  return { prefs, update, setSection };
}
