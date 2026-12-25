import type { model } from "@coderline/alphatab";

export interface Mark {
  id: string;
  sign: string;
  name: string;
  how: string;
}

/** What the signs in a tab mean, in the order they are worth learning. */
const MARKS: (Mark & { note?: (note: model.Note) => boolean; beat?: (beat: model.Beat) => boolean })[] = [
  { id: "palm", sign: "P.M.", name: "Palm mute", how: "Rest the side of your picking hand on the strings by the bridge.", note: (n) => n.isPalmMute },
  { id: "bend", sign: "↑ full", name: "Bend", how: "Push the string until it sounds as high as the number says: full = 2 frets higher, ½ = 1 fret.", note: (n) => n.hasBend },
  { id: "hammer", sign: "H / P", name: "Hammer-on, pull-off", how: "Pick only the first note. The fretting hand sounds the next one.", note: (n) => n.isHammerPullOrigin },
  { id: "slide", sign: "/ \\", name: "Slide", how: "Keep the finger pressed down and move it to the next fret.", note: (n) => n.slideOutType !== 0 || n.slideInType !== 0 },
  { id: "vibrato", sign: "∿∿∿", name: "Vibrato", how: "Rock the string up and down while the note rings.", note: (n) => n.vibrato !== 0, beat: (b) => b.vibrato !== 0 },
  { id: "dead", sign: "X", name: "Dead note", how: "Touch the string without pressing it down, then pick: a click, no pitch.", note: (n) => n.isDead },
  { id: "ring", sign: "let ring", name: "Let ring", how: "Leave the fingers down so the notes ring into each other.", note: (n) => n.isLetRing },
  { id: "harmonic", sign: "< 12 >", name: "Harmonic", how: "Touch the string right above the fret wire without pressing, pick, and lift off.", note: (n) => n.isHarmonic },
  { id: "ghost", sign: "( 5 )", name: "Quiet or held note", how: "Play it softly, or let the note before it keep ringing.", note: (n) => n.isGhost },
  { id: "tap", sign: "T", name: "Tapping", how: "Hammer the note with a finger of the picking hand.", note: (n) => n.isLeftHandTapped, beat: (b) => b.tap },
  { id: "tremolo", sign: "≡", name: "Tremolo picking", how: "Pick the same note as fast and evenly as you can.", beat: (b) => b.isTremolo },
  { id: "whammy", sign: "w/ bar", name: "Whammy bar", how: "Move the bar to the pitch shown.", beat: (b) => b.hasWhammyBar },
  { id: "staccato", sign: "•", name: "Short note", how: "Lift the finger right after picking, so the note stops early.", note: (n) => n.isStaccato },
  { id: "accent", sign: ">", name: "Accent", how: "Pick this one harder than the notes around it.", note: (n) => n.accentuated !== 0 },
  { id: "grace", sign: "small 5", name: "Grace note", how: "Play it very quickly, right before the next note.", beat: (b) => b.graceType !== 0 },
  { id: "pick", sign: "⊓ ∨", name: "Pick direction", how: "⊓ is a downstroke, ∨ an upstroke.", beat: (b) => b.pickStroke !== 0 },
];

/** The signs this track uses, so the page only explains what the player will meet. */
export function marksIn(track: model.Track): Mark[] {
  const found = new Set<string>();
  for (const staff of track.staves)
    for (const bar of staff.bars)
      for (const voice of bar.voices)
        for (const beat of voice.beats) {
          for (const mark of MARKS) {
            if (found.has(mark.id)) continue;
            if (mark.beat?.(beat) || (mark.note && beat.notes.some(mark.note))) found.add(mark.id);
          }
        }
  return marksById([...found]);
}

export const marksById = (ids: readonly string[]): Mark[] =>
  MARKS.filter((mark) => ids.includes(mark.id)).map(({ id, sign, name, how }) => ({ id, sign, name, how }));

const NOTE_NAMES = ["C", "C#", "D", "D#", "E", "F", "F#", "G", "G#", "A", "A#", "B"];

/** "E A D G B E", lowest string first; empty for tracks without strings. */
export function tuningText(track: model.Track): string {
  const staff = track.staves.find((s) => s.isStringed);
  if (!staff || track.isPercussion) return "";
  const notes = [...staff.tuning].reverse().map((value) => NOTE_NAMES[value % 12]);
  return notes.join(" ") + (staff.capo > 0 ? `, capo ${staff.capo}` : "");
}

export const isGuitar = (track: model.Track) =>
  !track.isPercussion &&
  (track.staves.some((staff) => staff.isStringed && staff.tuning.length >= 6) || (track.playbackInfo.program >= 24 && track.playbackInfo.program <= 31));
