// Finds when each note of a real tab is played in the recording, by matching it with the notes the server heard.
// The heard notes are often wrong one by one, but their order and rhythm still pin the tab down.

export interface TabEvent {
  /** Position in the tab: seconds at the tab's own tempo, or just the place in the row in a text tab. */
  x: number;
  notes: { string: number; fret: number; bend: number; midi: number }[];
}

export interface Heard {
  t: number;
  midi: number;
}

export interface Alignment {
  /** Song time of a place in the tab. */
  timeAt: (x: number) => number;
  /** Share of the tab events that were found in the recording. */
  found: number;
}

const TAB_REACH = 5;
const HEARD_REACH = 14;
const SKIP_TAB = 0.25;
const SKIP_HEARD = 0.04;
const RHYTHM = 0.8;
const NEIGHBOURS = 12;
const MAX_STRAY = 0.2;

interface Chord {
  t: number;
  pitches: Set<number>;
}

function chords(heard: readonly Heard[], window = 0.05): Chord[] {
  const out: Chord[] = [];
  for (const { t, midi } of [...heard].sort((a, b) => a.t - b.t)) {
    const last = out[out.length - 1];
    if (last && t - last.t <= window) last.pitches.add(midi);
    else out.push({ t, pitches: new Set([midi]) });
  }
  return out;
}

function likeness(event: TabEvent, chord: Chord, shift: number): number {
  let score = 0;
  for (const note of event.notes) {
    const midi = note.midi + shift;
    if (chord.pitches.has(midi)) score += 1;
    else if (chord.pitches.has(midi + 12) || chord.pitches.has(midi - 12)) score += 0.5;
  }
  return score / event.notes.length;
}

/** Best chain of (tab event, heard chord) pairs, in order. With `timed`, their rhythm has to agree as well. */
function chain(events: readonly TabEvent[], heard: readonly Chord[], timed: boolean, shift: number) {
  const n = events.length;
  const m = heard.length;
  const best = new Float32Array(n * m).fill(-1);
  const from = new Int32Array(n * m).fill(-1);
  let top = -1;
  let topScore = 0;
  for (let i = 0; i < n; i += 1) {
    for (let j = 0; j < m; j += 1) {
      const like = likeness(events[i], heard[j], shift);
      if (like < 0.5) continue;
      let before = 0;
      let link = -1;
      for (let di = 1; di <= TAB_REACH && di <= i; di += 1) {
        const expected = events[i].x - events[i - di].x;
        for (let dj = 1; dj <= HEARD_REACH && dj <= j; dj += 1) {
          const cell = (i - di) * m + j - dj;
          if (best[cell] < 0) continue;
          let score = best[cell] - SKIP_TAB * (di - 1) - SKIP_HEARD * (dj - 1);
          if (timed) {
            const gap = heard[j].t - heard[j - dj].t;
            score -= RHYTHM * Math.min(2, Math.abs(gap - expected) / (0.08 + 0.35 * expected));
          }
          if (score > before) {
            before = score;
            link = cell;
          }
        }
      }
      const cell = i * m + j;
      best[cell] = before + like;
      from[cell] = link;
      if (best[cell] > topScore) {
        topScore = best[cell];
        top = cell;
      }
    }
  }
  const pairs: [number, number][] = [];
  for (let cell = top; cell >= 0; cell = from[cell]) pairs.unshift([Math.floor(cell / m), cell % m]);
  return pairs;
}

/** Bands often tune down while the tab is written as if they had not. */
const SHIFTS = [0, -1, -2, 1];
const SURE = 0.6;
/** Tabs of other songs find up to 0.2 of their notes by chance; the right tab 0.8 or more. */
const MIN_FOUND = 0.35;

/** null when the tab does not fit the recording. */
export function align(events: readonly TabEvent[], heardNotes: readonly Heard[], timed: boolean): Alignment | null {
  const heard = chords(heardNotes);
  let pairs: [number, number][] = [];
  for (const shift of SHIFTS) {
    const next = chain(events, heard, timed, shift);
    if (next.length > pairs.length) pairs = next;
    if (pairs.length >= SURE * events.length) break;
  }
  if (pairs.length < 3 || pairs.length < MIN_FOUND * events.length) return null;
  const matched = pairs.map(([i, j]) => ({ x: events[i].x, t: heard[j].t }));
  const anchors = timed ? steady(matched) : matched;
  return { timeAt: (x) => timeOf(x, anchors), found: pairs.length / events.length };
}

/**
 * Drops matches that disagree with the ones around them, and evens out the rest: a tab and a recording drift apart
 * slowly or jump once, but single notes do not wander. Without this, clicks made from the tab would stumble.
 */
function steady(anchors: { x: number; t: number }[]) {
  const around = <T>(list: T[], i: number) => list.slice(Math.max(0, i - NEIGHBOURS), i + NEIGHBOURS + 1);
  const shifts = anchors.map(({ x, t }) => t - x);
  const kept = anchors.filter((_, i) => {
    const near = around(shifts, i).sort((a, b) => a - b);
    return Math.abs(shifts[i] - near[near.length >> 1]) <= MAX_STRAY;
  });
  if (kept.length < 3) return anchors;
  // Each match moves onto the straight line through its neighbours on the same side of any jump.
  return kept.map((anchor, i) => {
    const own = anchor.t - anchor.x;
    const near = around(kept, i).filter(({ x, t }) => Math.abs(t - x - own) <= MAX_STRAY * 2);
    const mx = near.reduce((sum, { x }) => sum + x, 0) / near.length;
    const mt = near.reduce((sum, { t }) => sum + t, 0) / near.length;
    const spread = near.reduce((sum, { x }) => sum + (x - mx) ** 2, 0);
    const slope = spread > 0 ? near.reduce((sum, { x, t }) => sum + (x - mx) * (t - mt), 0) / spread : 1;
    return { x: anchor.x, t: mt + slope * (anchor.x - mx) };
  });
}

/** Between two found notes the time follows the tab; outside them it goes on at the tab's average speed. */
function timeOf(x: number, anchors: readonly { x: number; t: number }[]): number {
  const first = anchors[0];
  const last = anchors[anchors.length - 1];
  const speed = (last.t - first.t) / Math.max(1e-6, last.x - first.x);
  if (x <= first.x) return Math.max(0, first.t - (first.x - x) * speed);
  if (x >= last.x) return last.t + (x - last.x) * speed;
  const next = anchors.findIndex((anchor) => anchor.x >= x);
  const a = anchors[next - 1];
  const b = anchors[next];
  return a.t + ((x - a.x) / (b.x - a.x)) * (b.t - a.t);
}
