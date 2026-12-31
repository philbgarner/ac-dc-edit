/**
 * The editor's layout as this browser remembers it: the active tab of the left column, which sections
 * are open and the Place tab's Recent list. Editor-only state, kept in localStorage; never saved in the
 * project and never part of undo.
 */
export const WORKSPACES = ["map", "rooms", "objects", "level", "project", "audio"] as const;
export type Workspace = (typeof WORKSPACES)[number];
export const WORKSPACE_LABELS: Record<Workspace, string> = { map: "Map", rooms: "Rooms", objects: "Objects", level: "Level", project: "Project", audio: "Audio" };

/** Every collapsible section and whether it starts open. */
export const SECTION_DEFAULTS = {
  "objects.basics": true, "objects.triggers": true, "objects.gates": false, "objects.traps": false, "objects.other": false,
  "level.stems": true, "level.sky": false, "level.fluidLooks": false, "project.fineTuning": false, "project.fluids": false, "project.items": false, "project.coins": false,
  "audio.sfx": true, "audio.music": true, "audio.files": false,
} as const;
export type SectionId = keyof typeof SECTION_DEFAULTS;

export interface LayoutPrefs {
  workspace: Workspace;
  /** Only the sections the user opened or closed; the rest follow SECTION_DEFAULTS. */
  sections: Partial<Record<SectionId, boolean>>;
  /** Place keys (placeKey), newest first. */
  recent: string[];
}

export const LAYOUT_KEY = "sb-editor-layout";
export const MAX_RECENT = 4;

export function defaultLayout(): LayoutPrefs {
  return { workspace: "map", sections: {}, recent: [] };
}

/** Parse a stored value: anything missing, damaged or unknown falls back to its default. */
export function parseLayout(raw: string | null | undefined): LayoutPrefs {
  const out = defaultLayout();
  if (!raw) return out;
  let v: unknown;
  try { v = JSON.parse(raw); } catch { return out; }
  if (typeof v !== "object" || v === null || Array.isArray(v)) return out;
  const { workspace, sections, recent } = v as Record<string, unknown>;
  out.workspace = WORKSPACES.find((w) => w === workspace) ?? "map";
  if (typeof sections === "object" && sections !== null) {
    for (const id of Object.keys(SECTION_DEFAULTS) as SectionId[]) {
      if (!Object.prototype.hasOwnProperty.call(sections, id)) continue;
      const open = (sections as Record<string, unknown>)[id];
      if (typeof open === "boolean") out.sections[id] = open;
    }
  }
  if (Array.isArray(recent)) out.recent = [...new Set(recent.filter((k): k is string => typeof k === "string"))].slice(0, MAX_RECENT);
  return out;
}

/** Read the stored layout; never throws (private mode, blocked storage). */
export function readLayout(): LayoutPrefs {
  try {
    return parseLayout(typeof localStorage === "undefined" ? null : localStorage.getItem(LAYOUT_KEY));
  } catch {
    return defaultLayout();
  }
}

export function writeLayout(p: LayoutPrefs): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(LAYOUT_KEY, JSON.stringify(p));
  } catch {
    /* not remembered */
  }
}

export function isSectionOpen(p: LayoutPrefs, id: SectionId): boolean {
  return p.sections[id] ?? SECTION_DEFAULTS[id];
}

/** `key` first, then the others, cut to MAX_RECENT. */
export function withRecent(recent: readonly string[], key: string): string[] {
  return [key, ...recent.filter((k) => k !== key)].slice(0, MAX_RECENT);
}

/** The tab picking a tool shows: the paint tools Map, Place Objects; the others leave it alone. */
export function workspaceForTool(tool: string): Workspace | null {
  switch (tool) {
    case "paint": case "rectFill": case "flood": case "eyedropper": return "map";
    case "place": return "objects";
    default: return null;
  }
}
