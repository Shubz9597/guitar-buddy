#!/usr/bin/env bash
# Build and (re)start the Play Along server on the homeserver:  server/play/run.sh
#   server/play/run.sh stop     stop and remove it (songs stay on disk)
#   server/play/run.sh logs     follow its log
#
# It listens on 127.0.0.1 and this machine's Tailscale address only (not the home network), port 8790, and comes
# back after a reboot. The music folders are mounted read-only; SELinux: label=disable, NEVER :z/:Z (see testrun).
set -euo pipefail
HERE="$(cd "$(dirname "$0")" && pwd)"
NAME=guitar-buddy-play
MUSIC="${GB_MUSIC_DIR:-/mnt/workspace/music-server/downloads/complete}"
LIBRARY="${GB_LIBRARY_DIR:-/mnt/workspace/music-server/music}"  # Navidrome's folder; skipped when missing
SONGS="${GB_SONGS_DIR:-/srv/guitar-buddy/songs}"
MODELS="${GB_MODELS_DIR:-/srv/guitar-buddy/models}"
MODEL_DIR="$MODELS/bs-roformer-sw"
HF_CACHE="$MODELS/hf-cache"  # MuScriptor's weights for tabs, downloaded once by testrun/docker-run.sh
PORT="${GB_PLAY_PORT:-8790}"
CKPT="$MODEL_DIR/BS-Rofo-SW-Fixed.ckpt"
SHA=24e7d35ee9c64415673d3fd33e06a67cac2c103c5df6267ba1576459c775916e

case "${1:-start}" in
  stop) exec docker rm -f "$NAME" ;;
  logs) exec docker logs -f --tail 100 "$NAME" ;;
  start) ;;
  *) echo "usage: run.sh [start|stop|logs]" >&2; exit 2 ;;
esac

mkdir -p "$SONGS" "$MODEL_DIR" "$HF_CACHE"
if ! compgen -G "$HF_CACHE/hub/models--MuScriptor--muscriptor-medium/snapshots/*" >/dev/null; then
  echo "MuScriptor's weights are missing, so writing tabs will fail: run server/testrun/docker-run.sh for one song first." >&2
fi
if [[ ! -s "$CKPT" ]]; then  # 700 MB; licence of these weights is unknown: personal use only
  curl -fL --retry 3 -o "$CKPT.part" https://huggingface.co/enerjazzer/BS-ROFO-SW-Fixed/resolve/main/BS-Rofo-SW-Fixed.ckpt
  echo "$SHA  $CKPT.part" | sha256sum -c -
  mv "$CKPT.part" "$CKPT"
fi

docker build -t "$NAME" "$HERE"

addresses=127.0.0.1
hosts="$(hostname -s)"
if ip="$(tailscale ip -4 2>/dev/null | head -1)" && [[ -n "$ip" ]]; then
  addresses="$addresses,$ip"
  hosts="$hosts,$(tailscale status --json | python3 -c 'import json,sys; n=json.load(sys.stdin)["Self"]["DNSName"].rstrip("."); print(n + "," + n.split(".")[0])')"
else
  echo "Tailscale is not running: the server will only answer on this machine." >&2
fi

gpu=()
if command -v nvidia-ctk >/dev/null && nvidia-smi >/dev/null 2>&1; then gpu=(--gpus all); fi
library=()
if [[ -d "$LIBRARY" ]]; then library=(-v "$LIBRARY:/library:ro" -e GB_LIBRARY_DIR=/library); fi
docker rm -f "$NAME" >/dev/null 2>&1 || true
docker run -d --name "$NAME" --restart unless-stopped --init --network host --memory 9g \
  --user "$(id -u):$(id -g)" --security-opt label=disable --cap-drop ALL "${gpu[@]}" \
  -v "$HERE:/app:ro" -v "$MODEL_DIR:/models:ro" -v "$MUSIC:/music:ro" -v "$SONGS:/songs" "${library[@]}" \
  -v "$HERE/../testrun:/testrun:ro" -v "$HF_CACHE:/hf:ro" -e GB_TESTRUN_DIR=/testrun -e HF_HOME=/hf -e HF_HUB_OFFLINE=1 \
  -e GB_MUSIC_DIR=/music -e GB_SONGS_DIR=/songs -e GB_PLAY_PORT="$PORT" \
  -e GB_PLAY_ADDRESSES="$addresses" -e GB_PLAY_HOSTS="$hosts" \
  "$NAME" python -u /app/server.py >/dev/null
sleep 2
docker logs "$NAME"
