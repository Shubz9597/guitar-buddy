// Tab files the player opened, kept in this app's own database (IndexedDB) on this PC.
// They are often copyrighted, so they never leave the PC.

import { openTable } from "../../lib/database";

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

const table = openTable<SavedTab>("guitar-buddy-tabs", "tabs");

export async function listTabs(): Promise<TabInfo[]> {
  const tabs = await table.all();
  return tabs
    .map(({ id, fileName, title, artist, added }) => ({ id, fileName, title, artist, added }))
    .sort((a, b) => a.title.localeCompare(b.title));
}

export const loadTab = table.get;
export const saveTab = table.put;
export const deleteTab = table.remove;

/** The same file always gets the same id, so opening it twice does not list it twice. */
export async function tabId(data: BufferSource): Promise<string> {
  const hash = new Uint8Array(await crypto.subtle.digest("SHA-256", data));
  return Array.from(hash.slice(0, 8), (byte) => byte.toString(16).padStart(2, "0")).join("");
}
