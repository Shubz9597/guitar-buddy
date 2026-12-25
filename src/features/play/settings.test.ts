import { describe, expect, it } from "vitest";
import { DEFAULT_SETTINGS, sanitizeSettings } from "./settings.ts";

describe("saved settings", () => {
  it("keeps good values", () => {
    const saved = {
      volume: 0.5,
      guitar: 0.2,
      countIn: "loop",
      metronome: 0.6,
      songs: { "a-1": { rate: 0.7, loop: { start: 3, end: 9 }, beatFactor: 2 } },
    };
    expect(sanitizeSettings(saved)).toEqual(saved);
  });

  it("repairs broken ones", () => {
    expect(sanitizeSettings(null)).toEqual(DEFAULT_SETTINGS);
    expect(
      sanitizeSettings({ volume: 7, guitar: "x", countIn: "?", metronome: -1, songs: { a: { rate: 9, loop: { start: 5, end: 2 }, beatFactor: 3 }, b: 1 } }),
    ).toEqual({
      ...DEFAULT_SETTINGS,
      metronome: 0,
      songs: { a: { rate: 1, loop: null, beatFactor: 1 }, b: { rate: 1, loop: null, beatFactor: 1 } },
    });
  });
});
