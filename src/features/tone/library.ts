// The player's own capture library: NAM captures (.nam) of real amps and
// pedals and cab impulse responses (.wav) in folders they choose. The
// researcher is shown a compact list with short ids ("c12", "i3"); recipes
// that use Gateway or NeuralAmpModeler name a capture and IR from it, and the
// REAPER script loads those files into the plugin.

import type { FxBlock, ToneRecipe } from "./recipe.ts";

/** One file as the desktop side found it (see electron/library-scan.cjs). */
export interface RawLibraryFile {
  path: string;
  type: "nam" | "wav";
  /** The capture's "metadata" object (tone3000 writes gear and gain here). */
  meta?: Record<string, unknown>;
  sampleRate?: number;
  seconds?: number;
}

export interface RawLibrary {
  folders: string[];
  files: RawLibraryFile[];
}

/** "amp": amp or preamp only, needs a cab IR after it; "full rig": cab and mic included. */
export type CaptureKind = "amp" | "full rig" | "cab" | "pedal" | "unknown";

export interface Capture {
  id: string;
  path: string;
  name: string;
  /** Make and model from the capture's metadata, or its folder name. */
  gear: string;
  kind: CaptureKind;
  /** How saturated the capture is, 0 (clean) to 1 (heavily distorted), as NAM measures it. */
  drive?: number;
}

export interface Ir {
  id: string;
  path: string;
  /** Name inside its pack, without sample-rate and length folders. */
  name: string;
  pack: string;
}

export interface CaptureLibrary {
  folders: string[];
  captures: Capture[];
  irs: Ir[];
}

export const emptyLibrary = (): CaptureLibrary => ({ folders: [], captures: [], irs: [] });

/** Plugins that play captures and IRs from the library. */
export const isLoader = (fx: string) => /NeuralAmpModeler|Gateway/i.test(fx);

const parts = (path: string) => path.split(/[\\/]+/).filter(Boolean);
const baseName = (path: string) => (parts(path).at(-1) ?? path).replace(/\.[^.]+$/, "");
export const fileName = baseName;

// Folder names that say how a file was rendered, not what it is.
const TECHNICAL = /^(\d+(\.\d+)?\s*(k(hz)?)?|\d+\s*(ms|samples?)|mono|stereo|wavs?|irs?|impulses?|24[- ]?bit|16[- ]?bit|32[- ]?bit( float)?|no-?ts|ts)$/i;
// Container folders that hold many packs.
const CONTAINER = /^((fx|effects?) ?chains?|irs?|impulses?( responses)?|cabs?|cab irs|nam( models)?|captures?|models|downloads?)$/i;
const LEGACY = /legacy|inferior|old|deprecated/i;

function underRoot(path: string, folders: string[]): string[] {
  const p = parts(path);
  const root = folders
    .map(parts)
    .filter((f) => f.every((seg, i) => p[i]?.toLowerCase() === seg.toLowerCase()))
    .sort((a, b) => b.length - a.length)[0];
  return p.slice(root ? root.length : 0, -1);
}

function captureKind(meta: Record<string, unknown> | undefined, path: string): CaptureKind {
  // The file name wins when it says so: tone3000 templates often leave gear_type at "amp".
  const name = baseName(path).toLowerCase();
  if (/no[ _-]?cab|\bdi\b|di[ _]capture|preamp/.test(name)) return "amp";
  if (/full[ _-]?rig|sm57|r-?121|\+ ?room|room only/.test(name)) return "full rig";
  if (/\bcab\b/.test(name)) return "cab";
  const type = String(meta?.gear_type ?? meta?.t3k_gear ?? "").toLowerCase();
  if (type.includes("cab")) return type.includes("amp") ? "full rig" : "cab";
  if (type.includes("pedal") && !type.includes("amp")) return "pedal";
  if (type.includes("amp")) return "amp";
  if (/pedal|drive|fuzz|boost|ts808|ts9|klon/.test(name) && !/amp|twin|fender|marshall|mesa/.test(name)) return "pedal";
  return "unknown";
}

function gearName(meta: Record<string, unknown> | undefined, folder: string[]): string {
  // Template placeholders ("tz-make", "tz-model") say nothing.
  const field = (v: unknown) => (typeof v === "string" && !/^(tz-|unknown$|n\/a$)/i.test(v.trim()) ? v.trim() : "");
  const make = field(meta?.gear_make);
  const model = field(meta?.gear_model);
  if (model && make && !model.toLowerCase().includes(make.toLowerCase())) return `${make} ${model}`;
  if (model || make) return model || make;
  return folder.filter((f) => !CONTAINER.test(f)).at(-1) ?? "Unsorted";
}

