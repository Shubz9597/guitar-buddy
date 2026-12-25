import { describe, expect, it } from "vitest";
import {
  beatSpacing,
  clampLoop,
  clampRate,
  clickGrid,
  clicksBetween,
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

describe("metronome", () => {
  const beats = Array.from({ length: 40 }, (_, i) => ({ t: i * 0.5, first: i % 4 === 0 }));
  const times = (list: { t: number }[]) => list.map(({ t }) => Number(t.toFixed(6)));

  it("halves and doubles the beats without losing the 1", () => {
    // A bar of three: counting every other beat starts again on each 1.
    const waltz = Array.from({ length: 6 }, (_, i) => ({ t: i, first: i % 3 === 0 }));
    expect(times(clickGrid(waltz, 0.5))).toEqual([0, 2, 3, 5]);
    expect(clickGrid(waltz, 1)).toEqual(waltz);
    expect(times(clickGrid(waltz.slice(0, 3), 2))).toEqual([0, 0.5, 1, 1.5, 2]);
    expect(clickGrid(beats, 2).filter((beat) => beat.first)).toHaveLength(10);
    expect(times(clickGrid(beatsAt(1, 0, 5).map((t) => ({ t, first: false })), 0.5))).toEqual([0, 2, 4]);
  });

  it("clicks twice as far apart at half speed", () => {
    const segment = { output: 100, input: 1, rate: 0.5, loop: null };
    expect(times(clicksBetween(segment, beats, 100, 103))).toEqual([100, 101, 102]);
    expect(clicksBetween(segment, beats, 101.5, 102.5)).toEqual([{ t: 102, first: true }]);
  });

  it("starts the loop's clicks again on every pass", () => {
    const segment = { output: 10, input: 3, rate: 1, loop: { start: 2, end: 4 } };
    const clicks = clicksBetween(segment, beats, 10, 15);
    expect(times(clicks)).toEqual([10, 10.5, 11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5]);
    expect(times(clicks.filter((click) => click.first))).toEqual([11, 13]);
  });

  it("gives every click once, however the time is cut up", () => {
    for (const loop of [null, { start: 2.2, end: 5.1 }]) {
      const segment = { output: 7, input: 2.5, rate: 0.7, loop };
      const pieces = [];
      for (let i = 0; i < 100; i += 1) pieces.push(...clicksBetween(segment, beats, 7 + i * 0.13, 7 + (i + 1) * 0.13));
      expect(times(pieces)).toEqual(times(clicksBetween(segment, beats, 7, 20)));
      expect(pieces.length).toBeGreaterThan(15);
    }
  });
});
