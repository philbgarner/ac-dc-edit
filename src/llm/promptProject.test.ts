import { describe, expect, it } from "vitest";
import { generateFromBrief } from "../engine/generateFromBrief";
import { defaultNewLevelSettings } from "../model/levelSettings";
import { normaliseItem } from "../model/items";
import { PALETTE } from "../palette";
import type { ParsedBrief } from "./briefFit";
import type { NewItem } from "./itemIdeas";
import { buildPromptProject, type PromptLevelBuild } from "./promptProject";

const brief: ParsedBrief = {
  title: "Sunken Crypt", theme: "wet", notes: "", loot: "modest", monsters: [], hazards: [],
  rooms: ["Gatehouse", "Ossuary", "Well", "Vault"].map((name, i) => ({ id: `r${i}`, type: "none", name, description: "" })),
  connections: [["r0", "r1"], ["r1", "r2"], ["r2", "r3"]],
};
const crown: NewItem = { def: normaliseItem({ id: "item_crown", name: "drowned crown", kind: "treasure", valueTier: 3 }) };
const level = { ...defaultNewLevelSettings(40, 40), palette: ["#000000", "#ff0000", "#00ff00"], defaultTextures: { wallTile: "w" } };

describe("buildPromptProject", async () => {
  const fit = await generateFromBrief(40, 40, brief, 100, PALETTE);
  const build = (over: Partial<PromptLevelBuild> = {}): PromptLevelBuild => ({
    brief, fit: structuredClone(fit), added: [], warnings: [], seed: 100, density: "moderate", avoid: ["fire"], theme: "wet", ...over,
  });

  it("makes the prompt's level the only one, with its start, stairs and settings", () => {
    const { project, status, prompt } = buildPromptProject({ level }, build(), ["a"]);
    expect(project.levels).toHaveLength(1);
    const [l] = project.levels;
    expect(l).toMatchObject({ name: "Sunken Crypt", width: 40, height: 40, palette: level.palette, defaultTextures: { wallTile: "w" } });
    expect(l.objects.map((o) => o.kind).sort()).toEqual(["playerStart", "stairs"]);
    expect(project.startLevelId).toBe(l.id);
    expect(status).toMatch(/^Generated "Sunken Crypt": \d+ rooms$/);
    expect(prompt!.proposal.levelId).toBe(l.id);
    expect(prompt!.furnish).toEqual({ levelId: l.id, theme: "wet", avoid: ["fire"], density: "moderate", spriteNames: ["a"] });
  });

  it("titles the project from the brief unless one was typed", () => {
    expect(buildPromptProject({ title: "  ", level }, build(), []).project.meta.title).toBe("Sunken Crypt");
    expect(buildPromptProject({ title: "Mine", level }, build(), []).project.meta.title).toBe("Mine");
  });

  it("adds the items before the chests are filled", () => {
    const { project, prompt } = buildPromptProject({ level }, build({ added: [crown] }), []);
    expect(project.items.some((i) => i.id === "item_crown")).toBe(true);
    const chests = prompt!.proposal.rows.filter((r) => r.label.startsWith("Chest"));
    expect(chests.length).toBeGreaterThan(0);
    expect(JSON.stringify(chests.flatMap((r) => r.objects))).toContain("item_crown");
  });

  it("lists the warnings: brief, items, fit, then proposal", () => {
    // A brief of one room that isn't on the map: its key has no room to lock, which is the proposal's own warning.
    const key: NewItem = { def: normaliseItem({ id: "item_key", name: "bone key", kind: "key" }) };
    const b = build({ warnings: ["brief", "items"], added: [key] });
    b.fit = { ...b.fit, mapping: new Map(), warnings: ["fit"] };
    const { warnings } = buildPromptProject({ level }, b, []).prompt!.proposal;
    expect(warnings.slice(0, 3)).toEqual(["brief", "items", "fit"]);
    expect(warnings[3]).toContain("bone key");
  });

  it("starts on the level even when the layout has no start cell", () => {
    const b = build();
    b.fit.generated = { ...b.fit.generated, startCell: null, stairsCell: null };
    const { project } = buildPromptProject({ level }, b, []);
    expect(project.startLevelId).toBe(project.levels[0].id);
  });
});