/** IR variants that differ only by sample rate or length: keep 48 kHz, short, newest. */
function irRank(file: RawLibraryFile): number {
  const rate = file.sampleRate ?? 0;
  let score = rate === 48000 ? 0 : rate === 44100 ? 1 : 2;
  if (LEGACY.test(file.path)) score += 10;
  if (/500\s*ms|1000\s*ms/i.test(file.path)) score += 0.5;
  return score;
}

export function buildLibrary(raw: RawLibrary): CaptureLibrary {
  // The same capture copied into two folders is listed once.
  const seenCaptures = new Set<string>();
  const captures = raw.files
    .filter((f) => f.type === "nam")
    .sort((a, b) => a.path.localeCompare(b.path, undefined, { numeric: true }))
    .filter((f) => {
      const key = typeof f.meta?.weights_hash === "string" ? f.meta.weights_hash : `${baseName(f.path).toLowerCase()}|${String(f.meta?.loudness ?? "")}`;
      if (seenCaptures.has(key)) return false;
      seenCaptures.add(key);
      return true;
    })
    .map((f, i): Capture => {
      const folder = underRoot(f.path, raw.folders);
      const drive = typeof f.meta?.gain === "number" ? Math.round(f.meta.gain * 100) / 100 : undefined;
      return { id: `c${i + 1}`, path: f.path, name: baseName(f.path), gear: gearName(f.meta, folder), kind: captureKind(f.meta, f.path), drive };
    });

  // An IR is short; anything longer is a recording that happens to be a .wav.
  const wavs = raw.files.filter((f) => f.type === "wav" && (f.seconds === undefined || f.seconds <= 2));
  const variants = new Map<string, RawLibraryFile & { pack: string; name: string }>();
  for (const f of wavs) {
    const folder = underRoot(f.path, raw.folders);
    const meaningful = folder.filter((seg) => !TECHNICAL.test(seg));
    const packIndex = meaningful.findIndex((seg) => !CONTAINER.test(seg));
    const pack = packIndex >= 0 ? meaningful[packIndex] : meaningful.at(-1) ?? "IRs";
    const inner = packIndex >= 0 ? meaningful.slice(packIndex + 1) : [];
    const name = [...inner, baseName(f.path)].join(" / ");
    const key = `${pack}|${name}`.toLowerCase();
    const current = variants.get(key);
    if (!current || irRank(f) < irRank(current)) variants.set(key, { ...f, pack, name });
  }
  const irs = [...variants.values()]
    .sort((a, b) => a.pack.localeCompare(b.pack) || a.name.localeCompare(b.name, undefined, { numeric: true }))
    .map((f, i): Ir => ({ id: `i${i + 1}`, path: f.path, name: f.name, pack: f.pack }));

  return { folders: raw.folders, captures, irs };
}

const KIND_TEXT: Record<CaptureKind, string> = {
  amp: "amp only: needs a cab IR",
  "full rig": "full rig: cab and mic included, no IR",
  cab: "cab only: load it in a second Gateway after an amp-only capture, in place of an IR",
  pedal: "pedal: put it before an amp",
  unknown: "unknown type: check the name",
};

/** Up to `max` items spread across the list, skipping legacy ones when possible. */
function sample<T extends { path: string }>(items: T[], max: number): T[] {
  const fresh = items.filter((i) => !LEGACY.test(i.path));
  const pool = fresh.length >= Math.min(max, items.length) ? fresh : items;
  if (pool.length <= max) return pool;
  return Array.from({ length: max }, (_, k) => pool[Math.floor((k * pool.length) / max)]);
}

/** The library as the researcher sees it: captures grouped by gear, IRs by pack. */
export function libraryPrompt(lib: CaptureLibrary, { capturesPerGear = 40, irsPerPack = 14 } = {}): string {
  if (!lib.captures.length && !lib.irs.length) return "";
  const lines: string[] = [];
  const byGear = new Map<string, Capture[]>();
  for (const c of lib.captures) byGear.set(`${c.gear}|${c.kind}`, [...(byGear.get(`${c.gear}|${c.kind}`) ?? []), c]);
  if (byGear.size) lines.push("Captures (id name, drive 0 = clean .. 1 = heavily distorted):");
  for (const group of byGear.values()) {
    lines.push(`- ${group[0].gear} (${KIND_TEXT[group[0].kind]}):`);
    const shown = sample(group, capturesPerGear);
    for (const c of shown) lines.push(`    ${c.id} ${c.name}${c.drive !== undefined ? `, drive ${c.drive.toFixed(2)}` : ""}`);
    if (shown.length < group.length) lines.push(`    (${group.length - shown.length} more like these not listed)`);
  }
  const byPack = new Map<string, Ir[]>();
  for (const ir of lib.irs) byPack.set(ir.pack, [...(byPack.get(ir.pack) ?? []), ir]);
  if (byPack.size) lines.push("Cab IRs (id name), by pack:");
  for (const [pack, irs] of byPack) {
    lines.push(`- ${pack}:`);
    const shown = sample(irs, irsPerPack);
    for (const ir of shown) lines.push(`    ${ir.id} ${ir.name}`);
    if (shown.length < irs.length) lines.push(`    (${irs.length - shown.length} more in this pack not listed)`);
  }
  return lines.join("\n");
}

