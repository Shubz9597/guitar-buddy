"""Play Along server: turns a song into a backing track (guitar removed) + the guitar on its own.

Stdlib only. Runs in the guitar-buddy-play container (see run.sh) on the homeserver; the desktop app talks to it
over Tailscale. One job at a time: separate.py and tab.py do the audio work in a subprocess, so its memory is freed
after every job.

    GET  /api/state                     songs (ready, queued, working, failed) + the music library
    POST /api/songs        {"file": f}  make a backing track for a library file (or retry a failed one)
    POST /api/uploads?name=song.mp3     same, for a file sent in the request body
    GET  /api/songs/<id>/song.json      details incl. beats
    GET  /api/songs/<id>/backing.flac | guitar.flac
    POST /api/songs/<id>/tab            {"start", "end", "goal"}: "listen" to one part, to line up the player's own tab, or
                                        "write" its tab (then also "kind", "tuning", "channel"). Only ever on request.
    GET  /api/songs/<id>/tab.json       what was heard and written so far (in song time) and the running job
    GET  /api/covers/<id>.jpg           album cover from the song file (songs and library), 404 without one

backing + guitar = the original song, sample for sample, so the app's guitar slider can bring it back.
"""

from __future__ import annotations

import hashlib
import json
import math
import os
import re
import shutil
import subprocess
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, unquote, urlsplit

HERE = Path(__file__).resolve().parent
AUDIO_EXTENSIONS = {".flac", ".mp3", ".m4a", ".aac", ".ogg", ".opus", ".wav", ".aif", ".aiff", ".wma"}
MAX_UPLOAD = 400 * 1024 * 1024
MIN_SECONDS, MAX_SECONDS = 5, 25 * 60
UPLOAD_PREFIX = "upload:"
LIBRARY_PREFIX = "library:"  # files in the music server's own library folder, next to its downloads folder
SCAN_SECONDS = 4  # reading tags takes ~0.4 s per new song and the app gives up on a list after 8 s
SONG_ID = re.compile(r"^[a-z0-9-]{1,80}$")
MIN_TAB_SECONDS, MAX_TAB_SECONDS = 2, 12 * 60
TAB_CHOICES = {"goal": ("write", "listen"), "kind": ("lead", "riff"), "channel": ("both", "left", "right"),
               "tuning": ("standard", "eb-standard", "drop-d", "d-standard", "drop-c", "dadgad", "open-d")}
STEMS = ("backing.flac", "guitar.flac")
# What the app needs for its list; beats stay in song.json.
LIST_FIELDS = ("id", "file", "title", "artist", "album", "duration", "status", "progress", "error", "tempo", "version")


class UserError(Exception):
    """A problem the app should show as it is."""


def song_id(file: str, title: str) -> str:
    slug = re.sub(r"[^a-z0-9]+", "-", title.lower()).strip("-")[:40].strip("-") or "song"
    return f"{slug}-{hashlib.sha1(file.encode()).hexdigest()[:8]}"


def clean_upload_name(name: str) -> str:
    """A plain file name (no folders, no control characters) with an audio extension."""
    name = re.sub(r"[\x00-\x1f\x7f]", "", name.replace("\\", "/").split("/")[-1]).strip().lstrip(".")
    stem, ext = os.path.splitext(name)
    if ext.lower() not in AUDIO_EXTENSIONS or not stem.strip():
        raise UserError("That is not an audio file this server can read.")
    return stem.strip()[:120] + ext.lower()


def extract_cover(source: Path, target: Path):
    """Writes the picture inside an audio file as a small JPEG. Fails without one."""
    subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(source), "-map", "0:v:0", "-frames:v", "1",
                    "-vf", "scale='min(600,iw)':-2", "-f", "mjpeg", "-q:v", "3", str(target)],
                   capture_output=True, timeout=60, check=True)


