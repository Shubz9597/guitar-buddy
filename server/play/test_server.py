"""python3 -m unittest discover -s server/play   (stdlib only, no audio tools needed)"""

import http.client
import json
import tempfile
import threading
import unittest
from http.server import ThreadingHTTPServer
from pathlib import Path
from unittest import mock

import server as s
import tab


def fake_probe(path):
    if path.read_bytes().startswith(b"bad"):
        raise s.UserError("There is no audio in that file.")
    return {"title": path.stem, "artist": "Band", "album": "", "duration": 3.0 if "short" in path.name else 200.0}


class Base(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        (self.root / "music/Album").mkdir(parents=True)
        (self.root / "music/Album/Song.flac").write_bytes(b"audio")
        (self.root / "music/Album/cover.jpg").write_bytes(b"x")
        (self.root / "extra").mkdir()
        (self.root / "extra/Other.flac").write_bytes(b"audio")
        (self.root / "secret.flac").write_bytes(b"secret")
        self.runner = self.good_runner
        self.lib = self.make()

    def make(self):
        return s.Library(self.root / "music", self.root / "songs", lambda song, p: self.runner(song, p), fake_probe,
                         self.root / "extra", self.fake_cover, lambda *args: self.tab_runner(*args))

    def tab_runner(self, song, job, progress, step):
        step("Listening for notes")
        progress(0.5)
        self.assertEqual(self.lib.load_tab(song["id"])["job"]["step"], "Listening for notes")
        times = [job["start"], (job["start"] + job["end"]) / 2]
        heard = {"heard": [[t, 43] for t in times]}
        if job["goal"] == "listen":
            return heard
        return {**heard, "strings": [40, 45, 50, 55, 59, 64], "notes": [{"t": t, "end": t + 0.5, "string": 0, "fret": 3} for t in times]}

    def fake_cover(self, source, target):
        if source.name == "Other.flac":
            raise s.subprocess.CalledProcessError(1, "ffmpeg")
        target.write_bytes(b"jpeg of " + source.name.encode())

    def good_runner(self, song, progress):
        progress(0.5)
        self.assertEqual(self.lib.load(song["id"])["progress"], 0.5)
        for name in s.STEMS:
            (self.lib.folder(song["id"]) / name).write_bytes(name.encode())
        return {"tempo": 120.0, "beats": [0.5, 1.0]}


class LibraryTest(Base):
    def test_job_from_request_to_ready(self):
        song = self.lib.request("Album/Song.flac")
        self.assertEqual(song["status"], "queued")
        self.assertEqual(song["id"], self.lib.library()[0]["id"])
        self.assertTrue(self.lib.run_next())
        done = self.lib.load(song["id"])
        self.assertEqual((done["status"], done["tempo"], done["beats"]), ("ready", 120.0, [0.5, 1.0]))
        # Tabs are only made when asked for.
        self.assertFalse(self.lib.run_next())
        # Asking again does not redo finished work.
        self.assertEqual(self.lib.request("Album/Song.flac")["status"], "ready")

    def test_failure_is_kept_and_can_be_retried(self):
        def broken(song, progress):
            raise ValueError("secret detail")
        self.runner = broken
        sid = self.lib.request("Album/Song.flac")["id"]
        self.lib.run_next()
        failed = self.lib.load(sid)
        self.assertEqual(failed["status"], "failed")
        self.assertNotIn("secret", failed["error"])
        self.runner = self.good_runner
        self.assertEqual(self.lib.request("Album/Song.flac")["status"], "queued")
        self.lib.run_next()
        self.assertEqual(self.lib.load(sid)["status"], "ready")

    def test_interrupted_job_restarts(self):
        song = self.lib.request("Album/Song.flac")
        self.lib.save({**song, "status": "working", "progress": 0.4})
        self.assertEqual(self.make().load(song["id"])["status"], "queued")

    def test_refuses_files_outside_the_folders(self):
        for file in ("../secret.flac", str(self.root / "secret.flac"), "upload:../../secret.flac", "library:../secret.flac", "Album/cover.jpg", "no.flac"):
            with self.assertRaises(s.UserError, msg=file):
                self.lib.request(file)

    def test_a_big_library_fills_in_over_several_calls(self):
        (self.root / "music/Album/Two.flac").write_bytes(b"audio")
        with mock.patch.object(s.time, "monotonic", side_effect=[0, 1, 5, 6, 10, 11, 12]):
            self.assertEqual([i["title"] for i in self.lib.library()], ["Song"])
            self.assertEqual([i["title"] for i in self.lib.library()], ["Song", "Two", "Other"])

    def test_both_music_folders_are_listed(self):
        self.assertEqual([i["file"] for i in self.lib.library()], ["Album/Song.flac", "library:Other.flac"])
        self.assertEqual(self.lib.request("library:Other.flac")["title"], "Other")

    def test_length_limits(self):
        (self.root / "music/short.flac").write_bytes(b"audio")
        with self.assertRaises(s.UserError):
            self.lib.request("short.flac")

    def test_names(self):
        self.assertEqual(s.clean_upload_name("C:\\Music\\My Song.MP3"), "My Song.mp3")
        self.assertEqual(s.clean_upload_name("../../x.flac"), "x.flac")
        for bad in ("", ".mp3", "x.exe", "x"):
            with self.assertRaises(s.UserError):
                s.clean_upload_name(bad)
        self.assertRegex(s.song_id("a", "Ünï / Söng!!"), s.SONG_ID)
        self.assertRegex(s.song_id("a", "???"), s.SONG_ID)


class TabTest(Base):
    def setUp(self):
        super().setUp()
        self.sid = self.lib.request("Album/Song.flac")["id"]

    def test_parts_are_written_and_replaced(self):
        with self.assertRaises(s.UserError):
            self.lib.request_tab(self.sid, {"start": 0, "end": 100})  # its guitar is still being removed
        self.lib.run_next()
        self.lib.request_tab(self.sid, {"start": 0, "end": 100, "kind": "riff"})
        with self.assertRaises(s.UserError):
            self.lib.request_tab(self.sid, {"start": 0, "end": 100})
        self.assertTrue(self.lib.run_next())
        first = self.lib.load_tab(self.sid)
        self.assertEqual((first["job"], len(first["parts"])), (None, 1))
        self.lib.request_tab(self.sid, {"start": 40, "end": 60, "tuning": "drop-d"})
        self.lib.run_next()
        second = self.lib.load_tab(self.sid)
        self.assertGreater(second["version"], first["version"])
        self.assertEqual([(p["start"], p["end"], p["kind"], [n["t"] for n in p["notes"]]) for p in second["parts"]],
                         [(0, 40, "riff", [0]), (40, 60, "lead", [40, 50]), (60, 100, "riff", [])])
        self.assertEqual([(p["start"], p["end"], p["notes"]) for p in second["listened"]],
                         [(0, 40, [[0, 43]]), (40, 60, [[40, 43], [50, 43]]), (60, 100, [])])

    def test_listening_writes_no_tab_and_keeps_the_written_one(self):
        self.lib.run_next()
        self.lib.request_tab(self.sid, {"start": 0, "end": 50, "goal": "listen"})
        self.lib.run_next()
        tab = self.lib.load_tab(self.sid)
        self.assertEqual((tab["job"], tab["parts"], len(tab["listened"])), (None, [], 1))
        self.lib.request_tab(self.sid, {"start": 0, "end": 20})
        self.lib.run_next()
        self.lib.request_tab(self.sid, {"start": 0, "end": 200, "goal": "listen"})
        self.lib.run_next()
        tab = self.lib.load_tab(self.sid)
        self.assertEqual((len(tab["parts"]), [(p["start"], p["end"]) for p in tab["listened"]]), (1, [(0, 200)]))

    def test_heard_notes_from_the_first_version_are_kept(self):
        self.lib.run_next()
        self.lib.write(self.sid, "tab.json", {"version": 1, "job": None, "parts": [{"start": 0, "end": 9, "notes": [], "heard": [[1, 43]]}]})
        tab = self.lib.load_tab(self.sid)
        self.assertEqual((tab["listened"], "heard" in tab["parts"][0]), ([{"start": 0, "end": 9, "notes": [[1, 43]]}], False))

    def test_a_failed_tab_keeps_the_old_one(self):
        self.lib.run_next()
        self.lib.request_tab(self.sid, {"start": 0, "end": 10})
        self.lib.run_next()
        self.tab_runner = lambda *args: 1 / 0
        self.lib.request_tab(self.sid, {"start": 0, "end": 20})
        self.lib.run_next()
        tab = self.lib.load_tab(self.sid)
        self.assertEqual((tab["job"]["status"], len(tab["parts"][0]["notes"])), ("failed", 2))
        self.assertEqual(self.lib.request_tab(self.sid, {"start": 0, "end": 20})["job"]["status"], "queued")

    def test_an_interrupted_tab_starts_again(self):
        self.lib.run_next()
        tab = self.lib.request_tab(self.sid, {"start": 0, "end": 10})
        self.lib.save_tab(self.sid, {**tab, "job": {**tab["job"], "status": "working"}})
        self.assertEqual(self.make().load_tab(self.sid)["job"]["status"], "queued")

    def test_requests_are_checked(self):
        for bad in ({}, {"start": 5, "end": 5}, {"start": "x", "end": 9}, {"start": float("nan"), "end": 9}, {"start": 0, "end": 9, "tuning": "--device"},
                    {"start": 0, "end": 9, "kind": "x"}, {"start": 0, "end": 9, "kind": []}, {"start": 0, "end": 900}):
            with self.assertRaises(s.UserError, msg=str(bad)):
                s.tab_job(bad, 1000)
        self.assertEqual(s.tab_job({"start": -4, "end": 99}, 50)["end"], 50)


class HeardNotesTest(unittest.TestCase):
    def test_every_guitar_counts_in_song_time(self):
        events = []
        for i, (t, pitch, instrument) in enumerate([(4.9, 40, "distorted_electric_guitar"), (5.5, 41, "distorted_electric_guitar"),
                                                     (6, 76, "clean_electric_guitar"), (7, 50, "acoustic_guitar"), (7, 30, "bass")]):
            events += [{"type": "start", "index": i, "start_time": t, "pitch": pitch, "instrument": instrument},
                       {"type": "end", "start_event_index": i, "end_time": t + 0.1}]
        # The clip starts 5 s before the part.
        self.assertEqual(tab.heard_notes(events, 100, 110), [[100.5, 41], [101, 76], [102, 50]])
        self.assertEqual(tab.heard_notes(events, 2, 10), [[4.9, 40], [5.5, 41], [6, 76], [7, 50]])


class HttpTest(Base):
    def setUp(self):
        super().setUp()
        handler = type("H", (s.Handler,), {"library": self.lib, "allowed_hosts": {"127.0.0.1"}})
        self.httpd = ThreadingHTTPServer(("127.0.0.1", 0), handler)
        self.httpd.daemon_threads = True
        threading.Thread(target=self.httpd.serve_forever, daemon=True).start()
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)

    def call(self, method, path, body=None, headers=None):
        conn = http.client.HTTPConnection("127.0.0.1", self.httpd.server_port, timeout=5)
        conn.request(method, path, body, {"X-Guitar-Buddy": "1"} if headers is None else headers)
        res = conn.getresponse()
        data = res.read()
        conn.close()
        return res.status, json.loads(data) if res.headers["Content-Type"].startswith("application/json") else data

    def test_whole_flow(self):
        status, state = self.call("GET", "/api/state")
        self.assertEqual((status, state["songs"], len(state["library"])), (200, [], 2))
        status, song = self.call("POST", "/api/songs", json.dumps({"file": "Album/Song.flac"}))
        self.assertEqual((status, song["status"]), (200, "queued"))
        self.assertEqual(self.call("GET", f"/api/songs/{song['id']}/backing.flac")[0], 404)
        self.lib.run_next()
        self.assertEqual(self.call("GET", f"/api/songs/{song['id']}/backing.flac"), (200, b"backing.flac"))
        self.assertEqual(self.call("GET", f"/api/songs/{song['id']}/song.json")[1]["beats"], [0.5, 1.0])
        self.assertNotIn("beats", self.call("GET", "/api/state")[1]["songs"][0])
        status, tab = self.call("POST", f"/api/songs/{song['id']}/tab", json.dumps({"start": 1, "end": 9}))
        self.assertEqual((status, tab["job"]["status"]), (200, "queued"))
        self.lib.run_next()
        self.assertEqual(len(self.call("GET", f"/api/songs/{song['id']}/tab.json")[1]["parts"]), 1)
        self.assertEqual(self.call("POST", "/api/songs/unknown/tab", json.dumps({"start": 1, "end": 9}))[0], 400)

    def test_upload(self):
        status, song = self.call("POST", "/api/uploads?name=My%20Song.mp3", b"audio" * 1000)
        self.assertEqual((status, song["status"]), (200, "queued"))
        self.assertEqual(self.lib.source(song["file"]).read_bytes(), b"audio" * 1000)
        status, reply = self.call("POST", "/api/uploads?name=x.mp3", b"bad")
        self.assertEqual((status, reply["error"]), (400, "There is no audio in that file."))
        self.assertEqual(len(list(self.lib.uploads.iterdir())), 1)

    def test_covers(self):
        for item in self.call("GET", "/api/state")[1]["library"]:
            expected = (200, b"jpeg of Song.flac") if item["title"] == "Song" else (404, {"error": "No cover."})
            for _ in range(2):
                self.assertEqual(self.call("GET", f"/api/covers/{item['id']}.jpg"), expected)
        self.assertEqual(self.call("GET", "/api/covers/unknown-song.jpg")[0], 404)

    def test_only_the_app_gets_in(self):
        self.assertEqual(self.call("GET", "/api/state", headers={})[0], 403)
        self.assertEqual(self.call("GET", "/api/state", headers={"X-Guitar-Buddy": "1", "Host": "evil.example"})[0], 403)

    def test_bad_requests(self):
        self.assertEqual(self.call("POST", "/api/songs", "[]")[0], 400)
        self.assertEqual(self.call("POST", "/api/songs", json.dumps({"file": "../secret.flac"}))[0], 400)
        self.assertEqual(self.call("GET", "/api/songs/../../secret.flac")[0], 404)
        self.assertEqual(self.call("GET", "/nope")[0], 404)


if __name__ == "__main__":
    unittest.main()
