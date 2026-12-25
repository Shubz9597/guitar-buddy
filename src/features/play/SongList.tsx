import type { LibraryItem, PlaySong, PlayState } from "./bridge";
import { formatTime } from "./transport";

/** About how long the homeserver's GTX 1650 takes per second of music. */
const WORK_PER_SECOND = 3.5;

function statusText(song: PlaySong): string {
  if (song.status === "queued") return "Waiting for its turn";
  if (song.status === "failed") return song.error ?? "Failed";
  if (song.status === "ready") return song.artist;
  const minutes = Math.ceil((song.duration * WORK_PER_SECOND * (1 - song.progress)) / 60);
  return `Removing guitar ${Math.round(song.progress * 100)}% · about ${minutes} min left`;
}

export function SongList({
  state,
  openId,
  busyFile,
  onOpen,
  onPrepare,
}: {
  state: PlayState;
  openId: string | null;
  busyFile: string | null;
  onOpen: (id: string) => void;
  onPrepare: (file: string) => void;
}) {
  const known = new Set(state.songs.map((song) => song.id));
  const waiting = state.library.filter((item) => !known.has(item.id));
  const inProgress = state.songs.filter((song) => song.status !== "ready");
  const ready = state.songs.filter((song) => song.status === "ready").sort((a, b) => a.title.localeCompare(b.title));
  return (
    <aside className="card play-list" aria-label="Songs">
      {inProgress.length > 0 && (
        <Section title="In progress">
          {inProgress.map((song) => (
            <li key={song.id} className="play-song" data-status={song.status}>
              <SongText item={song} detail={statusText(song)} />
              {song.status === "failed" && (
                <button type="button" className="button" disabled={busyFile !== null} onClick={() => onPrepare(song.file)}>
                  Try again
                </button>
              )}
              {song.status === "working" && <progress className="play-progress" value={song.progress} aria-label={`${song.title} progress`} />}
            </li>
          ))}
        </Section>
      )}
      <Section title="Ready to play">
        {ready.length === 0 && <li className="play-muted">No songs yet.</li>}
        {ready.map((song) => (
          <li key={song.id}>
            <button type="button" className="play-song play-song--open" aria-current={song.id === openId || undefined} onClick={() => onOpen(song.id)}>
              <SongText item={song} detail={statusText(song)} />
              <span className="play-muted num">{formatTime(song.duration)}</span>
            </button>
          </li>
        ))}
      </Section>
      {waiting.length > 0 && (
        <Section title="On your server">
          {waiting.map((item) => (
            <li key={item.file} className="play-song">
              <SongText item={item} detail={item.artist} />
              <button type="button" className="button" disabled={busyFile !== null} onClick={() => onPrepare(item.file)}>
                {busyFile === item.file ? "Adding…" : "Remove guitar"}
              </button>
            </li>
          ))}
        </Section>
      )}
    </aside>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="play-list__section">
      <h2 className="label">{title}</h2>
      <ul>{children}</ul>
    </section>
  );
}

function SongText({ item, detail }: { item: PlaySong | LibraryItem; detail: string }) {
  return (
    <span className="play-song__text">
      <span className="play-song__title">{item.title}</span>
      {detail && <span className="play-song__detail">{detail}</span>}
    </span>
  );
}
