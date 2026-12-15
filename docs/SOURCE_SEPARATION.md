# AI source separation (V3)

Status: **Milestone 1 implemented; real-model quality not yet measured** (see "Validation status").

## Pipeline

```
uploaded file (kept unchanged, input.<fmt>)
  → content sniffing (magic bytes, not the file name)
  → decode at the file's own rate, every channel kept (libsndfile, FFmpeg fallback)
  → resample to 44.1 kHz for the model (polyphase), mono duplicated to stereo
  → Demucs normalisation (subtract mean, divide by std of the mid channel)
  → demucs.apply.apply_model: overlapping segments, triangular cross-fade,
    optional random shifts, progress + cancellation through its callback
  → de-normalise → resample back to the original rate → trim/pad to the original length
  → one WAV per stem: same rate, same channel count, same number of samples as the input
```

Every stem lines up sample-for-sample with the original (checked by `test_alignment_with_identity_model`:
lag 0, error < 0.002 away from transients after two resampling steps). Mono input gives mono stems.
WAVs are 16-bit unless a stem peaks above full scale, then 32-bit float so nothing is clipped.

## Model choice

| Model | Guitar stem | Weights | Licence | Status |
|---|---|---|---|---|
| **htdemucs_6s** (Hybrid Transformer Demucs, 6 sources) | yes (drums, bass, other, vocals, guitar, piano) | official, `dl.fbaipublicfiles.com`, SHA-256 prefix `34c22ccb` | code MIT; weights "not clear", the author says **likely CC BY-NC** (Meta internal training data) | **integrated** |
| htdemucs / htdemucs_ft (4 sources) | no | official | as above | not offered: no guitar stem |
| BS-RoFormer / Mel-Band RoFormer | community 6-stem checkpoints exist (e.g. "BS-RoFormer SW 6-stem") | third-party uploads | unclear / not stated by an original author | investigated, not integrated |
| MDX-Net (UVR) | vocal/instrumental models | community | varies | not useful for guitar |
| Open-Unmix | 4 sources | official | MIT | no guitar stem |
| htdemucs_6s ONNX conversions | yes | third-party (Hugging Face) | inherits the weights' licence | candidate for a browser-only option, not integrated |

Rules followed: a model that only produces vocals/drums/bass/other is **not** offered, and the
"other" stem is never renamed "guitar". The registry (`backend/app/services/model_manager.py`)
only lists models whose stems were checked against the publisher's files.

**Licence warning.** The Demucs README states that the licence of the weights is unclear and that
the 6-source model, trained only on Meta's internal data, is likely CC BY-NC. Treat it as
personal, non-commercial use. The app shows this next to the model and the CLI prints it before
downloading. A commercial product needs a model with a clear licence.

## Quality modes

Each mode maps to real `apply_model` parameters, nothing else:

| Mode | shifts | overlap | Effect |
|---|---|---|---|
| Fast | 0 | 0.10 | one pass, least overlap |
| Balanced | 1 | 0.25 | the Demucs command-line defaults |
| High quality | 4 | 0.50 | 4 randomly time-shifted passes averaged; ~4–8× slower |

Shifts are random; the engine seeds PyTorch so a run is repeatable.

## Model management

- Downloaded on request (app button or `python -m app.cli models download htdemucs_6s`) from the
  publisher's URL into `<data>/models/`; never stored in Git.
- Checked against the published 8-hex SHA-256 prefix. The full SHA-256 is recorded in
  `manifest.json` on first download and verified before every load, so a file that changes on disk
  is refused. (The publisher only publishes the prefix, so the first download is trust-on-first-use.)
- Download progress, cancellation, free-disk check, deletion.
- One model is kept in memory and reused between jobs.

## Quality assessment in the app

- Original vs guitar A/B on one transport (switching keeps the position), solo/mute per stem.
- Waveform per stem and a log-frequency spectrogram of the guitar stem.
- Per-stem level relative to the mix and the stems-vs-mix residual. These are **display
  heuristics**, not purity measurements.
- Guitar presence: `absent` below −30 dB relative to the mix, `weak` below −20 dB. A heuristic
  threshold, chosen so a song with no guitar is not presented as having a guitar part; it has not
  been calibrated on real songs yet.

## Measuring separation quality

`backend/benchmarks/separation_bench.py` measures, against known reference stems:

- SI-SDR of the guitar stem, and of the untouched mix (the "do nothing" baseline);
- leakage of each other instrument into the guitar stem (energy of its least-squares projection,
  dB relative to the stem), compared with the same number in the mix.

Cases: guitar only, + bass, + drums, + vocals, + piano, full band (clean and distorted guitar) and
**no guitar**. The built-in cases are SYNTHETIC (Karplus-Strong guitar, synthetic drums/voice/piano);
real multitracks are run with `--dataset DIR` (one folder per song with `guitar.wav` and the other
stems). The manual GitHub workflow "Separation benchmark" downloads the weights and runs it.

### Validation status

- Real htdemucs_6s weights could not be downloaded in the development environment (the host was
  blocked by its network policy), so **no separation-quality number exists yet**. The real-model
  tests (`tests/test_real_model.py`) and the benchmark are written and skip until the weights exist.
- Verified without the weights: the full code path with the real `demucs.apply` and the htdemucs
  6-source architecture (random, untrained weights), alignment, mono/stereo, chunking, progress,
  cancellation, files, cleanup.

## Long songs and memory

`apply_model` processes overlapping segments (the model's own segment length), so model memory does
not grow with song length; the output tensor (6 stems × 2 channels × samples × 4 bytes ≈ 250 MB for
a 5-minute song) does. Limits: 300 MB upload, 20 minutes (configurable). Stems are written to disk
and the browser decodes a stem only when it is first heard.

## Not done yet

Guitar sub-separation (lead vs rhythm, several guitars) — no suitable trained model was found;
the guitar stem holds every guitar. Browser-only separation (ONNX Runtime Web / WebGPU) —
candidate weights exist as third-party ONNX conversions; not evaluated.

Sources: [Demucs README and licence](https://github.com/adefossez/demucs#license),
[htdemucs_6s ONNX conversion](https://huggingface.co/adowu/htdemucs-6s-onnx),
[BS-RoFormer SW 6-stem](https://huggingface.co/studio409/BSRoformer-SW-6Stem-GGUF).
