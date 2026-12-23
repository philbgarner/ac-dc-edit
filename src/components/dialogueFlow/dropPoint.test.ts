import { describe, expect, it } from "vitest";
import { blockUnder, clientPoint } from "./dropPoint";

/** A plain stand-in for an element: its classes, its parent, and a block's data-id. */
interface Fake { classes: string[]; parent?: Fake; id?: string }
const element = (f: Fake): Element => ({
  closest: (sel: string) => {
    for (let e: Fake | undefined = f; e; e = e.parent) if (e.classes.includes(sel.slice(1))) return element(e);
    return null;
  },
  getAttribute: (name: string) => (name === "data-id" ? f.id ?? null : null),
}) as unknown as Element;

const under = (f: Fake | null, inside = true) =>
  blockUnder({ elementFromPoint: () => (f ? element(f) : null) }, { contains: () => inside }, 1, 2);
const block: Fake = { classes: ["react-flow__node"], id: "line:l1" };

describe("clientPoint", () => {
  it("a mouse event's own point; a touch event's first changed touch, or null", () => {
    expect(clientPoint({ clientX: 3, clientY: 4 } as MouseEvent)).toEqual({ x: 3, y: 4 });
    expect(clientPoint({ changedTouches: [{ clientX: 5, clientY: 6 }] } as unknown as TouchEvent)).toEqual({ x: 5, y: 6 });
    expect(clientPoint({ changedTouches: [] } as unknown as TouchEvent)).toBeNull();
  });
});

describe("blockUnder", () => {
  it("asks for the element at the point", () => {
    const asked: number[][] = [];
    blockUnder({ elementFromPoint: (x, y) => { asked.push([x, y]); return null; } }, { contains: () => true }, 7, 8);
    expect(asked).toEqual([[7, 8]]);
  });
  it("a block, or a handle inside it, gives its item id", () => {
    expect(under(block)).toEqual({ at: "block", id: "line:l1" });
    expect(under({ classes: ["react-flow__handle"], parent: block })).toEqual({ at: "block", id: "line:l1" });
  });
  it("the pane, a wire and a block without an id are empty chart", () => {
    expect(under({ classes: ["react-flow__pane"] })).toEqual({ at: "empty" });
    expect(under({ classes: ["react-flow__edge-path"], parent: { classes: ["react-flow__edge"] } })).toEqual({ at: "empty" });
    expect(under({ classes: ["react-flow__node"] })).toEqual({ at: "empty" });
  });
  it("a panel (minimap, zoom buttons), outside the canvas and no element are outside", () => {
    expect(under({ classes: ["button"], parent: { classes: ["react-flow__panel"] } })).toEqual({ at: "outside" });
    expect(under(block, false)).toEqual({ at: "outside" });
    expect(under(null)).toEqual({ at: "outside" });
  });
});
