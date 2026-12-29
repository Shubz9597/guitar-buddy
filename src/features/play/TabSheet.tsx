import { useEffect, useMemo, useRef, useState, type PointerEvent } from "react";
import { createSheetApi, showTrack, type AlphaTabApi, type Score } from "../tabs/engine";
import { parseTab } from "../tabs/score";
import type { SongPlayer } from "./player";
import { barAround, boxesFor, cursorAt, playingOf, stopsFor } from "./sheet";
import { playedBeats } from "./tabFile";
import type { Loop } from "./transport";

/** Space above the row that is playing. */
const ABOVE = 14;
/** A second press this soon and this close is a double click, even when the page moved in between. */
const AGAIN_MS = 500;
const AGAIN_PX = 6;

/** A tab file drawn as sheet music, with a cursor that follows the recording. Mount it with key={song id}. */
export default function TabSheet({
  player,
  file,
  track,
  songTime,
  loop,
  onLoop,
}: {
  player: SongPlayer;
  file: Uint8Array;
  /** Index in the file. */
  track: number;
  /** Song time of a place in the tab; null while it is not lined up yet. */
  songTime: ((x: number) => number) | null;
  loop: Loop | null;
  onLoop: (loop: Loop) => void;
}) {
  const scrollerRef = useRef<HTMLDivElement>(null);
  const sheetRef = useRef<HTMLDivElement>(null);
  const cursorRef = useRef<HTMLDivElement>(null);
  const [drawing, setDrawing] = useState<{ api: AlphaTabApi; score: Score } | null>(null);
  // Counts the finished drawings: the places change with the part and the width of the window.
  const [drawn, setDrawn] = useState(0);
  const [failed, setFailed] = useState(false);
  const pressRef = useRef({ time: -Infinity, x: 0, y: 0, at: -1 });
  const [drag, setDrag] = useState<{ from: number; to: number } | null>(null);

  useEffect(() => {
    const api = createSheetApi(sheetRef.current!, scrollerRef.current!);
    api.postRenderFinished.on(() => setDrawn((count) => count + 1));
    api.error.on(() => setFailed(true));
    try {
      setDrawing({ api, score: parseTab(file) });
    } catch {
      setFailed(true);
    }
    return () => {
      api.destroy();
      setDrawing(null);
    };
  }, [file]);

  useEffect(() => {
    if (drawing) showTrack(drawing.api, drawing.score.tracks[track], "tab");
  }, [drawing, track]);

  const played = useMemo(
    () => (drawing && songTime ? playedBeats(drawing.score, track).map(({ x, beat }) => ({ t: songTime(x), beat })) : []),
    [drawing, track, songTime],
  );
  const stops = useMemo(() => {
    const places = drawing?.api.boundsLookup;
    return drawn > 0 && places ? stopsFor(played, (beat) => places.findBeat(beat)) : [];
  }, [drawing, drawn, played]);

  useEffect(() => {
    const cursor = cursorRef.current!;
    const scroller = scrollerRef.current!;
    let frame = 0;
    let shown = NaN;
    let row = NaN;
    const follow = () => {
      frame = requestAnimationFrame(follow);
      const position = player.currentPosition;
      if (position === shown) return;
      const place = cursorAt(stops, position);
      cursor.hidden = !place;
      if (!place) return;
      cursor.style.transform = `translate(${place.x}px, ${place.y}px)`;
      cursor.style.height = `${place.h}px`;
      // Gliding only to a row that is in view already: a long glide would lag behind the song.
      const near = Math.abs(place.y - ABOVE - scroller.scrollTop) < scroller.clientHeight;
      if (place.y !== row) scroller.scrollTo({ top: place.y - ABOVE, behavior: near ? "smooth" : "auto" });
      row = place.y;
      shown = position;
    };
    follow();
    return () => cancelAnimationFrame(frame);
  }, [player, stops]);

  const beatAt = (event: PointerEvent) => {
    const box = sheetRef.current!.getBoundingClientRect();
    const beat = drawing?.api.boundsLookup?.getBeatAtPos(event.clientX - box.left, event.clientY - box.top);
    return beat ? playingOf(played, beat, player.currentPosition) : -1;
  };
  const stretch = ({ from, to }: { from: number; to: number }): Loop => {
    const last = Math.max(from, to);
    return { start: played[Math.min(from, to)].t, end: played[last + 1]?.t ?? player.duration };
  };
  const marked = drag && drag.from !== drag.to ? stretch(drag) : loop;

  if (failed) {
    return (
      <div className="alert" role="alert">
        This tab could not be drawn.
      </div>
    );
  }
  return (
    <div className="play-sheet" ref={scrollerRef}>
      <div
        className="play-sheet__page"
        role="img"
        aria-label="Guitar tab, following the song. Click a note to go there, drag to loop, or double-click a bar to loop it."
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          const { timeStamp: time, clientX: x, clientY: y } = event;
          const last = pressRef.current;
          const again = time - last.time < AGAIN_MS && Math.hypot(x - last.x, y - last.y) < AGAIN_PX;
          const at = again ? last.at : beatAt(event);
          pressRef.current = { time, x, y, at };
          if (at < 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          setDrag({ from: at, to: at });
        }}
        onPointerMove={(event) => {
          if (!drag) return;
          const to = beatAt(event);
          if (to >= 0 && to !== drag.to) setDrag({ ...drag, to });
        }}
        onPointerUp={() => {
          if (!drag) return;
          setDrag(null);
          if (drag.from === drag.to) player.seek(played[drag.from].t);
          else onLoop(stretch(drag));
        }}
        onDoubleClick={() => {
          const { at } = pressRef.current;
          if (at < 0) return;
          onLoop(stretch(barAround(played, at, (beat, next) => beat !== next && beat.voice.bar === next.voice.bar && next.playbackStart >= beat.playbackStart)));
        }}
        onPointerCancel={() => setDrag(null)}
      >
        {marked && boxesFor(stops, marked).map((box, i) => (
          <div key={i} className="play-sheet__loop" style={{ left: box.x, top: box.y, width: box.w, height: box.h }} />
        ))}
        {drawn === 0 && <p className="muted play-sheet__wait">Drawing the tab…</p>}
        <div ref={sheetRef} />
        <div ref={cursorRef} className="play-sheet__cursor" hidden />
      </div>
    </div>
  );
}
