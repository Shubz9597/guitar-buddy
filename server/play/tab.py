"""One tab job: tab.py <audio file> <work folder> <start s> <end s> <lead|riff> <tuning> <both|left|right> [listen].

Runs the tab generator (server/testrun/run.py, mounted at GB_TESTRUN_DIR) on one part of a song, with MuScriptor
between its two halves like testrun/docker-run.sh does. Its cache lives in the work folder, so trying another tuning
on the same part takes seconds. MuScriptor's weights are read from disk; nothing is downloaded and no token is needed.
With "listen" it stops once the notes are heard, which is all it takes to line up a real tab.
Prints "PROGRESS 0..1", "STEP text" and one "RESULT {json}" line for server.py.
"""

import json
import os
import re
import subprocess
import sys
from pathlib import Path

TESTRUN = Path(os.environ.get("GB_TESTRUN_DIR", Path(__file__).resolve().parent.parent / "testrun"))
sys.path.insert(0, str(TESTRUN))
import tabcore as tc  # noqa: E402

# run.py logs "stage: done" / "stage: cached". Progress after each one, roughly by how long the stages take.
AFTER = {"separate": 0.15, "pitch": 0.6, "attacks": 0.62, "pyin": 0.95, "beats": 0.98}


PAD = 5  # seconds of music around the part, so its edges are heard in context
LISTEN = sys.argv[8:] == ["listen"]


def say(progress: float, step: str | None = None):
    if LISTEN:
        progress = min(1.0, progress / AFTER["pitch"])
    print(f"PROGRESS {progress:.3f}", flush=True)
    if step:
        print(f"STEP {step}", flush=True)


def run(command: list, on_line=lambda line: None):
    process = subprocess.Popen([str(c) for c in command], stdout=subprocess.PIPE, stderr=subprocess.STDOUT, text=True,
                               errors="replace")
    for line in process.stdout:
        print(line.rstrip(), flush=True)
        on_line(line)
    if process.wait() != 0:
        sys.exit(f"{command[1]} failed")


def stage_done(line: str):
    if match := re.search(r"\] (\w+): (?:done|cached)", line):
        if match[1] in AFTER:
            say(AFTER[match[1]])


def heard_notes(events: list, start: float, end: float) -> list:
    """[song time, MIDI note] of everything any guitar played. A written solo keeps only one kind of guitar; lining up
    a real tab needs all of them."""
    offset = max(start - PAD, 0.0)
    notes = ((round(n["t"] + offset, 3), n["midi"]) for n in tc.muscriptor_events_to_notes(events) if n["instrument"] in tc.GUITAR_CLASSES)
    return [list(n) for n in notes if start <= n[0] < end]


def main():
    source, work = Path(sys.argv[1]), Path(sys.argv[2])
    start, end, kind, tuning, channel = float(sys.argv[3]), float(sys.argv[4]), *sys.argv[5:8]
    os.environ.update(GB_WORK_DIR=str(work), GB_MUSCRIPTOR="1")
    out = work / "part"
    command = [sys.executable, "-u", TESTRUN / "run.py", "--file", source, "--name", out.name, "--start", start, "--end", end,
               "--kind", kind, "--tuning", tuning, "--channel", channel, "--pad", PAD, "--transcriber", "muscriptor"]

    say(0.01, "Finding the guitar")
    job_file = work / ".muscriptor_job.json"
    job_file.unlink(missing_ok=True)
    run([*command, "--prepare"], stage_done)
    if job_file.exists():
        say(AFTER["separate"], "Listening for notes")
        job = json.loads(job_file.read_text())
        raw = Path(job["output"])
        part = raw.with_suffix(".part")
        pieces = (end - start + 2 * PAD) / 5  # it works in pieces of 5 s and logs a "mel-spec" line for each
        done = 0

        def heard(line: str):
            nonlocal done
            if "mel-spec" in line:
                say(AFTER["separate"] + (AFTER["pitch"] - AFTER["separate"]) * min(1, done / pieces))
                done += 1

        run(["muscriptor", "transcribe", job["input"], "-m", job["model"], "-d", "auto", "-f", "json", "-o", part,
             "--detect-tempo", "false", "--instruments", job["instruments"]], heard)
        part.replace(raw)
        Path(job["params_file"]).write_text(json.dumps(job["params"]))
        job_file.unlink()
    result = {"heard": heard_notes(json.loads((out / "03_muscriptor_raw.json").read_text()), start, end)}
    if not LISTEN:
        say(AFTER["pitch"], "Placing the notes on the neck")
        run(command, stage_done)
        result.update(notes=json.loads((out / "06_notes.json").read_text()), strings=tc.parse_tuning(tuning))
    print("RESULT " + json.dumps(result), flush=True)


if __name__ == "__main__":
    main()
