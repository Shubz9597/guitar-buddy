import { useCallback, useEffect, useRef, useState } from "react";
import { TabIcon } from "../../components/icons";
import { openLink } from "../../lib/links";
import { usePersistentState } from "../../lib/usePersistentState";
import { cleanError } from "../tone/bridge";
import { playBridge, type LoadedSong, type PlayBridge, type PlaySong, type PlayState } from "./bridge";
import { Player } from "./Player";
import { songsterrUrl } from "../tabs/settings";
import { Cover, useCover } from "./Cover";
import { DEFAULT_SETTINGS, sanitizeSettings } from "./settings";
import { SongList } from "./SongList";
import "./play.css";

const POLL_BUSY_MS = 3000;
const POLL_IDLE_MS = 15000;

type Opened =
  | { status: "loading"; id: string; progress: number }
  | { status: "ready"; id: string; loaded: LoadedSong }
  | { status: "failed"; id: string; message: string };

export function PlayAlong() {
  if (!playBridge) {
    return (
      <main className="page">
        <h1 className="display">Play Along</h1>
        <p className="muted">Play Along needs the desktop app: run npm run desktop.</p>
      </main>
    );
  }
  return <Songs bridge={playBridge} />;
}

function Songs({ bridge }: { bridge: PlayBridge }) {
  const [state, setState] = useState<PlayState | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [busyFile, setBusyFile] = useState<string | null>(null);
  const [opened, setOpened] = useState<Opened | null>(null);
  const [settings, setSettings] = usePersistentState("guitar-buddy.play", DEFAULT_SETTINGS, sanitizeSettings);
  const wantedRef = useRef<string | null>(null);

  const refresh = useCallback(async () => {
    try {
      const next = await bridge.state();
      setState(next);
      return next;
    } catch (error) {
      setProblem(cleanError(error));
      return null;
    }
  }, [bridge]);

  useEffect(() => {
    let active = true;
    let timer = 0;
    const poll = async () => {
      const next = await refresh();
      if (!active) return;
      const busy = next?.songs.some((song) => song.status === "queued" || song.status === "working");
      timer = window.setTimeout(poll, busy ? POLL_BUSY_MS : POLL_IDLE_MS);
    };
    void poll();
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
    // busyFile: a song was just added, so go back to the quick poll.
  }, [refresh, busyFile]);

  useEffect(
    () =>
      bridge.onProgress((id, progress) =>
        setOpened((current) => (current?.status === "loading" && current.id === id ? { ...current, progress } : current)),
      ),
    [bridge],
  );

  const add = async (file: string, request: () => Promise<PlaySong | null>) => {
    setProblem(null);
    setBusyFile(file);
    try {
      await request();
    } catch (error) {
      setProblem(cleanError(error));
    } finally {
      setBusyFile(null);
    }
  };

  const open = async (id: string) => {
    if (opened?.id === id && opened.status !== "failed") return;
    wantedRef.current = id;
    setOpened({ status: "loading", id, progress: 0 });
    try {
      const loaded = await bridge.load(id);
      if (wantedRef.current === id) setOpened({ status: "ready", id, loaded });
    } catch (error) {
      if (wantedRef.current === id) setOpened({ status: "failed", id, message: cleanError(error) });
    }
  };

  const openSong = opened && (opened.status === "ready" ? opened.loaded.song : state?.songs.find((song) => song.id === opened.id));

  const covers = [...(state?.songs ?? []), ...(state?.library ?? [])]
    .filter((item, i, all) => all.findIndex((other) => other.id === item.id) === i)
    .slice(0, 3);

  return (
    <main className="page">
      {!opened && (
        <header className="page__header">
          <div>
            <h1 className="display">Play Along</h1>
            <p className="muted">The real record, with its guitar left to you.</p>
          </div>
        </header>
      )}

      {problem && (
        <div className="alert" role="alert">
          {problem}
          <button type="button" className="button button--ghost" onClick={() => setProblem(null)}>
            Dismiss
          </button>
        </div>
      )}
      {state?.offline && (
        <div className="alert" role="status">
          The song server is not reachable, so only songs saved on this PC are listed. Check that the homeserver and Tailscale are on.
        </div>
      )}

      <div className="play-layout">
        <section className="card play-player" aria-label="Player">
          {opened && openSong && (
            <>
              <Aura id={opened.id} />
              <header className="play-hero">
                <Cover id={opened.id} title={openSong.title} className="cover--large" />
                <div className="play-hero__text">
                  <h1 className="display">{openSong.title}</h1>
                  <p className="muted">{[openSong.artist, openSong.album].filter(Boolean).join(" · ")}</p>
                  <button
                    type="button"
                    className="button button--quiet"
                    title="Opens Songsterr in your browser"
                    onClick={() => openLink(songsterrUrl(`${openSong.artist} ${openSong.title}`))}
                  >
                    <TabIcon />
                    Find the tab
                  </button>
                </div>
              </header>
            </>
          )}
          {!opened && covers.length > 0 && <Aura id={covers[covers.length - 1].id} />}
          {!opened && (
            <div className="play-empty">
              {covers.length > 0 && (
                <div className="play-empty__covers">
                  {covers.map((item) => (
                    <Cover key={item.id} id={item.id} title={item.title} className="cover--large" />
                  ))}
                </div>
              )}
              <h2 className="display">Pick a song and take the solo</h2>
              <p className="muted">
                Slow it down without changing the pitch, loop the hard part and play over it. A new song is prepared on your homeserver first:
                about 3 to 4 minutes per minute of music, and you can close the app while it works.
              </p>
            </div>
          )}
          {opened?.status === "loading" && (
            <div className="play-opening">
              <p className="muted">Getting the song from the server…</p>
              <progress className="play-progress" value={opened.progress} aria-label="Download progress" />
            </div>
          )}
          {opened?.status === "failed" && (
            <div className="alert" role="alert">
              {opened.message}
              <button type="button" className="button" onClick={() => void open(opened.id)}>
                Try again
              </button>
            </div>
          )}
          {opened?.status === "ready" && <Player key={opened.id} bridge={bridge} loaded={opened.loaded} settings={settings} onSettings={setSettings} />}
        </section>
        {state ? (
          <SongList
            state={state}
            openId={opened?.id ?? null}
            busyFile={busyFile}
            onOpen={(id) => void open(id)}
            onPrepare={(file) => void add(file, () => bridge.prepare(file))}
            onUpload={() => void add("upload", () => bridge.upload())}
          />
        ) : (
          <aside className="card play-list">
            <p className="muted">Looking for songs…</p>
          </aside>
        )}
      </div>
    </main>
  );
}

/** The cover's colours, blurred, as light behind the player. */
function Aura({ id }: { id: string }) {
  const url = useCover(id);
  return <div className="play-aura" aria-hidden style={url ? { backgroundImage: `url(${url})` } : undefined} />;
}
