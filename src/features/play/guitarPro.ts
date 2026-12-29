// Saves a tab as a Guitar Pro 7/8 file.
import { exporter, model, Settings } from "@coderline/alphatab";
import { parseTab } from "../tabs/score";

const SCORE_ENTRY = new TextEncoder().encode("Content/score.gpif");

/** Guitar Pro 7 and 8 files are zips with this entry; names in a zip are not packed. */
function isGuitarPro7(data: Uint8Array): boolean {
  if (data[0] !== 0x50 || data[1] !== 0x4b) return false;
  for (let i = data.indexOf(SCORE_ENTRY[0]); i >= 0; i = data.indexOf(SCORE_ENTRY[0], i + 1)) {
    if (SCORE_ENTRY.every((byte, k) => data[i + k] === byte)) return true;
  }
  return false;
}

export function toGuitarPro(data: Uint8Array | string): Uint8Array {
  // Nothing beats the original.
  if (typeof data !== "string" && isGuitarPro7(data)) return data;
  const score = parseTab(data);
  // alphaTab 1.9 writes how high a harmonic sounds where Guitar Pro expects the fretted note. It exports a copy of the
  // score, so the notes themselves cannot be prepared; all notes answer with the fretted one until the export is done.
  const sounding = Object.getOwnPropertyDescriptor(model.Note.prototype, "realValue")!;
  Object.defineProperty(model.Note.prototype, "realValue", {
    ...sounding,
    get(this: model.Note) {
      return this.realValueWithoutHarmonic;
    },
  });
  try {
    return new exporter.Gp7Exporter().export(score, new Settings());
  } finally {
    Object.defineProperty(model.Note.prototype, "realValue", sounding);
  }
}

export const guitarProName = (name: string) =>
  `${name.replace(/\.(gp\w?|gpx|musicxml|mxl|xml|capx?)$/i, "").replace(/[\\/:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim() || "Tab"}.gp`;
