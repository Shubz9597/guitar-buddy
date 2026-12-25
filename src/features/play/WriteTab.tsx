import { useState } from "react";
import { Control, Segmented } from "../../components/controls";
import { MAX_PART, MIN_PART, TUNINGS, type GuitarSide, type SongTab, type TabKind, type TabRequest } from "./tab";
import { formatTime, type Loop } from "./transport";
import { TuningSelect } from "./TuningSelect";

const KINDS: { value: TabKind; label: string; title: string }[] = [
  { value: "lead", label: "Solo", title: "One note at a time, with bends" },
  { value: "riff", label: "Riffs and chords", title: "Keeps notes that sound together" },
];
const SIDES: { value: GuitarSide; label: string; title: string }[] = [
  { value: "both", label: "All", title: "Everything the guitars play" },
  { value: "left", label: "Left", title: "Only the guitar on the left, when two guitars are split between the speakers" },
  { value: "right", label: "Right", title: "Only the guitar on the right, when two guitars are split between the speakers" },
];

/** Asks the homeserver to write the tab of the loop, or of the whole song. */
export function WriteTab({ tab, loop, duration, onWrite }: { tab: SongTab; loop: Loop | null; duration: number; onWrite: (request: TabRequest) => Promise<void> }) {
  const part = loop ?? { start: 0, end: duration };
  const last = tab.parts.find((p) => p.start < part.end && p.end > part.start);
  const [kind, setKind] = useState<TabKind>(loop ? "lead" : "riff");
  const [tuning, setTuning] = useState(last?.tuning ?? TUNINGS[0].value);
  const [channel, setChannel] = useState<GuitarSide>(last?.channel ?? "both");
  const [sending, setSending] = useState(false);
  const length = part.end - part.start;
  const allowed = length >= MIN_PART && length <= MAX_PART;
  return (
    <div className="play-tab__panel">
      <div>
        <h2 className="section-title">{loop ? "Write the tab of the loop" : "Write the tab of the whole song"}</h2>
        <p className="muted">
          {loop
            ? "Your homeserver listens to this part and writes down what the guitar plays."
            : "Your homeserver listens to the song and writes down what the guitars play. For a solo, loop just the solo first: that comes out cleaner."}
        </p>
      </div>
      <div className="play-tab__choices">
        <Control label="What is it?">
          <Segmented label="What is it?" value={kind} options={KINDS} onChange={setKind} />
        </Control>
        <TuningSelect value={tuning} onChange={setTuning} />
        <Control label="Which guitar?">
          <Segmented label="Which guitar?" value={channel} options={SIDES} onChange={setChannel} />
        </Control>
        <button
          type="button"
          className="button button--primary"
          disabled={sending || !allowed}
          onClick={() => {
            setSending(true);
            void onWrite({ goal: "write", ...part, kind, tuning, channel }).finally(() => setSending(false));
          }}
        >
          Write tab{loop ? ` for ${formatTime(part.start)}–${formatTime(part.end)}` : ""}
        </button>
      </div>
      {!allowed && (
        <p className="muted">
          Choose a part between {MIN_PART} seconds and {MAX_PART / 60} minutes long.
        </p>
      )}
    </div>
  );
}
