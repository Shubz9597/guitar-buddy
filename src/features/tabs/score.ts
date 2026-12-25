import { importer, Settings } from "@coderline/alphatab";
import type { Score } from "./engine";

export function parseTab(source: Uint8Array | string): Score {
  if (typeof source !== "string") {
    const score = importer.ScoreLoader.loadScoreFromBytes(source, new Settings());
    // Some files name a part twice, and alphaTab would draw "[Solo] Solo".
    for (const { section } of score.masterBars) if (section && section.marker === section.text) section.marker = "";
    return score;
  }
  const reader = new importer.AlphaTexImporter();
  reader.initFromString(source, new Settings());
  return reader.readScore();
}
