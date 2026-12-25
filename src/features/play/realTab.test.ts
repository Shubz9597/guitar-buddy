import { describe, expect, it } from "vitest";
import { align, type Alignment, type Heard, type TabEvent } from "./align";
import { lineUp, placeBeats, placeRealTab, type RealTab } from "./realTab";
import { STANDARD } from "./tab";
import { parseTab } from "../tabs/score";
import { playedBeats, readTabFile } from "./tabFile";
import { parseTextTab, tuningOf } from "./textTab";

const TEXT = `Solo (E: not a row)
  B| nothing here
e|-----------------|-----------------|
B|--8--------------|-----------------|
G|--9---7b9r7--5h7-|-----------------|
D|-----------------|--(7)---x--7/9---|
A|-----------------|-----------------|
E|-----------------|-3---------------|
`;

describe("text tabs", () => {
  it("reads notes in playing order, with bends and chords", () => {
    const events = parseTextTab(TEXT, STANDARD);
    expect(events.map(({ notes }) => notes.map((n) => `${n.string}:${n.fret}${n.bend ? `b${n.bend}` : ""}`).join("+"))).toEqual([
      "4:8+3:9", "3:7b2", "3:5", "3:7", "0:3", "2:7", "2:7", "2:9",
    ]);
    expect(events[0].notes.map((n) => n.midi)).toEqual([67, 64]);
    const xs = events.map((event) => event.x);
    expect(xs).toEqual([...xs].sort((a, b) => a - b));
    expect(Math.floor(xs[3])).toBe(0);
    expect(Math.floor(xs[4])).toBe(1);
  });

  it("finds nothing in ordinary text", () => {
    expect(parseTextTab("Tuning: E A D G B E\n\nVerse - play it slow - twice\n", STANDARD)).toEqual([]);
  });

  it("recognises the tuning in front of the rows", () => {
    const rows = (names: string) => names.split(" ").reverse().map((name) => `${name}|--------|`).join("\n");
    expect(tuningOf(rows("E A D G B e"))).toBe("standard");
    expect(tuningOf(rows("D A D G B e"))).toBe("drop-d");
    expect(tuningOf(rows("Eb Ab Db Gb Bb eb"))).toBe("eb-standard");
    expect(tuningOf(rows("C C C C C C"))).toBeNull();
    expect(tuningOf("hello")).toBeNull();
  });
});

describe("tab files", () => {
  it("writes out repeats, follows tempo changes and skips held notes", () => {
    const { tracks } = readTabFile(`\\title "T" . \\track "Lead" \\staff {tabs} \\tuning e4 b3 g3 d3 a2 e2
      \\tempo 120 \\ro \\rc 2 3.6.4 5.6.4 (3.5 5.4).2 | \\tempo 60 0.6.2 -.6.2`);
    expect(tracks.map((track) => [track.name, track.strings])).toEqual([["Lead", STANDARD]]);
    const { events } = tracks[0];
    expect(events.map((event) => Number(event.x.toFixed(3)))).toEqual([0, 0.5, 1, 2, 2.5, 3, 4]);
    expect(events[0].notes).toEqual([{ string: 0, fret: 3, bend: 0, midi: 43 }]);
    expect(events[2].notes.map((n) => n.midi).sort()).toEqual([48, 55]);
  });

  it("gives every beat in playing order, at the same times as the notes", () => {
    const tex = `\\title "T" . \\track "Drums" \\instrument percussion \\articulation defaults KickHit.1 | KickHit.1
      \\track "Lead" \\staff {tabs} \\tuning e4 b3 g3 d3 a2 e2 \\tempo 120 \\ro \\rc 2 3.6{pm}.2 5.6.2 | \\tempo 60 0.6.2 r.2`;
    const [lead] = readTabFile(tex).tracks;
    expect([lead.index, lead.signs]).toEqual([1, ["palm"]]);
    const beats = playedBeats(parseTab(tex), lead.index!);
    expect(beats.map(({ x, beat }) => [x, beat.notes[0]?.fret ?? "rest"])).toEqual([[0, 3], [1, 5], [2, 3], [3, 5], [4, 0], [6, "rest"]]);
    expect(beats.filter(({ beat }) => !beat.isRest).map(({ x }) => x)).toEqual(lead.events.map((event) => event.x));
    expect(beats[0].beat).toBe(beats[2].beat);
  });

  it("knows its beats and the 1 of each bar", () => {
    const beatsOf = (bars: string) =>
      readTabFile(`\\title "T" . \\track "Lead" \\staff {tabs} \\tuning e4 b3 g3 d3 a2 e2\n${bars}`).beats.map(({ x, first }) => (first ? "1@" : "") + Number(x.toFixed(3)));
    expect(beatsOf("\\tempo 120 \\ro \\rc 2 3.6.1 | \\tempo 60 0.6.1")).toEqual(["1@0", "0.5", "1", "1.5", "1@2", "2.5", "3", "3.5", "1@4", "5", "6", "7"]);
    // 6/8 is felt in two, 7/8 is counted in eighths.
    expect(beatsOf("\\tempo 120 \\ts 6 8 3.6.4{d} 3.6.4{d} | \\ts 7 8 3.6.2{d} 3.6.8")).toEqual([
      "1@0", "0.75", "1@1.5", "1.75", "2", "2.25", "2.5", "2.75", "3",
    ]);
  });
});

