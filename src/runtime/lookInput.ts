/** The built-in look up/down input: Page Up / Page Down / Home and right-button drag on the game canvas. */
import { dragPitchDelta, isLookDrag, keyPitchStep } from "../model/cameraPitch";
import { isTyping } from "./isTyping";
import type { KeyMap } from "./session";

export interface LookKeys { up: string[]; down: string[]; centre: string[] }

/** null when keyMap is null (keys: false). Drops any code used by an action. */
export function lookKeys(keyMap: KeyMap | null): LookKeys | null {
  if (!keyMap) return null;
  const taken = new Set(Object.values(keyMap).flat());
  const free = (codes: string[]) => codes.filter((c) => !taken.has(c));
  return { up: free(["PageUp"]), down: free(["PageDown"]), centre: free(["Home"]) };
}

export interface LookHost {
  keys: LookKeys | null;
  canvas(): HTMLCanvasElement | null;
  /** False while paused, dead, talking or destroyed. */
  allowed(): boolean;
  tilt(deltaDegrees: number): void;
  recentre(): void;
  rightClick(clientX: number, clientY: number): void;
}

export interface LookEnv {
  doc: Pick<Document, "addEventListener" | "removeEventListener">;
  win: Pick<Window, "addEventListener" | "removeEventListener">;
  raf(cb: (now: number) => void): number;
  caf(id: number): void;
}

/** `release` stops whatever is held (keys and drag); `destroy` also removes every listener. */
export interface LookInput { release(): void; destroy(): void }

export function attachLookInput(host: LookHost, env: LookEnv): LookInput {
  const held = new Set<string>();
  let frame: number | null = null;
  let last: number | null = null;
  let press: { pointerId: number; x: number; y: number; lastY: number; dragging: boolean } | null = null;
  /** The next native context menu on the canvas belongs to a right press taken here. */
  let swallowMenu = false;

  const stop = () => {
    if (frame !== null) env.caf(frame);
    frame = null;
    last = null;
  };
  const release = () => {
    held.clear();
    stop();
    press = null; // swallowMenu stays: Windows sends the menu event after the release
  };

  const loop = (now: number) => {
    if (!host.allowed()) { release(); return; }
    const dt = last === null ? 0 : now - last;
    last = now;
    const down = host.keys!.down.some((c) => held.has(c));
    const up = host.keys!.up.some((c) => held.has(c));
    const step = keyPitchStep(down === up ? 0 : down ? 1 : -1, dt);
    if (step) host.tilt(step);
    frame = env.raf(loop);
  };

  const keydown = (e: KeyboardEvent) => {
    const keys = host.keys!;
    const centre = keys.centre.includes(e.code);
    if (!centre && !keys.up.includes(e.code) && !keys.down.includes(e.code)) return;
    if (e.ctrlKey || e.metaKey || e.altKey || isTyping(e.target) || !host.allowed()) return;
    e.preventDefault();
    if (e.repeat) return; // auto-repeat can't restart a motion that pause or a talk stopped
    if (centre) { host.recentre(); return; }
    held.add(e.code);
    if (frame === null) frame = env.raf(loop);
  };
  const keyup = (e: KeyboardEvent) => {
    held.delete(e.code);
    if (!held.size) stop();
  };

  /** Asked each time (a level may replace the canvas); a shadow root retargets e.target. */
  const onCanvas = (e: Event) => {
    const canvas = host.canvas();
    return !!canvas && (e.composedPath?.()[0] ?? e.target) === canvas;
  };
  const finish = (e: PointerEvent) => {
    const clicked = press && !press.dragging;
    press = null;
    if (clicked && host.allowed()) host.rightClick(e.clientX, e.clientY);
  };
  const pointerdown = (e: PointerEvent) => {
    swallowMenu = false;
    if (e.button !== 2 || !onCanvas(e) || !host.allowed()) return;
    press = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, lastY: e.clientY, dragging: false };
    swallowMenu = true;
    try {
      host.canvas()!.setPointerCapture(e.pointerId);
    } catch {
      // The pointer is already gone: the drag just ends at the canvas edge.
    }
  };
  const pointermove = (e: PointerEvent) => {
    if (!press || e.pointerId !== press.pointerId) return;
    // Released while another button is held: no pointerup comes.
    if (!(e.buttons & 2)) { finish(e); return; }
    if (!host.allowed()) { press = null; return; }
    if (!press.dragging && isLookDrag(e.clientX - press.x, e.clientY - press.y)) press.dragging = true;
    const canvas = host.canvas();
    if (!press.dragging || !canvas) return;
    const delta = dragPitchDelta(e.clientY - press.lastY, canvas.getBoundingClientRect().height);
    press.lastY = e.clientY; // incremental, so reversing at a limit responds at once
    host.tilt(delta);
  };
  const pointerup = (e: PointerEvent) => {
    if (press && e.pointerId === press.pointerId && e.button === 2) finish(e);
  };
  const pointercancel = () => { press = null; };
  /**
   * Keeps atomic-core's canvas listener from clicking at press time or after a drag, and the browser's menu shut, also
   * where a drag ends outside the canvas (Windows opens it on release). Synthetic events pass.
   */
  const contextmenu = (e: MouseEvent) => {
    if (!e.isTrusted || !swallowMenu || e.button !== 2) return;
    e.preventDefault();
    e.stopPropagation();
  };

  const docListeners = [
    ...(host.keys ? [["keydown", keydown, false], ["keyup", keyup, false]] as const : []),
    ["pointerdown", pointerdown, true], ["pointermove", pointermove, true], ["pointerup", pointerup, true],
    ["pointercancel", pointercancel, true], ["contextmenu", contextmenu, true],
  ] as const;
  for (const [type, fn, capture] of docListeners) env.doc.addEventListener(type, fn as EventListener, capture);
  env.win.addEventListener("blur", release);

  return {
    release,
    destroy() {
      release();
      for (const [type, fn, capture] of docListeners) env.doc.removeEventListener(type, fn as EventListener, capture);
      env.win.removeEventListener("blur", release);
    },
  };
}
