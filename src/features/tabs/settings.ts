export type TabView = "tab" | "both";

export interface TabPractice {
  speed: number;
  /** Track index, or null for the first guitar. */
  track: number | null;
}

export interface TabSettings {
  /** Volumes 0..1; a metronome of 0 is off. */
  metronome: number;
  part: number;
  band: number;
  countIn: boolean;
  view: TabView;
  tabs: Record<string, TabPractice>;
}

export const MIN_SPEED = 0.25;
export const MAX_SPEED = 1.25;
export const DEFAULT_TAB_PRACTICE: TabPractice = { speed: 1, track: null };
export const DEFAULT_TAB_SETTINGS: TabSettings = { metronome: 0.7, part: 1, band: 0.8, countIn: true, view: "tab", tabs: {} };

export const clampSpeed = (speed: number) => Math.min(MAX_SPEED, Math.max(MIN_SPEED, Math.round(speed * 100) / 100));

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null;
const level = (value: unknown, fallback: number) => (typeof value === "number" && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback);

export function sanitizeTabSettings(value: unknown): TabSettings {
  if (!isRecord(value)) return DEFAULT_TAB_SETTINGS;
  const tabs: TabSettings["tabs"] = {};
  for (const [id, entry] of Object.entries(isRecord(value.tabs) ? value.tabs : {})) {
    if (!isRecord(entry)) continue;
    tabs[id] = {
      speed: typeof entry.speed === "number" && Number.isFinite(entry.speed) ? clampSpeed(entry.speed) : 1,
      track: Number.isInteger(entry.track) && (entry.track as number) >= 0 ? (entry.track as number) : null,
    };
  }
  return {
    metronome: level(value.metronome, DEFAULT_TAB_SETTINGS.metronome),
    part: level(value.part, DEFAULT_TAB_SETTINGS.part),
    band: level(value.band, DEFAULT_TAB_SETTINGS.band),
    countIn: typeof value.countIn === "boolean" ? value.countIn : DEFAULT_TAB_SETTINGS.countIn,
    view: value.view === "both" ? "both" : "tab",
    tabs,
  };
}

/** Songsterr has no way for other apps to read its tabs, so the app only opens its search page. */
export const songsterrUrl = (query: string) => `https://www.songsterr.com/?pattern=${encodeURIComponent(query.trim())}`;