// A made-up tune: no two bars alike, so every note has one right place.
let seed = 7;
const random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
const tune: TabEvent[] = Array.from({ length: 120 }, (_, i) => {
  const fret = Math.floor(random() * 12);
  return { x: i * 0.25 + (i % 3 === 0 ? 0.1 : 0), notes: [{ string: 3, fret, bend: 0, midi: 55 + fret }] };
});
const played = (x: number) => 40 + x * 1.04;
const recording = (damage: number): Heard[] =>
  tune.flatMap(({ x, notes }) => {
    const note = { t: played(x) + (random() - 0.5) * 0.02, midi: notes[0].midi };
    if (random() < damage / 2) return [];
    if (random() < damage / 2) return [{ ...note, midi: note.midi + 5 }];
    return random() < damage ? [note, { t: note.t + 0.12, midi: 50 }] : [note];
  });
const misses = (result: Alignment | null) => tune.map(({ x }) => Math.abs(result!.timeAt(x) - played(x))).sort((a, b) => a - b);
const worst = (result: Alignment | null) => misses(result)[tune.length - 1];

describe("lining up a tab with the recording", () => {
  it("finds every note, with or without rhythm in the tab", () => {
    for (const timed of [true, false]) expect(worst(align(tune, recording(0), timed))).toBeLessThan(0.02);
  });

  it("copes with wrong, missing and extra notes", () => {
    for (const timed of [true, false]) {
      const errors = misses(align(tune, recording(0.4), timed));
      expect(errors[Math.floor(errors.length * 0.9)]).toBeLessThan(0.2);
    }
  });

  it("follows a band that tuned down a half step", () => {
    const lower = recording(0).map((note) => ({ ...note, midi: note.midi - 1 }));
    expect(worst(align(tune, lower, true))).toBeLessThan(0.02);
  });

  it("says so when the tab is for something else", () => {
    const other = recording(0).map((note) => ({ ...note, midi: 55 + Math.floor(random() * 12) }));
    expect(align(tune, other, true)).toBeNull();
    expect(align(tune, [], true)).toBeNull();
  });

  it("places a part that rarely plays by the others in its file", () => {
    const heard = recording(0.2).map(({ t, midi }): [number, number] => [t, midi]);
    // Two notes that turn up all over the song.
    const rare = [0, 117].map((i) => ({ ...tune[i], x: tune[i].x + 0.05 }));
    const tab: RealTab = {
      id: "s", name: "Tune", timed: true, track: 1, range: null, shift: 0, show: "real",
      tracks: [{ name: "Lead", strings: STANDARD, events: tune }, { name: "Extra", strings: STANDARD, events: rare }],
    };
    const lane = placeRealTab(tab, lineUp(tab, [{ start: 0, end: 90, notes: heard }])!);
    lane.notes.forEach((note, i) => expect(Math.abs(note.t - played(rare[i].x))).toBeLessThan(0.1));
  });

  it("gives beats that follow the band without stumbling", () => {
    const heard = recording(0.4).map(({ t, midi }): [number, number] => [t, midi]);
    const tab: RealTab = {
      id: "s", name: "Tune", timed: true, track: 0, range: null, shift: 0.5, show: "real",
      tracks: [{ name: "Lead", strings: STANDARD, events: tune }], beats: Array.from({ length: 60 }, (_, i) => ({ x: i * 0.5, first: i % 4 === 0 })),
    };
    const placed = placeBeats(tab, lineUp(tab, [{ start: 0, end: 90, notes: heard }])!);
    expect(placed.map((beat) => beat.first)).toEqual(tab.beats!.map((beat) => beat.first));
    const off = placed.map(({ t }, i) => Math.abs(t - 0.5 - played(i * 0.5))).sort((a, b) => a - b);
    expect(off[Math.floor(off.length * 0.9)]).toBeLessThan(0.03);
    const gaps = placed.slice(1).map(({ t }, i) => Math.abs(t - placed[i].t - 0.52)).sort((a, b) => a - b);
    expect(gaps[Math.floor(gaps.length * 0.9)]).toBeLessThan(0.02);
  });

  it("puts the notes on the lane, moved as the player asked", () => {
    const heard = recording(0).map(({ t, midi }): [number, number] => [t, midi]);
    const listened = [{ start: 0, end: 90, notes: heard }];
    const tab: RealTab = {
      id: "s", name: "Tune", timed: true, tracks: [{ name: "Lead", strings: STANDARD, events: tune }], track: 0, range: null, shift: 0.5, show: "real",
    };
    const lane = placeRealTab(tab, lineUp(tab, listened)!);
    expect(lane.notes).toHaveLength(tune.length);
    expect(lane.notes[0].t).toBeCloseTo(played(tune[0].x) + 0.5, 1);
    expect(lane.notes[0].end).toBeCloseTo(lane.notes[1].t, 5);
    expect(lineUp(tab, [])).toBeNull();
    expect(lineUp({ ...tab, range: { start: 60, end: 65 } }, listened)).toBeNull();
  });
});
