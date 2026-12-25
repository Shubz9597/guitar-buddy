// Real tabs the player added to a song. Often copyrighted, so they stay in this app's database on this PC.
import { openTable } from "../../lib/database.ts";
import { align, type Alignment, type Heard } from "./align.ts";
import type { FileBeat, FileTrack } from "./tabFile";
import type { LanePart, Listened } from "./tab";
import type { Beat, Loop } from "./transport";

export interface RealTab {
  /** The song's id. */
  id: string;
  name: string;
  /** True when positions in the tab are seconds (tab files), false for text tabs. */
  timed: boolean;
  tracks: FileTrack[];
  /** The beats of a tab file; text tabs have none. */
  beats?: FileBeat[];
  track: number;
  /** The tab file itself, to draw it. Text tabs have none, nor do tabs added before 2026-12-26. */
  file?: Uint8Array;
  /** Where in the song to look for it; null means anywhere. */
  range: Loop | null;
  /** Seconds the player moved it by hand. */
  shift: number;
  /** Which tab is on screen. */
  show: "real" | "generated";
}

const LONGEST_NOTE = 2;

type TabSource = Pick<RealTab, "tracks" | "timed" | "range">;

/**
 * Where the tab is in the recording, or null when it does not match what was heard. Takes about a second for a long song.
 * The parts of a file share one clock, so the busiest part that matches sets the time for all of them: a part that
 * rarely plays would get lost on its own.
 */
export function lineUp({ tracks, timed, range }: TabSource, listened: readonly Listened[]): Alignment | null {
  const heard: Heard[] = listened
    .flatMap((part) => part.notes)
    .filter(([t]) => !range || (t >= range.start - 1 && t < range.end + 1))
    .map(([t, midi]) => ({ t, midi }));
  for (const { events } of [...tracks].sort((a, b) => b.events.length - a.events.length)) {
    const found = align(events, heard, timed);
    if (found) return found;
  }
  return null;
}

/** The beats of a tab file with song times. */
export const placeBeats = ({ beats = [], shift }: RealTab, { timeAt }: Alignment): Beat[] =>
  beats.map(({ x, first }) => ({ t: timeAt(x) + shift, first })).filter(({ t }) => t >= 0);

/** The chosen part of the tab with song times. */
export function placeRealTab({ tracks, track, shift }: RealTab, { timeAt }: Alignment): LanePart {
  const { events, strings } = tracks[track];
  const times = events.map(({ x }) => Math.max(0, timeAt(x) + shift));
  const notes = events.flatMap((event, i) => {
    const end = Math.min(times[i] + LONGEST_NOTE, times[i + 1] ?? Infinity);
    return event.notes.map(({ string, fret, bend }) => ({ t: times[i], end, string, fret, bend, unsure: false }));
  });
  return { start: Math.max(0, times[0] - 1), end: times[times.length - 1] + LONGEST_NOTE, strings, notes };
}

export const realTabs = openTable<RealTab>("guitar-buddy-song-tabs", "songs");
