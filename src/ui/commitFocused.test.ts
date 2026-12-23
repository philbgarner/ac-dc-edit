import { describe, expect, it } from "vitest";
import { EditorStore } from "../model/store";
import { createProject } from "../model/ops";
import { commitFocused } from "./commitFocused";
import viewportRaw from "../components/viewport/EditorViewport.tsx?raw";

const field = (tagName: string) => {
  const f = { tagName, blurs: 0, blur() { f.blurs++; } };
  return f;
};

describe("commitFocused", () => {
  it("blurs inputs, text areas and selects", () => {
    for (const tag of ["INPUT", "TEXTAREA", "SELECT", "input"]) {
      const f = field(tag);
      expect(commitFocused(f)).toBe(true);
      expect(f.blurs).toBe(1);
    }
  });
  it("leaves everything else alone", () => {
    for (const tag of ["DIV", "BUTTON"]) {
      const f = field(tag);
      expect(commitFocused(f)).toBe(false);
      expect(f.blurs).toBe(0);
    }
    expect(commitFocused(null)).toBe(false);
    expect(commitFocused(undefined)).toBe(false);
  });
});

describe("a half-typed name when another object is clicked", () => {
  function setup() {
    const store = new EditorStore(createProject());
    store.place = { kind: "monster" };
    store.placeObject(3, 3);
    store.selectObject(null);
    store.placeObject(5, 5);
    const [a, b] = store.level.objects.map((o) => o.id);
    store.selectObject(a);
    // The Inspector's Name box: its blur writes to whichever object is selected by then.
    const nameBox = { tagName: "INPUT", blur: () => store.updateProps(store.selectedObject!.id, { name: "Grim" }) };
    const names = () => store.level.objects.map((o) => o.props.name || "");
    return { store, b, nameBox, names };
  }

  it("lands on the clicked object when the selection changes first (the bug)", () => {
    const { store, b, nameBox, names } = setup();
    store.selectObject(b);
    nameBox.blur();
    expect(names()).toEqual(["", "Grim"]);
  });

  it("stays with its own object when the field is committed first", () => {
    const { store, b, nameBox, names } = setup();
    commitFocused(nameBox);
    store.selectObject(b);
    expect(names()).toEqual(["Grim", ""]);
  });

  it("the map commits the field before anything else on a press", () => {
    const body = viewportRaw.slice(viewportRaw.indexOf("function onPointerDown("));
    const commit = body.indexOf("commitFocused(");
    expect(commit).toBeGreaterThan(-1);
    expect(commit).toBeLessThan(body.indexOf("setPointerCapture"));
  });
});
