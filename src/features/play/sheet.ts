// Where the song is on a drawn tab: turns song times into places on the page and back.
import type { Loop } from "./transport";

/** The parts of alphaTab's drawing this needs. */
export interface DrawnBeat {
  onNotesX: number;
  barBounds: { masterBarBounds: { visualBounds: { x: number; y: number; w: number; h: number } } };
}

/** One beat as it is played, at its song time; a repeated bar has its beats several times. */
export interface PlayedBeat<B> {
  t: number;
  beat: B;
}

/** The cursor's place when a beat starts, and the end of its bar. */
export interface Stop {
  t: number;
  x: number;
  y: number;
  h: number;
  right: number;
}

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function stopsFor<B>(played: readonly PlayedBeat<B>[], find: (beat: B) => DrawnBeat | null): Stop[] {
  return played.flatMap(({ t, beat }) => {
    const drawn = find(beat);
    if (!drawn) return [];
    const { x, y, w, h } = drawn.barBounds.masterBarBounds.visualBounds;
    return [{ t, x: drawn.onNotesX, y, h, right: x + w }];
  });
}

/** Index of the last item that has started at `time`; 0 before the first. */
export function indexAt(items: readonly { t: number }[], time: number): number {
  let low = 0;
  let high = items.length - 1;
  while (low < high) {
    const middle = (low + high + 1) >> 1;
    if (items[middle].t <= time) low = middle;
    else high = middle - 1;
  }
  return low;
}

const goesOn = (stop: Stop, next: Stop | undefined) => next !== undefined && next.y === stop.y && next.x > stop.x;

/** The cursor glides from beat to beat, and to the end of the bar before a new row or a repeat. */
export function cursorAt(stops: readonly Stop[], time: number): { x: number; y: number; h: number } | null {
  if (stops.length === 0) return null;
  const i = indexAt(stops, time);
  const stop = stops[i];
  const next = stops[i + 1];
  const end = goesOn(stop, next) ? next.x : stop.right;
  const share = next && next.t > stop.t ? Math.min(1, Math.max(0, (time - stop.t) / (next.t - stop.t))) : 0;
  return { x: stop.x + (end - stop.x) * share, y: stop.y, h: stop.h };
}

/** The boxes that cover a stretch of the song, one for each row or repeat it runs over. */
export function boxesFor(stops: readonly Stop[], { start, end }: Loop): Box[] {
  const boxes: Box[] = [];
  let open = false;
  stops.forEach((stop, i) => {
    const next = stops[i + 1];
    if (stop.t >= end || (next?.t ?? Infinity) <= start) return;
    const from = stop.t >= start ? stop.x : cursorAt(stops, start)!.x;
    const to = next && next.t > end ? cursorAt(stops, end)!.x : goesOn(stop, next) ? next.x : stop.right;
    if (open) boxes[boxes.length - 1].w = to - boxes[boxes.length - 1].x;
    else boxes.push({ x: from, y: stop.y, w: to - from, h: stop.h });
    open = goesOn(stop, next);
  });
  return boxes;
}

/** First and last beat of the bar around beat `i`; `goesOn` says whether two beats in a row are in the same playing of a bar. */
export function barAround<B>(played: readonly PlayedBeat<B>[], i: number, goesOn: (beat: B, next: B) => boolean): { from: number; to: number } {
  let from = i;
  let to = i;
  while (from > 0 && goesOn(played[from - 1].beat, played[from].beat)) from -= 1;
  while (to < played.length - 1 && goesOn(played[to].beat, played[to + 1].beat)) to += 1;
  return { from, to };
}

/** Which playing of a beat was meant: the one nearest to where the song is now. */
export function playingOf<B>(played: readonly PlayedBeat<B>[], beat: B, now: number): number {
  let best = -1;
  played.forEach((item, i) => {
    if (item.beat === beat && (best < 0 || Math.abs(item.t - now) < Math.abs(played[best].t - now))) best = i;
  });
  return best;
}
