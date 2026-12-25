// Real tabs the player added to a song. Often copyrighted, so they stay in this app's database on this PC.
import { openTable } from "../../lib/database.ts";
import { align, type Heard } from "./align.ts";
import type { FileTrack } from "./tabFile";
import type { LanePart, TabPart } from "./tab";
import type { Loop } from "./transport";

export interface RealTab {
  /** The song's id. */
  id: string;
  name: string;
  /** True when positions in the tab are seconds (tab files), false for text tabs. */
  timed: boolean;
  tracks: FileTrack[];
  track: number;
  /** Where in the song to look for it; null means anywhere. */
  range: Loop | null;
  /** Seconds the player moved it by hand. */
  shift: number;
  /** Which tab is on screen. */
  show: "real" | "generated";
}

const LONGEST_NOTE = 2;

/** The tab with song times, "no-notes" while the server has not listened to that part, "no-fit" when it does not match. */
export function placeRealTab(tab: RealTab, parts: readonly TabPart[]): LanePart | "no-notes" | "no-fit" {
  const { events, strings } = tab.tracks[tab.track];
  const heard: Heard[] = parts
    .flatMap((part) => part.heard ?? [])
    .filter(([t]) => !tab.range || (t >= tab.range.start - 1 && t < tab.range.end + 1))
    .map(([t, midi]) => ({ t, midi }));
  if (heard.length === 0) return "no-notes";
  const found = align(events, heard, tab.timed);
  if (!found) return "no-fit";
  const times = found.times.map((time) => Math.max(0, time + tab.shift));
  const notes = events.flatMap((event, i) => {
    const end = Math.min(times[i] + LONGEST_NOTE, times[i + 1] ?? Infinity);
    return event.notes.map(({ string, fret, bend }) => ({ t: times[i], end, string, fret, bend, unsure: false }));
  });
  return { start: Math.max(0, times[0] - 1), end: times[times.length - 1] + LONGEST_NOTE, strings, notes };
}

export const realTabs = openTable<RealTab>("guitar-buddy-song-tabs", "songs");
