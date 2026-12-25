import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { attachLookInput, lookKeys, type LookHost } from "./lookInput";
import type { KeyMap } from "./session";

/** Node has no DOM: enough of HTMLElement for isTyping. */
class FakeElement {
  isContentEditable = false;
  constructor(public tagName = "DIV") {}
}
beforeAll(() => { vi.stubGlobal("HTMLElement", FakeElement); });
afterAll(() => { vi.unstubAllGlobals(); });

type Listener = (e: unknown) => void;

function target() {
  const listeners: { type: string; fn: Listener; capture: boolean }[] = [];
  return {
    listeners,
    addEventListener: (type: string, fn: Listener, capture = false) => { listeners.push({ type, fn, capture }); },
    removeEventListener: (type: string, fn: Listener, capture = false) => {
      const i = listeners.findIndex((l) => l.type === type && l.fn === fn && l.capture === capture);
      if (i >= 0) listeners.splice(i, 1);
    },
    fire<T extends object>(type: string, init: T = {} as T) {
      const e = { ...init, preventDefault: vi.fn(), stopPropagation: vi.fn() };
      for (const l of [...listeners]) if (l.type === type) l.fn(e);
      return e;
    },
  };
}

const keyMap = { moveForward: ["KeyW"] } as unknown as KeyMap;

function setup(over: Partial<LookHost> = {}) {
  const doc = target(), win = target();
  const canvas = { setPointerCapture: vi.fn(), getBoundingClientRect: () => ({ height: 400 }) } as unknown as HTMLCanvasElement;
  let queued: { id: number; cb: (now: number) => void } | null = null;
  let ids = 0;
  let allowed = true;
  const tilts: number[] = [];
  const host = {
    keys: lookKeys(keyMap), canvas: () => canvas, allowed: () => allowed, tilt: (d: number) => { tilts.push(d); },
    recentre: vi.fn(), rightClick: vi.fn(), ...over,
  };
  const input = attachLookInput(host, {
    doc: doc as unknown as Document, win: win as unknown as Window,
    raf: (cb) => { queued = { id: ++ids, cb }; return ids; },
    caf: (id) => { if (queued?.id === id) queued = null; },
  });
  return {
    doc, win, canvas, host, input, tilts,
    total: () => tilts.reduce((a, b) => a + b, 0),
    setAllowed: (v: boolean) => { allowed = v; },
    /** Run one animation frame at `now` ms, if one is waiting. */
    frame(now: number) {
      const q = queued;
      queued = null;
      q?.cb(now);
    },
    running: () => queued !== null,
    key: (type: "keydown" | "keyup", code: string, more: object = {}) => doc.fire(type, { code, target: null, ...more }),
    pointer: (type: string, more: object = {}) => doc.fire(type, { target: canvas, pointerId: 1, button: 2, buttons: 2, clientX: 10, clientY: 100, ...more }),
    menu: (more: object = {}) => doc.fire("contextmenu", { target: canvas, button: 2, isTrusted: true, ...more }),
  };
}

describe("lookKeys", () => {
  it("is null without a key map and drops codes an action uses", () => {
    expect(lookKeys(null)).toBeNull();
    expect(lookKeys({ wait: ["Home"], interact: ["PageUp"] } as unknown as KeyMap)).toEqual({ up: [], down: ["PageDown"], centre: [] });
  });
});

describe("look keys", () => {
  it("tilts over frames while held and stops on keyup", () => {
    const t = setup();
    expect(t.key("keydown", "PageUp").preventDefault).toHaveBeenCalled();
    t.frame(1000);
    t.frame(1050);
    t.frame(1100);
    expect(t.total()).toBeCloseTo(-9);
    t.key("keyup", "PageUp");
    expect(t.running()).toBe(false);
  });

  it("looks down with Page Down, and holds still with both", () => {
    const t = setup();
    t.key("keydown", "PageDown");
    t.frame(0);
    t.frame(100);
    expect(t.total()).toBeCloseTo(9);
    t.key("keydown", "PageUp");
    t.frame(200);
    expect(t.total()).toBeCloseTo(9);
  });

  it("stops on blur and on release(); auto-repeat doesn't restart it", () => {
    const t = setup();
    t.key("keydown", "PageDown");
    t.win.fire("blur");
    expect(t.running()).toBe(false);
    t.key("keydown", "PageDown");
    t.input.release();
    expect(t.key("keydown", "PageDown", { repeat: true }).preventDefault).toHaveBeenCalled();
    expect(t.running()).toBe(false);
  });

  it("stops the loop once no longer allowed", () => {
    const t = setup();
    t.key("keydown", "PageDown");
    t.frame(0);
    t.setAllowed(false);
    t.frame(100);
    expect(t.running()).toBe(false);
    expect(t.tilts).toEqual([]);
  });

  it("recentres once on Home", () => {
    const t = setup();
    t.key("keydown", "Home");
    t.key("keydown", "Home", { repeat: true });
    expect(t.host.recentre).toHaveBeenCalledTimes(1);
  });

  it("leaves the key alone with modifiers, in a text field and while disallowed", () => {
    const t = setup();
    const events = [{ ctrlKey: true }, { metaKey: true }, { altKey: true }, { target: new FakeElement("INPUT") }]
      .map((more) => t.key("keydown", "Home", more));
    t.setAllowed(false);
    events.push(t.key("keydown", "Home"), t.key("keydown", "PageUp"));
    for (const e of events) expect(e.preventDefault).not.toHaveBeenCalled();
    expect(t.host.recentre).not.toHaveBeenCalled();
    expect(t.running()).toBe(false);
  });

  it("adds no key listeners without keys, but the drag still works", () => {
    const t = setup({ keys: null });
    expect(t.key("keydown", "PageUp").preventDefault).not.toHaveBeenCalled();
    expect(t.running()).toBe(false);
    t.pointer("pointerdown");
    t.pointer("pointermove", { clientY: 60 });
    expect(t.total()).toBeCloseTo(-9);
  });
});

