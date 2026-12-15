# Fretboard Live — optional local AI backend

Separates complete songs into stems (vocals, drums, bass, **guitar**, piano, other) with the
Demucs `htdemucs_6s` model, on your own computer. The web app works fully without it
("browser-only mode"); with it, the **AI Song Studio** page can separate songs.

## Install

Python 3.10–3.13. From the repository root, `./setup.sh` (Linux/macOS) or `.\setup.ps1`
(Windows) does all of this. By hand:

```bash
cd backend
python3 -m venv .venv
. .venv/bin/activate            # Windows: .venv\Scripts\activate
# CPU only (smaller):  pip install torch torchaudio --index-url https://download.pytorch.org/whl/cpu
# NVIDIA GPU: install the CUDA build of PyTorch from https://pytorch.org/get-started/locally/
pip install -r requirements.txt
python -m app.cli devices       # what hardware PyTorch can use
python -m app.cli models download htdemucs_6s
python -m app                   # serves http://127.0.0.1:8765
```

FFmpeg is needed for M4A/AAC (and as a fallback for odd MP3s): `apt install ffmpeg`,
`brew install ffmpeg`, or `winget install Gyan.FFmpeg`. WAV, FLAC, OGG, AIFF and MP3 work without it.

## Hardware

| Device | Detected when | Notes |
|---|---|---|
| CPU | always | works everywhere; a 4-minute song takes minutes, not seconds |
| NVIDIA CUDA | a CUDA build of PyTorch sees the GPU | a warning appears if a driver exists but PyTorch has no CUDA |
| Apple Silicon (MPS) | `torch.backends.mps.is_available()` | if it fails, pick the CPU |

A device you choose explicitly is used or the job is refused; it never silently falls back.

## Configuration (environment variables)

| Variable | Default | |
|---|---|---|
| `FRETBOARD_HOST` / `FRETBOARD_PORT` | `127.0.0.1` / `8765` | a non-loopback host prints a warning |
| `FRETBOARD_DATA_DIR` | `~/.local/share/fretboard-live` (Windows `%LOCALAPPDATA%`) | jobs, models, token |
| `FRETBOARD_ALLOWED_ORIGINS` | localhost/127.0.0.1 on 5173 and 4173 | comma list of extra web-app origins |
| `FRETBOARD_TOKEN` | random per start | fixed token if you prefer |
| `FRETBOARD_PAIRING` | `1` | `0`: the page cannot fetch the token; paste it instead |
| `FRETBOARD_MAX_UPLOAD_MB` / `FRETBOARD_MAX_DURATION_S` | 300 / 1200 | |
| `FRETBOARD_JOB_TTL_HOURS` | 24 | finished jobs and their files are deleted after this |
| `FRETBOARD_DEVICE` | `auto` | `cpu`, `cuda`, `cuda:1`, `mps` |

## API (v1)

Interactive docs at `http://127.0.0.1:8765/api/v1/docs` while it runs. All routes except
`/health` and `/session` need `Authorization: Bearer <token>`.

```
GET    /api/v1/health                      version, PyTorch, FFmpeg, capabilities
GET    /api/v1/session                     token, only for an allowed browser Origin
GET    /api/v1/models                      registry + install state + licence
POST   /api/v1/models/{id}/download        start download (progress in GET /models)
DELETE /api/v1/models/{id}/download        cancel download
DELETE /api/v1/models/{id}                 delete the weights
GET    /api/v1/devices                     CPU / CUDA / MPS with warnings
POST   /api/v1/jobs                        multipart: file, model, quality (fast|balanced|high), device
GET    /api/v1/jobs | /jobs/{id}           state, stage, progress, timings, stats
GET    /api/v1/jobs/{id}/events            Server-Sent Events until the job ends
DELETE /api/v1/jobs/{id}                   cancel a running job / delete a finished one and its files
GET    /api/v1/jobs/{id}/stems             stem list
GET    /api/v1/jobs/{id}/stems/{name}      WAV ("original" = the unchanged upload)
GET    /api/v1/jobs/{id}/stems/{name}/view waveform peaks (+ spectrogram for guitar/original)
```

Transcription endpoints arrive with Milestone 2.

## Privacy and security

Audio never leaves the computer. The service binds to 127.0.0.1, rejects other Host headers
(DNS rebinding) and other Origins, and needs a per-start token that only the allowed web-app
origins can fetch. Uploads are identified by content, size- and length-limited, stored under
generated ids, and decoded by libsndfile or FFmpeg with a forced demuxer and only the `file`
protocol, never through a shell. Cancelled and failed jobs delete their audio at once; finished
jobs after the TTL, or when you press "Delete separation files".

## Tests

```bash
pip install -r requirements-dev.txt
ruff check .
python -m pytest -q                                      # fake separators + untrained architecture
FRETBOARD_REAL_MODEL=1 python -m pytest tests/test_real_model.py   # needs the weights
python -m benchmarks.separation_bench --quality fast     # needs the weights
```

## Licences

Demucs code: MIT. **htdemucs_6s weights: unclear; the Demucs author says likely CC BY-NC**
(trained on Meta internal data). Use them for personal, non-commercial purposes. See
`../docs/SOURCE_SEPARATION.md`.
