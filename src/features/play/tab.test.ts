import { describe, expect, it } from "vitest";
import { bendLabel, laneStretches, notesBetween, stringName, unheard, type TabNote } from "./tab";

const note = (t: number, end: number): TabNote => ({ t, end, string: 0, fret: 3, bend: 0, unsure: false });

describe("tab lane", () => {
  it("shows the song straight on without a loop, or outside it", () => {
    const straight = [{ start: 8, end: 15, shift: 0 }];
    expect(laneStretches(10, 8, 15, null)).toEqual(straight);
    expect(laneStretches(10, 8, 15, { start: 20, end: 30 })).toEqual(straight);
    expect(laneStretches(10, 8, 15, { start: 5, end: 30 })).toEqual(straight);
  });

  it("continues with the start of the loop after its end", () => {
    expect(laneStretches(28, 26, 33, { start: 20, end: 30 })).toEqual([
      { start: 26, end: 30, shift: 0 },
      { start: 20, end: 23, shift: 10 },
    ]);
  });

  it("repeats a loop that is shorter than the lane", () => {
    const stretches = laneStretches(20.5, 19, 24.5, { start: 20, end: 22 });
    expect(stretches.map(({ start, shift }) => start + shift)).toEqual([19, 22, 24]);
    expect(stretches[2]).toEqual({ start: 20, end: 20.5, shift: 4 });
  });

  it("finds notes that start or ring in a stretch", () => {
    const notes = [note(1, 2), note(2.5, 5), note(4, 4.5), note(6, 7)];
    expect(notesBetween(notes, 3, 6)).toEqual([notes[1], notes[2]]);
  });

  it("knows which part still has to be listened to", () => {
    const song = { start: 0, end: 1000 };
    expect(unheard([], song)).toEqual({ start: 0, end: 720 });
    expect(unheard([{ start: 0, end: 720 }], song)).toEqual({ start: 720, end: 1000 });
    expect(unheard([{ start: 125, end: 155 }], { start: 0, end: 382 })).toEqual({ start: 0, end: 125 });
    expect(unheard([{ start: 125, end: 155 }, { start: 0, end: 125 }], { start: 0, end: 382 })).toEqual({ start: 155, end: 382 });
    expect(unheard([{ start: 0, end: 381.2 }], { start: 0, end: 382 })).toBeNull();
    expect(unheard([{ start: 100, end: 200 }], { start: 125, end: 155 })).toBeNull();
  });

  it("names strings and bends", () => {
    expect([40, 45, 50, 55, 59, 64].map(stringName).join(" ")).toBe("E A D G B E");
    expect([0, 1, 2, 3].map(bendLabel)).toEqual(["", "↑½", "↑1", "↑1½"]);
  });
});
