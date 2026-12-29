# Guitar Buddy

A practice app for one guitarist (the owner), who is learning guitar. Electron desktop app on their Windows PC, plus (new) a processing server on their homeserver laptop.

## Where things run

- **Windows PC**: runs the Electron app and is where the owner plays and tests with a real guitar and audio interface. They `git pull` and `npm run desktop` there when they have time.
- **Homeserver laptop** (Fedora 44, GTX 1650 4 GB, 16 GB RAM, always on, reachable over Tailscale as `homeserver`): the repo lives at `/srv/guitar-buddy/guitar-buddy` (cloned one level below `/srv/guitar-buddy`). Claude Code sessions run here in tmux and do the development. Heavy audio jobs will run here too.

### Audio paths on the homeserver

- **Song files (read-only):** `/mnt/workspace/music-server/downloads/complete/<Album (Year)>/<Artist - Album - NN - Title>.flac`. Never move, rename or write anything there; the music server owns it and downloads land there while we work. Read from it only.
- **Outputs:** `/srv/guitar-buddy/work/<song>/` (outside the repo; `work/` is also in `.gitignore`). Stems, clips, pitch tracks, tabs, reports. Owner-supplied reference tabs go here too (copyrighted: never commit them).
- `server/testrun/run.py` takes `GB_MUSIC_DIR` / `GB_WORK_DIR` (or `--music-dir` / `--work-dir`) and refuses to write inside the music folder.
- **GitHub** (`Shubz9597/guitar-buddy`, branch `main`) is the sync point between the two. Commit and push finished, tested work so the owner can pull it.

The app cannot be tested with a guitar on the server. Test with `npm test` (synthetic guitar PCM in `src/test/synth-guitar.ts`), and for real-world checks decode the owner's recordings and replay them through the detector in a node script.

## Commands

```bash
npm install
npm test          # vitest
npm run lint      # eslint
npx tsc --noEmit -p .
npm run build     # renderer into dist/
npm run desktop   # build + open Electron (Windows PC)
```

Run test, lint, tsc and build before every commit.

## Layout

```
electron/main.cjs, preload.cjs   Electron shell; IPC for tone research (Z.ai calls, page fetch with private-host block)
src/audio/                       engine, AudioWorklet onset detector (spectral flux), metronome with per-step accents
src/features/timing/             Timing/Practice tool
  analysis.ts                    tempo estimate, hit grading (TIGHT/LOOSE ms), ghost-onset removal
  riff.ts                        riff count parsing ("1 & 2 & 3 e & a"), bar-by-bar scoring on a 16th grid, riffTempo, tapTempo
  useTimingSession.ts            session state: metronome, calibration, riff check, speed trainer
  Practice.tsx, RiffView.tsx     riff card, trainer card, presets, bar-by-bar view
src/features/play/               Play Along tool (see "Play Along" below)
  player.ts                      SongPlayer: backing + guitar in sync, live slowdown, loops, count-in, metronome
  transport.ts, settings.ts      pure timing maths; per-song saved settings
  PlayAlong.tsx, SongList.tsx, Player.tsx, Waveform.tsx, Cover.tsx (album art from the song files)
  SongTabSection.tsx             the tab in time with the song: TabSheet.tsx + sheet.ts (tab files), TabLane.tsx (text and
                                 generated tabs); AddTab, RealTabFoot, WriteTab are its panels
  tabFile.ts, textTab.ts         Guitar Pro file / pasted text tab -> notes; align.ts finds their times in the recording
  realTab.ts, tab.ts             the owner's tab per song (IndexedDB); types of the server's generated tab
src/features/tabs/               Tabs tool (see "Tabs page" below)
  engine.ts                      alphaTab setup, sound mix, which staves to draw
  score.ts, marks.ts             file -> score; which playing signs a part uses, tuning text
  store.ts, settings.ts          opened tab files (IndexedDB); saved speeds and volumes
  Tabs.tsx, TabPlayer.tsx, example.ts (our own practice piece in alphaTex)
electron/play-server.cjs         client for the song server; keeps finished songs in userData/play-songs
server/play/                     the song server on the homeserver: server.py (stdlib HTTP + one-job queue),
                                 separate.py (guitar removal + beats), tab.py (runs the tab generator), run.sh, Dockerfile, test_server.py
src/features/tone/               Tone tool: GLM research of a song's guitar tone -> plugin recipe
  research.ts                    tool-calling loop (search_web, read_page), facts checklist, follow-up round, fix runs
  recipe.ts, catalog.ts          recipe schema, owner's plugin catalog + PLUGIN_NOTES
  library.ts                     owner's NAM captures + cab IRs (scanned by electron/library-scan.cjs from
                                 %APPDATA%\Guitar Buddy\capture-folders.json); recipes load them in Gateway
  reaper-script.ts               recipe -> ReaScript; loadFiles() swaps capture/IR paths into Gateway/NAM state
  jobs.ts, history.ts            background jobs, history
recipes/                         saved recipes
scripts/                         tone-cli.ts, zai-smoke.ts (need ZAI_API_KEY in .env)
docs/product-spec.md             the owner's product spec (written without knowing the app's state; see decisions below)
server/testrun/                  Python test run (see "Next step"): run.py pipeline, tabcore.py (stdlib: Viterbi frets,
                                 ASCII tab, tab parser, scoring), test_tabcore.py, songs.json (files + segments),
                                 sections.py (whole-song stems -> where vocals/guitar are loud -> solo/riff candidates),
                                 Dockerfile + docker-run.sh (how it runs on the homeserver)
server/requirements-testrun.txt  Python pins (torch 2.8 cu126, demucs 4.0.1, basic-pitch 0.4.0)
```

