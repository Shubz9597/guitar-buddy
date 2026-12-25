import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { Segmented } from "../../components/controls";
import { cleanError } from "../tone/bridge";
import { AddTab } from "./AddTab";
import type { PlayBridge, PlaySong } from "./bridge";
import type { SongPlayer } from "./player";
import { placeRealTab, realTabs, type RealTab } from "./realTab";
import { RealTabFoot } from "./RealTabFoot";
import type { SongTab, TabRequest } from "./tab";
import { TabLane } from "./TabLane";
import { formatTime, type Loop } from "./transport";
import { WriteTab } from "./WriteTab";

const POLL_MS = 3000;
const SOURCES: { value: RealTab["show"]; label: string; title: string }[] = [
  { value: "real", label: "Your tab", title: "The tab you added, lined up with the recording" },
  { value: "generated", label: "By listening", title: "Written by your homeserver from the recording" },
];

/** The tab of the opened song, in time with the music: a real one the player added, or one written by listening. */
export function SongTabSection({
  bridge,
  song,
  player,
  loop,
  children,
}: {
  bridge: PlayBridge;
  song: PlaySong & { beats?: number[] };
  player: SongPlayer;
  loop: Loop | null;
  /** The play controls, which belong right under the tab. */
  children: ReactNode;
}) {
  const { id } = song;
  const [tab, setTab] = useState<SongTab | null>(null);
  const [real, setReal] = useState<RealTab | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [panel, setPanel] = useState<"add" | "write" | null>(null);
  const busy = tab?.job != null && tab.job.status !== "failed";

  const receive = useCallback((next: SongTab) => {
    // Keep the same notes object while only the progress changes.
    setTab((current) => (current && current.version === next.version ? { ...next, parts: current.parts } : next));
  }, []);

  useEffect(() => {
    let active = true;
    realTabs.get(id).then(
      (saved) => active && setReal(saved ?? null),
      () => active && setProblem("Your saved tab could not be read."),
    );
    return () => {
      active = false;
    };
  }, [id]);

  useEffect(() => {
    let active = true;
    let timer = 0;
    const load = async () => {
      try {
        const next = await bridge.tab(id);
        if (!active) return;
        receive(next);
      } catch (error) {
        if (active) setProblem(cleanError(error));
      }
      if (active && busy) timer = window.setTimeout(load, POLL_MS);
    };
    void load();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [bridge, id, busy, receive]);

  const parts = tab?.parts;
  const placed = useMemo(() => (real && parts ? placeRealTab(real, parts) : null), [real, parts]);

  if (!tab) {
    return (
      <>
        {children}
        {problem && <p className="muted">The tab could not be loaded: {problem}</p>}
      </>
    );
  }

  const write = async (request: TabRequest) => {
    setProblem(null);
    try {
      receive(await bridge.writeTab(id, request));
      setPanel(null);
    } catch (error) {
      setProblem(cleanError(error));
    }
  };
  const keep = (next: RealTab) => {
    setReal(next);
    realTabs.put(next).catch(() => setProblem("The tab is open, but it could not be saved for next time."));
  };
  const remove = async () => {
    await realTabs.remove(id);
    setReal(null);
  };

  const written = tab.parts.length > 0;
  const showReal = real !== null && (real.show === "real" || !written);
  const lane = showReal ? (placed && typeof placed === "object" ? [placed] : null) : written ? tab.parts : null;
  const toggle = (next: "add" | "write") => setPanel(panel === next ? null : next);

  return (
    <section className="play-tab" aria-label="Tab">
      {real && written && (
        <Segmented label="Which tab" value={real.show} options={SOURCES} onChange={(show) => keep({ ...real, show })} />
      )}

      {lane && <TabLane player={player} parts={lane} beats={song.beats ?? []} loop={loop} />}

      {children}

      {showReal && real && (
        <>
          {placed === "no-notes" && (
            <p className="muted">
              {busy
                ? "Your tab shows up here once your homeserver has listened to the song."
                : "Your homeserver has to listen to this part once to line your tab up with the recording: choose Write tab below."}
            </p>
          )}
          {placed === "no-fit" && (
            <div className="alert" role="alert">
              This tab does not match the recording. It may be for another version or tuning, or only for one part: loop that part and line it up again.
              {(real.range ?? loop) && (
                <button type="button" className="button" onClick={() => keep({ ...real, range: real.range ? null : loop })}>
                  Line up with {real.range ? "the whole song" : "the loop"}
                </button>
              )}
            </div>
          )}
          <RealTabFoot tab={real} onChange={keep} onRemove={() => void remove()} />
        </>
      )}

      {!showReal && (
        <div className="play-tab__foot">
          <p className="muted">
            {written
              ? "Written by listening, so take it as a draft: expect about 1 in 4 notes to be wrong and some to be missing. Dashed notes are the ones it was unsure about."
              : "Add a real tab and it scrolls along with the song. No good tab around? Your homeserver can write one by listening."}
          </p>
          <div className="play-tab__actions">
            {!real && (
              <button type="button" className="button button--primary" aria-expanded={panel === "add"} onClick={() => toggle("add")}>
                Add a real tab
              </button>
            )}
            {!busy && !tab.offline && (
              <button type="button" className="button" aria-expanded={panel === "write"} onClick={() => toggle("write")}>
                {written ? "Write a part again" : "Write by listening"}
              </button>
            )}
          </div>
        </div>
      )}

      {busy && tab.job && (
        <div className="play-tab__job" role="status">
          <p>
            Listening to {formatTime(tab.job.start)}–{formatTime(tab.job.end)}
            <span className="muted">
              {" "}
              · {tab.job.status === "queued" ? "waiting for its turn" : `${(tab.job.step ?? "Starting").toLowerCase()}, ${Math.round(tab.job.progress * 100)}%`}
            </span>
          </p>
          <progress className="play-progress" value={tab.job.progress} aria-label="Tab progress" />
        </div>
      )}
      {(problem || tab.job?.status === "failed") && (
        <div className="alert" role="alert">
          {problem ?? tab.job?.error}
        </div>
      )}

      {panel === "add" && !real && (
        <AddTab
          song={song}
          loop={loop}
          onAdd={(next) => {
            keep({ ...next, id });
            setPanel(null);
            if (!busy && !tab.offline && !next.range && !written) {
              void write({ start: 0, end: player.duration, kind: "riff", tuning: "standard", channel: "both" });
            }
          }}
        />
      )}
      {!busy && !tab.offline && (panel === "write" || (showReal && placed === "no-notes")) && (
        <WriteTab key={loop ? "loop" : "song"} tab={tab} loop={loop} duration={player.duration} onWrite={write} />
      )}
    </section>
  );
}
