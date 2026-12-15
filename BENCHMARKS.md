# Fretboard Live — benchmarks

Every number here was measured, with the command and conditions next to it. Synthetic signals are a regression yardstick, **not** evidence of real-guitar accuracy.

Environment for the runs below: cloud Linux container, 4 vCPU Intel Xeon @ 2.1 GHz, Node 22.23, headless Google Chrome (e2e), 2026-12-15.

## How to reproduce

| What | Command |
|---|---|
| Unit + regression tests | `npm test` |
| Pipeline benchmark (synthetic, prints JSON lines) | `npm run bench` |
| Real-browser acceptance + latency (generated guitar WAV as fake mic) | `npm run test:e2e` |

`npm run bench` runs `src/benchmarks/pipeline.bench.test.ts`. It feeds Karplus-Strong-style plucks (`synthPluck`) through the same `AudioProcessor` the worker uses, at 48 kHz, hop 512, MPM @ 2048, and scores note-ons against ground truth (±120 ms onset tolerance).

**Onset latency here is analysis latency only**: time from the start of the synthetic pluck to the end of the hop on which the note-on fired. It excludes device input latency, AudioContext output latency and display. It is *not* end-to-end latency, and it is not the analysis window length.

## Baseline vs. Phase 1

Baseline = `main` @ 9ec214b with the same benchmark file copied in. Phase 1 = this branch.

### Monophonic, chromatic E2 → D6 (47 notes, every semitone of a 22-fret standard guitar)

| Note length | Build | Precision | Recall | F1 | Octave err. | Onset latency median / p95 / max (ms) | CPU per hop median / p95 (ms) |
|---|---|---|---|---|---|---|---|
| 350 ms | baseline | 1.00 | 1.00 | 1.00 | 0 | 52.7 / 68.0 / 70.0 | 0.22 / 0.36 |
| 350 ms | Phase 1 | 1.00 | 1.00 | 1.00 | 0 | 52.7 / 68.0 / 70.0 | 0.18 / 0.42 |
| 150 ms | baseline | 1.00 | 1.00 | 1.00 | 0 | 57.3 / 68.0 / 70.0 | 0.17 / 0.32 |
| 150 ms | Phase 1 | 1.00 | 1.00 | 1.00 | 0 | 57.3 / 68.0 / 70.0 | 0.17 / 0.20 |
| 100 ms | baseline | 1.00 | 1.00 | 1.00 | 0 | 57.3 / 68.0 / 69.3 | 0.17 / 0.22 |
| 100 ms | Phase 1 | 1.00 | 1.00 | 1.00 | 0 | 57.3 / 68.0 / 69.3 | 0.17 / 0.20 |

Reading: Phase 1 changed correctness at the edges of the range, not standard-tuning accuracy, so identical detection results are expected. CPU differences are within run-to-run noise on a shared container. **This benchmark is too easy** — every synthetic note has a clean, strong attack and nothing rings over it. Phase 2 starts by replacing it with the fast-solo benchmark (legato, repeated notes, overlap, noise, distortion, 60–200 BPM).

### Polyphonic analysis cost (5-note Am7 voicing, 8192-sample window)

| Build | median / p95 / max (ms per analysis) |
|---|---|
| baseline | 2.06 / 3.02 / 11.3 |
| Phase 1 | 2.19 / 5.80 / 10.8 |

Runs every 2048 samples (~43 ms at 48 kHz) in the worker; p95 jitter is container noise (single run each).

### Range regressions fixed in Phase 1 (from `npm test`, `range-reset.test.ts`)

| Case | Baseline result | Phase 1 result |
|---|---|---|
| Mono: Drop C low string C2 (65.4 Hz) | no note-on | C2 |
| Mono: 7-string B1 (61.7 Hz) | no note-on | B1 |
| Mono: E1 custom tuning (41.2 Hz) | no note-on | E1 (window stays 2048 with MPM at 48 kHz) |
| Mono: 24-fret high E bent +3 semitones, G6 ≈ 1568 Hz | not detected (fixed 1500 Hz ceiling) | G6 |
| Poly: Drop C power chord C2 G2 C3 | `G2 C3 G3 C#6` (C2 missing, fixed MIDI 40 floor) | `C2 G2 C3 G3 C#6` (C2 found; G3 and C#6 are false harmonics — Phase 4) |

### Real browser (`npm run test:e2e`, headless Chrome, generated WAV as fake microphone)

| Build | Checks | Test-tone → UI note-on (5 plucks, ms) |
|---|---|---|
| baseline | 20 / 20 | 70, 53, 58, 50, 70 |
| Phase 1 | 20 / 20 | 70, 50, 58, 50, 82 · rerun 70, 50, 70, 58, 70 |

This includes worklet → worker → main thread → React render, but not hardware input latency (browsers do not expose it). Fake-audio capture in headless Chrome is not a real sound card.

## Not measured yet (needs a physical guitar or recordings)

Real-room microphone and DI recordings, distorted guitar, acoustic guitar, bends / vibrato / slides on a real string, string/fret identification accuracy, polyphonic accuracy on real chords, memory use over long sessions, render FPS on low-end hardware. The plan (Phase 11) is a labelled dataset from user-supplied or properly licensed recordings; none is bundled.
