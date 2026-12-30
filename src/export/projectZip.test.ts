import { strFromU8, strToU8, unzipSync, zipSync, type Zippable } from "fflate";
import { describe, expect, it } from "vitest";
import { applyLevelImport, exportLevelFile, importStatusText, parseLevelFile, planLevelImport, serializeLevelFile } from "../model/levelFile";
import { createProject } from "../model/ops";
import { deserializeProject, projectToJson, serializeProject } from "../model/serialize";
import { MAX_SOUNDS, soundDataUrl, soundUses, type SoundDef } from "../model/sound";
import type { PlacedObject, Project } from "../model/types";
import type { PackFiles } from "./gameZip";
import { buildLevelZip, buildProjectZip, readLevelZip, readProjectZip } from "./projectZip";

const PNG = "data:image/png;base64,";
const sound = (name: string, ...bytes: number[]): SoundDef => ({ name, data: soundDataUrl(name, new Uint8Array(bytes)) });
const pack: PackFiles = {
  image: new Uint8Array([0x89, 0x50, 1]), height: null,
  json: { frames: { wall: {} }, meta: { image: "bricks.png" } } as unknown as PackFiles["json"],
};

/** A level with a voice, a broadcast's sound and a torch's own sounds; a sky; and a sound nothing on it plays. */
function project(): Project {
  const p = createProject();
  const level = p.levels[0];
  const objects: PlacedObject[] = [
    { id: "n", kind: "npc", x: 1, z: 1, props: { dialogue: { lines: [{ id: "l1", pages: ["Hi"], choices: [], voice: "hi.ogg" }] } } },
    { id: "b", kind: "trap", trapType: "broadcast", x: 2, z: 2, props: { sound: "horn.wav" } },
    { id: "t", kind: "decoration", x: 3, z: 3, props: { sounds: { ambient: { sound: "fire.ogg", volume: 0.5 } } } },
  ];
  level.objects.push(...objects);
  p.skies = [{ id: "dusk", name: "Dusk", faces: { px: `${PNG}iVBORw==`, py: `${PNG}AAEC` } }];
  level.skyId = "dusk";
  p.sounds = [sound("hi.ogg", 1), sound("horn.wav", 2, 2), sound("fire.ogg", 3), sound("step.ogg", 4)];
  p.sfx = { step: { sound: "step.ogg" } };
  p.texturePack = { id: "p1", name: "bricks" };
  return p;
}
const paths = (bytes: Uint8Array) => Object.keys(unzipSync(bytes)).sort();
/** Take a zip apart, change it and zip it again. */
const redo = (bytes: Uint8Array, change: (files: Record<string, Uint8Array>) => Zippable) => zipSync(change(unzipSync(bytes)));
const without = (name: string) => (files: Record<string, Uint8Array>) => Object.fromEntries(Object.entries(files).filter(([p]) => !p.endsWith(name)));

