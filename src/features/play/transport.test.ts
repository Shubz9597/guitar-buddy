import { describe, expect, it } from "vitest";
import {
  beatSpacing,
  clampLoop,
  clampRate,
  clockAt,
  countIn,
  formatTime,
  peaks,
  positionAt,
  startPosition,
  viewWindow,
} from "./transport.ts";

const beatsAt = (gap: number, from = 0, count = 100) => Array.from({ length: count }, (_, i) => from + i * gap);

describe("position", () => {
  it("moves at the playback speed and waits for the start", () => {
    const segment = { output: 10, input: 30, rate: 0.5, loop: null };
    expect(positionAt(segment, 9)).toBe(30);
    expect(positionAt(segment, 14)).toBe(32);
    expect(clockAt(segment, 32)).toBe(14);
  });

  it("wraps around a loop, any number of times", () => {
    const segment = { output: 0, input: 12, rate: 1, loop: { start: 10, end: 14 } };
    expect(positionAt(segment, 1.5)).toBeCloseTo(13.5);
    expect(positionAt(segment, 2)).toBeCloseTo(10);
    expect(positionAt(segment, 11)).toBeCloseTo(11);
  });

  it("starts inside the loop, or from the top after the end", () => {
    const loop = { start: 10, end: 14 };
    expect(startPosition(5, loop, 100)).toBe(10);
    expect(startPosition(12, loop, 100)).toBe(12);
    expect(startPosition(14, loop, 100)).toBe(10);
    expect(startPosition(100, null, 100)).toBe(0);
    expect(startPosition(42, null, 100)).toBe(42);
  });
});

describe("limits", () => {
  it("keeps loops ordered, inside the song and long enough", () => {
    expect(clampLoop({ start: 8, end: 3 }, 100)).toEqual({ start: 3, end: 8 });
    expect(clampLoop({ start: 99.8, end: 120 }, 100)).toEqual({ start: 99, end: 100 });
    expect(clampLoop({ start: 5, end: 5.1 }, 100)).toEqual({ start: 5, end: 6 });
    expect(clampLoop({ start: 0, end: 1 }, 0.5)).toBeNull();
  });

  it("keeps the speed between 50 and 100 % in whole percents", () => {
    expect([clampRate(0.2), clampRate(0.734), clampRate(3)]).toEqual([0.5, 0.73, 1]);
  });
});

describe("count-in", () => {
  it("runs into the beat the music starts on", () => {
    const clicks = countIn(10, 1, beatsAt(0.5), 120, 1);
    [-2, -1.5, -1, -0.5].forEach((t, i) => expect(clicks[i]).toBeCloseTo(t));
  });

  it("slows down with the song", () => {
    const clicks = countIn(10, 0.5, beatsAt(0.5), 120, 1);
    [-4, -3, -2, -1].forEach((t, i) => expect(clicks[i]).toBeCloseTo(t));
  });

  it("stays on the song's beat when the start is between beats", () => {
    // Beats at 10.0 and 10.5, starting at 10.2: the grid point before the music is 10.0.
    const clicks = countIn(10.2, 1, beatsAt(0.5), 120, 1);
    [-1.7, -1.2, -0.7, -0.2].forEach((t, i) => expect(clicks[i]).toBeCloseTo(t));
  });

  it("can count at half or double the detected tempo", () => {
    expect(countIn(10, 1, beatsAt(0.5), 120, 0.5)[0]).toBeCloseTo(-4);
    expect(countIn(10, 1, beatsAt(0.5), 120, 2)[0]).toBeCloseTo(-1);
  });

  it("always comes before the music", () => {
    for (let start = 0; start < 5; start += 0.07) {
      for (const factor of [0.5, 1, 2]) {
        const clicks = countIn(start, 0.8, beatsAt(0.47, 0.3), 128, factor);
        expect(clicks).toHaveLength(4);
        expect(Math.max(...clicks)).toBeLessThan(0);
      }
    }
  });

  it("uses the tempo when there are no beats, and gives up without either", () => {
    expect(countIn(3, 1, [], 60, 1)[3]).toBeCloseTo(-1);
    expect(countIn(3, 1, [], null, 1)).toEqual([]);
  });

  it("follows the tempo near the position", () => {
    const beats = [...beatsAt(0.5, 0, 40), ...beatsAt(0.4, 20, 40)];
    expect(beatSpacing(beats, 5)).toBeCloseTo(0.5);
    expect(beatSpacing(beats, 30)).toBeCloseTo(0.4);
    expect(beatSpacing(beats, 500)).toBeCloseTo(0.4);
  });
});

describe("display", () => {
  it("finds the loudest sample per bin over all channels", () => {
    const left = Float32Array.from([0, 0.5, 0, 0, 0, 0]);
    const right = Float32Array.from([0, 0, 0.25, -0.75, 0, 0.125]);
    expect([...peaks([left, right], 2, 1)]).toEqual([0.5, 0.75, 0.125]);
  });

  it("pages the view along with the playhead", () => {
    expect(viewWindow(50, 200, null)).toEqual({ start: 0, end: 200 });
    expect(viewWindow(50, 200, 15)).toEqual({ start: 45, end: 60 });
    expect(viewWindow(199, 200, 15)).toEqual({ start: 185, end: 200 });
    expect(viewWindow(5, 10, 15)).toEqual({ start: 0, end: 10 });
  });

  it("formats times", () => {
    expect([formatTime(0), formatTime(83.4), formatTime(59.99)]).toEqual(["0:00", "1:23", "0:59"]);
    expect([formatTime(83.44, true), formatTime(59.97, true)]).toEqual(["1:23.4", "1:00.0"]);
  });
});
