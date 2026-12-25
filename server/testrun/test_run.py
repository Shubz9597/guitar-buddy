"""Stage cache of run.py (stdlib only)."""

import tempfile
import unittest
from pathlib import Path

import run


class StagesTest(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.out = Path(tmp.name)
        self.files = [self.out / "clip", self.out / "stems"]

    def go(self, song, stop_after=None):
        """Runs two stages like main() does; returns the ones that were not cached."""
        stages, ran = run.Stages(self.out, None), []
        for stage, params, file in (("clip", {"song": song}, self.files[0]), ("separate", {"segment": 7}, self.files[1])):
            if stages.need(stage, params, [file]):
                ran.append(stage)
                if stage == stop_after:
                    return ran
                file.write_text(song)
                stages.finish()
        return ran

    def test_unchanged_stages_are_cached(self):
        self.assertEqual(self.go("one"), ["clip", "separate"])
        self.assertEqual(self.go("one"), [])
        self.assertEqual(self.go("two"), ["clip", "separate"])

    def test_a_cut_off_run_never_leaves_another_songs_files_as_current(self):
        self.go("one")
        self.go("two", stop_after="separate")
        self.assertEqual(self.go("two"), ["separate"])
        self.assertEqual(self.files[1].read_text(), "two")
        self.go("three", stop_after="clip")
        self.assertEqual(self.go("two"), ["clip", "separate"])


if __name__ == "__main__":
    unittest.main()
