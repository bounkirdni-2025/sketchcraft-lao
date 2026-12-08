// Autosave (#521). In the browser (/try) the model lives only in the tab, so a reload or a closed tab lost it: every
// few minutes, when the model changed, a copy goes to the browser's own storage (IndexedDB), and the next visit offers
// it back. On the desktop the model is already kept as you work (and backed up every five minutes), but your own file
// changes only when you save: autosave saves it for you every few minutes, when it has a name.

export const AUTOSAVE_MINUTES = [0, 1, 2, 5, 10, 15, 30] as const;
const KEY = "sketchcraft.autosaveMinutes";

/** minutes between autosaves; 0 is off. The browser saves every 2 by default (nothing else keeps the model there). */
export function loadAutosaveMinutes(inBrowser: boolean): number {
  try {
    const v = Number(localStorage.getItem(KEY));
    if (localStorage.getItem(KEY) != null && (AUTOSAVE_MINUTES as readonly number[]).includes(v)) return v;
  } catch {}
  return inBrowser ? 2 : 0;
}

export function saveAutosaveMinutes(m: number) {
  try {
    localStorage.setItem(KEY, String(m));
  } catch {}
}

/** what the browser keeps: the model's text, when, and a word for it */
export interface BrowserCopy {
  text: string;
  at: number;
}

const DB = "sketchcraft";
const STORE = "autosave";
const LAST = "last";

function db(): Promise<IDBDatabase | null> {
  return new Promise((ok) => {
    try {
      const r = indexedDB.open(DB, 1);
      r.onupgradeneeded = () => r.result.createObjectStore(STORE);
      r.onsuccess = () => ok(r.result);
      r.onerror = () => ok(null);
    } catch {
      ok(null);
    }
  });
}

async function tx<T>(mode: IDBTransactionMode, f: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | null> {
  const d = await db();
  if (!d) return null;
  return new Promise((ok) => {
    try {
      const r = f(d.transaction(STORE, mode).objectStore(STORE));
      r.onsuccess = () => ok(r.result ?? null);
      r.onerror = () => ok(null);
    } catch {
      ok(null);
    }
  });
}

export const readBrowserCopy = () => tx<BrowserCopy | undefined>("readonly", (s) => s.get(LAST)).then((v) => (v && typeof v.text === "string" ? v : null));
export const writeBrowserCopy = (text: string, at = Date.now()) => tx("readwrite", (s) => s.put({ text, at } satisfies BrowserCopy, LAST));
export const forgetBrowserCopy = () => tx("readwrite", (s) => s.delete(LAST));

/** a copy worth offering back: a real model (an empty one is a few hundred bytes with no faces or edges) */
export function worthKeeping(faces: number, edges: number): boolean {
  return faces + edges > 0;
}
