# Play Along server image: BS-RoFormer (guitar removal) + librosa (beats). Code is mounted at run time (see run.sh).
# The first lines match testrun/Dockerfile.muscriptor so Docker reuses the cached torch layer.
FROM python:3.11-slim-bookworm
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg libsndfile1 \
    && rm -rf /var/lib/apt/lists/*
ENV PIP_NO_CACHE_DIR=1 PYTHONDONTWRITEBYTECODE=1 PYTHONUNBUFFERED=1 \
    TORCH_HOME=/opt/torch NUMBA_CACHE_DIR=/tmp/numba HOME=/tmp
RUN pip install --index-url https://download.pytorch.org/whl/cu126 torch==2.8.0 torchaudio==2.8.0
# bs-roformer-infer (MIT) pinned to a reviewed commit; the weights come from run.sh, not from the package.
RUN pip install "librosa>=0.11" \
    https://github.com/openmirlab/bs-roformer-infer/archive/c2bbac922fc693e470d0d29e0b1fc346bf050afc.tar.gz
WORKDIR /app