Python tests: `python3 -m unittest discover -s server/testrun` and `python3 server/play/test_server.py` (both stdlib-only, so any Python 3 works).

Model for tone research: Z.ai `glm-5.3-flash`, key in `.env` (`ZAI_API_KEY`, never commit it).

## Decisions so far (Nov 2026)

These override `docs/product-spec.md` where they differ.

- **PC only for now.** No phone or web client.
- **Tabs are drafts, not perfect.** Goal: a tab that is mostly right, marks the notes it is unsure of, lets the owner fix notes (fixes are locked), and can be re-transcribed later with better models while keeping locked notes. Both lead solos and rhythm riffs.
- **Most useful piece regardless of tab accuracy:** the isolated lead/guitar stem, slowed down without pitch change, with phrase looping.
- **Tuning:** look it up with the GLM research (a new fact topic with sources, like players/guitars/amps) and cross-check against the audio (notes below E2 mean not standard). Flag disagreements rather than trusting either.
- **Dropped or later:** training our own model (the correction log is kept so the option stays open), lead/rhythm split, hammer-on/pull-off detection, most theory extras (keep key display + out-of-key flags).
- **Ask the owner before adding any paid API or service.** Audio only from files the owner provides; no downloading from streaming sites.
- **Tone uses the owner's NAM captures first** (Nov 27): when a capture of the documented amp is in their library, recipes load it in Gateway with a cab IR instead of an amp-sim stand-in. The owner's guitar is quiet into the Scarlett (DI peaks about -18 dBFS, `PLAYER_PEAK_DBFS` in research.ts), so captures need Gateway Input about +12 dB or they sound thin and clean. REAPER projects live in `Z:\Guitar Stuff\REAPER Projects\Tone Workbench\` (main one: Songs Practice).

- **Play-along backing tracks come before tabs** (owner, 2026-12-25): tabs are not good enough yet and wait for more reference songs. The owner plays over the original song with its guitar removed, slowed down, and records with OBS. Instagram upload is only an idea: do not build it unasked.

## Play Along (2026-12-25)

- **Run it** (homeserver): `server/play/run.sh` builds the image, downloads and checks the weights if missing, and (re)starts the container `guitar-buddy-play` (comes back after a reboot). `run.sh stop`, `run.sh logs`. `server.py`/`separate.py`/`tab.py` and `server/testrun` are mounted, not baked in: after changing them, run `run.sh` again.
- **Network:** port 8790 on 127.0.0.1 and the Tailscale address only. Requests need the header `X-Guitar-Buddy: 1` and a known Host name (stops web pages from using it). There is no login: anyone on the owner's tailnet can use it.
- **App side:** `http://homeserver:8790` by default; override with `GUITAR_BUDDY_SERVER` in the environment or `.env`. A song downloads once and then plays offline.
- **Files:** songs come from two read-only folders, the downloads folder above and Navidrome's library `/mnt/workspace/music-server/music` (empty on 2026-12-25; its files get the prefix `library:`), or are uploaded from the PC. Results are in `/srv/guitar-buddy/songs/<id>/` (`song.json`, `backing.flac`, `guitar.flac`).
- **Model:** BS-RoFormer-SW (6 stems) through `bs-roformer-infer` (MIT, pinned commit). The licence of the weights is unknown: personal use only, never redistribute them. backing = original - guitar with one gain for both files, so backing + guitar is the original again.
- **Player:** at 100% speed plain AudioBufferSources play (Signalsmith changes the waveform even at rate 1); below that, Signalsmith Stretch (`signalsmith-stretch`, MIT, AudioWorklet) stretches one 4-channel stream so backing and guitar stay in step. Its quirks: only one future scheduled change at a time (use `output`, not `outputTime`), one single buffer, and it needs `numberOfInputs: 1`.
- **Models compared (Dec 2026)**, tab scores as found / real / string+fret: DeFormer small instead of Demucs gave CN 74/86/84, GC 82/78/69, SMO 55/82/51 against Demucs 79/72/83, 94/68/77, 56/82/54, at 18-55 min per clip on the 4 GB GPU. BS-RoFormer-SW stems gave CN 69/80/70, GC 79/75/67, SMO 60/80/52. So **Demucs stays for tabs, BS-RoFormer is for listening**: the owner preferred its sound.