def probe(path: Path) -> dict:
    """Duration and tags via ffprobe."""
    out = subprocess.run(
        ["ffprobe", "-v", "error", "-select_streams", "a:0", "-show_entries",
         "format=duration:format_tags:stream=codec_type:stream_tags", "-of", "json", str(path)],
        capture_output=True, text=True, timeout=60, check=False)
    data = json.loads(out.stdout or "{}")
    if not data.get("streams"):
        raise UserError("There is no audio in that file.")
    fmt = data.get("format", {})
    tags = {k.lower(): v for k, v in {**data["streams"][0].get("tags", {}), **fmt.get("tags", {})}.items()}
    return {"title": tags.get("title") or path.stem, "artist": tags.get("artist") or tags.get("album_artist") or "",
            "album": tags.get("album") or "", "duration": round(float(fmt.get("duration") or 0), 2)}


def tab_job(request: dict, duration: float) -> dict:
    """Checks what the app asked for."""
    job = {}
    for key, choices in TAB_CHOICES.items():
        job[key] = request.get(key, choices[0])
        if job[key] not in choices:
            raise UserError(f"Unknown {key}.")
    try:
        start, end = float(request["start"]), float(request["end"])
    except (KeyError, TypeError, ValueError):
        raise UserError("No part of the song was given.") from None
    if not (math.isfinite(start) and math.isfinite(end)):
        raise UserError("No part of the song was given.")
    start, end = max(0.0, start), min(duration, end)
    if end - start < MIN_TAB_SECONDS:
        raise UserError(f"Choose a part of at least {MIN_TAB_SECONDS} seconds.")
    if end - start > MAX_TAB_SECONDS:
        raise UserError(f"Choose a part of up to {MAX_TAB_SECONDS // 60} minutes.")
    return {**job, "start": round(start, 3), "end": round(end, 3)}


def merge_parts(parts: list[dict], new: dict) -> list[dict]:
    """The new part replaces whatever was there for the same seconds. Notes are {"t": ...} (written) or [t, midi] (heard)."""
    def time_of(note):
        return note["t"] if isinstance(note, dict) else note[0]

    kept = [new]
    for part in parts:
        for start, end in ((part["start"], min(part["end"], new["start"])), (max(part["start"], new["end"]), part["end"])):
            if end - start >= 1:
                kept.append({**part, "start": start, "end": end, "notes": [n for n in part["notes"] if start <= time_of(n) < end]})
    return sorted(kept, key=lambda p: p["start"])


