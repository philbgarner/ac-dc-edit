/**
 * The editor UI font preference ("classic" = IBM VGA pixel font on a 16px grid, "current" = the
 * previous monospace look). Kept in localStorage only; never part of a project or a game export.
 * Pure logic: storage is injected, nothing here touches React or the DOM.
 */
export const UI_FONT_KEY = "stonebarrow.uiFont";
export type UiFont = "classic" | "current";

/** SVG map label size in px per mode (SVG attributes take numbers, so CSS tokens cannot be used). */
export const SVG_LABEL_SIZE: Record<UiFont, number> = { classic: 16, current: 10 };

type Store = Pick<Storage, "getItem" | "setItem">;

function defaultStorage(): Store | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The stored preference; anything unknown, missing or unreadable is "classic". */
export function readUiFont(storage: Store | null = defaultStorage()): UiFont {
  try {
    return storage?.getItem(UI_FONT_KEY) === "current" ? "current" : "classic";
  } catch {
    return "classic";
  }
}

/** Remember the preference. Never throws (private mode or blocked storage). */
export function writeUiFont(value: UiFont, storage: Store | null = defaultStorage()): void {
  try {
    storage?.setItem(UI_FONT_KEY, value);
  } catch {
    /* ignore */
  }
}

/** The `data-ui-font` attribute value for the preference. */
export const uiFontAttribute = (value: UiFont): UiFont => value;
