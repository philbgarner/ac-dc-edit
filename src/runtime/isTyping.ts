/** Is keyboard focus in a text field (input, textarea, select or contentEditable)? Keys aimed at it shouldn't drive the game. */
export const isTyping = (t: EventTarget | null): boolean =>
  typeof HTMLElement !== "undefined" && t instanceof HTMLElement && (t.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName));
