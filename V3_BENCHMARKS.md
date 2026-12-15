# V3 benchmarks — measured values only

Machine for everything below: cloud container, 4-thread Intel Xeon @ 2.30 GHz, 16 GB RAM, no GPU,
Node 22.23, Python 3.13.18, PyTorch 2.15.0 (CPU use), demucs 4.1.0. 2026-12-15.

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

**Not measured.** The htdemucs_6s weights are hosted on `dl.fbaipublicfiles.com`, which the
development environment's network policy blocked, so no real separation has been run. The
benchmark (`python -m benchmarks.separation_bench`) and the real-model tests are ready; run them
locally or with the manual "Separation benchmark" workflow, and the numbers go here.
