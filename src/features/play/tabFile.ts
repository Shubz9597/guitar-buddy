import { midi, Settings, type model } from "@coderline/alphatab";
import { isGuitar, marksIn } from "../tabs/marks";
import { parseTab } from "../tabs/score";
import type { TabEvent } from "./align";

export interface FileTrack {
  name: string;
  /** Its place among all parts of the file, and ids of the playing signs it uses (tabs/marks.ts). Text tabs have neither. */
  index?: number;
  signs?: string[];
  strings: number[];
  events: TabEvent[];
}

const TICKS_PER_BEAT = 960;

/** A beat in the file: its place in seconds, and whether it is the "1" of a bar. */
export interface FileBeat {
  x: number;
  first: boolean;
}

/** Ticks between two beats as players count them: 6/8 and 12/8 go in groups of three. */
const beatTicks = (count: number, unit: number) => ((TICKS_PER_BEAT * 4) / unit) * (unit >= 8 && count > 3 && count % 3 === 0 ? 3 : 1);

/** The bars in the order they are played, and the seconds from the start at any tick. */
function playingOrder(score: model.Score) {
  const generator = new midi.MidiFileGenerator(score, new Settings(), new midi.AlphaSynthMidiFileHandler(new midi.MidiFile()));
  generator.generate();
  const bars = generator.tickLookup.masterBars;
  const tempos = bars.flatMap((bar) => bar.tempoChanges);
  let tick = 0;
  let seconds = 0;
  let tempo = tempos[0]?.tempo ?? 120;
  const marks = tempos.map((change) => {
    seconds += ((change.tick - tick) / TICKS_PER_BEAT) * (60 / tempo);
    ({ tick, tempo } = change);
    return { tick, seconds, tempo };
  });
  const secondsAt = (at: number) => {
    const mark = marks.findLast((m) => m.tick <= at) ?? { tick: 0, seconds: 0, tempo };
    return mark.seconds + ((at - mark.tick) / TICKS_PER_BEAT) * (60 / mark.tempo);
  };
  return { bars, secondsAt };
}

/** Every beat of one part in playing order, `x` seconds from the start. */
export function playedBeats(score: model.Score, track: number): { x: number; beat: model.Beat }[] {
  const { bars, secondsAt } = playingOrder(score);
  const staff = score.tracks[track].staves[0];
  return bars
    .flatMap((bar) =>
      staff.bars[bar.masterBar.index].voices.flatMap((voice) =>
        voice.isEmpty ? [] : voice.beats.map((beat) => ({ x: secondsAt(bar.start + beat.playbackStart), beat })),
      ),
    )
    .sort((a, b) => a.x - b.x);
}

/** The guitar parts and beats of a Guitar Pro (or MusicXML, Capella) file, with repeats written out and times in seconds. */
export function readTabFile(data: Uint8Array | string): { title: string; tracks: FileTrack[]; beats: FileBeat[] } {
  const score = parseTab(data);
  const { bars, secondsAt } = playingOrder(score);

  const beats = bars.flatMap(({ start, end, masterBar }) => {
    const step = beatTicks(masterBar.timeSignatureNumerator, masterBar.timeSignatureDenominator);
    return Array.from({ length: Math.ceil((end - start) / step) }, (_, i) => ({ x: secondsAt(start + i * step), first: i === 0 }));
  });

  const tracks = score.tracks.flatMap((track) => {
    const staff = track.staves.find((s) => s.isStringed);
    if (!staff || !isGuitar(track)) return [];
    const events = new Map<number, TabEvent["notes"]>();
    for (const bar of bars) {
      for (const voice of staff.bars[bar.masterBar.index]?.voices ?? []) {
        for (const beat of voice.beats) {
          for (const note of beat.notes) {
            if (note.isTieDestination || note.isDead || !note.isStringed) continue;
            const at = bar.start + beat.playbackStart;
            const bend = note.hasBend ? Math.round((note.maxBendPoint?.value ?? 0) / 2) : 0;
            const notes = events.get(at) ?? [];
            notes.push({ string: note.string - 1, fret: note.fret, bend, midi: note.realValue });
            events.set(at, notes);
          }
        }
      }
    }
    return [
      {
        name: track.name.trim() || `Guitar ${track.index + 1}`,
        index: track.index,
        signs: marksIn(track).map((mark) => mark.id),
        strings: [...staff.tuning].reverse().map((open) => open + staff.capo),
        events: [...events].sort((a, b) => a[0] - b[0]).map(([at, notes]) => ({ x: secondsAt(at), notes })),
      },
    ];
  });
  return { title: score.title.trim(), tracks: tracks.filter((track) => track.events.length > 0), beats };
}
