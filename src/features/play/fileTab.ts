// Turns a tab file into the tab of a song, wherever the file comes from.
import type { TabInfo } from "../tabs/store";
import type { RealTab } from "./realTab";
import type { Loop } from "./transport";

/** How much longer than the loop a file may be and still be a tab of just the loop. */
const LOOP_SLACK = 1.25;

/** Throws an Error with a message for the player when the file is no use. */
export async function tabFromFile(name: string, data: Uint8Array, loop: Loop | null): Promise<Omit<RealTab, "id">> {
  const { readTabFile } = await import("./tabFile");
  let read: ReturnType<typeof readTabFile>;
  try {
    read = readTabFile(data);
  } catch {
    throw new Error(`${name} is not a tab this app can read. It opens Guitar Pro, MusicXML and Capella files.`);
  }
  const { title, tracks, beats } = read;
  if (tracks.length === 0) throw new Error(`${name} has no guitar in it.`);
  // Most files hold the whole song, whatever is looped right now.
  const length = Math.max(...tracks.map(({ events }) => events[events.length - 1].x - events[0].x));
  const range = loop && length <= (loop.end - loop.start) * LOOP_SLACK ? loop : null;
  return { name: title || name, timed: true, file: data, tracks, beats, track: 0, range, shift: 0, show: "real" };
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

/** Saved tabs with the ones that look like this song first. */
export function likelyFirst(tabs: readonly TabInfo[], song: { title: string; artist: string }): TabInfo[] {
  const title = plain(song.title);
  const artist = plain(song.artist);
  const score = (tab: TabInfo) => {
    const name = plain(`${tab.title} ${tab.fileName}`);
    return (title && name.includes(title) ? 2 : 0) + (artist && plain(`${tab.artist} ${tab.fileName}`).includes(artist) ? 1 : 0);
  };
  return [...tabs].sort((a, b) => score(b) - score(a));
}