class Library:
    """Song folders on disk plus the job queue. A song's state lives in <songs>/<id>/song.json, its tab in tab.json."""

    def __init__(self, music: Path, songs: Path, runner=None, prober=probe, extra: Path | None = None, coverer=extract_cover,
                 tab_runner=None):
        self.music, self.songs, self.uploads = music.resolve(), songs.resolve(), songs.resolve() / "uploads"
        self.roots = {"": self.music, UPLOAD_PREFIX: self.uploads}
        if extra:
            self.roots[LIBRARY_PREFIX] = extra.resolve()
        self.covers = self.songs / "covers"
        self.coverer = coverer
        self.cover_lock = threading.Lock()
        self.files: dict[str, str] = {}  # library song id -> file, for covers
        for folder in (self.uploads, self.covers):
            folder.mkdir(parents=True, exist_ok=True)
        self.lock = threading.RLock()
        self.wake = threading.Event()
        self.runner = runner or self.run_separation
        self.tab_runner = tab_runner or self.run_tab
        self.prober = prober
        self.probes: dict[str, tuple[float, dict]] = {}
        # A job cut off by a restart starts again.
        for song in self.all_songs():
            if song["status"] == "working":
                self.save({**song, "status": "queued", "progress": 0})
            tab = self.load_tab(song["id"])
            if tab["job"] and tab["job"]["status"] == "working":
                self.save_tab(song["id"], {**tab, "job": {**tab["job"], "status": "queued", "progress": 0}})

    # ---- storage

    def folder(self, sid: str) -> Path:
        if not SONG_ID.match(sid):
            raise UserError("Unknown song.")
        return self.songs / sid

    def load(self, sid: str) -> dict | None:
        try:
            return json.loads((self.folder(sid) / "song.json").read_text())
        except (OSError, ValueError):
            return None

    def write(self, sid: str, name: str, data: dict) -> dict:
        folder = self.folder(sid)
        with self.lock:
            folder.mkdir(parents=True, exist_ok=True)
            tmp = folder / f"{name}.tmp"
            tmp.write_text(json.dumps(data, indent=1, ensure_ascii=False))
            tmp.replace(folder / name)
        return data

    def save(self, song: dict) -> dict:
        return self.write(song["id"], "song.json", song)

    def load_tab(self, sid: str) -> dict:
        """{"version", "parts": [{start, end, kind, tuning, channel, strings, notes}], "listened": [{start, end, notes}],
        "job": the running one or null}"""
        try:
            tab = json.loads((self.folder(sid) / "tab.json").read_text())
        except (OSError, ValueError):
            return {"version": 0, "parts": [], "listened": [], "job": None}
        if "listened" not in tab:  # written on 2026-12-25, when heard notes were kept with their part
            tab["listened"] = [{"start": p["start"], "end": p["end"], "notes": p.pop("heard")} for p in tab["parts"] if "heard" in p]
        return tab

    def save_tab(self, sid: str, tab: dict) -> dict:
        return self.write(sid, "tab.json", tab)

    def all_songs(self) -> list[dict]:
        found = (self.load(p.parent.name) for p in self.songs.glob("*/song.json") if SONG_ID.match(p.parent.name))
        return sorted((s for s in found if s), key=lambda s: s.get("added", 0))

    # ---- sources

    def source(self, file: str) -> Path:
        """Path of a library file or an upload. Refuses anything outside those folders."""
        prefix = next((p for p in self.roots if p and file.startswith(p)), "")
        base = self.roots[prefix]
        path = (base / file[len(prefix):]).resolve()
        if base not in path.parents or path.suffix.lower() not in AUDIO_EXTENSIONS or not path.is_file():
            raise UserError("That song is not on the server.")
        return path

    def describe(self, path: Path) -> dict:
        mtime = path.stat().st_mtime
        cached = self.probes.get(str(path))
        if not cached or cached[0] != mtime:
            cached = (mtime, self.prober(path))
            self.probes[str(path)] = cached
        return cached[1]

    def library(self) -> list[dict]:
        """Songs in the music folder. Many new ones at once show up over a few calls (see SCAN_SECONDS)."""
        items = []
        deadline = time.monotonic() + SCAN_SECONDS
        folders = [(prefix, root) for prefix, root in self.roots.items() if prefix != UPLOAD_PREFIX]
        for prefix, root, path in ((p, r, f) for p, r in folders for f in sorted(r.rglob("*"))):
            if path.suffix.lower() not in AUDIO_EXTENSIONS or not path.is_file():
                continue
            if str(path) not in self.probes and time.monotonic() > deadline:
                continue
            file = prefix + path.relative_to(root).as_posix()
            try:
                info = self.describe(path)
            except (UserError, OSError, ValueError, subprocess.SubprocessError):
                continue  # still downloading, or unreadable
            sid = song_id(file, info["title"])
            self.files[sid] = file
            items.append({"file": file, "id": sid, **info})
        return items

    def cover(self, sid: str) -> Path | None:
        """The song's cover as a JPEG, made once. An empty file remembers that there is none."""
        if not SONG_ID.match(sid):
            return None
        target = self.covers / f"{sid}.jpg"
        with self.cover_lock:
            if not target.exists():
                file = (self.load(sid) or {}).get("file") or self.files.get(sid)
                if not file:
                    return None
                part = target.with_suffix(".part")
                try:
                    self.coverer(self.source(file), part)
                    part.replace(target)
                except (UserError, OSError, subprocess.SubprocessError):
                    part.unlink(missing_ok=True)
                    target.touch()
        return target if target.stat().st_size else None

    # ---- jobs

    def request(self, file: str) -> dict:
        info = self.describe(self.source(file))
        if not MIN_SECONDS <= info["duration"] <= MAX_SECONDS:
            raise UserError(f"Songs must be between {MIN_SECONDS} seconds and {MAX_SECONDS // 60} minutes long.")
        with self.lock:
            sid = song_id(file, info["title"])
            existing = self.load(sid)
            if existing and existing["status"] != "failed":
                return existing
            song = self.save({"id": sid, "file": file, **info, "status": "queued", "progress": 0, "added": time.time()})
        self.wake.set()
        return song

    def request_tab(self, sid: str, request: dict) -> dict:
        with self.lock:
            song = self.load(sid)
            if not song or song["status"] != "ready":
                raise UserError("This song is not ready yet.")
            tab = self.load_tab(sid)
            if tab["job"] and tab["job"]["status"] != "failed":
                raise UserError("A tab for this song is already being written.")
            job = {**tab_job(request, song["duration"]), "status": "queued", "progress": 0, "step": None, "error": None,
                   "added": time.time()}
            tab = self.save_tab(sid, {**tab, "job": job})
        self.wake.set()
        return tab

    def run_script(self, script: str, args: list, failure: str, progress, step=lambda text: None) -> dict:
        """Runs separate.py or tab.py; returns its RESULT."""
        process = subprocess.Popen([sys.executable, "-u", str(HERE / script), *map(str, args)],
                                   stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True, errors="replace")
        result, tail = None, []
        assert process.stdout
        for line in process.stdout:
            line = line.strip()
            if line.startswith("PROGRESS "):
                progress(float(line.split()[1]))
            elif line.startswith("STEP "):
                step(line[len("STEP "):])
            elif line.startswith("RESULT "):
                result = json.loads(line[len("RESULT "):])
            elif line:
                tail = [*tail[-30:], line]
        if process.wait() != 0 or result is None:
            print("\n".join(tail), flush=True)
            if any("out of memory" in line.lower() for line in tail):
                raise UserError("The graphics card ran out of memory. Try again when nothing else is using it.")
            raise UserError(f"{failure} The server log has the details.")
        return result

    def run_separation(self, song: dict, progress) -> dict:
        """Tempo and beats; the audio goes into the song's folder."""
        return self.run_script("separate.py", [self.source(song["file"]), self.folder(song["id"])],
                               "Removing the guitar failed.", progress)

    def run_tab(self, song: dict, job: dict, progress, step) -> dict:
        """What was heard in one part, and its notes and strings when a tab was asked for. The work folder is shared: it keeps the stems of the latest part only."""
        work = self.songs / "tab-work"
        work.mkdir(exist_ok=True)
        return self.run_script("tab.py", [self.source(song["file"]), work, *(job[k] for k in ("start", "end", "kind", "tuning", "channel")),
                                          *(["listen"] if job.get("goal") == "listen" else [])],
                               "Listening to the song failed.", progress, step)

    def run_next(self) -> bool:
        """Runs the oldest queued job, a song or a tab. False when the queue is empty."""
        with self.lock:
            queue = []
            for song in self.all_songs():
                tab = self.load_tab(song["id"])
                if song["status"] == "queued":
                    queue.append((song["added"], song, None))
                if tab["job"] and tab["job"]["status"] == "queued":
                    queue.append((tab["job"]["added"], song, tab))
            if not queue:
                return False
            _, song, tab = min(queue, key=lambda entry: entry[0])
            if tab:
                job = {**tab["job"], "status": "working", "progress": 0, "error": None}
                self.save_tab(song["id"], {**tab, "job": job})
            else:
                song = self.save({**song, "status": "working", "progress": 0, "error": None})
        name = f"{song['id']} tab {job['start']}-{job['end']}" if tab else song["id"]
        print(f"start {name}", flush=True)
        started = time.time()
        last = 0.0

        def progress(value: float):
            nonlocal last
            if value - last >= 0.005:
                last = value
                if tab:
                    job["progress"] = round(value, 3)
                    self.save_tab(song["id"], {**tab, "job": job})
                else:
                    self.save({**song, "progress": round(value, 3)})

        def step(text: str):
            job["step"] = text
            self.save_tab(song["id"], {**tab, "job": job})

        try:
            if tab:
                result = self.tab_runner(song, job, progress, step)
                heard = {"start": job["start"], "end": job["end"], "notes": result.pop("heard")}
                parts = tab["parts"]
                if job.get("goal") != "listen":
                    parts = merge_parts(parts, {**{k: job[k] for k in ("start", "end", "kind", "tuning", "channel")}, **result})
                self.save_tab(song["id"], {"version": max(int(time.time()), tab["version"] + 1), "parts": parts,
                                           "listened": merge_parts(tab["listened"], heard), "job": None})
            else:
                result = self.runner(song, progress)
                self.save({**song, **result, "status": "ready", "progress": 1, "version": int(time.time())})
            print(f"done {name} in {time.time() - started:.0f} s", flush=True)
        except Exception as error:  # noqa: BLE001 - one bad job must not stop the queue
            message = str(error) if isinstance(error, UserError) else "Something went wrong on the server."
            if tab:
                self.save_tab(song["id"], {**tab, "job": {**job, "status": "failed", "progress": 0, "error": message}})
            else:
                self.save({**song, "status": "failed", "progress": 0, "error": message})
            print(f"failed {name}: {error!r}", flush=True)
        return True

    def work_forever(self):
        while True:
            self.wake.clear()
            if not self.run_next():
                self.wake.wait(30)

    def state(self) -> dict:
        songs = [{k: s.get(k) for k in LIST_FIELDS} for s in self.all_songs()]
        return {"songs": songs, "library": self.library()}


