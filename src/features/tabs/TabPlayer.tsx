import { useCallback, useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Control, Segmented, Slider, Switch } from "../../components/controls";
import { BackIcon, CloseIcon, PauseIcon, PlayIcon, ToStartIcon } from "../../components/icons";
import { applySound, clearLoop, createTabApi, PLAYING, showTrack, type AlphaTabApi, type Score } from "./engine";
import { isGuitar, marksIn, tuningText } from "./marks";
import { clampSpeed, DEFAULT_TAB_PRACTICE, MAX_SPEED, MIN_SPEED, type TabPractice, type TabSettings, type TabView } from "./settings";

const SPEEDS = [50, 60, 70, 80, 90, 100].map((value) => ({ value, label: `${value}%` }));
const VIEWS: { value: TabView; label: string }[] = [
  { value: "tab", label: "Tab" },
  { value: "both", label: "Tab + notes" },
];

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest("button, input:not([type=range]), select, textarea, a") !== null;

/** Shows and plays one tab. Mount it with key={id}. */
export function TabPlayer({
  id,
  score,
  settings,
  onSettings,
  onClose,
}: {
  id: string;
  score: Score;
  settings: TabSettings;
  onSettings: Dispatch<SetStateAction<TabSettings>>;
  onClose: () => void;
}) {
  const practice = settings.tabs[id] ?? DEFAULT_TAB_PRACTICE;
  const { speed } = practice;
  const { metronome, part, band, countIn, view } = settings;
  const firstGuitar = Math.max(0, score.tracks.findIndex(isGuitar));
  const trackIndex = practice.track !== null && practice.track < score.tracks.length ? practice.track : firstGuitar;
  const track = score.tracks[trackIndex];
  const marks = useMemo(() => marksIn(track), [track]);
  const tuning = tuningText(track);

  const sheetRef = useRef<HTMLDivElement>(null);
  const scrollerRef = useRef<HTMLDivElement>(null);
  const [api, setApi] = useState<AlphaTabApi | null>(null);
  const [ready, setReady] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [bar, setBar] = useState(1);
  const [tempo, setTempo] = useState(score.tempo);
  const [looping, setLooping] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const created = createTabApi(sheetRef.current!, scrollerRef.current!);
    created.playerReady.on(() => setReady(true));
    created.playerStateChanged.on((event) => setPlaying(event.state === PLAYING));
    created.playerPositionChanged.on((event) => {
      if (created.isReadyForPlayback && event.originalTempo > 0) setTempo(event.originalTempo);
    });
    created.playedBeatChanged.on((beat) => setBar(beat.voice.bar.index + 1));
    created.playbackRangeChanged.on((event) => {
      created.isLooping = event.playbackRange !== null;
      setLooping(event.playbackRange !== null);
    });
    created.error.on(() => setError("This tab could not be shown completely."));
    setApi(created);
    return () => {
      created.destroy();
      setApi(null);
      setReady(false);
    };
  }, []);

  useEffect(() => {
    if (api) showTrack(api, track, view);
  }, [api, track, view]);

  useEffect(() => {
    if (!api || !ready) return;
    applySound(api, track, { speed, metronome, countIn, part, band });
  }, [api, ready, speed, metronome, countIn, part, band, track, score]);

  const toggle = useCallback(() => {
    if (!api || !ready) return;
    if (playing) api.pause();
    else api.play();
  }, [api, ready, playing]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || isTyping(event.target)) return;
      event.preventDefault();
      toggle();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [toggle]);

  const set = (patch: Partial<TabSettings>) => onSettings((current) => ({ ...current, ...patch }));
  const change = (patch: Partial<TabPractice>) =>
    onSettings((current) => ({
      ...current,
      tabs: { ...current.tabs, [id]: { ...(current.tabs[id] ?? DEFAULT_TAB_PRACTICE), ...patch } },
    }));
  const percent = Math.round(speed * 100);

  return (
    <>
      <header className="tab-head">
        <button type="button" className="icon-button" aria-label="Back to all tabs" title="Back to all tabs" onClick={onClose}>
          <BackIcon />
        </button>
        <div className="tab-head__text">
          <h1 className="display">{score.title || "Untitled tab"}</h1>
          <p className="muted">
            {[score.artist, tuning && `Tuning ${tuning}`, `${Math.round(score.tempo)} BPM`].filter(Boolean).join(" · ")}
          </p>
        </div>
        {score.tracks.length > 1 && (
          <label className="tab-head__part">
            <span className="label">Part</span>
            <select value={trackIndex} onChange={(event) => change({ track: Number(event.target.value) })}>
              {score.tracks.map((other) => (
                <option key={other.index} value={other.index}>
                  {other.name || `Track ${other.index + 1}`}
                </option>
              ))}
            </select>
          </label>
        )}
      </header>

      {error && (
        <div className="alert" role="alert">
          {error}
        </div>
      )}

      <section className="card tab-card" aria-label="Tab player">
        <div className="tab-sheet" ref={scrollerRef}>
          <div ref={sheetRef} />
        </div>

        <div className="tab-dock">
          <div className="tab-dock__transport">
            <button
              type="button"
              className="icon-button"
              aria-label="Back to the start"
              title="Back to the start"
              disabled={!ready}
              onClick={() => {
                api?.stop();
                setBar(1);
              }}
            >
              <ToStartIcon />
            </button>
            <button
              type="button"
              className="go go--small"
              aria-label={playing ? "Pause" : "Play"}
              title={playing ? "Pause (space)" : "Play (space)"}
              disabled={!ready}
              onClick={toggle}
            >
              {playing ? <PauseIcon /> : <PlayIcon />}
            </button>
            <div className="tab-dock__where">
              <span className="num tab-dock__bpm">
                {Math.round(tempo * speed)} <small>BPM</small>
              </span>
              <span className="muted num">{ready ? `Bar ${bar} of ${score.masterBars.length}` : "Loading sounds…"}</span>
            </div>
          </div>
          <Control label={<Level name="Speed" text={`${percent}%`} />} className="tab-dock__speed">
            <Slider
              label="Speed"
              min={MIN_SPEED * 100}
              max={MAX_SPEED * 100}
              value={percent}
              onChange={(value) => change({ speed: clampSpeed(value / 100) })}
            />
            <Segmented label="Speed presets" value={percent} options={SPEEDS} onChange={(value) => change({ speed: clampSpeed(value / 100) })} />
          </Control>
          <div className="tab-dock__mix">
            <Volume name="Metronome" zero="off" value={metronome} onChange={(value) => set({ metronome: value })} />
            <Volume name="This part" zero="silent" value={part} onChange={(value) => set({ part: value })} />
            <Volume name="Other parts" zero="silent" value={band} onChange={(value) => set({ band: value })} />
          </div>
          <div className="tab-dock__more">
            <Switch label="Count-in" checked={countIn} onChange={(on) => set({ countIn: on })} />
            <Segmented label="View" value={view} options={VIEWS} onChange={(value) => set({ view: value })} />
            {looping ? (
              <button
                type="button"
                className="button button--ghost"
                onClick={() => api && clearLoop(api)}
              >
                <CloseIcon />
                Clear loop
              </button>
            ) : (
              <span className="muted">Drag across the tab to loop that part.</span>
            )}
          </div>
        </div>
      </section>

      {marks.length > 0 && (
        <section className="tab-marks" aria-label="Signs in this part">
          <h2 className="section-title">How to read this part</h2>
          <dl>
            {marks.map((mark) => (
              <div key={mark.id}>
                <dt>
                  <span className="tab-marks__sign">{mark.sign}</span>
                  {mark.name}
                </dt>
                <dd>{mark.how}</dd>
              </div>
            ))}
          </dl>
        </section>
      )}
    </>
  );
}

function Level({ name, text }: { name: string; text: string }) {
  return (
    <>
      {name} <span className="num control__value">{text}</span>
    </>
  );
}

function Volume({ name, zero, value, onChange }: { name: string; zero: string; value: number; onChange: (value: number) => void }) {
  const percent = Math.round(value * 100);
  return (
    <Control label={<Level name={name} text={percent === 0 ? zero : `${percent}%`} />}>
      <Slider label={name} min={0} max={100} value={percent} onChange={(next) => onChange(next / 100)} />
    </Control>
  );
}
