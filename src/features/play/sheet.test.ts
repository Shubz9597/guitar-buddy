import { describe, expect, it } from "vitest";
import { barAround, boxesFor, cursorAt, indexAt, playingOf, stopsFor, type DrawnBeat } from "./sheet";

// Two bars of two beats on the first row, one on the second; the second bar is played twice.
const bar = (x: number, y: number) => ({ masterBarBounds: { visualBounds: { x, y, w: 100, h: 50 } } });
const drawn: Record<string, DrawnBeat> = {
  a1: { onNotesX: 10, barBounds: bar(0, 0) },
  a2: { onNotesX: 60, barBounds: bar(0, 0) },
  b1: { onNotesX: 110, barBounds: bar(100, 0) },
  b2: { onNotesX: 160, barBounds: bar(100, 0) },
  c1: { onNotesX: 10, barBounds: bar(0, 80) },
};
const played = ["a1", "a2", "b1", "b2", "b1", "b2", "hidden", "c1"].map((beat, i) => ({ t: 5 + i, beat }));
const stops = stopsFor(played, (beat) => drawn[beat] ?? null);

describe("following the song on the sheet", () => {
  it("glides between beats, and to the end of the bar before a repeat or a new row", () => {
    expect(cursorAt(stops, 5.5)).toEqual({ x: 35, y: 0, h: 50 });
    expect(cursorAt(stops, 6.5)).toEqual({ x: 85, y: 0, h: 50 });
    expect(cursorAt(stops, 8.5)).toEqual({ x: 180, y: 0, h: 50 });
    expect(cursorAt(stops, 9)).toEqual({ x: 110, y: 0, h: 50 });
    // The beat that is not drawn is passed over.
    expect(cursorAt(stops, 11)).toEqual({ x: 180, y: 0, h: 50 });
    expect(cursorAt(stops, 12)).toEqual({ x: 10, y: 80, h: 50 });
  });

  it("waits on the first note before the tab starts, and stays on the last", () => {
    expect(cursorAt(stops, 0)).toEqual({ x: 10, y: 0, h: 50 });
    expect(cursorAt(stops, 99)).toEqual({ x: 10, y: 80, h: 50 });
    expect(cursorAt([], 3)).toBeNull();
    expect([0, 5, 5.9, 6, 99].map((time) => indexAt(stops, time))).toEqual([0, 0, 0, 1, 6]);
  });

  it("marks a loop, with a box for each row and repeat", () => {
    expect(boxesFor(stops, { start: 6, end: 7.5 })).toEqual([{ x: 60, y: 0, w: 75, h: 50 }]);
    expect(boxesFor(stops, { start: 8.5, end: 10 })).toEqual([
      { x: 180, y: 0, w: 20, h: 50 },
      { x: 110, y: 0, w: 50, h: 50 },
    ]);
    expect(boxesFor(stops, { start: 10, end: 20 })).toEqual([
      { x: 160, y: 0, w: 40, h: 50 },
      { x: 10, y: 80, w: 90, h: 50 },
    ]);
  });

  it("goes to the nearest playing of a repeated beat", () => {
    expect(playingOf(played, "b1", 6)).toBe(2);
    expect(playingOf(played, "b1", 10)).toBe(4);
    expect(playingOf(played, "zz", 10)).toBe(-1);
  });

  it("finds the bar around a beat, one playing at a time", () => {
    const goesOn = (beat: string, next: string) => beat[0] === next[0] && next > beat;
    expect(barAround(played, 1, goesOn)).toEqual({ from: 0, to: 1 });
    expect(barAround(played, 2, goesOn)).toEqual({ from: 2, to: 3 });
    expect(barAround(played, 5, goesOn)).toEqual({ from: 4, to: 5 });
    expect(barAround(played, 7, goesOn)).toEqual({ from: 7, to: 7 });
  });
});
