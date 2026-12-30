import { describe, expect, it } from "vitest";
import {
  defaultLayout, isSectionOpen, MAX_RECENT, parseLayout, readLayout, SECTION_DEFAULTS, withRecent, workspaceForTool, WORKSPACE_LABELS, WORKSPACES, writeLayout,
} from "./layoutPrefs";

describe("parseLayout", () => {
  it("falls back to the defaults", () => {
    for (const raw of [null, undefined, "", "{oops", "[]", "null", "7", '"map"', '{"workspace":"attic"}', '{"workspace":3,"sections":[],"recent":{}}'])
      expect(parseLayout(raw)).toEqual(defaultLayout());
  });
  it("round-trips a good value", () => {
    const p = { workspace: "level" as const, sections: { "objects.gates": true, "objects.basics": false }, recent: ["monster", "trap:spikes"] };
    expect(parseLayout(JSON.stringify(p))).toEqual(p);
  });
  it("drops unknown sections and non-boolean values", () => {
    expect(parseLayout('{"sections":{"objects.gates":1,"objects.traps":true,"nope":true,"__proto__":{"objects.other":true}}}').sections).toEqual({ "objects.traps": true });
  });
  it("reads a layout from before the Audio tab", () => {
    const p = parseLayout('{"workspace":"project","sections":{"project.items":true},"recent":[]}');
    expect([p.workspace, isSectionOpen(p, "audio.sfx"), isSectionOpen(p, "audio.files")]).toEqual(["project", true, false]);
  });
  it("cleans Recent", () => {
    expect(parseLayout('{"recent":["a",1,"a",null,"b","c","d","e"]}').recent).toEqual(["a", "b", "c", "d"]);
  });
});

describe("layout helpers", () => {
  it("never shares the defaults", () => {
    const a = defaultLayout();
    a.recent.push("x");
    a.sections["project.items"] = true;
    expect(defaultLayout()).toEqual({ workspace: "map", sections: {}, recent: [] });
  });
  it("reads and writes without a localStorage", () => {
    expect(() => writeLayout(defaultLayout())).not.toThrow();
    expect(readLayout()).toEqual(defaultLayout());
  });
  it("labels every tab", () => expect(WORKSPACES.map((w) => WORKSPACE_LABELS[w])).toEqual(["Map", "Rooms", "Objects", "Level", "Project", "Audio"]));
  it("opens a section by the user's choice, else its default", () => {
    const p = defaultLayout();
    for (const [id, open] of Object.entries(SECTION_DEFAULTS)) expect(isSectionOpen(p, id as keyof typeof SECTION_DEFAULTS)).toBe(open);
    expect(isSectionOpen({ ...p, sections: { "objects.basics": false } }, "objects.basics")).toBe(false);
  });
  it("puts the newest first in Recent and caps it", () => {
    expect(withRecent(["a", "b", "c"], "c")).toEqual(["c", "a", "b"]);
    expect(withRecent(["a", "b", "c", "d"], "e")).toEqual(["e", "a", "b", "c"]);
    expect(withRecent([], "a")).toHaveLength(1);
    expect(MAX_RECENT).toBe(4);
  });
  it("gives each tool its tab", () => {
    for (const t of ["paint", "rectFill", "flood", "eyedropper"]) expect(workspaceForTool(t)).toBe("map");
    expect(workspaceForTool("place")).toBe("objects");
    for (const t of ["marquee", "lasso", "select", "link"]) expect(workspaceForTool(t)).toBeNull();
  });
});
