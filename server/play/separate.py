"""One Play Along job: separate.py <audio file> <song folder>. Runs in the guitar-buddy-play container.

BS-RoFormer-SW (6 stems, 1.2 GB of GPU memory, ~3.5 s per second of audio on the GTX 1650) finds the guitar; the
backing track is the original minus that guitar, so nothing else is lost. Beats come from the drums stem.
Prints "PROGRESS 0..1" lines and one "RESULT {json}" line for server.py.
"""

import contextlib
import json
import os
import subprocess
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

SR = 44100
MODEL = Path(os.environ.get("GB_BSR_MODEL", "/models/BS-Rofo-SW-Fixed.ckpt"))


def separate(mix: np.ndarray) -> dict[str, np.ndarray]:
    """[samples, 2] -> stems of the same shape."""
    import bs_roformer
    import torch
    import yaml
    from bs_roformer import get_model_from_config
    from bs_roformer.inference import SafeLoaderWithTuple
    from bs_roformer.utils import chunk_geometry, demix_track, load_checkpoint_state, prepare_model_for_inference
    from ml_collections import ConfigDict

    config_file = Path(bs_roformer.__file__).parent / "configs" / "BS-Rofo-SW-Fixed.yaml"
    config = ConfigDict(yaml.load(config_file.read_text(), Loader=SafeLoaderWithTuple))
    device = torch.device("cuda:0" if torch.cuda.is_available() else "cpu")
    model = get_model_from_config("bs_roformer", config)
    model.load_state_dict(load_checkpoint_state(str(MODEL), map_location=torch.device("cpu")))
    model = prepare_model_for_inference(model.to(device), device).eval()

    chunk, overlap = chunk_geometry(config)
    step = chunk // overlap
    total = -(-(len(mix) + 2 * (chunk - step)) // step)
    done = 0

    def count(*_):
        nonlocal done
        done += 1
        print(f"PROGRESS {0.95 * min(1, done / total):.4f}", file=out, flush=True)

    # demix_track writes its own time estimate without line breaks, which would swallow the PROGRESS lines.
    out = sys.stdout
    model.register_forward_hook(count)
    with open(os.devnull, "w") as quiet, contextlib.redirect_stdout(quiet):
        stems, _ = demix_track(config, model, torch.from_numpy(np.ascontiguousarray(mix.T)), device, None)
    return {name: stem.T for name, stem in stems.items()}


def find_beats(drums: np.ndarray, mix: np.ndarray) -> dict:
    """Beat times in seconds. The tempo can come out half or double; the app lets the player correct that."""
    import librosa

    mono = drums.mean(axis=1)
    if np.sqrt(np.mean(mono**2)) < 0.05 * np.sqrt(np.mean(mix**2)):
        mono = mix.mean(axis=1)  # no drums in this song
    y = librosa.resample(mono, orig_sr=SR, target_sr=22050)
    tempo, beats = librosa.beat.beat_track(y=y, sr=22050, units="time")
    return {"tempo": round(float(np.atleast_1d(tempo)[0]), 1), "beats": [round(float(b), 3) for b in beats]}


def main():
    source, folder = Path(sys.argv[1]), Path(sys.argv[2])
    wav = folder / "original.tmp.wav"
    try:
        subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-y", "-i", str(source), "-map", "0:a:0", "-ac", "2",
                        "-ar", str(SR), "-c:a", "pcm_f32le", str(wav)], check=True)
        mix, _ = sf.read(str(wav), dtype="float32", always_2d=True)
    finally:
        wav.unlink(missing_ok=True)

    stems = separate(mix)
    guitar = stems["guitar"][: len(mix)]
    backing = mix - guitar
    # One gain for both files, so they still add up to the original and neither clips.
    peak = max(float(np.abs(x).max()) for x in (mix, backing, guitar))
    gain = min(1.0, 0.98 / peak) if peak > 0 else 1.0
    for name, audio in (("backing", backing), ("guitar", guitar)):
        part = folder / f"{name}.part.flac"
        sf.write(str(part), audio * gain, SR, subtype="PCM_16")
        part.replace(folder / f"{name}.flac")
    print("PROGRESS 0.97", flush=True)
    beats = find_beats(stems["drums"][: len(mix)], mix)
    print("RESULT " + json.dumps({**beats, "duration": round(len(mix) / SR, 3)}), flush=True)


if __name__ == "__main__":
    main()
