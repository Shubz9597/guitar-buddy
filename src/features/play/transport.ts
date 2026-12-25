// Pure timing maths for the song player. "Song time" is seconds in the
// original recording; "clock time" is seconds on the AudioContext clock.

export interface Loop {
  start: number;
  end: number;
}

/** One stretch of playback: at clock time `output` the song is at `input` and moves at `rate`. */
export interface Segment {
  output: number;
  input: number;
  rate: number;
  loop: Loop | null;
}

export const MIN_RATE = 0.5;
export const MAX_RATE = 1;
export const MIN_LOOP = 1;
export const COUNT_IN_CLICKS = 4;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));

export function clampRate(rate: number) {
  // Whole percents, so the slider, the label and the audio agree.
  return Math.round(clamp(rate, MIN_RATE, MAX_RATE) * 100) / 100;
}

/** A loop inside the song that is at least MIN_LOOP long, or null if the song is too short for one. */
export function clampLoop(loop: Loop, duration: number): Loop | null {
  if (!(duration >= MIN_LOOP)) return null;
  const start = clamp(Math.min(loop.start, loop.end), 0, duration - MIN_LOOP);
  const end = clamp(Math.max(loop.start, loop.end), start + MIN_LOOP, duration);
  return { start, end };
}

export function positionAt(segment: Segment, clock: number): number {
  const position = segment.input + Math.max(0, clock - segment.output) * segment.rate;
  const { loop } = segment;
  if (!loop || position < loop.end) return position;
  return loop.start + ((position - loop.start) % (loop.end - loop.start));
}

/** Clock time at which a segment without a repeating loop reaches `position`. */
export function clockAt(segment: Segment, position: number): number {
  return segment.output + (position - segment.input) / segment.rate;
}

/** Where playback starts: inside the loop when there is one, from the top when the song is over. */
export function startPosition(position: number, loop: Loop | null, duration: number): number {
  if (loop) return position >= loop.start && position < loop.end - 0.05 ? position : loop.start;
  return position >= duration - 0.05 ? 0 : Math.max(0, position);
}

/** Beat spacing around a position: the median of the nearest detected beats, else from the tempo. */
export function beatSpacing(beats: readonly number[], position: number, tempo?: number | null): number | null {
  const next = beats.findIndex((beat) => beat >= position);
  const from = clamp((next < 0 ? beats.length : next) - 5, 0, Math.max(0, beats.length - 11));
  const near = beats.slice(from, from + 11);
  const gaps = near.slice(1).map((beat, i) => beat - near[i]).sort((a, b) => a - b);
  const gap = gaps[Math.floor(gaps.length / 2)] ?? (tempo ? 60 / tempo : 0);
  return gap > 0.1 && gap < 4 ? gap : null;
}

/**
 * Count-in clicks before playback from `position`, as clock seconds relative
 * to the moment the music starts (all negative). They run into the song's own
 * beat, so the first beat you hear continues the count. `factor` corrects a
 * detected tempo that is half or double the felt one.
 */
export function countIn(
  position: number,
  rate: number,
  beats: readonly number[],
  tempo: number | null | undefined,
  factor: number,
): number[] {
  const spacing = beatSpacing(beats, position, tempo);
  if (spacing === null) return [];
  const gap = spacing / factor;
  // The first point of the beat grid at or just before the start; music that
  // starts within 40 ms of a beat counts as starting on it.
  const beat = beats.find((b) => b >= position - 0.04) ?? position;
  const first = beat - Math.floor((beat - position + 0.04) / gap) * gap;
  return Array.from({ length: COUNT_IN_CLICKS }, (_, i) => (first - position - (COUNT_IN_CLICKS - i) * gap) / rate);
}

/** A beat of the song; `first` is the "1" of a bar, when the bars are known. */
export interface Beat {
  t: number;
  first: boolean;
}

/** The beats to click on: every other one (0.5), all (1), or also halfway between them (2). */
export function clickGrid(beats: readonly Beat[], factor: number): Beat[] {
  if (factor === 0.5) {
    let count = 0;
    return beats.filter((beat) => {
      if (beat.first) count = 0;
      return count++ % 2 === 0;
    });
  }
  if (factor !== 2) return [...beats];
  return beats.flatMap((beat, i) => (i + 1 < beats.length ? [beat, { t: (beat.t + beats[i + 1].t) / 2, first: false }] : [beat]));
}

/** Metronome clicks that fall between two clock times, as clock times. `grid` is sorted. */
export function clicksBetween(segment: Segment, grid: readonly Beat[], from: number, to: number): Beat[] {
  const { output, input, rate, loop } = segment;
  const clicks: Beat[] = [];
  const add = (start: number, end: number, clock: number) => {
    for (const { t, first } of grid) {
      if (t >= end) break;
      const at = clock + (t - start) / rate;
      if (t >= start && at >= from && at < to) clicks.push({ t: at, first });
    }
  };
  if (!loop) {
    add(input, Infinity, output);
    return clicks;
  }
  add(input, loop.end, output);
  const pass = (loop.end - loop.start) / rate;
  const second = output + (loop.end - input) / rate;
  for (let k = Math.max(0, Math.floor((from - second) / pass)); second + k * pass < to; k += 1) add(loop.start, loop.end, second + k * pass);
  return clicks;
}

/** Loudest sample per time bin, for drawing the waveform. */
export function peaks(channels: readonly Float32Array[], sampleRate: number, binsPerSecond: number): Float32Array {
  const length = channels[0]?.length ?? 0;
  const size = sampleRate / binsPerSecond;
  const out = new Float32Array(Math.ceil(length / size));
  for (const channel of channels) {
    for (let bin = 0; bin < out.length; bin += 1) {
      const end = Math.min(length, Math.floor((bin + 1) * size));
      let peak = out[bin];
      for (let i = Math.floor(bin * size); i < end; i += 1) {
        const value = Math.abs(channel[i]);
        if (value > peak) peak = value;
      }
      out[bin] = peak;
    }
  }
  return out;
}

/** The part of the song on screen: `span` seconds that page along with the playhead. */
export function viewWindow(position: number, duration: number, span: number | null): Loop {
  if (span === null || span >= duration) return { start: 0, end: duration };
  const start = clamp(Math.floor(position / span) * span, 0, duration - span);
  return { start, end: start + span };
}

/** 83.4 -> "1:23", or "1:23.4" with tenths. */
export function formatTime(seconds: number, tenths = false): string {
  const units = tenths ? Math.round(Math.max(0, seconds) * 10) : Math.floor(Math.max(0, seconds)) * 10;
  const minutes = Math.floor(units / 600);
  const rest = units - minutes * 600;
  return `${minutes}:${String(Math.floor(rest / 10)).padStart(2, "0")}${tenths ? `.${rest % 10}` : ""}`;
}
