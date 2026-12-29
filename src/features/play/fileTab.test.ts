import { inflateRawSync } from "node:zlib";
import { exporter, Settings } from "@coderline/alphatab";
import { describe, expect, it } from "vitest";
import { parseTab } from "../tabs/score";
import { likelyFirst, tabFromFile } from "./fileTab";
import { guitarProName, toGuitarPro } from "./guitarPro";
import { readTabFile } from "./tabFile";

const TWO_GUITARS = `\\title "Riff" .
  \\track "Rhythm" \\staff {tabs} \\tuning e4 b3 g3 d3 a2 d2 \\tempo 107 3.6{pm}.8 5.6{h}.8 7.6.8 0.6{x}.8 5.3{b (0 4)}.4 7.3{v}.4 | \\ts 6 8 \\tempo 90 3.6.4{d} 5.6.4{d}
  \\track "Lead" \\staff {tabs} \\tuning e4 b3 g3 d3 a2 d2 2.2{ah 12}.2 12.3{nh}.2 | 5.1{sl}.4{d} 7.1.4{d}`;
const file = new exporter.Gp7Exporter().export(parseTab(TWO_GUITARS), new Settings());
const xml = new TextEncoder().encode(`<?xml version="1.0"?><score-partwise version="3.0"><part-list><score-part id="P1"><part-name>Flute</part-name></score-part></part-list>
  <part id="P1"><measure number="1"><attributes><divisions>1</divisions></attributes><note><pitch><step>C</step><octave>5</octave></pitch><duration>4</duration><type>whole</type></note></measure></part></score-partwise>`);

/** The score inside a Guitar Pro file: walks the list at the end of the zip. */
function scoreXml(zip: Uint8Array): string {
  const data = Buffer.from(zip);
  const end = data.lastIndexOf(Buffer.from([0x50, 0x4b, 5, 6]));
  let entry = data.readUInt32LE(end + 16);
  for (let i = data.readUInt16LE(end + 10); i > 0; i -= 1) {
    const nameLength = data.readUInt16LE(entry + 28);
    if (data.toString("utf8", entry + 46, entry + 46 + nameLength) === "Content/score.gpif") {
      const local = data.readUInt32LE(entry + 42);
      const from = local + 30 + data.readUInt16LE(local + 26) + data.readUInt16LE(local + 28);
      const packed = data.subarray(from, from + data.readUInt32LE(entry + 20));
      return (data.readUInt16LE(entry + 10) === 0 ? packed : inflateRawSync(packed)).toString("utf8");
    }
    entry += 46 + nameLength + data.readUInt16LE(entry + 30) + data.readUInt16LE(entry + 32);
  }
  throw new Error("no score");
}

describe("adding a tab file to a song", () => {
  it("keeps every guitar and the file itself", async () => {
    const tab = await tabFromFile("riff.gp", file, null);
    expect([tab.name, tab.range, tab.file === file]).toEqual(["Riff", null, true]);
    expect(tab.tracks.map(({ name, index }) => [name, index])).toEqual([["Rhythm", 0], ["Lead", 1]]);
  });

  it("only ties it to the loop when it is about as long", async () => {
    // The tab lasts about four seconds.
    expect((await tabFromFile("riff.gp", file, { start: 60, end: 64 })).range).toEqual({ start: 60, end: 64 });
    expect((await tabFromFile("riff.gp", file, { start: 60, end: 61 })).range).toBeNull();
  });

  it("says what is wrong with a file it cannot use", async () => {
    await expect(tabFromFile("song.mp3", new Uint8Array([1, 2, 3, 4]), null)).rejects.toThrow("song.mp3 is not a tab this app can read");
    await expect(tabFromFile("flute.xml", xml, null)).rejects.toThrow("flute.xml has no guitar in it.");
  });

  it("puts the tabs that look like the song first", () => {
    const tab = (id: string, title: string, artist = "") => ({ id, title, artist, fileName: `${id}.gp`, added: 0 });
    const tabs = [tab("a", "Blackbird"), tab("b", "Time", "Pink Floyd"), tab("c", "Comfortably Numb (live)", "Pink Floyd"), tab("comfortably-numb-solo", "Untitled")];
    expect(likelyFirst(tabs, { title: "Comfortably Numb", artist: "Pink Floyd" }).map(({ id }) => id)).toEqual(["c", "comfortably-numb-solo", "b", "a"]);
  });
});

describe("saving as Guitar Pro", () => {
  it("gives a Guitar Pro 7 or 8 file back untouched", () => {
    expect(toGuitarPro(file)).toBe(file);
  });

  it("writes other tabs with every part, sign, tempo and time signature", () => {
    const saved = toGuitarPro(TWO_GUITARS);
    expect(readTabFile(saved)).toEqual(readTabFile(TWO_GUITARS));
    expect(parseTab(saved).masterBars.map((bar) => [bar.timeSignatureNumerator, bar.timeSignatureDenominator])).toEqual([[4, 4], [6, 8]]);
  });

  it("writes the fretted note of a harmonic, not the one that sounds", () => {
    const notes = scoreXml(toGuitarPro(TWO_GUITARS)).match(/<Note\b[\s\S]*?<\/Note>/g)!;
    const harmonic = notes.find((note) => note.includes("<HType>Artificial"))!;
    // Second fret of the B string.
    expect(/name="Midi"><Number>(\d+)/.exec(harmonic)![1]).toBe("61");
    // Everywhere else it still sounds an octave higher.
    expect(parseTab(TWO_GUITARS).tracks[1].staves[0].bars[0].voices[0].beats[0].notes[0].realValue).toBe(73);
  });

  it("makes a file name Windows accepts", () => {
    expect(guitarProName('AC/DC: "T.N.T."')).toBe("AC DC T.N.T..gp");
    expect(guitarProName("riff.gp5")).toBe("riff.gp");
    expect(guitarProName("???")).toBe("Tab.gp");
  });
});
