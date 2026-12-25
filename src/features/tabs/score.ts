import { importer, Settings } from "@coderline/alphatab";
import type { Score } from "./engine";

export function parseTab(source: Uint8Array | string): Score {
  if (typeof source !== "string") return importer.ScoreLoader.loadScoreFromBytes(source, new Settings());
  const reader = new importer.AlphaTexImporter();
  reader.initFromString(source, new Settings());
  return reader.readScore();
}
