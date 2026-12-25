import type { Project } from "./types";
import { deserializeProject, projectToJson, type SerializedProject } from "./serialize";
import type { SkyDef } from "./sky";

const DB_NAME = "Roguelike-dc-edit";
const DB_VERSION = 1;
const STORE = "projects";
const AUTOSAVE_KEY = "autosave";
/** The skies' images are large and rarely change, so they stay out of the autosave JSON, which is rewritten after every edit. */
const AUTOSAVE_SKIES_KEY = "autosaveSkies";
/** Which write the stored skies came from. Another tab of the editor writes the same records, with its own project's skies. */
const AUTOSAVE_SKIES_TAG_KEY = "autosaveSkiesTag";
/** The skies this tab wrote last (null = none yet), compared by reference: see Project.skies. */
let savedSkies: { skies: SkyDef[] | undefined; tag: string } | null = null;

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
  const { skies, ...rest } = project;
  const json = projectToJson(rest);
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE, "readwrite");
    tx.objectStore(STORE).put(json, AUTOSAVE_KEY);
    const same = savedSkies?.skies === skies ? savedSkies : null;
    const tag = same?.tag ?? `${Date.now()}-${Math.random()}`;
    const putSkies = () => {
      tx.objectStore(STORE).put(skies ?? [], AUTOSAVE_SKIES_KEY);
      tx.objectStore(STORE).put(tag, AUTOSAVE_SKIES_TAG_KEY);
    };
    if (same) {
      const stored = tx.objectStore(STORE).get(AUTOSAVE_SKIES_TAG_KEY);
      stored.onsuccess = () => { if (stored.result !== tag) putSkies(); };
    } else putSkies();
    tx.oncomplete = () => {
      savedSkies = { skies, tag };
      resolve();
    };
    tx.onerror = () => reject(tx.error);
  });
}

export async function loadAutosave(): Promise<Project | null> {
  const db = await openDb();
  const [json, skies] = await new Promise<[string | undefined, unknown]>((resolve, reject) => {
    const tx = db.transaction(STORE, "readonly");
    const project = tx.objectStore(STORE).get(AUTOSAVE_KEY);
    const images = tx.objectStore(STORE).get(AUTOSAVE_SKIES_KEY);
    tx.oncomplete = () => resolve([project.result as string | undefined, images.result]);
    tx.onerror = () => reject(tx.error);
  });
  if (!json) return null;
  // The skies go back in first, so each level's skyId is checked against them.
  const data = JSON.parse(json) as SerializedProject;
  return deserializeProject(Array.isArray(skies) && skies.length ? { ...data, skies: skies as SkyDef[] } : data);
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
