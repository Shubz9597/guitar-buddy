import { importer, Settings } from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import { EXAMPLE_TEX } from "./example";
import { isGuitar, marksIn, tuningText } from "./marks";
import { clampSpeed, sanitizeTabSettings, songsterrUrl } from "./settings";

const parse = (tex: string) => {
  const reader = new importer.AlphaTexImporter();
  reader.initFromString(tex, new Settings());
  return reader.readScore();
};

describe("tabs", () => {
  it("ships an example that reads as intended", () => {
    const score = parse(EXAMPLE_TEX);
    expect(score.title).toBe("Warm-up in E minor");
    expect(score.masterBars).toHaveLength(8);
    const [guitar, drums] = score.tracks;
    expect([isGuitar(guitar), isGuitar(drums)]).toEqual([true, false]);
    // Every bar of both parts is exactly four beats long.
    for (const track of score.tracks)
      for (const bar of track.staves[0].bars)
        expect(bar.voices[0].beats.reduce((sum, beat) => sum + beat.playbackDuration, 0), `${track.name} bar ${bar.index + 1}`).toBe(3840);
    expect(marksIn(guitar).map((mark) => mark.id)).toEqual(["palm", "bend", "hammer", "slide", "vibrato"]);
    expect(marksIn(drums)).toEqual([]);
    expect(tuningText(guitar)).toBe("E A D G B E");
    expect(tuningText(drums)).toBe("");
  });

  it("shows drop D and a capo", () => {
    const score = parse('\\track "G" \\staff {tabs} \\tuning E4 B3 G3 D3 A2 D2 \\capo 2 . 0.6.1');
    expect(tuningText(score.tracks[0])).toBe("D A D G B E, capo 2");
  });

  it("repairs stored settings", () => {
    expect(sanitizeTabSettings({ metronome: 4, part: "x", tabs: { a: { speed: 9, track: -1 }, b: null } })).toEqual({
      ...sanitizeTabSettings(null),
      metronome: 1,
      tabs: { a: { speed: 1.25, track: null } },
    });
    expect(clampSpeed(0.1)).toBe(0.25);
  });

  it("builds a Songsterr search link", () => {
    expect(songsterrUrl("  Kill the King & more ")).toBe("https://www.songsterr.com/?pattern=Kill%20the%20King%20%26%20more");
  });
});