class Handler(BaseHTTPRequestHandler):
    library: Library
    allowed_hosts: set[str] = set()
    protocol_version = "HTTP/1.1"
    timeout = 120

    def log_message(self, *args):
        pass

    def reply(self, status: int, body: dict):
        data = json.dumps(body, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        if status >= 400:
            # The request body may not have been read, so this connection cannot be reused.
            self.send_header("Connection", "close")
            self.close_connection = True
        self.end_headers()
        self.wfile.write(data)

    def allowed(self) -> bool:
        """Only the app may call this. A web page open on the same PC cannot send the custom header (that needs CORS
        permission, which this server never gives), and the host check stops DNS rebinding."""
        host = (self.headers.get("Host") or "").rsplit(":", 1)[0].lower()
        if self.headers.get("X-Guitar-Buddy") == "1" and host in self.allowed_hosts:
            return True
        self.reply(403, {"error": "This server only answers the Guitar Buddy app."})
        return False

    def handle_request(self, action):
        if not self.allowed():
            return
        try:
            action(urlsplit(self.path))
        except UserError as error:
            self.reply(400, {"error": str(error)})
        except (BrokenPipeError, ConnectionResetError, TimeoutError):
            self.close_connection = True
        except Exception as error:  # noqa: BLE001
            print(f"error on {self.command} {self.path}: {error!r}", flush=True)
            self.reply(500, {"error": "Something went wrong on the server."})

    def do_GET(self):
        self.handle_request(self.get)

    def do_POST(self):
        self.handle_request(self.post)

    def get(self, url):
        if url.path == "/api/state":
            return self.reply(200, self.library.state())
        if match := re.fullmatch(r"/api/covers/([a-z0-9-]+)\.jpg", url.path):
            path = self.library.cover(match[1])
            return self.send_file(path, "image/jpeg") if path else self.reply(404, {"error": "No cover."})
        match = re.fullmatch(r"/api/songs/([a-z0-9-]+)/(song\.json|tab\.json|backing\.flac|guitar\.flac)", unquote(url.path))
        song = self.library.load(match[1]) if match else None
        if not match or not song:
            return self.reply(404, {"error": "Unknown song."})
        if match[2] == "song.json":
            return self.reply(200, song)
        if match[2] == "tab.json":
            return self.reply(200, self.library.load_tab(song["id"]))
        path = self.library.folder(match[1]) / match[2]
        if song["status"] != "ready" or not path.is_file():
            return self.reply(404, {"error": "This song is not ready yet."})
        return self.send_file(path, "audio/flac")

    def send_file(self, path: Path, kind: str):
        with path.open("rb") as file:
            self.send_response(200)
            self.send_header("Content-Type", kind)
            self.send_header("Content-Length", str(os.fstat(file.fileno()).st_size))
            self.end_headers()
            shutil.copyfileobj(file, self.wfile, 1 << 20)

    def body_length(self, limit: int) -> int:
        length = self.headers.get("Content-Length", "")
        if not length.isdigit() or int(length) == 0:
            raise UserError("The request was empty.")
        if int(length) > limit:
            raise UserError("That file is too big.")
        return int(length)

    def json_body(self) -> dict:
        try:
            body = json.loads(self.rfile.read(self.body_length(10_000)))
        except ValueError:
            body = None
        if not isinstance(body, dict):
            raise UserError("The request could not be read.")
        return body

    def post(self, url):
        if url.path == "/api/songs":
            file = self.json_body().get("file")
            if not file:
                raise UserError("No song was given.")
            return self.reply(200, self.library.request(str(file)))
        if match := re.fullmatch(r"/api/songs/([a-z0-9-]+)/tab", url.path):
            return self.reply(200, self.library.request_tab(match[1], self.json_body()))
        if url.path == "/api/uploads":
            name = clean_upload_name(parse_qs(url.query).get("name", [""])[0])
            left = self.body_length(MAX_UPLOAD)
            part = self.library.uploads / f".{threading.get_ident()}.part"
            try:
                with part.open("wb") as file:
                    while left:
                        chunk = self.rfile.read(min(left, 1 << 20))
                        if not chunk:
                            raise UserError("The upload was cut off.")
                        file.write(chunk)
                        left -= len(chunk)
                digest = hashlib.sha1(part.read_bytes()).hexdigest()[:8]
                stem, ext = os.path.splitext(name)
                # The content hash keeps two different files with the same name apart.
                target = self.library.uploads / f"{stem} [{digest}]{ext}"
                part.replace(target)
            finally:
                part.unlink(missing_ok=True)
            try:
                return self.reply(200, self.library.request(UPLOAD_PREFIX + target.name))
            except UserError:
                target.unlink(missing_ok=True)
                raise
        return self.reply(404, {"error": "Unknown address."})


def serve(address: str, port: int):
    """Binds one address, waiting for it if needed (Tailscale can come up after this container at boot)."""
    while True:
        try:
            server = ThreadingHTTPServer((address, port), Handler)
            break
        except OSError as error:
            print(f"cannot listen on {address}:{port} yet ({error}), retrying", flush=True)
            time.sleep(10)
    server.daemon_threads = True
    print(f"listening on {address}:{port}", flush=True)
    server.serve_forever()


def main():
    addresses = os.environ.get("GB_PLAY_ADDRESSES", "127.0.0.1").split(",")
    port = int(os.environ.get("GB_PLAY_PORT", "8790"))
    names = os.environ.get("GB_PLAY_HOSTS", "").lower().split(",")
    Handler.allowed_hosts = {n for n in (*addresses, *names, "localhost") if n}
    Handler.library = Library(Path(os.environ["GB_MUSIC_DIR"]), Path(os.environ["GB_SONGS_DIR"]),
                              extra=Path(os.environ["GB_LIBRARY_DIR"]) if os.environ.get("GB_LIBRARY_DIR") else None)
    for address in addresses:
        threading.Thread(target=serve, args=(address, port), daemon=True).start()
    Handler.library.work_forever()


if __name__ == "__main__":
    main()
