import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createProject } from "./ops";
import type { Project } from "./types";

/** Just enough of IndexedDB: one store, its puts and gets, and a transaction that completes later. */
function fakeIndexedDb() {
  const data = new Map<string, unknown>();
  const puts: string[] = [];
  const later = (fn: () => void) => void setTimeout(fn, 0);
  const db = {
    objectStoreNames: { contains: () => true },
    close() {},
    transaction() {
      const tx: { oncomplete?: () => void; objectStore: () => unknown } = {
        objectStore: () => ({
          put(value: unknown, key: string) { data.set(key, structuredClone(value)); puts.push(key); },
          get(key: string) {
            const req: { result: unknown; onsuccess?: () => void } = { result: data.get(key) };
            later(() => req.onsuccess?.());
            return req;
          },
        }),
      };
      later(() => later(() => tx.oncomplete?.()));
      return tx;
    },
  };
  const open = () => {
    const req: { result: unknown; onsuccess?: () => void } = { result: db };
    later(() => req.onsuccess?.());
    return req;
  };
  return { data, puts, open };
}

describe("autosave", () => {
  let idb: ReturnType<typeof fakeIndexedDb>;
  beforeEach(() => { idb = fakeIndexedDb(); vi.stubGlobal("indexedDB", { open: idb.open }); vi.resetModules(); });
  afterEach(() => vi.unstubAllGlobals());

  const withSky = (): Project => {
    const p = createProject();
    p.skies = [{ id: "a", name: "Dusk", faces: { nz: "data:image/png;base64,AA==" } }];
    p.levels[0].skyId = "a";
    return p;
  };

  it("keeps the sky images out of the JSON, writes them only when the list is a new one, and restores both", async () => {
    const { saveAutosave, loadAutosave } = await import("./persistence");
    const p = withSky();
    await saveAutosave(p);
    await saveAutosave(p);
    expect(idb.data.get("autosave")).not.toContain("data:image");
    expect(idb.puts).toEqual(["autosave", "autosaveSkies", "autosaveSkiesTag", "autosaveSounds", "autosaveSoundsTag", "autosave"]);
    const back = await loadAutosave();
    expect(back!.skies).toEqual(p.skies);
    expect(back!.levels[0].skyId).toBe("a");
    delete p.skies;
    await saveAutosave(p);
    expect(idb.data.get("autosaveSkies")).toEqual([]);
    expect(await loadAutosave()).not.toHaveProperty("skies");
  });

  it("writes the skies again after another tab's autosave replaced them", async () => {
    const tabA = await import("./persistence");
    vi.resetModules();
    const tabB = await import("./persistence");
    const p = withSky();
    await tabA.saveAutosave(p);
    await tabB.saveAutosave(createProject());
    expect(await tabA.loadAutosave()).not.toHaveProperty("skies");
    await tabA.saveAutosave(p);
    const back = await tabA.loadAutosave();
    expect(back!.skies).toEqual(p.skies);
    expect(back!.levels[0].skyId).toBe("a");
  });

  it("does the same with the sounds, apart from the skies", async () => {
    const { saveAutosave, loadAutosave } = await import("./persistence");
    const p = withSky();
    await saveAutosave(p);
    p.sounds = [{ name: "hi.ogg", data: "data:audio/ogg;base64,AA==" }];
    idb.puts.length = 0;
    await saveAutosave(p);
    expect(idb.puts).toEqual(["autosave", "autosaveSounds", "autosaveSoundsTag"]);
    expect(idb.data.get("autosave")).not.toContain("data:audio");
    const back = await loadAutosave();
    expect(back!.sounds).toEqual(p.sounds);
    expect(back!.skies).toEqual(p.skies);
  });

  it("an autosave from before skies loads with none", async () => {
    const { saveAutosave, loadAutosave } = await import("./persistence");
    await saveAutosave(createProject());
    idb.data.delete("autosaveSkies");
    idb.data.delete("autosaveSounds");
    const back = await loadAutosave();
    expect(back).not.toHaveProperty("skies");
    expect(back).not.toHaveProperty("sounds");
  });

  it("is null when nothing was saved", async () => {
    const { loadAutosave } = await import("./persistence");
    expect(await loadAutosave()).toBeNull();
  });
});