## Tabs in Play Along (2026-12-25)

- **The owner's order: a real tab first, the generator only as the backup** ("generated tabs are not good"). A real tab is a Guitar Pro/MusicXML file or a text tab pasted from a tab site; it stays in IndexedDB on the PC.
- **Lining up:** `align.ts` matches the tab's pitches in order with the notes the server heard (`listened` in `tab.json`), so wrong single notes hardly matter; tabs without a match are refused (`MIN_FOUND`). Files also use their rhythm (and drop stray matches), text tabs only the order, so a long text tab can drift by seconds: loop one part for those. In a file the busiest part sets the time for all parts; matching all parts merged jumped 16 s in a repeated riff. Measured: Shesmovedon's 31 bars came out at 3.385 s per bar (3.380 at 71 bpm); Comfortably Numb's solo was found by itself in the whole song, about 60% of its notes within 0.1 s of the solo-only pass, the rest up to 1-2 s apart where the fan tab and the recording differ. Weighing busy chords less did not help. The owner's Guitar Pro file of The Grand Conjuration (2026-12-25, never commit): 94% found over 10 minutes, every part 0.22-0.57 s behind the tab clock from start to end, also with the tab 6% too fast or slow; refused on another song. That file is in D A D F A E, the official UG tab in drop D. The player can shift the tab by hand and limit it to the loop.
- **Tab files are shown as a sheet** (owner, 2026-12-26: all playing signs, "as clean as songsterr"): `TabSheet.tsx` draws the file itself with alphaTab (no player), so rhythm, palm mutes, slides, bends and the rest are all there. `sheet.ts` moves our own cursor over it: `playedBeats` gives every beat in playing order (repeats written out), the line-up gives its song time, alphaTab's `boundsLookup` its place. Click a note to go there, drag to loop, double-click a bar to loop it. `RealTab.file` keeps the file; tabs added before have none and stay on the lane until added again. Drawing the signs on the lane by hand was tried and dropped. **The scrolling `TabLane` is for tabs without written rhythm** (pasted text, generated); it spreads out when the song is slowed down.
- **songsterr-downloader looked at (2026-12-26):** its converter (MIT) only reads Songsterr's private data and gets it by working around their blocking, so it is not used. alphaTab's own `Gp7Exporter` writes Guitar Pro files (the owner's file came back the same), but gives artificial harmonics the wrong pitch, which `guitarPro.ts` works around during the export. The owner's Grand Conjuration file was itself written by alphaTab 1.8.1, so no file from Guitar Pro itself has been compared, and no saved file has been opened in Guitar Pro.
- **Adding and saving tab files (2026-12-29):** open, drop anywhere on the Play Along page, or pick one saved on the Tabs page (`fileTab.ts`). Saving gives a Guitar Pro 7/8 file back untouched and converts the others. Pasted and generated tabs cannot be saved: they have no written rhythm.
- **Metronome in the song:** the clicks come from the tab file's own beats and bars (`placeBeats`, higher click on the 1; 6/8 in two), else from the detected beats, which can be wrong (143.6 instead of 107 bpm on The Grand Conjuration; the click speed setting fixes only half or double). Tabs added before 2026-12-25's metronome have no beats: add the file again. `steady()` smooths the line-up so the clicks do not stumble: gaps 1 ms off (median), 21 ms at worst over 10 minutes. Against the drum stem there is no overall offset, but single parts of the song are up to about 20-30 ms early or late. Checked by recording the app's sound at 100%, 50%, in a loop and with count-in.
- **Generator on the server:** `tab.py` runs `testrun/run.py` + MuScriptor inside the play container (same notes as `docker-run.sh`; MuScriptor offline from `models/hf-cache`, no token). `POST /api/songs/<id>/tab` for one part, in the same one-job queue; a new part replaces the old notes there. **Nothing is generated unless the owner asks** (their wish). Adding a real tab only sends `goal: "listen"` (Demucs + MuScriptor, no pYIN or frets) for the stretch that was not heard yet: the loop for a pasted part, else the song, at most 12 minutes at a time. About 1.5 min for a 30 s solo, 14 min for a 6:22 song; only listening took 11 min for 10:21. Removing the guitar from that one took 35 min. Splitting pYIN over processes was not faster.
- **No open library of real song tabs exists** (searched 2026-12-25): tabs are copyrighted, so GitHub has players and parsers, not tabs. DadaGP (26k Guitar Pro files) is on request for research only.

## Tabs page (2026-12-25)

- Opens Guitar Pro (.gp to .gp5, .gpx), MusicXML and Capella files with **alphaTab** (`@coderline/alphatab`, MPL-2.0, used unmodified): scrolling tab, 25-125% speed, metronome, count-in, drag to loop, volume per part, and an explanation of the signs the part uses. Files stay in the app's own IndexedDB on the PC and are never uploaded or committed.
- **Songsterr has no API for the notes.** Its official MCP server (https://www.songsterr.com/mcp) gives song details and links only, and its terms (read 2026-12-25) forbid tools or AI agents that work around Plus features or download in bulk. Personal Guitar Pro downloads need Songsterr Plus. So the app only opens Songsterr's search in the browser. Do not scrape it.
- alphaTab draws a small "alphaTab.net" credit on tabs over 10 bars. Its makers require it to stay visible.
- `engine.ts` sets `webPlatform` by hand: from a `file://` page alphaTab does not recognise itself as a module and cannot find its worker.

## Look (2026-12-25)

"Listening room": near-black, warm ivory text, ivory pills for the main action, Instrument Serif for page and song titles, album covers for colour. Ideas come from the Suno analysis in github.com/VoltAgent/awesome-design-md, which the owner pointed to; do not copy Suno's brand or commit that file. **Orange only means guitar or beat.** Colours are variables at the top of `src/styles.css`; use those. Sidebar on wide windows, bottom bar under 860 px.

## Server plan

- Python 3.11 or 3.12 in a venv or Docker (not the newest Python: torch/Demucs/Basic Pitch lag). Code goes in `server/` in this repo.
- GPU: GTX 1650 4 GB. Demucs `htdemucs_6s` with `--segment 7` (drop to 5 on out-of-memory); `--shifts` costs time, not memory. On CUDA out-of-memory, retry the stage on CPU. Everything else (Basic Pitch, pYIN, beat tracking, fret mapping, Rubber Band) is fine on CPU. One job at a time; every stage writes its output and is skipped on rerun.
- Docker with GPU needs the NVIDIA Container Toolkit (installed 2026-11-10, `--gpus all` works).

### Server state (checked 2026-11-08)

- OK: Node 24.21 / npm 11.19 (`npm test` 91/91 pass), Docker 29.7 (user in `docker` group), ffmpeg, librubberband libs, 347 GB free on `/`.
- Host Python is 3.14 only. **Python work runs in Docker** (`python:3.11-slim-bookworm`, image `guitar-buddy-testrun`): the session user has no passwordless sudo, so dnf installs need the owner, and GitHub downloads (uv's Python builds) returned 504 from this host. PyPI, download.pytorch.org, Docker Hub and dl.fbaipublicfiles.com (Demucs weights) work.
- Installed by the owner 2026-11-09: `akmod-nvidia` + `xorg-x11-drv-nvidia-cuda` 615.71.09 (kmod built and signed by the local akmods key for 7.2.7 and 7.2.15), `rubberband` CLI. The akmods key was enrolled by the owner at the laptop (MOK screen) on 2026-11-10; the GPU works. If a future key change needs re-enrolling: `sudo mokutil --import /etc/pki/akmods/certs/public_key.der`, reboot, and approve at the blue MOK screen (keyboard at the laptop; not possible over SSH). `mokutil --list-new` needs sudo to show a pending key. Check with `lsmod | grep nvidia`, `nvidia-smi`.
- NVIDIA Container Toolkit installed by the owner 2026-11-10 from NVIDIA's own repo (not in Fedora/RPM Fusion), `nvidia-ctk runtime configure --runtime=docker`. `docker-run.sh` uses the GPU by itself when `nvidia-ctk` and `nvidia-smi` work.
- **Suspend**: the GDM login screen has its own power settings (suspend after 15 min idle) and suspended the server at 01:16 on 2026-11-09 while nobody was logged in at the seat, freezing SSH sessions. Fixed: `sleep/suspend/hibernate/hybrid-sleep.target` are masked. The lid is ignored via `/etc/systemd/logind.conf.d/server.conf`; the two header-less lines in `/etc/systemd/logind.conf` are ignored by logind and harmless.
- sudo needs the owner's password: hand them exact commands, one at a time (pasted blocks get eaten by dnf's `[y/N]` prompt).
- **SELinux is enforcing** and the music folder carries the music server's container label (`container_file_t:s0:c72,c523`). Never mount it with `:z`/`:Z` (relabels it, can break the music server). `docker-run.sh` uses `--security-opt label=disable` and mounts it `:ro`.
- **Secure Boot is on**: the akmod-built NVIDIA module is signed with the local akmods key, enrolled 2026-11-10.
- No separate CUDA toolkit needed: the PyTorch cu126 wheels bundle the CUDA runtime and only need the driver.
- RAM was tight at check time (~4 GB free, swap nearly full; desktop apps running). Demucs on a 45 s clip is fine; full songs on CPU may swap.

### Next step: a test run before building the server

A throwaway script (no FastAPI yet): Demucs -> guitar stem -> Basic Pitch + pYIN on a marked segment -> fret mapping (Viterbi) -> ASCII tab, then judge how rough the draft is and which stage fails. Test songs (the owner supplies the audio files and the solo/riff start-end times):

1. Pink Floyd, "Comfortably Numb", first solo: accurate official tabs exist, so it can be scored (% notes right).
2. Porcupine Tree, "Shesmovedon" (Lightbulb Sun), solo: the real target; ~400 ms delay on the lead, no tab exists.
3. Opeth, ~~"Ghost of Perdition"~~ **"The Grand Conjuration"** (Ghost Reveries; owner's switch, 2026-11-08), opening riff: tests rhythm riffs.

Status: script written and run on all three (`server/testrun/run.py`, settings per song in `songs.json`). Comfortably Numb 2:05-2:35 (owner confirmed). Shesmovedon and Grand Conjuration times are provisional, picked by `sections.py`; the owner should confirm by ear. Run:

```bash
server/testrun/docker-run.sh --build                       # once, or after changing requirements
server/testrun/docker-run.sh comfortably-numb [--reference /srv/guitar-buddy/work/comfortably-numb/reference.txt]
server/testrun/docker-run.sh --sections shesmovedon        # whole-song stems + vocal/guitar timeline
server/testrun/docker-run.sh grand-conjuration --channel right   # one side of a wide (two-guitar) stem
```

Quick tuning loop without Docker: the note-to-tab step is `tabcore.transcribe()` (stdlib only), so a few lines of host Python can rerun it from the cached `03_basicpitch.json` / `04_pyin.csv` and score it in well under a second.

It clips segment ±5 s (separating the clip, not the whole song, keeps it fast on a 4 GB GPU or CPU), separates with Demucs (OOM: segment 7 -> 5 -> CPU), runs Basic Pitch + pYIN, maps frets, and writes `06_tab.txt` and `07_report.md` (unsure %, pYIN agreement, notes below the lowest string, whether vocals are loud in the segment, and a score against a pasted ASCII reference tab).

#### First results (2026-11-08, CPU, ~1.5 min per song)

| Song (segment) | Tab notes | Unsure | pYIN agrees with Basic Pitch |
|---|---|---|---|
| Comfortably Numb (2:05-2:40) | 71 | 46% | 35/68 |
| Comfortably Numb (2:05-2:35, seeded, scored) | 60 | 37% | see score below |
| Shesmovedon (3:26-4:25, provisional) | 179 | 87% | 12/167, 53 octave mismatches |
| Grand Conjuration (0:00-0:25, provisional) | 145 | 50% | 25/96 |
| **After round 2 (2026-11-09)** | | | |
| Comfortably Numb (2:05-2:35) | 51 | 39% | 26/45; score below |
| Shesmovedon (3:26-4:25) | 177 | 85% | 16/165 |
| Grand Conjuration (0:00-0:25, left channel) | 123 | 43% | 28/79 |

Which stage fails:
- **Separation is the main limit.** htdemucs_6s `guitar` holds lead + rhythm guitars + some bass bleed. Without a filter the Comfortably Numb "solo" was mostly D3/A2 rhythm notes. `tabcore.lead_filter` (lead mode, on by default) fixes most of it: merge back-to-back same-pitch notes (Basic Pitch re-triggers held/vibrato notes), drop notes under a higher note, drop quiet notes > 1 octave below the lead. 282 -> 63 notes on CN; the result sits in the expected 14-19 box.
- **pYIN only half-works on these stems** (polyphonic). Use its HMM voiced decision, not `voiced_prob` (median 0.01-0.18 here; a 0.5 cutoff made every note "unvoiced").
- **Shesmovedon is still bad (85% unsure), and the delay is not the main reason.** The echo filter (`find_echo_delay` + `echo_filter`) finds the delay at 0.42 s (owner: ~400 ms) and drops 17 echoes, but the big problem is that the guitar stem holds ~3.4 notes at once (rhythm guitars and the lead in the same register, both centred, L/R correlation 0.88), and pYIN follows the rhythm parts (median ~E3). Limiting pYIN to the lead's range only moved agreement 12 -> 16 of 165. Needs a lead/rhythm split that Demucs does not give (ideas: a lead-guitar separation model, or the owner's chord progression to subtract rhythm notes). Checked 2:35-3:05 as an alternative segment: vocals plus a repeated figure, not the solo.
- **Grand Conjuration vs the OFFICIAL tab** (Ultimate Guitar official, aPIRATEwithADD; owner bought UG to get it, 2026-11-10): tuning **drop D** (D A D G B E), 220 bpm, bars 1-32 typed into `work/grand-conjuration/reference.txt` (160 notes; tied notes left out). Earlier guesses DADFAE and open D (a fan tab) were wrong. Segment is now 0:00-0:38 (bar 5's Eb chord sits at ~7.1 s). Two guitars panned hard L/R (correlation 0.06). Right channel scores best overall: **56% notes found, precision 41%, same string+fret 62%** (left 52/41/63, both 54/36/55). By section: **power chords (bars 5-32) 80% found, 68% string+fret**; **intro double-stops (bars 1-4) only 10-18%** on any channel. The intro guitar is as loud as later (0.65 of the mix), so the likely cause is Basic Pitch merging fast repeated same-pitch double-stops (10/7 10/7) into one long note under distortion. Next: more onset-sensitive settings for riffs (lower onset_threshold, or re-split long notes at amplitude/onset peaks). Tunings can be given as letters (`DADGBE`, `DADF#AD`); a reference tab can declare its own tuning with `# tuning: ...`.
- **The vocals check works**: on CN, vocals come back at 2:34.8, so the solo ends ~2:35, not 2:40.
- **Score, CN solo 1 (2:05-2:35) vs a fan tab** (Ultimate Guitar, redwing_suck, 4.6/199; typed in from the owner's screenshots into `work/comfortably-numb/reference.txt`, 58 notes): **60% of reference notes found in order, precision 58%, same string+fret 34%.** Misses: bends come out as extra notes (`e14b(15)r(14)` -> F#5 G5 F#5), the fast run `D14/12-11-9-7`, and the last phrase on the D string (A3-C4), which sits in the rhythm guitars' register. 
- **Round 2 (2026-11-09): recall 60%, precision 69%, same string+fret 77%** (from 58% / 34%). What changed, all generic:
  - Bend merge (`merge_bends`): back-to-back notes 1-3 semitones apart become one bent note only when pYIN shows a continuous glide (>= 2 frames in between); a hammer-on jumps. Gives `14b15r14`. pYIN's tuning offset (+0.1 on The Wall) is measured and corrected first.
  - Bends from pYIN follow the track only while it moves smoothly and are capped at 3 semitones (this was the riff-mode `2b10` bug).
  - Fret mapper tracks a hand position (index finger fret, 4-fret box, stretch costs, shifts cost a fixed amount plus distance) and penalises high frets on the low E/A strings in solos (A17 -> D12).
  - Remaining misses: the fast run `D14/12-11-9-7` and the last D-string phrase (A3-C4), both lost under the rhythm guitars; the second half sits in a 12th-fret box where the tab uses the 7th (both are playable).
- Demucs applies a random time offset per shift even with `shifts=1`, so unseeded reruns gave different stems, notes and fret choices (string+fret match swung 3% <-> 54%). `stage_separate` now seeds `random`/`torch`; two reruns give identical notes.
- CN's end is 2:35 (owner confirmed; vocals return at 2:34.8).
- Image is 13 GB because basic-pitch pulled full TensorFlow; switching it to its ONNX backend would shrink it.

#### Goal (owner, 2026-11-10): tabs close to the owner's screenshots

`python3 server/testrun/evaluate.py [--misses]` re-scores every song with a `work/<song>/reference.txt` in ~1 s (host, stdlib) against
**80% of the tab's notes found, 70% of our notes real, 80% same string+fret**. A fix counts only if it helps across songs (no per-song tuning).
Baseline: Comfortably Numb 60% / 69% / 77%; Grand Conjuration 56% / 41% / 62% (power chords 80% found, intro double-stops ~10%).

Tried and rejected (all in the container, scored on both songs from Basic Pitch's saved raw output, `03_model_output_<channel>.npz`):
- Basic Pitch thresholds (onset 0.2-0.5, frame 0.15-0.3, min length 50/80 ms, melodia on/off): the current 0.5 / 0.3 / 80 ms / on is best overall; lower thresholds buy GC recall with a precision collapse.
- Why the GC intro is missed: the model's onset map has the D4+A4 double-stops in the right rhythm, but they are staccato, so the frame ("sustain") activation stays under 0.3 and the notes are dropped; distortion also makes a phantom difference tone an octave below the dyad (D3), which survives. Adding onset peaks back (all, or gap-only top-k with phantom removal) raises GC recall to 62-90% but precision falls to 7-34%, and on leads it breaks CN.
- Conclusion: Basic Pitch is the ceiling for distorted riffs.

**YourMT3+ for riffs (2026-11-10).** Free model (public HF Space mimbres/YourMT3, checkpoint YPTF.MoE+Multi noPS, ~560 MB);
`server/testrun/get-yourmt3.sh` downloads code + checkpoint to `/srv/guitar-buddy/models/yourmt3` (not in the repo), the image carries its
pip deps, `ymt3_notes.py` wraps it. `--transcriber auto` (default) = YourMT3+ for `kind: riff` on the **full mix** keeping General-MIDI guitar
programs 24-31, Basic Pitch for leads. Measured: GC 56/41/62 -> **61/64/72** (intro double-stops 10% -> 35% found). On CN it labels Gilmour's
lead as violin/viola/cello (guitar-only 16% found; all instruments from the stem 74% found but 37-41% real), and no BP+YourMT3+ union/vote beat
BP on both songs, so leads stay on Basic Pitch. Speed on CPU: ~40 s for a 43 s clip (whole GC run 78 s with stems cached). It outputs no
loudness (velocity always 1), so notes get amp 0.8 and the "quiet" flag never fires; riffs now show few "?" (unsure marks are weaker there).

**MuScriptor is now the default transcriber (2026-11-10).** Kyutai/Mirelo 2026 (pip `muscriptor==0.4.0`, weights gated CC BY-NC 4.0 =
non-commercial; owner's read token in `/srv/guitar-buddy/models/hf_token`, never commit/print it; weights cached in
`/srv/guitar-buddy/models/hf-cache`). Own image `guitar-buddy-muscriptor` (`Dockerfile.muscriptor`; needs numpy 2, basic-pitch needs numpy 1).
`docker-run.sh`: `run.py --prepare` (clip + stems) -> job file -> MuScriptor container (`--instruments` = the 3 guitar classes, on the
song's guitar stem/channel) -> `run.py` builds the tab. Without token+image it falls back to YourMT3+/Basic Pitch.
Leads keep the guitar class with the highest median pitch (`tabcore.pick_guitar_notes`; CN: lead = one class, rhythm = another), riffs keep all.
Medium on CPU: ~3.3 s per s of audio on the full stem, ~1.2 s/s on one channel; CN 2.8 min, GC 1.6 min, Shesmovedon (69 s) 5.3 min with stems cached.
Then the fret-mapper weights were swept (`tabcore.COST`, judged by the weaker song): no low-fret preference, no same-string pull, open strings cost 1.0 in riffs.

| Song | found / real / string+fret | was (Basic Pitch / YourMT3+) |
|---|---|---|
| Comfortably Numb | 64% / **80%** / **84%** | 60 / 69 / 77 |
| Grand Conjuration | **94%** / 68% / 77% | 61 / 64 / 72 |

MuScriptor **large** is worse than medium on both songs, so medium stays: CN 60/76/63 (medium 64/80/84), GC 86/67/75 (medium 94/68/77). It is also slow: CN 9.7 min on CPU, 6.1 min on the GPU. Its fp32 weights (5.5 GB) do not fit the 4 GB GPU; it only ran with `--dtype float16` after loading and casting on the CPU first and then moving to CUDA (MuScriptor loads straight onto the device, and its conditioners keep a `.device` attribute that must be updated too). Not worth a repo wrapper unless a better large model appears.

**On the GPU (2026-11-10)** the scores are unchanged and whole runs (fresh stems + MuScriptor medium) take CN 90 s, GC 76 s, Shesmovedon 146 s; Demucs is ~6 s per clip, MuScriptor medium ~1.3 s per s of audio, pYIN (CPU) 20-30 s.
**Shesmovedon reference (2026-11-15).** The owner commissioned a transcription of the final solo from Sergio Raimundo Cavaco
(sergiocavaco.com): standard tuning, 71 bpm, 31 bars, segment 3:25-5:07 (pickup at 3:25.8, aligned by MuScriptor's notes). It was
converted from the PDF's text layer (exact fret numbers; strings from the detected tab staff lines) into
`work/shesmovedon/reference.txt` (429 notes; tied/ghost notes in brackets and dead notes X left out). **Shesmovedon is held out**
(`"holdout": true` in songs.json): it is measured, never used to choose or tune a change, so it shows how a fix does on a song the
algorithm was not fitted to. Judge changes on CN + GC only.

**Repeated picks (2026-11-15).** Diagnosis per stage: MuScriptor's lead class already holds 83% (CN) / 74% (SMO) of the tab's
notes, but `lead_filter` cut that to 64% / 38%. Its "merge back-to-back same-pitch notes" step (built for Basic Pitch re-triggers)
merged real repeated picks, because MuScriptor writes notes edge to edge. New cached stage `attacks` (`04_attacks.json`): at each
such join, the energy rise at the note's own harmonics; `lead_filter` keeps the notes apart when it rises at all (`REPICK_DB = 0`).
Sharper detectors (band width, mean windows, pick noise) did not separate repeats from held notes better on CN, so no fitted threshold.

| Song | found / real / string+fret | was |
|---|---|---|
| Comfortably Numb | 79% / 72% / 83% | 64 / 80 / 84 |
| Grand Conjuration (riff, unchanged) | 94% / 68% / 77% | |
| Shesmovedon (held out) | 51% / 80% / 52%; 55 / 82 / 54 with the octave rule | 38 / 79 / 50 |

**Octave doubles (2026-11-15).** MuScriptor hears much of the SMO solo as E3+E4 pairs; Sergio's tab has single low notes and a web
search found nothing saying the record is octave-doubled (Wilson's octave pedal is documented only from 2008). `lead_filter` now keeps
the lower of two notes an octave apart that start within 30 ms. CN unchanged (79/72/83). The idea came from looking at SMO, so for this
rule SMO is not a blind check; confirm it on the next lead songs.

Left to reach the goal: CN recall 79%, GC precision (68%), GC string+fret (77%), and on the held-out SMO: recall 55% (the lead class
has 74%) and string+fret 54% (Sergio plays the opening low on the A/D strings).

## Other open work

- **Later (owner, 2026-11-09):** use the vocals and the rhythm/chord progression too, not just the lead: e.g. vocal timing for sections, chords under the solo (would also help tell lead from rhythm notes and pick the key).
- Timing pass 2 (only when asked): muted bars with drift measurement while the click is silent; practice timer and session summary.
- Tone: per-artist memory of confirmed facts; a 5-6 song test set graded from the research logs (`%APPDATA%\Guitar Buddy\tone-research` on the PC).

## About the owner

- Learning guitar; currently Megadeth "Kill the King" intro riff (palm-muted, 1 & 2 & 3 e & a 4 e & a, target 140 BPM, practising around 100). Listens to Pink Floyd, Porcupine Tree, Opeth.
- Cares most about sounding like the record (tone) and getting notes in the right place (timing). Wants fixes that make the app better for every song, not one-off patches.
- Prefers plain explanations; is fine with strict riff scoring.
