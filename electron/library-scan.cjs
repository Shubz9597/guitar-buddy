// Walks the player's capture folders for NAM captures (.nam) and cab IRs
// (.wav). Only metadata is read: a capture's "metadata" object and a WAV's
// header (sample rate, length), so recordings can be told apart from IRs.
// Shared by the desktop app (main.cjs) and scripts/tone-cli.ts.

const fsp = require("node:fs/promises");
const path = require("node:path");

const MAX_FILES = 8000;
const MAX_DEPTH = 8;
const IR_MAX_BYTES = 2_000_000;
const SKIP_DIRS = /^(\.|node_modules$|peaks$|backups$)/i;

/** Sample rate and length from a WAV header, or null if it is not a WAV. */
async function wavInfo(file) {
  const handle = await fsp.open(file, "r");
  try {
    const buffer = Buffer.alloc(65536);
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    const b = buffer.subarray(0, bytesRead);
    if (b.length < 12 || b.toString("ascii", 0, 4) !== "RIFF" || b.toString("ascii", 8, 12) !== "WAVE") return null;
    let sampleRate;
    let byteRate;
    let dataBytes;
    for (let off = 12; off + 8 <= b.length; ) {
      const id = b.toString("ascii", off, off + 4);
      const size = b.readUInt32LE(off + 4);
      if (id === "fmt " && off + 16 <= b.length) {
        sampleRate = b.readUInt32LE(off + 12);
        byteRate = b.readUInt32LE(off + 16);
      } else if (id === "data") {
        dataBytes = size;
        break;
      }
      off += 8 + size + (size % 2);
    }
    if (!sampleRate) return null;
    return { sampleRate, seconds: byteRate && dataBytes !== undefined ? dataBytes / byteRate : undefined };
  } finally {
    await handle.close();
  }
}

async function namMeta(file) {
  try {
    const json = JSON.parse(await fsp.readFile(file, "utf8"));
    const meta = json && typeof json.metadata === "object" && json.metadata ? json.metadata : {};
    const keep = {};
    for (const key of ["gear_make", "gear_model", "gear_type", "t3k_gear", "tone_type", "gain", "loudness", "name", "input_level_dbu", "weights_hash"]) {
      if (meta[key] !== undefined && meta[key] !== null) keep[key] = meta[key];
    }
    return keep;
  } catch {
    return {};
  }
}

/** Returns { folders, files } for buildLibrary() in src/features/tone/library.ts. */
async function scanLibrary(folders) {
  const files = [];
  const walk = async (dir, depth) => {
    if (depth > MAX_DEPTH || files.length >= MAX_FILES) return;
    let entries;
    try {
      entries = await fsp.readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (files.length >= MAX_FILES) return;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        if (!SKIP_DIRS.test(entry.name)) await walk(full, depth + 1);
        continue;
      }
      const ext = path.extname(entry.name).toLowerCase();
      if (ext === ".nam") {
        files.push({ path: full, type: "nam", meta: await namMeta(full) });
      } else if (ext === ".wav") {
        try {
          if ((await fsp.stat(full)).size > IR_MAX_BYTES) continue; // a recording, not an IR
          const info = await wavInfo(full);
          if (info) files.push({ path: full, type: "wav", ...info });
        } catch {
          // Unreadable file: skip it.
        }
      }
    }
  };
  const existing = [];
  for (const folder of folders) {
    try {
      if ((await fsp.stat(folder)).isDirectory()) existing.push(folder);
    } catch {
      // Folder gone (unplugged drive): skip it.
    }
  }
  for (const folder of existing) await walk(folder, 0);
  return { folders: existing, files };
}

module.exports = { scanLibrary };
