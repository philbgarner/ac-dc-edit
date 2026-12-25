import { describe, expect, it } from "vitest";
import type { PlacedObject } from "../model/types";
import { spawnId, spawnOf, spawnTemplateOf } from "./spawn";

describe("ambush spawn ids", () => {
  it("round-trip the template id", () => {
    expect(spawnId("gob", 3)).toBe("gob~spawn3");
    expect(spawnTemplateOf(spawnId("gob", 3))).toBe("gob");
    expect(spawnTemplateOf(spawnId("a~b", 12))).toBe("a~b");
  });

  it("aren't found in other ids", () => {
    for (const id of ["gob", "gob~spawn", "gob~spawnx", "~spawn3", "gob~seal2", "gob~spawn3x"]) expect(spawnTemplateOf(id)).toBeUndefined();
  });
});

describe("spawnOf", () => {
  const template: PlacedObject = { id: "gob", kind: "monster", x: 1, z: 2, facing: 2, props: { type: "goblin", hitDice: "2d6", dormant: "absent", hostile: false, behaviour: "static", alertChannel: "a" } };

  it("copies the template awake, hostile and chasing on the given cell", () => {
    const o = spawnOf(template, "gob~spawn1", { x: 7, z: 8 });
    expect(o).toEqual({ id: "gob~spawn1", kind: "monster", x: 7, z: 8, facing: 2, props: { type: "goblin", hitDice: "2d6", dormant: "no", hostile: true, behaviour: "chase", dropItemIds: [], alertChannel: "a" } });
  });

  it("leaves the template unchanged", () => {
    const before = structuredClone(template);
    const o = spawnOf(template, "gob~spawn1", { x: 7, z: 8 });
    o.props.type = "orc";
    expect(template).toEqual(before);
  });
});