describe("the project zip", () => {
  const p = project();
  const zip = buildProjectZip("crypt", serializeProject(p), { name: "bricks", files: pack });

  it("holds the JSON, the sounds, the sky images and the texture pack as files", () => {
    expect(paths(zip)).toEqual(["bricks.json", "bricks.png", "crypt.Roguelike.json", "skies/sky1_east.png", "skies/sky1_up.png", "sounds/fire.ogg", "sounds/hi.ogg", "sounds/horn.wav", "sounds/step.ogg"]);
    expect(strFromU8(unzipSync(zip)["crypt.Roguelike.json"])).not.toContain("data:");
  });
  it("opens as the project that was saved", () => {
    const back = readProjectZip(zip);
    const plain = deserializeProject(serializeProject(p));
    expect(deserializeProject(back.data)).toEqual(plain);
    expect(plain.sounds).toEqual(p.sounds);
    expect(plain.skies).toEqual(p.skies);
    expect(back).toMatchObject({ pack: { name: "bricks", files: pack }, missing: [] });
  });
  it("works without sounds, skies or a pack", () => {
    const small = createProject();
    const bytes = buildProjectZip("new", serializeProject(small), null);
    expect(paths(bytes)).toEqual(["new.Roguelike.json"]);
    const back = readProjectZip(bytes);
    expect(back.pack).toBeNull();
    expect(deserializeProject(back.data)).toEqual(deserializeProject(serializeProject(small)));
  });
  it("opens after it was unpacked and zipped again in a folder", () => {
    const moved = redo(zip, (files) => Object.fromEntries(Object.entries(files).map(([path, b]) => [`crypt/${path}`, b])));
    expect(readProjectZip(moved)).toEqual(readProjectZip(zip));
  });
  it("says which files are gone, and opens with the rest", () => {
    const back = readProjectZip(redo(redo(zip, without("hi.ogg")), without("sky1_up.png")));
    expect(back.missing.sort()).toEqual(["hi.ogg", "sky1_up.png"]);
    const got = deserializeProject(back.data);
    expect(got.sounds?.map((s) => s.name)).toEqual(["horn.wav", "fire.ogg", "step.ogg"]);
    expect(Object.keys(got.skies![0].faces)).toEqual(["px"]);
  });
  it("opens without a texture pack whose image is gone", () => {
    const back = readProjectZip(redo(zip, without("bricks.png")));
    expect(back.pack).toBeNull();
    expect(back.missing).toEqual(["the images of the texture pack bricks.json"]);
    expect(deserializeProject(back.data).sounds).toHaveLength(4);
  });
  it("its JSON alone is refused, as it has no sounds or skies", () => {
    const json = JSON.parse(strFromU8(unzipSync(zip)["crypt.Roguelike.json"]));
    expect(() => deserializeProject(json)).toThrow(/part of a project zip/);
  });
  it("opens an old project JSON that someone zipped", () => {
    const back = readProjectZip(zipSync({ "old.Roguelike.json": strToU8(projectToJson(p)) }));
    expect(deserializeProject(back.data)).toEqual(deserializeProject(serializeProject(p)));
  });
  it("says what another zip holds", () => {
    const open = (files: Zippable) => () => readProjectZip(zipSync(files));
    const json = (v: unknown) => strToU8(JSON.stringify(v));
    expect(open({ "g.game.json": json({ format: "Roguelike-game" }) })).toThrow(/game export/);
    expect(open({ "bricks.json": json(pack.json), "bricks.png": pack.image })).toThrow(/texture pack/);
    expect(() => readProjectZip(buildLevelZip("a", serializeLevelFile(exportLevelFile(p, p.levels[0].id))))).toThrow(/single level/);
    expect(() => readLevelZip(zip)).toThrow(/a project/);
    expect(open({ "notes.txt": strToU8("hi") })).toThrow("The zip file has no project in it");
    expect(open({ "a.json": json({ format: "Roguelike-project" }), "b.json": json({ format: "Roguelike-project" }) })).toThrow(/more than one project/);
    expect(() => readProjectZip(new Uint8Array([0x50, 0x4b, 3, 4, 9]))).toThrow(/can't be read/);
  });
});

describe("the level zip", () => {
  const p = project();
  const zip = buildLevelZip("hall", serializeLevelFile(exportLevelFile(p, p.levels[0].id)));
  const file = () => parseLevelFile(readLevelZip(zip).data);
  const into = (q: Project) => {
    const f = file();
    const plan = planLevelImport(q, f);
    return { plan, out: applyLevelImport(q, f, plan, "keepExisting") };
  };
  const namesOn = (l: Project["levels"][number]) => soundUses({ levels: [l] });

  it("holds the sounds its objects play and its sky, not the project's other sounds", () => {
    expect(paths(zip)).toEqual(["hall.Roguelike-level.json", "skies/sky1_east.png", "skies/sky1_up.png", "sounds/fire.ogg", "sounds/hi.ogg", "sounds/horn.wav"]);
    expect(file().sounds).toEqual(p.sounds!.slice(0, 3));
    expect(file().sky).toEqual(p.skies![0]);
  });
  it("brings its sounds to a project without them", () => {
    const { plan, out } = into({ ...createProject(), levels: [] });
    expect(out.project.sounds).toEqual(p.sounds!.slice(0, 3));
    expect(namesOn(out.level)).toEqual(["hi.ogg", "horn.wav", "fire.ogg"]);
    expect(importStatusText(plan, "x")).toContain("3 sound(s) added");
  });
  it("adds nothing where the project has the same files", () => {
    const { plan, out } = into(p);
    expect(plan.soundsAdded).toBe(0);
    expect(out.project.sounds).toBe(p.sounds);
  });
  it("another sound of the same name stays, and the level plays its own under a new name", () => {
    const mine = [sound("hi.ogg", 9), sound("horn.wav", 9), sound("fire.ogg", 9)];
    const { out } = into({ ...createProject(), sounds: mine });
    expect(out.project.sounds!.slice(0, 3)).toEqual(mine);
    expect(namesOn(out.level)).toEqual(["hi-2.ogg", "horn-2.wav", "fire-2.ogg"]);
    expect(out.level.objects.find((o) => (o.props.sounds as object | undefined))!.props.sounds).toEqual({ ambient: { sound: "fire-2.ogg", volume: 0.5 } });
    expect(out.project.sounds![5].data).toBe(p.sounds![2].data);
  });
  it("leaves out what a full project has no room for", () => {
    const { plan, out } = into({ ...createProject(), sounds: Array.from({ length: MAX_SOUNDS - 1 }, (_, i) => sound(`s${i}.ogg`, 7)) });
    expect(out.project.sounds).toHaveLength(MAX_SOUNDS);
    expect(plan.soundsDropped).toEqual(["horn.wav", "fire.ogg"]);
    expect(importStatusText(plan, "x")).toContain("2 were left out");
  });
});
