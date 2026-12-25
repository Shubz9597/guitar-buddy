// Tab files the player opened, kept in this app's own database (IndexedDB) on this PC.
// They are often copyrighted, so they never leave the PC.

export interface TabInfo {
  id: string;
  fileName: string;
  title: string;
  artist: string;
  added: number;
}

export interface SavedTab extends TabInfo {
  data: Uint8Array<ArrayBuffer>;
}

const STORE = "tabs";

const settle = <T>(request: IDBRequest<T>) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

async function withStore<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const opening = indexedDB.open("guitar-buddy-tabs", 1);
  opening.onupgradeneeded = () => opening.result.createObjectStore(STORE, { keyPath: "id" });
  const database = await settle(opening);
  try {
    return await settle(action(database.transaction(STORE, mode).objectStore(STORE)));
  } finally {
    database.close();
  }
}

export async function listTabs(): Promise<TabInfo[]> {
  const tabs = await withStore<SavedTab[]>("readonly", (store) => store.getAll());
  return tabs
    .map(({ id, fileName, title, artist, added }) => ({ id, fileName, title, artist, added }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

export const loadTab = (id: string) => withStore<SavedTab | undefined>("readonly", (store) => store.get(id));
export const saveTab = (tab: SavedTab) => withStore("readwrite", (store) => store.put(tab));
export const deleteTab = (id: string) => withStore("readwrite", (store) => store.delete(id));

/** The same file always gets the same id, so opening it twice does not list it twice. */
export async function tabId(data: BufferSource): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(hash.slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
