import {
  AlphaTabApi,
  Environment,
  FontFileFormat,
  LayoutMode,
  model,
  NotationElement,
  PlayerMode,
  ScrollMode,
  Settings,
  synth,
  TabRhythmMode,
  WebPlatform,
} from "@coderline/alphatab";
import bravuraUrl from "@coderline/alphatab/font/Bravura.woff2?url";
import soundFontUrl from "@coderline/alphatab/soundfont/sonivox.sf3?url";
import type { TabView } from "./settings";

// alphaTab takes a page opened from disk (Electron) for a classic script and then cannot find its worker.
Object.assign(Environment, { webPlatform: WebPlatform.BrowserModule });

export const PLAYING = synth.PlayerState.Playing;
export type { AlphaTabApi };
export type Score = model.Score;
export type Track = model.Track;

function sheetSettings(scroller: HTMLElement): Settings {
  const css = getComputedStyle(document.documentElement);
  const color = (name: string) => model.Color.fromJson(css.getPropertyValue(name).trim())!;
  const settings = new Settings();
  settings.core.smuflFontSources = new Map([[FontFileFormat.Woff2, new URL(bravuraUrl, document.baseURI).href]]);
  settings.core.enableLazyLoading = false;
  settings.display.layoutMode = LayoutMode.Page;
  settings.display.scale = 1.1;
  settings.display.padding = [20, 8, 8, 40];
  settings.notation.rhythmMode = TabRhythmMode.ShowWithBars;
  // The page shows these itself.
  for (const element of [
    NotationElement.ScoreTitle,
    NotationElement.ScoreSubTitle,
    NotationElement.ScoreArtist,
    NotationElement.ScoreAlbum,
    NotationElement.ScoreWords,
    NotationElement.ScoreMusic,
    NotationElement.ScoreWordsAndMusic,
    NotationElement.ScoreCopyright,
    NotationElement.TrackNames,
    NotationElement.GuitarTuning,
  ])
    settings.notation.elements.set(element, false);
  const { resources } = settings.display;
  resources.mainGlyphColor = color("--text");
  resources.secondaryGlyphColor = color("--text-3");
  resources.scoreInfoColor = color("--text-2");
  resources.staffLineColor = color("--staff");
  resources.barSeparatorColor = color("--staff");
  resources.barNumberColor = color("--accent");
  settings.player.playerMode = PlayerMode.Disabled;
  settings.player.scrollElement = scroller;
  settings.player.scrollMode = ScrollMode.Continuous;
  settings.player.scrollOffsetY = -40;
  return settings;
}

/** Draws a tab into `element`, without playing it. */
export function createSheetApi(element: HTMLElement, scroller: HTMLElement): AlphaTabApi {
  const settings = sheetSettings(scroller);
  settings.display.scale = 0.95;
  return new AlphaTabApi(element, settings);
}

/** Draws a tab into `element` (scrolling inside `scroller`) and plays it with alphaTab's own synth. */
export function createTabApi(element: HTMLElement, scroller: HTMLElement): AlphaTabApi {
  const settings = sheetSettings(scroller);
  settings.player.playerMode = PlayerMode.EnabledSynthesizer;
  settings.player.soundFont = new URL(soundFontUrl, document.baseURI).href;
  return new AlphaTabApi(element, settings);
}

/** Draws one part. The player's choice of view wins over what the file asks for; parts without strings only have notes. */
export function showTrack(api: AlphaTabApi, track: Track, view: TabView) {
  for (const staff of track.staves) {
    const strings = staff.isStringed && !track.isPercussion;
    staff.showTablature = strings;
    staff.showStandardNotation = !strings || view === "both";
  }
  api.renderScore(track.score, [track.index]);
}

export function applySound(
  api: AlphaTabApi,
  track: Track,
  { speed, metronome, countIn, part, band }: { speed: number; metronome: number; countIn: boolean; part: number; band: number },
) {
  api.playbackSpeed = speed;
  api.metronomeVolume = metronome;
  // The count-in stays audible with the metronome off.
  api.countInVolume = countIn ? Math.max(metronome, 0.5) : 0;
  const others = track.score.tracks.filter((other) => other !== track);
  api.changeTrackVolume([track], part);
  if (others.length > 0) api.changeTrackVolume(others, band);
}

export function clearLoop(api: AlphaTabApi) {
  api.playbackRange = null;
  api.clearPlaybackRangeHighlight();
}
