import { useEffect, useMemo, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { Control, Segmented, Slider } from "../../components/controls";
import { CloseIcon, MinusIcon, PauseIcon, PlayIcon, PlusIcon } from "../../components/icons";
import type { LoadedSong, PlayBridge } from "./bridge";
import { SongPlayer, type CountInMode, type PlayerPhase, type PlayerSettings } from "./player";
import { DEFAULT_PRACTICE, type PlaySettings, type SongPractice } from "./settings";
import { clampLoop, clampRate, formatTime, MAX_RATE, MIN_LOOP, MIN_RATE, type Beat, type Loop } from "./transport";
import { SongTabSection } from "./SongTabSection";
import { Waveform } from "./Waveform";

const SPEEDS = [50, 60, 70, 80, 90, 100].map((value) => ({ value, label: `${value}%` }));
const COUNT_INS: { value: CountInMode; label: string; title: string }[] = [
  { value: "off", label: "Off", title: "Start right away" },
  { value: "start", label: "At start", title: "Four clicks when you press play" },
  { value: "loop", label: "Every loop", title: "Four clicks before every pass of the loop" },
];
const BEAT_FACTORS = [
  { value: 0.5, label: "½×", title: "The clicks are twice too fast" },
  { value: 1, label: "1×", title: "One click on every beat" },
  { value: 2, label: "2×", title: "The clicks are twice too slow" },
];
const ZOOMS = [
  { value: 0, label: "Whole song" },
  { value: 60, label: "1 min" },
  { value: 15, label: "15 s" },
];
const NUDGE_S = 0.1;

const isTyping = (target: EventTarget | null) =>
  target instanceof HTMLElement && target.closest("button, input:not([type=range]), select, textarea, a") !== null;

/** Owns the audio of one opened song. Mount it with key={song.id}. */
export function Player({
  bridge,
  loaded,
  settings,
  onSettings,
}: {
  bridge: PlayBridge;
  loaded: LoadedSong;
  settings: PlaySettings;
  onSettings: Dispatch<SetStateAction<PlaySettings>>;
}) {
  const { song } = loaded;
  const practice = settings.songs[song.id] ?? DEFAULT_PRACTICE;
  const { rate, loop, beatFactor } = practice;
  const { volume, guitar, countIn, metronome } = settings;

  const [player, setPlayer] = useState<SongPlayer | null>(null);
  const [phase, setPhase] = useState<PlayerPhase>("stopped");
  const [error, setError] = useState<string | null>(null);
  const [zoom, setZoom] = useState(0);
  // A tab file knows its beats and bars; otherwise the detected ones have to do.
  const [tabBeats, setTabBeats] = useState<Beat[] | null>(null);
  const detected = useMemo(() => (song.beats ?? []).map((t) => ({ t, first: false })), [song]);
  const beats = tabBeats ?? detected;
  const clockRef = useRef<HTMLSpanElement>(null);
  const settingsRef = useRef<PlayerSettings>({ rate, loop, countIn, beatFactor, guitar, volume, metronome, beats });

  useEffect(() => {
    let active = true;
    let created: SongPlayer | null = null;
    SongPlayer.create(loaded, song.tempo ?? null, settingsRef.current).then(
      (next) => {
        if (!active) return next.dispose();
        created = next;
        next.onPhase = setPhase;
        next.update(settingsRef.current);
        setPlayer(next);
      },
      () => active && setError("This song's audio could not be opened."),
    );
    return () => {
      active = false;
      created?.dispose();
    };
  }, [loaded, song]);

  useEffect(() => {
    settingsRef.current = { rate, loop, countIn, beatFactor, guitar, volume, metronome, beats };
    player?.update(settingsRef.current);
  }, [player, rate, loop, countIn, beatFactor, guitar, volume, metronome, beats]);

  const running = phase !== "stopped";

  useEffect(() => {
    if (!player) return;
    let frame = 0;
    const tick = () => {
      if (clockRef.current) clockRef.current.textContent = formatTime(player.currentPosition, true);
      frame = requestAnimationFrame(tick);
    };
    tick();
    return () => cancelAnimationFrame(frame);
  }, [player]);

  useEffect(() => {
    if (!player) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.code !== "Space" || event.repeat || isTyping(event.target)) return;
      event.preventDefault();
      if (player.isActive) player.pause();
      else player.play().catch(() => setError("The sound output could not be started."));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [player]);

  const change = (patch: Partial<SongPractice>) =>
    onSettings((current) => ({
      ...current,
      songs: { ...current.songs, [song.id]: { ...(current.songs[song.id] ?? DEFAULT_PRACTICE), ...patch } },
    }));

  if (error) {
    return (
      <div className="alert" role="alert">
        {error}
      </div>
    );
  }
  if (!player) {
    return <p className="muted play-opening">Opening {song.title}…</p>;
  }

  const setLoop = (next: Loop) => {
    const chosen = clampLoop(next, player.duration);
    if (chosen) change({ loop: chosen });
  };
  // Moving one end keeps the other where it is, as far as the minimum length allows.
  const setEnd = (end: "start" | "end", time: number) => {
    const from = loop ?? { start: 0, end: player.duration };
    if (end === "start") setLoop({ start: Math.min(time, from.end - MIN_LOOP), end: from.end });
    else setLoop({ start: from.start, end: Math.max(time, from.start + MIN_LOOP) });
  };

  return (
    <>
      <Waveform player={player} loop={loop} span={zoom || null} onSeek={(time) => player.seek(time)} onLoop={setLoop} />
      <SongTabSection bridge={bridge} song={song} player={player} loop={loop} onLoop={setLoop} rate={rate} beats={beats} onTabBeats={setTabBeats}>
        <div className="play-row play-row--transport">
          <button
            type="button"
            className="go play-go"
            data-running={running}
            aria-label={running ? "Pause" : "Play"}
            title={running ? "Pause (space)" : "Play (space)"}
            onClick={() => {
              if (running) player.pause();
              else player.play().catch(() => setError("The sound output could not be started."));
            }}
          >
            {running ? <PauseIcon /> : <PlayIcon />}
          </button>
          <div className="play-clock">
            <span className="num play-clock__now" ref={clockRef} />
            <span className="muted num">
              {phase === "counting" ? "Count-in…" : `of ${formatTime(player.duration)}`}
            </span>
          </div>
          <Control label="Speed" className="play-speed">
            <div className="play-speed__row">
              <output className="num play-speed__value">{Math.round(rate * 100)}%</output>
              <Slider
                label="Speed"
                value={Math.round(rate * 100)}
                min={MIN_RATE * 100}
                max={MAX_RATE * 100}
                onChange={(value) => change({ rate: clampRate(value / 100) })}
              />
            </div>
            <Segmented
              label="Speed presets"
              value={Math.round(rate * 100)}
              options={SPEEDS}
              onChange={(value) => change({ rate: clampRate(value / 100) })}
            />
          </Control>
        </div>
      </SongTabSection>

      <div className="play-row play-row--mix">
        <Control className="play-guitar" label={<Level name="Original guitar" value={guitar} zero="removed" />}>
          <Slider
            label="Original guitar"
            value={Math.round(guitar * 100)}
            min={0}
            max={100}
            onChange={(value) => onSettings((current) => ({ ...current, guitar: value / 100 }))}
          />
        </Control>
        <Control label={<Level name="Song volume" value={volume} zero="muted" />}>
          <Slider
            label="Song volume"
            value={Math.round(volume * 100)}
            min={0}
            max={100}
            onChange={(value) => onSettings((current) => ({ ...current, volume: value / 100 }))}
          />
        </Control>
        <Control className="play-metronome" label={<Level name="Metronome" value={metronome} zero="off" />}>
          <Slider
            label="Metronome"
            value={Math.round(metronome * 100)}
            min={0}
            max={100}
            onChange={(value) => onSettings((current) => ({ ...current, metronome: value / 100 }))}
          />
        </Control>
      </div>

      <div className="play-row play-row--loop">
        <Control label="Loop">
          <div className="play-loop">
            <LoopEnd name="start" time={loop?.start} onSet={() => setEnd("start", player.currentPosition)} onNudge={(by) => loop && setEnd("start", loop.start + by)} />
            <LoopEnd name="end" time={loop?.end} onSet={() => setEnd("end", player.currentPosition)} onNudge={(by) => loop && setEnd("end", loop.end + by)} />
            {loop && (
              <button type="button" className="icon-button" aria-label="Clear loop" title="Clear loop" onClick={() => change({ loop: null })}>
                <CloseIcon />
              </button>
            )}
            {!loop && <p className="muted">Or drag across the waveform. Orange is the original guitar.</p>}
          </div>
        </Control>
        <Control label="Count-in">
          <Segmented
            label="Count-in"
            value={countIn}
            options={COUNT_INS}
            onChange={(value) => onSettings((current) => ({ ...current, countIn: value }))}
          />
        </Control>
        {(countIn !== "off" || metronome > 0) && (
          <Control label="Click speed">
            <Segmented label="Click speed" value={beatFactor} options={BEAT_FACTORS} onChange={(value) => change({ beatFactor: value })} />
          </Control>
        )}
        <Control label="Show">
          <Segmented label="Zoom" value={zoom} options={ZOOMS} onChange={setZoom} />
        </Control>
      </div>
    </>
  );
}

function Level({ name, value, zero }: { name: string; value: number; zero: string }) {
  return (
    <>
      {name} <span className="num play-level">{value === 0 ? zero : `${Math.round(value * 100)}%`}</span>
    </>
  );
}

function LoopEnd({
  name,
  time,
  onSet,
  onNudge,
}: {
  name: "start" | "end";
  time: number | undefined;
  onSet: () => void;
  onNudge: (by: number) => void;
}) {
  return (
    <div className="play-loop__end" role="group" aria-label={`Loop ${name}`}>
      <button type="button" className="button" title={`Put the loop ${name} where the song is now`} onClick={onSet}>
        Set {name}
      </button>
      {time !== undefined && (
        <div className="stepper">
          <button type="button" aria-label={`Loop ${name} earlier`} onClick={() => onNudge(-NUDGE_S)}>
            <MinusIcon />
          </button>
          <output className="num">{formatTime(time, true)}</output>
          <button type="button" aria-label={`Loop ${name} later`} onClick={() => onNudge(NUDGE_S)}>
            <PlusIcon />
          </button>
        </div>
      )}
    </div>
  );
}
