import { describe, expect, it } from "vitest";
import { ROOM_TYPES } from "../model/types";
import type { Density } from "./briefFit";
import { FORMS, MAX_ROLES, chooseRoles, conceptFor, resolveRole, roleIn, solidBudget } from "./concepts";

const concepts = ROOM_TYPES.map((type) => conceptFor({ type, name: "Room 1" }));
const DENSITIES: Density[] = ["sparse", "moderate", "rich"];

describe("conceptFor", () => {
  it("has a concept for every room type, with known forms and at least one required role", () => {
    for (const c of concepts) {
      expect(c.roles.some((r) => r.required), c.id).toBe(true);
      expect(new Set(c.roles.map((r) => r.role)).size).toBe(c.roles.length);
      for (const r of c.roles.map(resolveRole)) {
        expect(r.forms.length).toBeGreaterThan(0);
        for (const f of r.forms) expect(FORMS).toContain(f);
        expect(r.max).toBeLessThanOrEqual(6);
      }
    }
  });
  it("labels an untyped room with its name, unless that is Room n; a type wins over the name", () => {
    expect(conceptFor({ type: "none", name: "Room 4" }).label).toBe("room");
    expect(conceptFor({ type: "none", name: "Throne room" }).label).toBe("Throne room");
    expect(conceptFor({ type: "crypt", name: "Throne room" }).label).toBe("crypt");
  });
});

describe("resolveRole", () => {
  it("drops the anchors when the concept stands the role somewhere else", () => {
    const library = conceptFor({ type: "library", name: "" });
    expect(roleIn(library, "storage")).toMatchObject({ where: "wall", row: true, forms: ["shelf", "container", "vessel"] });
    expect(roleIn(library, "storage")).not.toHaveProperty("anchors");
    expect(roleIn(library, "seating")).toMatchObject({ where: "around", anchors: ["surface", "heat"] });
    expect(roleIn(library, "heat").ask).toContain("warmth"); // not in the concept: the default
  });
});

describe("chooseRoles", () => {
  it("always takes the required roles and never more than barrow accepts", () => {
    for (const c of concepts) for (const d of DENSITIES) for (let seed = 0; seed < 5; seed++) {
      const ids = chooseRoles(c, 63, d, seed).map((r) => r.id);
      for (const r of c.roles) if (r.required) expect(ids, c.id).toContain(r.role);
      expect(ids.length).toBeLessThanOrEqual(MAX_ROLES);
      expect(ids).toEqual(c.roles.map((r) => r.role).filter((r) => ids.includes(r))); // concept order
    }
  });
  it("takes more with more density, and at most 3 in a small room", () => {
    const bedroom = conceptFor({ type: "bedroom", name: "" });
    const n = (d: Density, cells = 63) => chooseRoles(bedroom, cells, d, 1).length;
    expect(DENSITIES.map((d) => n(d))).toEqual([3, 5, 9]);
    for (const c of concepts) for (const d of DENSITIES) expect(chooseRoles(c, 11, d, 3).length).toBeLessThanOrEqual(3);
  });
  it("gives the same roles for the same seed and varies them otherwise", () => {
    const bedroom = conceptFor({ type: "bedroom", name: "" });
    const ids = (seed: number) => chooseRoles(bedroom, 63, "moderate", seed).map((r) => r.id).join();
    expect(ids(5)).toBe(ids(5));
    expect(new Set([1, 2, 3, 4, 5, 6].map(ids)).size).toBeGreaterThan(1);
  });
});

it("solidBudget grows with size and density, and is at least 2", () => {
  expect(DENSITIES.map((d) => solidBudget(63, d))).toEqual([5, 9, 15]);
  expect(solidBudget(4, "sparse")).toBe(2);
});
