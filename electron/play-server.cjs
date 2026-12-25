// Play Along: talks to the song server on the homeserver (server/play/server.py) and keeps finished songs on this
// PC, so a song only downloads once and still plays when the server is off.
const fs = require("node:fs");
const fsp = require("node:fs/promises");
const path = require("node:path");
const { Readable } = require("node:stream");

const DEFAULT_SERVER = "http://homeserver:8790";
const AUDIO_EXTENSIONS = ["flac", "mp3", "m4a", "aac", "ogg", "opus", "wav", "aif", "aiff", "wma"];
const PARTS = new Set(["backing", "guitar"]);
const HEADERS = { "X-Guitar-Buddy": "1" };

const checkId = (id) => {
  if (!/^[a-z0-9-]{1,80}$/.test(String(id))) throw new Error("Unknown song");
  return id;
};

class PlayServer {
  /** @param {{ url: string, cacheDir: string }} options */
  constructor({ url, cacheDir }) {
    this.url = url.replace(/\/+$/, "");
    this.cacheDir = cacheDir;
    this.downloads = new Map();
  }

  async request(apiPath, options = {}, timeoutMs = 15_000) {
    let response;
    try {
      response = await fetch(this.url + apiPath, {
        ...options,
        headers: { ...HEADERS, ...options.headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
    } catch (cause) {
      const error = new Error("Could not reach the song server. Check that the homeserver and Tailscale are on.", { cause });
      error.offline = true;
      throw error;
    }
    if (!response.ok) {
      const body = await response.json().catch(() => ({}));
      const error = new Error(body.error ?? `The song server answered with an error (${response.status}).`);
      error.status = response.status;
      throw error;
    }
    return response;
  }

  /** Songs and library from the server, or the songs saved on this PC when it cannot be reached. */
  async state() {
    try {
      const state = await (await this.request("/api/state", {}, 8_000)).json();
      return { ...state, offline: false };
    } catch (error) {
      if (!error.offline) throw error;
      return { songs: await this.savedSongs(), library: [], offline: true };
    }
  }

  async savedSongs() {
    const entries = await fsp.readdir(this.cacheDir).catch(() => []);
    const songs = await Promise.all(
      entries.map(async (id) => {
        try {
          const song = JSON.parse(await fsp.readFile(path.join(this.cacheDir, id, "song.json"), "utf8"));
          await Promise.all([...PARTS].map((part) => fsp.access(this.audioFile(song, part))));
          return song;
        } catch {
          return null; // not completely downloaded
        }
      }),
    );
    return songs.filter(Boolean);
  }

  async post(apiPath, body) {
    const response = await this.request(apiPath, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(body),
    });
    return response.json();
  }

  prepare(file) {
    return this.post("/api/songs", { file });
  }

  /** The tab written from the recording. Kept on this PC, so it is there when the server is off. */
  async tab(id) {
    const saved = path.join(`${this.cacheDir}-tabs`, `${checkId(id)}.json`);
    try {
      const tab = await (await this.request(`/api/songs/${id}/tab.json`)).json();
      if (tab.version > 0) {
        await fsp.mkdir(path.dirname(saved), { recursive: true });
        await fsp.writeFile(saved, JSON.stringify(tab));
      }
      return tab;
    } catch (error) {
      if (!error.offline) throw error;
      const tab = await fsp.readFile(saved, "utf8").then(JSON.parse).catch(() => ({ version: 0, parts: [], listened: [] }));
      return { listened: [], ...tab, job: null, offline: true };
    }
  }

  async requestTab(id, request) {
    return this.post(`/api/songs/${checkId(id)}/tab`, request);
  }

  async upload(filePath) {
    const { size } = await fsp.stat(filePath);
    const response = await this.request(
      `/api/uploads?name=${encodeURIComponent(path.basename(filePath))}`,
      {
        method: "POST",
        headers: { "Content-Type": "application/octet-stream", "Content-Length": String(size) },
        body: Readable.toWeb(fs.createReadStream(filePath)),
        duplex: "half",
      },
      15 * 60_000,
    );
    return response.json();
  }

  /** The album cover as a JPEG, or null when the song has none. Kept on this PC. */
  async cover(id) {
    const folder = `${this.cacheDir}-covers`;
    const target = path.join(folder, `${checkId(id)}.jpg`);
    const saved = await fsp.readFile(target).catch(() => null);
    if (saved) return saved;
    try {
      const data = Buffer.from(await (await this.request(`/api/covers/${id}.jpg`)).arrayBuffer());
      await fsp.mkdir(folder, { recursive: true });
      await fsp.writeFile(target, data);
      return data;
    } catch (error) {
      if (error.status === 404 || error.offline) return null;
      throw error;
    }
  }

  audioFile(song, part) {
    return path.join(this.cacheDir, checkId(song.id), `${part}-${Number(song.version)}.flac`);
  }

  /** Song details (with beats) and both audio files, from this PC or downloaded first. */
  async load(id, onProgress = () => {}) {
    checkId(id);
    // Opening the same song twice shares one download.
    const running = this.downloads.get(id);
    if (running) return running;
    const task = this.fetchSong(id, onProgress).finally(() => this.downloads.delete(id));
    this.downloads.set(id, task);
    return task;
  }

  async fetchSong(id, onProgress) {
    const folder = path.join(this.cacheDir, id);
    let song;
    try {
      song = await (await this.request(`/api/songs/${id}/song.json`)).json();
    } catch (error) {
      song = error.offline ? (await this.savedSongs()).find((s) => s.id === id) : null;
      if (!song) throw error;
    }
    await fsp.mkdir(folder, { recursive: true });
    const files = [...PARTS].map((part) => this.audioFile(song, part));
    let step = 0;
    for (const part of PARTS) {
      const base = step++ / PARTS.size;
      await this.download(`/api/songs/${id}/${part}.flac`, this.audioFile(song, part), (done) =>
        onProgress(base + done / PARTS.size),
      );
    }
    await fsp.writeFile(path.join(folder, "song.json"), JSON.stringify(song));
    // Drop audio from an earlier version of this song.
    const keep = new Set([...files.map((f) => path.basename(f)), "song.json"]);
    for (const name of await fsp.readdir(folder)) {
      if (!keep.has(name)) await fsp.rm(path.join(folder, name), { force: true }).catch(() => {});
    }
    const [backing, guitar] = await Promise.all(files.map((file) => fsp.readFile(file)));
    return { song, backing, guitar };
  }

  async download(apiPath, target, onProgress) {
    if (await fsp.access(target).then(() => true, () => false)) return onProgress(1);
    const response = await this.request(apiPath, {}, 15 * 60_000);
    const total = Number(response.headers.get("content-length")) || 0;
    const part = `${target}.part`;
    const file = await fsp.open(part, "w");
    let size = 0;
    try {
      for await (const chunk of response.body) {
        await file.write(chunk);
        size += chunk.length;
        if (total) onProgress(size / total);
      }
    } catch (cause) {
      throw new Error("The download was interrupted. Open the song again to retry.", { cause });
    } finally {
      await file.close();
    }
    if (total && size !== total) throw new Error("The download was interrupted. Open the song again to retry.");
    await fsp.rename(part, target);
  }
}

/** GUITAR_BUDDY_SERVER from the environment or a .env file, else the homeserver's Tailscale name. */
function serverUrl(envFiles) {
  if (process.env.GUITAR_BUDDY_SERVER?.trim()) return process.env.GUITAR_BUDDY_SERVER.trim();
  for (const file of envFiles) {
    try {
      const match = /^GUITAR_BUDDY_SERVER=(.*)$/m.exec(fs.readFileSync(file, "utf8"));
      if (match?.[1].trim()) return match[1].trim();
    } catch {
      // Missing file: try the next one.
    }
  }
  return DEFAULT_SERVER;
}

module.exports = { PlayServer, serverUrl, AUDIO_EXTENSIONS };