/** Amp-sim plugins that hold an amp and cab besides their pedals. */
const isAmpSim = (fx: string) => /Archetype|Neural DSP/i.test(fx);
/** "Active Amps", "Active Amp Section", "Cab Active", "Active Cab Section"; not "Cab 1 Active". */
const switchFor = (name: string, part: "amp" | "cab") => {
  const key = name.toLowerCase().replace(/[^a-z0-9 ]/g, "");
  return /\bactive\b/.test(key) && new RegExp(`\\b${part}s?\\b`).test(key) && !/\d/.test(key);
};
const isOff = (value: number | string) => value === 0 || /^(inactive|off|0(\.0+)?)$/i.test(String(value).trim());

/** Finds a library file by id ("c12"), full path, or unique file name. */
function lookup<T extends { id: string; path: string }>(items: T[], ref: string): T | undefined {
  const r = ref.trim();
  const lower = r.toLowerCase();
  const byId = items.find((i) => i.id.toLowerCase() === lower);
  if (byId) return byId;
  const norm = (p: string) => parts(p).join("/").toLowerCase();
  const byPath = items.find((i) => norm(i.path) === norm(r));
  if (byPath) return byPath;
  const byName = items.filter((i) => baseName(i.path).toLowerCase() === baseName(r).toLowerCase());
  return byName.length === 1 ? byName[0] : undefined;
}

/**
 * Turns the ids a recipe names into file paths, and lists what is wrong:
 * unknown ids, files on a plugin that cannot load them, a loader with no
 * capture, an amp-only capture with no cab after it.
 */
export function resolveLibrary(recipe: ToneRecipe, lib: CaptureLibrary): { recipe: ToneRecipe; problems: string[] } {
  const problems: string[] = [];
  const sections = recipe.sections.map((section, i) => ({
    ...section,
    chain: section.chain.map((block, j): FxBlock => {
      const where = `sections[${i}] "${section.name}" chain[${j}]`;
      if (!isLoader(block.plugin)) {
        if (block.capture || block.ir) problems.push(`${where}: only Gateway or NeuralAmpModeler can load "capture" and "ir"; remove them from "${block.plugin}"`);
        const loaderLater = section.chain.slice(j + 1).some((b) => isLoader(b.plugin));
        if (loaderLater && isAmpSim(block.plugin)) {
          const on = (part: "amp" | "cab") => !block.params.some((p) => switchFor(p.name, part) && isOff(p.value));
          const left = (["amp", "cab"] as const).filter(on);
          if (left.length) {
            problems.push(`${where}: "${block.plugin}" comes before Gateway, so it is a pedal only: switch its ${left.join(" and ")} off (for Nolly "Active Amps" = "Inactive", "Cab Active" = "Inactive")`);
          }
        }
        return block;
      }
      const next: FxBlock = { ...block };
      const capture = block.capture ? lookup(lib.captures, block.capture) : undefined;
      if (!block.capture) problems.push(`${where}: "${block.plugin}" needs "capture": an id from the player's captures`);
      else if (!capture) problems.push(`${where}: capture "${block.capture}" is not in the player's captures; use an id like c1 from the list`);
      else next.capture = capture.path;
      const ir = block.ir ? lookup(lib.irs, block.ir) : undefined;
      if (block.ir && !ir) problems.push(`${where}: IR "${block.ir}" is not in the player's IRs; use an id like i1 from the list`);
      else if (ir) next.ir = ir.path;
      const cabLater = section.chain.slice(j + 1).some((b) => b.kind === "cab" || (isLoader(b.plugin) && b.ir));
      if (capture?.kind === "amp" && !ir && !cabLater) {
        problems.push(`${where}: capture ${capture.id} is amp only, so add "ir" with a cab IR id (or a cab block after it)`);
      }
      if (capture?.kind === "full rig" && ir) {
        problems.push(`${where}: capture ${capture.id} already includes a cab; remove "ir" so the cab is not doubled`);
      }
      return next;
    }),
  }));
  return { recipe: { ...recipe, sections }, problems };
}

/** The library entry a recipe's path points at, for showing names in the app. */
export const captureFor = (lib: CaptureLibrary, path: string) => lib.captures.find((c) => c.path === path);
