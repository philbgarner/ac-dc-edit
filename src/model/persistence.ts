import type { Project } from "./types";
import { deserializeProject, projectToJson, type SerializedProject } from "./serialize";

const DB_NAME = "Roguelike-dc-edit";
const DB_VERSION = 1;
const STORE = "projects";
const AUTOSAVE_KEY = "autosave";
/**
 * The skies' images and the sounds are large and rarely change, so they stay out of the autosave JSON, which is rewritten
 * after every edit. `tag` is the key of which write the stored list came from: another tab of the editor writes the same
 * records, with its own project's.
 */
const LARGE = [
  { field: "skies", key: "autosaveSkies", tag: "autosaveSkiesTag" },
  { field: "sounds", key: "autosaveSounds", tag: "autosaveSoundsTag" },
] as const;
type LargeField = (typeof LARGE)[number]["field"];
/** The lists this tab wrote last (none yet at first), compared by reference: see Project.skies. */
const written = new Map<LargeField, { list: Project[LargeField]; tag: string }>();

// A single shared connection, reused across calls (same pattern as ac-dc-edit's
// persistence.ts) — opening one per debounced autosave piles up connections.
let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE)) db.createObjectStore(STORE);
      };
      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };
      req.onerror = () => {
        dbPromise = null;
        reject(req.error);
      };
    });
  }
  return dbPromise;
}

export async function saveAutosave(project: Project): Promise<void> {
  const db = await openDb();
  const { skies, sounds, ...rest } = project;
  const lists = { skies, sounds };
  const json = projectToJson(rest);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(json, AUTOSAVE_KEY);
    const now = LARGE.map(({ field, key, tag: tagKey }) => {
      const list = lists[field];
      const before = written.get(field);
      const same = before && before.list === list ? before : null;
      const tag = same?.tag ?? `${Date.now()}-${Math.random()}`;
      const put = () => {
        tx.objectStore(STORE).put(list ?? [], key);
        tx.objectStore(STORE).put(tag, tagKey);
      };
      if (same) {
        const stored = tx.objectStore(STORE).get(tagKey);
        stored.onsuccess = () => { if (stored.result !== tag) put(); };
      } else put();
      return { field, list, tag };
    });
    tx.oncomplete = () => {
      for (const { field, list, tag } of now) written.set(field, { list, tag });
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadAutosave(): Promise<Project | null> {
  const db = await openDb();
  const [json, ...lists] = await new Promise<[string | undefined, ...unknown[]]>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const project = tx.objectStore(STORE).get(AUTOSAVE_KEY);
    const large = LARGE.map(({ key }) => tx.objectStore(STORE).get(key));
    tx.oncomplete = () => resolve([project.result as string | undefined, ...large.map((r): unknown => r.result)]);
    tx.onerror = () => reject(tx.error);
  });
  if (!json) return null;
  // They go back in first, so each level's skyId is checked against the skies.
  const data = JSON.parse(json) as SerializedProject;
  LARGE.forEach(({ field }, i) => {
    const list = lists[i];
    if (Array.isArray(list) && list.length) Object.assign(data, { [field]: list });
  });
  return deserializeProject(data);
}

export function downloadText(filename: string, text: string, mime = "application/json"): void {
  const url = URL.createObjectURL(new Blob([text], { type: mime }));
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pickTextFile(accept = ".json,application/json"): Promise<string | null> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.onchange = async () => {
      const file = input.files?.[0];
      resolve(file ? await file.text() : null);
    };
    input.click();
  });
}

export function safeFilename(name: string): string {
  return name.trim().replace(/[^a-z0-9_-]+/gi, "_").replace(/^_+|_+$/g, "") || "dungeon";
}

/** Generic keyed record in the same object store (values may contain Blobs). */
export async function saveRecord(key: string, value: unknown): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadRecord<T>(key: string): Promise<T | undefined> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).get(key);
    req.onsuccess = () => resolve(req.result as T | undefined);
    req.onerror = () => reject(req.error);
  });
}

/** Every record whose key starts with `prefix`. */
export async function loadRecords<T>(prefix: string): Promise<T[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const req = tx.objectStore(STORE).getAll(IDBKeyRange.bound(prefix, `${prefix}\uffff`));
    req.onsuccess = () => resolve(req.result as T[]);
    req.onerror = () => reject(req.error);
  });
}

/** Write and delete several records together: all of it happens, or none. */
export async function changeRecords(puts: Record<string, unknown>, deletes: readonly string[] = []): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    const records = tx.objectStore(STORE);
    for (const [key, value] of Object.entries(puts)) records.put(value, key);
    for (const key of deletes) records.delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error);
  });
}

export function downloadBlob(filename: string, blob: Blob): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function pickFiles(accept: string, multiple = true): Promise<File[]> {
  return new Promise((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = accept;
    input.multiple = multiple;
    input.onchange = () => resolve(Array.from(input.files ?? []));
    input.click();
  });
}
