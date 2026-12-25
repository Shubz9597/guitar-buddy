// What the Play Along page remembers: a few settings for every song, and the
// speed, loop and beat correction per song.

import type { CountInMode } from "./player";
import { clampRate, type Loop } from "./transport.ts";

export interface SongPractice {
  rate: number;
  loop: Loop | null;
  beatFactor: number;
}

export interface PlaySettings {
  volume: number;
  guitar: number;
  countIn: CountInMode;
  /** Volume of the clicks during the song; 0 is off. */
  metronome: number;
  songs: Record<string, SongPractice>;
}

export const DEFAULT_PRACTICE: SongPractice = { rate: 1, loop: null, beatFactor: 1 };
export const DEFAULT_SETTINGS: PlaySettings = { volume: 0.8, guitar: 0, countIn: "start", metronome: 0, songs: {} };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const isTime = (value: unknown): value is number => typeof value === "number" && Number.isFinite(value) && value >= 0;
const level = (value: unknown, fallback: number) =>
  typeof value === "number" && value >= 0 && value <= 1 ? value : fallback;

function sanitizePractice(value: unknown): SongPractice {
  if (!isObject(value)) return DEFAULT_PRACTICE;
  const { rate, loop, beatFactor } = value;
  return {
    rate: typeof rate === "number" && Number.isFinite(rate) ? clampRate(rate) : 1,
    loop: isObject(loop) && isTime(loop.start) && isTime(loop.end) && loop.end > loop.start ? { start: loop.start, end: loop.end } : null,
    beatFactor: beatFactor === 0.5 || beatFactor === 2 ? beatFactor : 1,
  };
}

export function sanitizeSettings(value: unknown): PlaySettings {
  if (!isObject(value)) return DEFAULT_SETTINGS;
  const { volume, guitar, countIn, metronome, songs } = value;
  return {
    volume: level(volume, DEFAULT_SETTINGS.volume),
    guitar: level(guitar, DEFAULT_SETTINGS.guitar),
    countIn: countIn === "off" || countIn === "loop" ? countIn : "start",
    metronome: level(metronome, DEFAULT_SETTINGS.metronome),
    songs: isObject(songs)
      ? Object.fromEntries(Object.entries(songs).map(([id, practice]) => [id, sanitizePractice(practice)]))
      : {},
  };
}
