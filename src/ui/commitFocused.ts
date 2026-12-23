export interface Focusable { tagName: string; blur(): void }

/**
 * Blur a focused INPUT, TEXTAREA or SELECT so it commits now. True when it did. Called before a press
 * on the map changes the selection: the browser itself blurs only afterwards, when the field already
 * belongs to the newly selected object.
 */
export function commitFocused(active: Focusable | null | undefined): boolean {
  if (active && ["INPUT", "TEXTAREA", "SELECT"].includes(active.tagName.toUpperCase())) {
    active.blur();
    return true;
  }
  return false;
}
