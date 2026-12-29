import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Segmented } from "../../components/controls";
import { saveFile } from "../../lib/saveFile";
import { cleanError } from "../tone/bridge";
import { AddTab } from "./AddTab";
import type { PlayBridge, PlaySong } from "./bridge";
import { tabFromFile } from "./fileTab";
import type { SongPlayer } from "./player";
import { lineUp, placeBeats, placeRealTab, realTabs, type RealTab } from "./realTab";
import { RealTabFoot } from "./RealTabFoot";
import { unheard, type ListenRequest, type SongTab, type TabRequest } from "./tab";
import { TabLane } from "./TabLane";
import { formatTime, type Beat, type Loop } from "./transport";
import { WriteTab } from "./WriteTab";

// alphaTab is large, so it only loads with the first tab file.
const TabSheet = lazy(() => import("./TabSheet"));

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
  onLoop,
  rate,
  beats,
  onTabBeats,
  children,
}: {
  bridge: PlayBridge;
  song: PlaySong;
  player: SongPlayer;
  loop: Loop | null;
  onLoop: (loop: Loop) => void;
  rate: number;
  beats: readonly Beat[];
  /** Gets the beats of a lined-up tab file: they are written down, so better than detected ones. */
  onTabBeats: (beats: Beat[] | null) => void;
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
    setTab((current) => (current && current.version === next.version ? { ...next, parts: current.parts, listened: current.listened } : next));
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

  const { duration } = player;
  const listened = tab?.listened;
  // What the server still has to listen to before the real tab can be lined up.
  const { tracks, timed, range } = real ?? {};
  const missing = useMemo(
    () => (range !== undefined && listened ? unheard(listened, range ?? { start: 0, end: duration }) : null),
    [range, listened, duration],
  );
  // Slow for a long song, so not again for every nudge of the timing.
  const alignment = useMemo(
    () => (tracks && timed !== undefined && range !== undefined && listened && !missing ? lineUp({ tracks, timed, range }, listened) : null),
    [tracks, timed, range, listened, missing],
  );
  const placed = useMemo(() => real && alignment && placeRealTab(real, alignment), [real, alignment]);

  const shift = real?.shift ?? 0;
  const songTime = useMemo(() => alignment && ((x: number) => Math.max(0, alignment.timeAt(x) + shift)), [alignment, shift]);

  useEffect(() => {
    const placedBeats = real && alignment ? placeBeats(real, alignment) : [];
    onTabBeats(placedBeats.length > 0 ? placedBeats : null);
  }, [real, alignment, onTabBeats]);

  const request = useCallback(
    async (wanted: TabRequest | ListenRequest) => {
      setProblem(null);
      try {
        receive(await bridge.requestTab(id, wanted));
        return true;
      } catch (error) {
        setProblem(cleanError(error));
        return false;
      }
    },
    [bridge, id, receive],
  );

  // Asked once per stretch: after a failure the player decides.
  const askedRef = useRef<string | null>(null);
  const canAsk = tab !== null && tab.job === null && !tab.offline;
  useEffect(() => {
    if (!missing || !canAsk) return;
    const stretch = `${missing.start}-${missing.end}`;
    if (askedRef.current === stretch) return;
    askedRef.current = stretch;
    void request({ goal: "listen", ...missing });
  }, [missing, canAsk, request]);

  const keep = (next: RealTab) => {
    setReal(next);
    realTabs.put(next).catch(() => setProblem("The tab is open, but it could not be saved for next time."));
  };

  const [dropping, setDropping] = useState(false);
  const addDropped = async (file: File) => {
    if (real && !window.confirm(`Use ${file.name} instead of "${real.name}" for this song?`)) return;
    setProblem(null);
    try {
      keep({ ...(await tabFromFile(file.name, new Uint8Array(await file.arrayBuffer()), loop)), id });
      setPanel(null);
    } catch (error) {
      setProblem(cleanError(error));
    }
  };
  const addDroppedRef = useRef(addDropped);
  useEffect(() => {
    addDroppedRef.current = addDropped;
  });
  // The whole page takes a tab file, not just this part of it.
  useEffect(() => {
    const over = (event: DragEvent) => {
      if (!event.dataTransfer?.types.includes("Files")) return;
      event.preventDefault();
      setDropping(true);
    };
    const leave = (event: DragEvent) => {
      if (event.relatedTarget === null) setDropping(false);
    };
    const drop = (event: DragEvent) => {
      const file = event.dataTransfer?.files[0];
      setDropping(false);
      if (!file) return;
      event.preventDefault();
      void addDroppedRef.current(file);
    };
    window.addEventListener("dragover", over);
    window.addEventListener("dragleave", leave);
    window.addEventListener("drop", drop);
    return () => {
      window.removeEventListener("dragover", over);
      window.removeEventListener("dragleave", leave);
      window.removeEventListener("drop", drop);
    };
  }, []);

  if (!tab) {
    return (
      <>
        {children}
        {problem && <p className="muted">The tab could not be loaded: {problem}</p>}
      </>
    );
  }

  const write = async (wanted: TabRequest) => {
    if (await request(wanted)) setPanel(null);
  };
  const save = async ({ name, file }: RealTab) => {
    setProblem(null);
    try {
      const { guitarProName, toGuitarPro } = await import("./guitarPro");
      saveFile(guitarProName(name), toGuitarPro(file!));
    } catch {
      setProblem("This tab could not be saved as a Guitar Pro file.");
    }
  };
  const remove = async () => {
    await realTabs.remove(id);
    setReal(null);
  };

  const written = tab.parts.length > 0;
  const showReal = real !== null && (real.show === "real" || !written);
  const lane = showReal ? placed && [placed] : written ? tab.parts : null;
  const part = real?.tracks[real.track];
  const sheet = showReal && real?.file && part?.index !== undefined ? { file: real.file, track: part.index } : null;
  const toggle = (next: "add" | "write") => setPanel(panel === next ? null : next);

  return (
    <section className="play-tab" aria-label="Tab">
      {dropping && <div className="tab-drop">Drop the tab to use it for this song</div>}
      {real && written && (
        <Segmented label="Which tab" value={real.show} options={SOURCES} onChange={(show) => keep({ ...real, show })} />
      )}

      {sheet ? (
        <Suspense fallback={<div className="play-sheet" />}>
          <TabSheet player={player} file={sheet.file} track={sheet.track} songTime={songTime} loop={loop} onLoop={onLoop} />
          <p className="muted play-sheet__hint">Click a note to go there. Drag over notes to loop them, or double-click a bar.</p>
        </Suspense>
      ) : (
        lane && <TabLane player={player} parts={lane} beats={beats} loop={loop} rate={rate} />
      )}

      {children}

      {showReal && real && (
        <>
          {missing && !busy && (
            <div className="play-tab__foot">
              <p className="muted">
                {tab.offline
                  ? "Your tab can be lined up once the song server is reachable again."
                  : "Your homeserver has to listen to the song once to line your tab up with the recording."}
              </p>
              {!tab.offline && (
                <button type="button" className="button" onClick={() => void request({ goal: "listen", ...missing })}>
                  Listen now
                </button>
              )}
            </div>
          )}
          {!missing && !placed && (
            <div className="alert" role="alert">
              This tab does not match the recording. It may be for another version or tuning, or only for one part: loop that part and line it up again.
              {(real.range ?? loop) && (
                <button type="button" className="button" onClick={() => keep({ ...real, range: real.range ? null : loop })}>
                  Line up with {real.range ? "the whole song" : "the loop"}
                </button>
              )}
            </div>
          )}
          <RealTabFoot tab={real} onChange={keep} onSave={() => void save(real)} onRemove={() => void remove()}>
            {!written && !busy && !tab.offline && (
              <button type="button" className="button" aria-expanded={panel === "write"} onClick={() => toggle("write")}>
                Write one by listening
              </button>
            )}
          </RealTabFoot>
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
            {tab.job.goal === "listen" ? "Lining up your tab with" : "Writing the tab for"} {formatTime(tab.job.start)}–{formatTime(tab.job.end)}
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
          }}
        />
      )}
      {!busy && !tab.offline && panel === "write" && (
        <WriteTab key={loop ? "loop" : "song"} tab={tab} loop={loop} duration={duration} onWrite={write} />
      )}
    </section>
  );
}
