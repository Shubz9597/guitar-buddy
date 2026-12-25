// The tab written from the recording (server/play/tab.py): notes in song time,
// so they line up with the song at any speed and in any loop.

import type { Loop } from "./transport";

export interface TabNote {
  /** Song time in seconds. */
  t: number;
  end: number;
  /** 0 is the lowest string. */
  string: number;
  fret: number;
  /** Semitones the note is bent up, 0 for none. */
  bend: number;
  unsure: boolean;
}

export type TabKind = "lead" | "riff";
export type GuitarSide = "both" | "left" | "right";

export interface TabRequest extends Loop {
  kind: TabKind;
  tuning: string;
  channel: GuitarSide;
}

/** Notes with their song times, for one stretch of the song. */
export interface LanePart extends Loop {
  /** MIDI note of every open string, lowest first. */
  strings: readonly number[];
  notes: TabNote[];
}

export interface TabPart extends TabRequest, LanePart {
  /** Everything heard in this part as [time, MIDI note], before it was made playable. Lines up real tabs. */
  heard?: [number, number][];
}

export interface TabJob extends TabRequest {
  status: "queued" | "working" | "failed";
  /** 0..1 */
  progress: number;
  step: string | null;
  error: string | null;
}

export interface SongTab {
  version: number;
  parts: TabPart[];
  job: TabJob | null;
  /** True when this is the copy saved on this PC. */
  offline?: boolean;
}

export const STANDARD = [40, 45, 50, 55, 59, 64];

export const TUNINGS: { value: string; label: string; strings: number[] }[] = [
  { value: "standard", label: "Standard (E A D G B E)", strings: STANDARD },
  { value: "eb-standard", label: "Half step down (E♭)", strings: [39, 44, 49, 54, 58, 63] },
  { value: "drop-d", label: "Drop D (D A D G B E)", strings: [38, 45, 50, 55, 59, 64] },
  { value: "d-standard", label: "Whole step down (D)", strings: [38, 43, 48, 53, 57, 62] },
  { value: "drop-c", label: "Drop C (C G C F A D)", strings: [36, 43, 48, 53, 57, 62] },
  { value: "dadgad", label: "D A D G A D", strings: [38, 45, 50, 55, 57, 62] },
  { value: "open-d", label: "Open D (D A D F♯ A D)", strings: [38, 45, 50, 54, 57, 62] },
];
export const MIN_PART = 2;
export const MAX_PART = 12 * 60;

const NAMES = ["C", "C♯", "D", "D♯", "E", "F", "F♯", "G", "G♯", "A", "A♯", "B"];
const BENDS: Record<number, string> = { 1: "½", 2: "1", 3: "1½" };

export const stringName = (midi: number) => NAMES[((midi % 12) + 12) % 12];
export const bendLabel = (semitones: number) => (semitones > 0 ? `↑${BENDS[semitones] ?? semitones / 2}` : "");

/** A stretch of the song and how far to shift it to get lane time. */
export interface LaneStretch extends Loop {
  shift: number;
}

/**
 * What the lane shows from `from` to `to`, in song time around `position`.
 * Inside a loop the start of the loop follows its end, as you will hear it.
 */
export function laneStretches(position: number, from: number, to: number, loop: Loop | null): LaneStretch[] {
  if (!loop || position < loop.start || position >= loop.end || to <= loop.end) return [{ start: from, end: to, shift: 0 }];
  const length = loop.end - loop.start;
  const stretches: LaneStretch[] = [{ start: from, end: loop.end, shift: 0 }];
  for (let shift = length; loop.start + shift < to; shift += length) {
    stretches.push({ start: loop.start, end: Math.min(loop.end, to - shift), shift });
  }
  return stretches;
}

/** Notes sounding or starting between two song times. */
export function notesBetween(notes: readonly TabNote[], start: number, end: number): TabNote[] {
  return notes.filter((note) => note.t < end && note.end > start);
}