describe("right button", () => {
  it("clicks once on release without movement", () => {
    const t = setup();
    t.pointer("pointerdown");
    expect(t.canvas.setPointerCapture).toHaveBeenCalledWith(1);
    t.pointer("pointermove", { clientY: 102 });
    t.pointer("pointerup", { clientX: 11, clientY: 102, buttons: 0 });
    t.pointer("pointerup", { buttons: 0 });
    expect(t.host.rightClick).toHaveBeenCalledTimes(1);
    expect(t.host.rightClick).toHaveBeenCalledWith(11, 102);
    expect(t.tilts).toEqual([]);
  });

  it("tilts on a drag and never clicks", () => {
    const t = setup();
    t.pointer("pointerdown");
    t.pointer("pointermove", { clientY: 140 });
    t.pointer("pointermove", { clientY: 120 });
    t.pointer("pointerup", { clientY: 100, buttons: 0 });
    expect(t.tilts).toEqual([9, -4.5]);
    expect(t.host.rightClick).not.toHaveBeenCalled();
  });

  it("finishes when the button is let go while another is held", () => {
    const t = setup();
    t.pointer("pointerdown");
    t.pointer("pointermove", { buttons: 1 });
    expect(t.host.rightClick).toHaveBeenCalledTimes(1);
  });

  it("drops the press on cancel, blur and when disallowed", () => {
    const t = setup();
    for (const drop of [() => t.pointer("pointercancel"), () => t.win.fire("blur")]) {
      t.pointer("pointerdown");
      drop();
      t.pointer("pointerup", { buttons: 0 });
    }
    t.pointer("pointerdown");
    t.setAllowed(false);
    t.pointer("pointermove", { clientY: 200 });
    t.setAllowed(true);
    t.pointer("pointerup", { buttons: 0 });
    expect(t.host.rightClick).not.toHaveBeenCalled();
    expect(t.tilts).toEqual([]);
  });

  it("swallows the menu of a drag that ends outside the canvas (Windows)", () => {
    const t = setup();
    t.pointer("pointerdown");
    t.pointer("pointermove", { clientY: 20 });
    t.pointer("pointerup", { buttons: 0, target: {} });
    expect(t.menu({ target: {} }).preventDefault).toHaveBeenCalled();
    t.pointer("pointerdown", { target: {} }); // a right click elsewhere keeps its menu
    expect(t.menu({ target: {} }).preventDefault).not.toHaveBeenCalled();
  });

  it("swallows the native context menu only after an armed press", () => {
    const t = setup();
    expect(t.menu().preventDefault).not.toHaveBeenCalled(); // the Menu key, a long press
    t.pointer("pointerdown");
    expect(t.menu({ isTrusted: false }).stopPropagation).not.toHaveBeenCalled();
    expect(t.menu({ button: 0 }).preventDefault).not.toHaveBeenCalled();
    t.pointer("pointerup", { buttons: 0 });
    const late = t.menu(); // Windows: after the release
    expect(late.preventDefault).toHaveBeenCalled();
    expect(late.stopPropagation).toHaveBeenCalled();
    t.pointer("pointerdown", { button: 0, buttons: 1 });
    expect(t.menu().preventDefault).not.toHaveBeenCalled();
    t.setAllowed(false);
    t.pointer("pointerdown");
    expect(t.menu().preventDefault).not.toHaveBeenCalled();
  });

  it("ignores events off the canvas, seeing through a shadow root", () => {
    const t = setup();
    const other = {};
    t.pointer("pointerdown", { target: other });
    t.pointer("pointerup", { target: other, buttons: 0 });
    expect(t.menu({ target: other }).preventDefault).not.toHaveBeenCalled();
    expect(t.host.rightClick).not.toHaveBeenCalled();
    t.pointer("pointerdown", { target: other, composedPath: () => [t.canvas] });
    expect(t.menu({ target: other, composedPath: () => [t.canvas] }).preventDefault).toHaveBeenCalled();
  });
});

describe("destroy", () => {
  it("removes every listener and stops the loop", () => {
    const t = setup();
    t.key("keydown", "PageUp");
    t.input.destroy();
    expect(t.doc.listeners).toEqual([]);
    expect(t.win.listeners).toEqual([]);
    expect(t.running()).toBe(false);
  });
});
