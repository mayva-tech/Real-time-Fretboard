# V3 benchmarks — measured values only

Machine for the baseline and Milestone 1 sections: cloud container, 4-thread Intel Xeon @ 2.30 GHz,
16 GB RAM, no GPU, Node 22.23, Python 3.13.18, PyTorch 2.15.0 (CPU use), demucs 4.1.0. 2026-12-15.
The real-model section at the end was measured on a different machine (stated there).

## Baseline before any V3 change (`feature/fretboard-live-v2` @ ff8b1a5)

| Check | Result |
|---|---|
| `npm test` | 292 / 292 passed (22 files), 2.4 s |
| `npm run lint` | 0 errors; warnings only (react-refresh / purity hints in V2 files) |
| `npm run typecheck` | clean |
| `npm run build` | OK, 0.3 s vite build, main chunk App 325 kB (102 kB gzip) |
| `npm run test:e2e` | 46 / 46 browser checks passed |
| `npm run bench` fast-solo | F1 0.815 (precision 0.864, recall 0.771) over 7 200 synthetic notes — same as V2 Phase 2 |
| `npm run bench` position (hand-written, beam 16, no hints) | 84.3% refined tab positions |

## Milestone 1 (this branch)

| Check | Result |
|---|---|
| `npm test` | 304 / 304 passed (+12 studio tests: SSE parser, mixer presets/solo, backend client pairing/401/SSE/polling, shared transport sync/loop) |
| `npm run lint` / `typecheck` | 0 errors, no warnings in any V3 file / clean |
| `npm run build` | OK; the studio is a lazy chunk (SongStudioPage 36 kB, 12 kB gzip); start-up chunks unchanged |
| `npm run test:e2e` (V2 regression) | 46 / 46 passed |
| `npm run test:e2e:studio` | 33 / 33 passed, 1 skipped (real separation: no weights). Part A uses a MOCK backend; part B the REAL backend |
| backend `pytest` | 55 passed, 2 skipped (real-model tests) |
| backend `ruff` | clean |
| Untrained htdemucs_6s architecture, 12 s stereo 48 kHz, Fast | 8.4 s on CPU — plumbing timing only; the real model's runtime is not measured |

### Separation quality

