// Reads a text tab, as people write them on tab sites: six lines per row, high string on top.
import type { TabEvent } from "./align";
import { stringName, TUNINGS } from "./tab.ts";

const LINE = /^\s*([A-Ga-g][#b♯♭]?)?\s*([|:].*|-.*)$/;

interface Row {
  body: string;
  offset: number;
}

const asRow = (line: string): Row | null => {
  const match = LINE.exec(line);
  // A line of a tab is mostly dashes; this keeps headings like "E: verse" out.
  if (!match || (match[2].match(/-/g)?.length ?? 0) < 3) return null;
  return { body: match[2], offset: line.length - match[2].length };
};

/** `strings` are the open strings as MIDI notes, lowest first. */
export function parseTextTab(text: string, strings: readonly number[]): TabEvent[] {
  const lines = text.replace(/\t/g, "    ").split(/\r?\n/);
  const count = strings.length;
  const events: TabEvent[] = [];
  let bar = 0;
  for (let i = 0; i + count <= lines.length; ) {
    const block = lines.slice(i, i + count).map(asRow);
    if (!block.every((row) => row !== null)) {
      i += 1;
      continue;
    }
    i += count;
    const columns = new Map<number, TabEvent["notes"]>();
    let width = 0;
    block.forEach((row, index) => {
      const string = count - 1 - index;
      width = Math.max(width, row.offset + row.body.length);
      let before = "";
      for (const token of row.body.matchAll(/\d+|[^\d]/g)) {
        const [value] = token;
        if (value === "(" || value === ")") continue; // 14b(15) reads like 14b15, (12) is a quiet note
        if (/\d/.test(value)) {
          const at = row.offset + token.index;
          if (before === "b") {
            const bent = columns.get(lastOn(columns, string))?.find((note) => note.string === string);
            if (bent) bent.bend = Math.max(0, Math.min(3, Number(value) - bent.fret));
          } else if (before !== "r") {
            const fret = Number(value);
            if (fret <= 30) columns.set(at, [...(columns.get(at) ?? []), { string, fret, bend: 0, midi: strings[string] + fret }]);
          }
          before = "#";
        } else before = value.toLowerCase();
      }
    });
    // Bar lines go through every string.
    const bars: number[] = [];
    for (let column = 0; column < width; column += 1) {
      if (block.every((row) => row.body[column - row.offset] === "|")) bars.push(column);
    }
    const edges = [...new Set([bars[0] ?? block[0].offset, ...bars, width])].filter((edge, k, all) => k === 0 || edge - all[k - 1] > 2);
    if (edges.length < 2) edges.push(width);
    for (const [column, notes] of [...columns].sort((a, b) => a[0] - b[0])) {
      const k = Math.max(0, Math.min(edges.length - 2, edges.findLastIndex((edge) => edge <= column)));
      events.push({ x: bar + k + (column - edges[k]) / (edges[k + 1] - edges[k]), notes });
    }
    bar += edges.length - 1;
  }
  return events;
}

function lastOn(columns: Map<number, TabEvent["notes"]>, string: number): number {
  return Math.max(-1, ...[...columns].filter(([, notes]) => notes.some((note) => note.string === string)).map(([column]) => column));
}

/** The tuning written in front of the rows ("D|---"), or null when it is none we know. */
export function tuningOf(text: string): string | null {
  const names = text
    .split(/\r?\n/)
    .filter((line) => asRow(line))
    .slice(0, 6)
    .map((line) => /^\s*([A-Ga-g][#b♯♭]?)/.exec(line)?.[1] ?? "")
    .map((name) => (name.charAt(0).toUpperCase() + name.slice(1)).replace("#", "♯").replace(/([A-G])[b♭]/, (_, letter: string) => FLATS[letter] ?? letter))
    .reverse();
  return TUNINGS.find((tuning) => tuning.strings.map(stringName).join() === names.join())?.value ?? null;
}

const FLATS: Record<string, string> = { A: "G♯", B: "A♯", D: "C♯", E: "D♯", G: "F♯" };
