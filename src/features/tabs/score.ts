import { importer, Settings } from "@coderline/alphatab";
import type { Score } from "./engine";

/** Extensions alphaTab can read: Guitar Pro 3 to 8, MusicXML and Capella. */
export const TAB_EXTENSIONS = [".gp", ".gp3", ".gp4", ".gp5", ".gpx", ".musicxml", ".mxl", ".xml", ".capx", ".cap"];

export function parseTab(source: Uint8Array | string): Score {
  if (typeof source !== "string") return importer.ScoreLoader.loadScoreFromBytes(source, new Settings());
  const reader = new importer.AlphaTexImporter();
  reader.initFromString(source, new Settings());
  return reader.readScore();
}
