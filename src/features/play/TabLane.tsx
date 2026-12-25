import { useEffect, useRef, type PointerEvent } from "react";
import type { SongPlayer } from "./player";
import { bendLabel, laneStretches, notesBetween, stringName, type LanePart } from "./tab";
import { formatTime, type Beat, type Loop } from "./transport";

const GAP = 24;
const TOP = 26;
const HEIGHT = TOP + GAP * 5 + 20;
const NAMES_WIDTH = 34;
/** How fast the tab moves on screen, at any speed: a slowed-down song spreads its notes out, so fast runs become readable. */
const PIXELS_PER_SECOND = 170;
/** Where "now" is, as a share of the lane: most of it shows what comes next. */
const NOW = 0.24;

/** The tab scrolling past a fixed "now" line, in time with what you hear. */
export function TabLane({
  player,
  parts,
  beats,
  loop,
  rate,
}: {
  player: SongPlayer;
  parts: LanePart[];
  beats: readonly Beat[];
  loop: Loop | null;
  rate: number;
}) {
  const scaleX = PIXELS_PER_SECOND / rate;
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const dragRef = useRef<{ x: number; position: number } | null>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    const styles = getComputedStyle(canvas);
    const color = (name: string) => styles.getPropertyValue(name).trim();
    const colors = {
      note: color("--text"),
      unsure: color("--text-3"),
      now: color("--accent"),
      ink: color("--accent-ink"),
      staff: color("--staff"),
      line: color("--line"),
      hint: color("--text-2"),
      ground: color("--panel-sunken"),
    };
    const font = (size: number, weight = 600) => `${weight} ${size}px ${styles.fontFamily}`;
    let frame = 0;
    let painted = "";

    const paint = () => {
      frame = requestAnimationFrame(paint);
      const width = canvas.clientWidth;
      const scale = window.devicePixelRatio || 1;
      const position = player.currentPosition;
      const key = `${width}|${scale}|${position.toFixed(4)}`;
      if (key === painted || width === 0) return;
      painted = key;
      canvas.width = Math.round(width * scale);
      canvas.height = Math.round(HEIGHT * scale);
      context.setTransform(scale, 0, 0, scale, 0, 0);
      context.fillStyle = colors.ground;
      context.fillRect(0, 0, width, HEIGHT);
      context.textBaseline = "middle";

      const nowX = Math.round(NAMES_WIDTH + (width - NAMES_WIDTH) * NOW);
      const toX = (time: number) => nowX + (time - position) * scaleX;
      const from = position - nowX / scaleX;
      const to = position + (width - nowX) / scaleX;

      for (const stretch of laneStretches(position, from, to, loop)) {
        const x = (time: number) => toX(time + stretch.shift);
        if (stretch.shift > 0) {
          context.fillStyle = colors.hint;
          context.fillRect(x(stretch.start), TOP - 8, 1, GAP * 5 + 16);
          context.font = font(11);
          context.textAlign = "left";
          context.fillText("Loop", x(stretch.start) + 5, 10);
        }
        for (const { t, first } of beats) {
          if (t < stretch.start || t >= stretch.end) continue;
          context.fillStyle = first ? colors.staff : colors.line;
          context.fillRect(Math.round(x(t)), TOP, first ? 2 : 1, GAP * 5);
        }
        for (const part of parts) {
          const start = Math.max(part.start, stretch.start);
          const end = Math.min(part.end, stretch.end);
          if (end <= start) continue;
          const y = (string: number) => TOP + (part.strings.length - 1 - string) * GAP;
          context.fillStyle = colors.staff;
          part.strings.forEach((_, string) => context.fillRect(x(start), y(string), x(end) - x(start), 1));

          for (const note of notesBetween(part.notes, start, end)) {
            if (stretch.shift > 0 && note.t < stretch.start - 0.05) continue; // rang into the loop from before it
            const sounding = stretch.shift === 0 && note.t <= position && note.end > position;
            const tint = sounding ? colors.now : note.unsure ? colors.unsure : colors.note;
            const left = x(note.t);
            const middle = y(note.string) + 0.5;
            // The tail shows how long it rings.
            context.fillStyle = tint;
            context.globalAlpha = 0.45;
            context.fillRect(left, middle - 1.5, Math.max(0, x(Math.min(note.end, end)) - left - 3), 3);
            context.globalAlpha = 1;
            context.font = font(15, note.unsure ? 450 : 650);
            const label = String(note.fret);
            const wide = context.measureText(label).width + 8;
            context.fillStyle = sounding ? colors.now : colors.ground;
            context.beginPath();
            context.roundRect(left - wide / 2, middle - 10, wide, 20, 6);
            context.fill();
            context.fillStyle = sounding ? colors.ink : tint;
            context.textAlign = "center";
            context.fillText(label, left, middle + 0.5);
            if (note.unsure && !sounding) {
              context.strokeStyle = colors.unsure;
              context.setLineDash([2, 3]);
              context.stroke();
              context.setLineDash([]);
            }
            if (note.bend > 0) {
              context.fillStyle = tint;
              context.font = font(11);
              context.textAlign = "left";
              context.fillText(bendLabel(note.bend), left + wide / 2 + 1, middle - 9);
            }
          }
        }
      }

      if (!parts.some((part) => part.start < to && part.end > position)) {
        context.fillStyle = colors.hint;
        context.font = font(14, 450);
        context.textAlign = "center";
        const next = parts.find((part) => part.start > position);
        context.fillText(next ? `The tab starts at ${formatTime(next.start)}` : "No tab for this part", width / 2, TOP + GAP * 2.5);
      }

      context.fillStyle = colors.now;
      context.fillRect(nowX - 1, TOP - 12, 2, GAP * 5 + 24);

      // String names stay put on the left.
      context.fillStyle = colors.ground;
      context.fillRect(0, 0, NAMES_WIDTH, HEIGHT);
      const strings = (parts.find((part) => part.end > position) ?? parts[parts.length - 1])?.strings ?? [];
      context.fillStyle = colors.hint;
      context.font = font(13);
      context.textAlign = "center";
      strings.forEach((midi, string) => context.fillText(stringName(midi), NAMES_WIDTH / 2, TOP + (strings.length - 1 - string) * GAP + 0.5));
    };
    paint();
    return () => cancelAnimationFrame(frame);
  }, [player, parts, beats, loop, scaleX]);

  const release = (event: PointerEvent<HTMLCanvasElement>) => {
    dragRef.current = null;
    event.currentTarget.releasePointerCapture(event.pointerId);
  };

  return (
    <canvas
      ref={canvasRef}
      className="play-tab__lane"
      style={{ height: HEIGHT }}
      role="img"
      aria-label="Guitar tab, scrolling with the song. Drag to look around while paused."
      onPointerDown={(event) => {
        if (event.button !== 0 || player.isActive) return;
        event.currentTarget.setPointerCapture(event.pointerId);
        dragRef.current = { x: event.clientX, position: player.currentPosition };
      }}
      onPointerMove={(event) => {
        const drag = dragRef.current;
        if (drag && !player.isActive) player.seek(drag.position - (event.clientX - drag.x) / scaleX);
      }}
      onPointerUp={release}
      onPointerCancel={release}
    />
  );
}
