import { useEffect, useRef, useState, type PointerEvent } from "react";
import { PEAKS_PER_SECOND, type SongPlayer } from "./player";
import { clampLoop, formatTime, MIN_LOOP, viewWindow, type Loop } from "./transport";

const HEIGHT = 132;
const RULER = 20;
const DRAG_PX = 5;
const RULER_STEPS = [1, 2, 5, 10, 15, 30, 60, 120, 300];

/**
 * The song over time: grey is the backing, orange the original guitar (so a
 * solo is easy to spot). Click to jump, drag to choose a loop.
 */
export function Waveform({
  player,
  loop,
  span,
  onSeek,
  onLoop,
}: {
  player: SongPlayer;
  loop: Loop | null;
  /** Seconds on screen; null shows the whole song. */
  span: number | null;
  onSeek: (position: number) => void;
  onLoop: (loop: Loop) => void;
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const viewRef = useRef<Loop>({ start: 0, end: player.duration });
  // The drag lives in a ref: a quick drag can end before React has drawn it.
  const dragRef = useRef<{ x: number; time: number; loop: Loop | null } | null>(null);
  const [draft, setDraft] = useState<Loop | null>(null);
  const shown = draft ?? loop;

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const color = (name: string) => getComputedStyle(canvas).getPropertyValue(name).trim();
    const colors = { backing: "#625d58", guitar: color("--accent"), text: color("--text-3"), line: color("--line"), head: color("--text") };
    let frame = 0;
    let painted = "";

    const paint = () => {
      frame = requestAnimationFrame(paint);
      const width = canvas.clientWidth;
      const scale = window.devicePixelRatio || 1;
      const position = player.currentPosition;
      // Hold the view still while a loop is being dragged.
      const view = dragRef.current ? viewRef.current : viewWindow(position, player.duration, span);
      const toX = (time: number) => ((time - view.start) / (view.end - view.start)) * width;
      const headX = Math.round(toX(position) * scale) / scale;
      const key = `${width}|${scale}|${headX}|${view.start}|${view.end}`;
      if (key === painted || width === 0) return;
      painted = key;
      viewRef.current = view;

      canvas.width = Math.round(width * scale);
      canvas.height = Math.round((HEIGHT + RULER) * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.clearRect(0, 0, width, HEIGHT + RULER);

      if (shown) {
        context.fillStyle = "rgb(255 138 61 / 13%)";
        context.fillRect(toX(shown.start), 0, toX(shown.end) - toX(shown.start), HEIGHT);
      }

      const middle = HEIGHT / 2;
      const perPixel = ((view.end - view.start) * PEAKS_PER_SECOND) / width;
      const drawPeaks = (values: Float32Array, fill: string) => {
        context.fillStyle = fill;
        for (let x = 0; x < width; x += 1) {
          const from = Math.floor(view.start * PEAKS_PER_SECOND + x * perPixel);
          const to = Math.max(from + 1, Math.floor(view.start * PEAKS_PER_SECOND + (x + 1) * perPixel));
          let peak = 0;
          for (let i = from; i < to && i < values.length; i += 1) peak = Math.max(peak, values[i]);
          const half = Math.max(0.5, peak * (middle - 4));
          context.fillRect(x, middle - half, 1, half * 2);
        }
      };
      drawPeaks(player.backingPeaks, colors.backing);
      context.globalAlpha = 0.75;
      drawPeaks(player.guitarPeaks, colors.guitar);
      context.globalAlpha = 1;

      if (shown) {
        context.fillStyle = colors.guitar;
        for (const edge of [shown.start, shown.end]) context.fillRect(toX(edge) - 1, 0, 2, HEIGHT);
      }

      context.font = `11px ${getComputedStyle(canvas).fontFamily}`;
      context.textBaseline = "middle";
      const step = RULER_STEPS.find((s) => (s / (view.end - view.start)) * width >= 64) ?? 600;
      for (let time = Math.ceil(view.start / step) * step; time <= view.end; time += step) {
        const x = toX(time);
        context.fillStyle = colors.line;
        context.fillRect(x, HEIGHT, 1, 5);
        if (x + 30 > width) break;
        context.fillStyle = colors.text;
        context.fillText(formatTime(time), x + 4, HEIGHT + RULER / 2 + 2);
      }

      context.fillStyle = colors.head;
      context.fillRect(headX - 1, 0, 2, HEIGHT);
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [player, shown, span]);

  const timeAt = (event: PointerEvent<HTMLCanvasElement>) => {
    const box = event.currentTarget.getBoundingClientRect();
    const { start, end } = viewRef.current;
    const share = Math.min(1, Math.max(0, (event.clientX - box.left) / box.width));
    return start + share * (end - start);
  };

  return (
    <canvas
      ref={canvasRef}
      className="play-wave"
      style={{ height: HEIGHT + RULER }}
      role="img"
      aria-label="Song waveform. Click to jump, drag to choose a loop."
      onPointerDown={(event) => {
        if (event.button !== 0) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = { x: event.clientX, time: timeAt(event), loop: null };
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (!drag || (!drag.loop && Math.abs(event.clientX - drag.x) < DRAG_PX)) return;
        const time = timeAt(event);
        drag.loop = { start: Math.min(drag.time, time), end: Math.max(drag.time, time) };
        setDraft(drag.loop);
      }}
      onPointerUp={(event) => {
        const drag = dragRef.current;
        dragRef.current = null;
        if (!drag) return;
        if (!drag.loop) onSeek(drag.time);
        else if (drag.loop.end - drag.loop.start >= MIN_LOOP / 4) {
          const chosen = clampLoop(drag.loop, player.duration);
          if (chosen) onLoop(chosen);
        }
        setDraft(null);
        event.currentTarget.releasePointerCapture(event.pointerId);
      }}
      onPointerCancel={() => {
        dragRef.current = null;
        setDraft(null);
      }}
    />
  );
}
