import { useState, type ReactNode } from "react";
import { PlusIcon } from "../../components/icons";
import type { LibraryItem, PlaySong, PlayState } from "./bridge";
import { Cover } from "./Cover";
import { formatTime } from "./transport";

/** About how long the homeserver's GTX 1650 takes per second of music. */
const WORK_PER_SECOND = 3.5;
/** Short lists do not need a search box. */
const FILTER_FROM = 8;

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
  onUpload,
}: {
  state: PlayState;
  openId: string | null;
  busyFile: string | null;
  onOpen: (id: string) => void;
  onPrepare: (file: string) => void;
  onUpload: () => void;
}) {
  const [filter, setFilter] = useState("");
  const wanted = filter.trim().toLowerCase();
  const matches = (item: PlaySong | LibraryItem) => `${item.title} ${item.artist} ${item.album}`.toLowerCase().includes(wanted);
  const long = state.songs.length + state.library.length >= FILTER_FROM;
  const known = new Set(state.songs.map((song) => song.id));
  const waiting = state.library.filter((item) => !known.has(item.id) && matches(item));
  const inProgress = state.songs.filter((song) => song.status !== "ready");
  const ready = state.songs.filter((song) => song.status === "ready" && matches(song)).sort((a, b) => a.title.localeCompare(b.title));
  return (
    <aside className="card play-list" aria-label="Songs">
      {long && <input type="search" className="play-list__filter" aria-label="Filter songs" placeholder="Filter songs" value={filter} onChange={(event) => setFilter(event.target.value)} />}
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
        {ready.length === 0 && <li className="muted">{wanted ? "No match." : "Nothing prepared yet."}</li>}
        {ready.map((song) => (
          <li key={song.id}>
            <button type="button" className="play-song play-song--open" aria-current={song.id === openId || undefined} onClick={() => onOpen(song.id)}>
              <SongText item={song} detail={statusText(song)} />
              <span className="muted num">{formatTime(song.duration)}</span>
            </button>
          </li>
        ))}
      </Section>
      {waiting.length > 0 && (
        <Section title="More on your server" hint="Add one to have its guitar removed.">
          {waiting.map((item) => (
            <li key={item.file} className="play-song">
              <SongText item={item} detail={item.artist} />
              <button
                type="button"
                className="icon-button"
                aria-label={`Remove the guitar from ${item.title}`}
                title="Remove its guitar"
                disabled={busyFile !== null}
                onClick={() => onPrepare(item.file)}
              >
                <PlusIcon />
              </button>
            </li>
          ))}
        </Section>
      )}
      <button type="button" className="button" disabled={busyFile !== null || state.offline} onClick={onUpload}>
        <PlusIcon />
        {busyFile === "upload" ? "Sending…" : "Add a song from this PC"}
      </button>
    </aside>
  );
}

function Section({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <section className="play-list__section">
      <h2 className="section-title">{title}</h2>
      {hint && <p className="muted">{hint}</p>}
      <ul>{children}</ul>
    </section>
  );
}

function SongText({ item, detail }: { item: PlaySong | LibraryItem; detail: string }) {
  return (
    <>
      <Cover id={item.id} title={item.title} />
      <span className="play-song__text">
        <span className="play-song__title">{item.title}</span>
        {detail && <span className="play-song__detail">{detail}</span>}
      </span>
    </>
  );
}