Not measured in that environment (the weights' host was blocked). Measured on Windows: see the
next section.

## Real htdemucs_6s on Windows (`integration/v2-v3-20261220`, 2026-12-20)

**Machine:** Windows 11 (10.0.26300), Intel64 Family 6 Model 170 (14 logical CPUs, torch uses 12
threads), 63.5 GB RAM, no NVIDIA GPU, so **CPU only; GPU (CUDA) is not measured**. Python 3.12.10,
torch 2.16.0+cpu, torchaudio 2.11.1+cpu, demucs 4.1.0, numpy 2.5.5, soundfile 0.14.0,
FFmpeg 9.0.2 (gyan.dev full build). Backend venv made by `setup.ps1 -BackendOnly -Cpu` under
Windows PowerShell 5.1.

**Weights:** `htdemucs_6s` = `5c90dfd2-34c22ccb.th` (55 MB) downloaded by the backend's model
manager into `%LOCALAPPDATA%\fretboard-live\models`; SHA-256 prefix `34c22ccb` verified. The
weights' licence is likely CC BY-NC (non-commercial); see backend/README.md.

**Data:** all quality numbers are on **SYNTHETIC** mixes from `backend/benchmarks/synth.py`
(generated plucked guitar, bass, drums, vocal-like and piano-like parts), because the true guitar
part is then known. No commercial or personal recordings were used. Real recordings are a
different domain (real amps, reverb, mastering), so these numbers do **not** predict quality on
real songs. Treat them as a regression baseline and a sanity check of the pipeline.

Reproduce (results land in `bench-results/`, which is git-ignored):

```powershell
cd backend
.venv\Scripts\python -m benchmarks.separation_bench --quality fast --label fast
.venv\Scripts\python -m benchmarks.separation_bench --quality balanced --label balanced
.venv\Scripts\python -m benchmarks.separation_bench --quality high --label high
.venv\Scripts\python -m benchmarks.separation_bench --quality fast --seconds 180 --cases full_band,no_guitar --label fast-180s
```

### Speed and memory, 12 s stereo 48 kHz cases (8 cases per quality)

| Quality | Runtime per 12 s case | Real-time factor | Peak process RSS |
|---|---|---|---|
| Fast | 3.9–5.7 s | 0.32–0.48 | 1.07–1.17 GB |
| Balanced | 7.6–7.9 s | 0.63–0.66 | 1.11–1.25 GB |
| High | 40.4–44.7 s | 3.37–3.73 | 1.16–1.23 GB |

Model load: 0.24 s (weights already on disk). Process RSS before loading the model: 199 MB.
Real-time factor = processing time / audio duration (below 1 = faster than real time). Excludes
upload, decoding in the browser and waveform/spectrogram views.

### Three-minute song (180 s, synthetic full band)

| Quality | Case | Runtime | Real-time factor | Peak RSS | Presence verdict |
|---|---|---|---|---|---|
| Fast | full_band | 69.1 s | 0.38 | 2.82 GB | present |
| Fast | no_guitar | 67.4 s | 0.37 | 3.33 GB | absent |
| Balanced | full_band | 80.9 s | 0.45 | 2.88 GB | present |
| Balanced | no_guitar | 79.9 s | 0.44 | 3.25 GB | **weak** (false positive) |

### Guitar stem quality (SI-SDR improvement over the mix, dB; higher is better)

| Case | Fast | Balanced | High |
|---|---|---|---|
| guitar + vocals | +15.2 | +15.5 | +15.5 |
| guitar + drums | +9.1 | +8.1 | +8.2 |
| guitar + piano | +0.4 | +3.0 | +2.9 |
| guitar + bass | +1.1 | −6.4 | −2.7 |
| full band | −1.5 | +3.2 | +2.6 |
| full band, distorted guitar | +4.1 | −1.1 | +4.6 |

`guitar_only` is left out: there the mix *is* the reference (SI-SDR 156 dB), so an improvement is
meaningless; the stem alone scores 9.4–10.5 dB SI-SDR. In absolute terms the full-band guitar stem
is poor (−13.5 to −8.8 dB SI-SDR). Higher quality settings are not consistently better on this
data. Reconstruction error (sum of stems vs input) is −3.5 to −20.4 dB.

**Is the low full-band quality our bug?** No. On the same input, our engine and the official
Demucs CLI (`python -m demucs -n 5c90dfd2 --repo <models> --shifts 0 --overlap 0.1 --float32 -d cpu`)
agree to within a maximum absolute difference of 1.04e-6 (105.9 dB below the signal). So the
quality is what the model gives on these synthetic parts.

### Guitar-presence heuristic

The verdict (present / weak / absent, from the guitar stem's level relative to the mix) is wrong in
some cases. False negatives: guitar + bass is called **absent** at Balanced and High, and
full_band at Fast (12 s) is called **weak**. False positive: the 3-minute no-guitar song at
Balanced is called **weak**. The UI must keep presenting it as an estimate. Tuning it needs real
recordings, not more synthetic cases.

### Timing, channels and sync

- Every stem has the input's sample rate, channel count and length (`stems_shape_ok` true in all
  40 stereo rows). Mono input staying mono is asserted only with the fake separator; the studio
  e2e separates a mono file with the real model successfully but does not check channel counts.
- Guitar-stem lag against the true guitar part (FFT cross-correlation, ±2048 samples): **0 samples
  in every case**.
- Stereo image: the synthetic guitar is panned right (L/R 1.94 dB). The guitar stem keeps it on the
  right but narrower: 0.6–1.9 dB.

### Job behaviour with the real model (backend tests, `FRETBOARD_REAL_MODEL=1`)

- **Cancel during separation**, 60 s song, Balanced: the job stops 2.0 s after the cancel request,
  and only `job.json` remains in the job folder.
- **Real job output**: 20 s song, Fast: stems match the input's rate, channels and frames, guitar lag
  0, all samples finite, no leftover `.part` files.
- **Delete while a stem is still being downloaded** (fixed in this batch): on Windows, an open file
  cannot be removed. Before the fix, `DELETE /jobs/{id}` answered `deleted` while the `stems` folder
  with the separated audio stayed on disk until the backend restarted. Now it answers `deleting`
  and retries in the background. The files were gone 105–113 ms after delete in three studio e2e
  runs, and in the API reproduction within 0.5 s of the download being closed.

### Browser (Chrome, real backend, real weights)

`npm run test:e2e:studio` with `STUDIO_MODELS_DIR=%LOCALAPPDATA%\fretboard-live\models`: **35/35**,
three runs in a row. Real separation of the 11.6 s mono 48 kHz test song took 7.3 s and 8.3 s in
the two runs where the time was printed. After
Play on the guitar stem, the transport clock reached 0:01 after 1.45–1.48 s, i.e. about 0.5 s
start-up. Full backend suite: 61 passed, ruff clean.

### Not measured

GPU (no NVIDIA GPU on this machine); real commercial or user recordings (none provided); Microsoft
Edge; separation quality on real guitars.
