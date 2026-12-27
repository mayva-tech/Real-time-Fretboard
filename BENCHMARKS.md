# Fretboard Live — benchmarks

Every number here was measured, with the command and conditions next to it. Synthetic signals are a regression yardstick, **not** evidence of real-guitar accuracy.

Environment for the runs below: cloud Linux container, 4 vCPU Intel Xeon @ 2.1 GHz, Node 22.23, headless Google Chrome (e2e), 2026-12-15.

## How to reproduce

| What | Command |
|---|---|
| Unit + regression tests | `npm test` |
| Pipeline benchmark (synthetic, prints JSON lines) | `npm run bench` |
| Real-browser acceptance + latency (generated guitar WAV as fake mic) | `npm run test:e2e` |
| Fast-solo benchmark (7 200 notes, writes `bench-results/solo-<label>.md/.json`) | `npm run bench` (env: `BENCH_LABEL`, `BENCH_PROFILE=lead`, `BENCH_MODE=auto\|poly`, `BENCH_CFG='{"tracker":{...}}'`) |
| Chord benchmark (mono vs poly vs auto) | `npm run bench` → `bench-results/chords.md` |
| Position benchmark (string/fret choice, greedy vs beam) | `npm run bench` → `bench-results/position-<label>.md` |
| Chord intelligence benchmark (29 voicings: detector, naming, fingering) | `npm run bench` → `bench-results/chord-intel-<label>.md` |
| Vision fusion (simulated camera) | `npm run bench` → `bench-results/vision-current.md` |
| Your own recordings (dataset/README.md) | `DATASET=path npm run bench -- dataset` → `bench-results/dataset-<name>.md` |
| Performance budgets (asserted, numbers printed) | `npx vitest run src/tests/phase11-perf.test.ts --silent=false` |
| External-model evaluation | `ML_DIR=/tmp/ml/data npm run bench` (exports signals), run the model, then `ML_DIR=… ML_RESULTS=…json npm run bench` |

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

## Phase 2 — fast-solo benchmark (§11)

`src/benchmarks/solo.bench.test.ts` + `soloBenchmark.ts`. Synthetic plucked strings (`synthPluck`) at 48 kHz, hop 512, through the real `AudioProcessor`:

- **Patterns:** chromatic run, pentatonic box (string changes), string skipping, legato (pitch changes with **no** re-attack, 4 ms crossfade), repeated same note, tremolo.
- **Tempos** 60 / 90 / 120 / 160 / 200 BPM × quarter, eighth, eighth triplet, sixteenth, sixteenth triplet (cases faster than 50 ms per note are skipped).
- **Conditions:** clean; noisy (60 Hz hum + white noise); distorted (tanh drive ×12).
- Notes on other strings ring on under the next note (≥ 3 inter-onset intervals or 0.4 s); a same-string note is damped 8 ms before the next pick.
- **Scoring:** greedy pitch + onset matching within 120 ms. Pitch errors, octave errors and duplicates are counted separately. Onset latency = time from pluck start to the hop that produced the note-on (analysis only, as above).

7 200 notes per run. Same code, same machine, single run each.

### Mono detection: baseline vs V2 (all conditions)

| Build | Precision | Recall | F1 |
|---|---|---|---|
| Baseline tracker (Phase 1 / `main` behaviour, reproduced with `LEGACY_TRACKER`) | 0.848 | 0.587 | **0.694** |
| V2, Clean profile (default) | 0.864 | 0.771 | **0.815** |
| V2, Lead profile (1024 window, 2 stable frames) | 0.861 | 0.805 | **0.832** |
| V2, Acoustic profile | 0.865 | 0.782 | 0.821 |
| V2, Distorted profile | 0.864 | 0.788 | 0.824 |

`LEGACY_TRACKER` scores 0.848 / 0.588 / 0.694, matching the baseline. This is the fallback that keeps the original behaviour available (Legacy profile).

#### By inter-onset interval (F1, baseline → V2 Clean)

| Interval | Baseline F1 | V2 F1 | V2 onset median / p95 ms |
|---|---|---|---|
| ≥ 250 ms | 0.851 | 0.924 | 55 / 79 |
| 150–249 ms | 0.684 | 0.841 | 59 / 97 |
| 100–149 ms | 0.591 | 0.763 | 58 / 98 |
| 50–99 ms | 0.349 | 0.548 | 57 / 105 |

#### By pattern (F1, baseline → V2 Clean)

| Pattern | Baseline | V2 | Note |
|---|---|---|---|
| chromatic | 0.855 | 0.893 | |
| pentatonic | 0.624 | 0.685 | octave errors still ~105 |
| string-skip | 0.487 | 0.500 | **precision fell 0.628 → 0.534**: duplicates 13 → 195, octave errors 90 → 153. This is a regression inside this pattern (see limitations). |
| legato | 0.867 | 0.913 | |
| repeated | 0.676 | 0.962 | pick-attack onset detector |
| tremolo | 0.619 | 0.923 | |

#### By condition (F1, baseline → V2 Clean)

| Condition | Baseline F1 | V2 F1 |
|---|---|---|
| clean | 0.723 | 0.824 |
| noisy | 0.698 | 0.820 |
| distorted | 0.659 | 0.799 |

Lead profile onset latency median / p95: 36 / 65 ms clean, against 57 / 95 ms for the Clean profile. Lead uses a 1024 window (MPM still covers low E at 48 kHz: it needs 874 samples), 2 stable frames and a 45 ms re-pick gap. It reacts faster, at the cost of slightly more false notes on sustained material.

#### Ablations (V2 Clean with one change; overall F1)

| Variant | F1 |
|---|---|
| V2 Clean (all on) | 0.815 |
| no pick-attack onset detector | 0.738 |
| no stability rescue | 0.796 |
| no legato jump guard | 0.796 |
| no restart block for just-released pitch | 0.799 |
| minimum re-pick gap 150 ms (old value) instead of 60 ms | 0.798 |
| onset threshold 4 / 10 (default 6) | 0.815 / 0.816 |

Every component adds measurable F1. The onset threshold is insensitive in the range 4–10.

### Hybrid Auto mode vs Polyphonic vs Single-note (§12)

| Mode | Fast-solo F1 (7 200 notes) | Chords: mean precision / recall @ 300 ms | Melody after chord (32 notes) |
|---|---|---|---|
| Single-note (V2) | **0.815** | 0.00 / 0.00 | 32 / 32 |
| Polyphonic (note set scored as notes) | 0.153 | **0.79 / 0.89** | 32 / 32 |
| Auto · hybrid (experimental) | 0.703 | 0.53 / 0.67 | 32 / 32 |

Chord benchmark (`chords.bench.test.ts`):
- 8 chords: power chords, open chords, Am7, a double stop and Drop D.
- Each is strummed over 15 ms and rings for 1.2 s, followed by a 4-note melody.

Auto is far better than Polyphonic on single-note lines and keeps chords that Single-note cannot show. It still misses the D-major chord and the double stop entirely (it never entered chord mode on them in this run; likely because the mono path kept following one note, so the entry rule never fired). Its chord accuracy is capped by the poly detector's false harmonic notes, which is Phase 4 work. **Decision: Auto stays experimental; Single-note remains the default.**

### ML models (§13)

**Spotify Basic Pitch** (`@spotify/basic-pitch` 1.0.1, ~0.9 MB model, Apache-2.0):
- Measured on the 45 clean fast-solo cases at 90 / 120 / 160 BPM (every second exported case, 720 notes).
- Run in Node with the pure-JS TensorFlow.js CPU backend, default thresholds (onset 0.5, frame 0.3, min 5 frames).
- Signals were resampled to 22 050 Hz with a simple anti-alias filter (`export-ml.bench.test.ts`). Scoring used `ml-score.bench.test.ts` with the same matcher.

| Detector | Precision | Recall | F1 | Octave err. | Other pitch err. | Speed |
|---|---|---|---|---|---|---|
| Basic Pitch (offline, whole file) | 0.488 | **0.844** | 0.619 | 205 | 309 | real-time factor 2.23 (CPU backend: slower than real time) |
| V2 single-note tracker (streaming) | **0.868** | 0.785 | **0.824** | 22 | 20 | ~0.2 ms per 10.7 ms hop |

Reading:
- Basic Pitch finds more of the notes, and it wins on the fastest string-skip and pentatonic cases (e.g. string-skip 160 BPM sixteenth-triplets: 0.50 vs 0.29).
- It also reports the notes still ringing on other strings plus harmonics, and that is most of its false notes. It is a polyphonic transcriber, not a melody tracker.
- It works on whole files with look-ahead. Its onset times are timestamps, not live detection times, so it has no comparable live latency.
- A WebGL/WASM backend in the browser would run faster than this CPU number, but the model still needs ~1 s of context per window.
- **Decision: not integrated into live detection** (no measured gain on F1, no streaming latency). It is the best candidate for the offline file-analysis feature (Phase 11) and for a future polyphonic backend behind `PolyphonicDetector.detect()`.

**CREPE, SwiftF0 and guitar-tab transcription models** (TART, Fretting-Transformer and similar) were reviewed but not run here.
- CREPE and SwiftF0 are monophonic f0 estimators. CREPE "tiny" still needs a 1024-sample window at 16 kHz (64 ms) per frame plus a neural net per hop, which is no latency gain over MPM. On this synthetic set the errors are in onsets and overlap, not f0.
- The tab-transcription models are offline and research-grade, with no browser build.
- None justified integration without real-guitar recordings to measure against (Phase 11 dataset).


## Phase 3 — position benchmark (§14–17)

`npm run bench` → `bench-results/position-<label>.md` (`src/benchmarks/position.bench.test.ts`, corpus in `positionCorpus.ts`). It scores which string (and so which fret) the app picks for each note, against two sets of phrases:

- **Hand-written** (13 phrases, 267 notes): common idioms written out with the usual fingering. These include pentatonic boxes at the 5th, 7th–10th and 12th fret, open-position scales, 3-notes-per-string, a blues lick with hammer-ons and pull-offs, B-string slides, moving triads, a string-skipping arpeggio, an open low-E riff and a 12th–17th fret sweep.
- **Generated** (60 phrases, 1 440 notes): seeded random walks through real scale patterns (pentatonic boxes, 3-notes-per-string), with position shifts.

**What this can and cannot show.** From pitch alone, many phrases have more than one valid fingering: the same box can be played in another position with identical pitches. So "correct" here means "the conventional fingering", and no engine can reach 100% without extra information. That information is what the hint columns model:
- **first note corrected:** the player fixes one note.
- **region locked:** the player locks the playing area.

No real-guitar data was used.

Metrics:
- **online:** the position shown the moment the note arrives, which is what the live fretboard displays.
- **refined:** the final position in the tablature, after later notes are allowed to revise earlier ones.
- **unplayable jumps:** consecutive fretted notes less than 0.2 s apart that are shown more than 5 frets apart.

| Set | Hints | Greedy V1 online | Beam 8 (default) online | Greedy V1 tab | Beam 8 tab |
|---|---|---|---|---|---|
| hand-written | none | 65.5% | 66.3% | 65.5% | **79.4%** |
| hand-written | first note corrected | 86.9% | 86.5% | 86.9% | 87.6% |
| hand-written | region locked | 92.1% | 88.8% | 92.1% | 91.4% |
| generated | none | 45.2% | 46.5% | 45.2% | **52.9%** |
| generated | first note corrected | 76.5% | 79.5% | 76.5% | 77.4% |
| generated | region locked | 82.4% | 81.8% | 82.4% | 85.2% |

Reading:
- **The main gain is in the tablature.** Without hints, later notes fix earlier guesses: +13.9 points on the hand-written phrases and +7.7 on the generated ones.
  - Blues lick in box 1: 18.8% → 100%.
  - A minor box 2: 58% → 100%.
- **The live display is about level with the greedy estimator** (−3.3 to +3.0 points depending on the hint). A note shown live cannot use notes that have not been played yet.
- **With a locked region, the greedy V1 is slightly better live on the hand-written set** (92.1% vs 88.8%, about 9 notes).
- One correction or a locked region helps far more than the choice of engine. That is why both are now one click away: the tab correction and the 🔒 next to the estimated region.
- Width: 8 paths is the default. 16 scores higher on hand-written tabs (84.3%) and lower on generated ones (51.9%), so the difference is within corpus noise.

**Weights.** Using the beam with the V1 cost weights unchanged makes the tablature better but the live display worse (62.5% / 44.0%). The default weights were fitted by coordinate search on the generated set, and the hand-written set was held out to check them.
- Changes: no per-fret distance or string-change cost, a stronger legato same-string bonus, a 1.2 shift cost, and a slower hand-follow of 0.25.
- A second search round raised the generated-set score but lowered the held-out set, so it was discarded as overfitting.

**Not measured:**
- String-timbre evidence. The calibration and model exist but are experimental and off by default. Synthetic plucks cannot show whether real strings differ enough, so this needs recordings from a real guitar.
- Region-change smoothness on real playing.

### Phase 3 follow-up — region-locked weights

The setup is beam 8 with the playing region locked, scored on the live (online) display. With `REGION_WEIGHTS`:

| Corpus | Before | After | V1 greedy |
|---|---|---|---|
| Hand-written | 88.8% | 91.4% | 92.1% |
| Generated | 81.8% | 84.6% | 82.4% |

The no-hint and first-note-corrected rows are unchanged, because they use the default weights. A span cost and a further weight sweep did not improve the no-hint live display. See DEVELOPMENT_PLAN.md for the reasons.

### Playable hand span (2026-12-17)

Rule: fretted notes within 0.6 s of each other at most 4 frets apart (open strings and same-string slides exempt). "Stretches" = note pairs in the final tab that break it. Beam 8, no hints, unless noted.

| Corpus | Engine | Live | Tab | Stretches |
|---|---|---|---|---|
| Hand-written (267 notes) | V1 greedy | 65.5% | 65.5% | 31 |
| | Beam, span off | 66.3% | 79.4% | 8 |
| | Beam, span on (default) | 66.7% | 80.9% | 4 |
| Generated (1 440 notes) | V1 greedy | 45.2% | 45.2% | 51 |
| | Beam, span off | 46.5% | 52.9% | 8 |
| | Beam, span on (default) | 46.6% | 49.4% | 0 |

The reference tabs themselves contain 9 (hand-written) and 67 (generated) such pairs. The generated phrases shift position fast by construction, which is why the limit costs 3.5 points of tab accuracy there.

With the region locked (live display): hand-written 91.4% → 91.0%, generated 84.6% → 84.2%.

Simulated moderate-tempo solo with band bleed (both corpora replayed at 0.25–0.7 s per note, 8% octave errors, 15% extra notes from 40–80 MIDI; 1 964 notes; beam 16):

| | Stretch pairs | After removing flagged out-of-reach notes |
|---|---|---|
| Span off | 111 | 11 |
| Span on (default) | 66 | 9 |

About 60% of the flagged notes are injected wrong notes; the rest are real notes next to a wrong one. No notes are flagged on the clean corpora. Not measured on a real recording.

### Tab review against the recording (2026-12-17)

`src/benchmarks/reviewBenchmark.ts`: every solo pattern at 90 BPM eighths, clean and distorted, 4 seeds. The input tab is the true notes with injected errors (10% octave, 6% semitone, 12% extra notes at random pitches). Scores after `reviewTab` (default hand span):

| Mix | Notes | Wrong pitches fixed | Extra notes removed | Correct notes harmed |
|---|---|---|---|---|
| Solo, clean | 384 | 43 / 59 | 33 / 46 | 0 |
| Solo, distorted | 384 | 38 / 55 | 27 / 38 | 0 |
| With band, clean | 384 | 25 / 59 | 6 / 46 | 1 |
| With band, distorted | 384 | 35 / 55 | 19 / 38 | 1 |

The band is synthetic: a plucked bass on every beat, a held A-minor chord (sines) and decaying noise hits. Tuning: an earlier variant without the onset ("starts here") tests and the repeated-note rule harmed 11 of 192 correct notes in the clean band mix (2 seeds) (mostly octave-down moves onto bass harmonics); the shipped rules harm 1. Not measured on real recordings.

### Guitar focus in a full-band mix (2026-12-22)

`src/benchmarks/mixBenchmark.ts`, single-note analysis, 96 BPM eighths, 3 phrases per mix with 2.5 s rests, clean + distorted guitar × 3 seeds (288 guitar notes per row). Band: plucked bass, electric-piano chords (panned right), voice-like melody (sawtooth through vowel formants, 5.5 Hz vibrato) and drums (centre).

| Guitar | Signal | TP | FP | Precision | Recall | F1 |
|---|---|---|---|---|---|---|
| 60% left | whole mix | 69 | 147 | 0.32 | 0.24 | 0.27 |
| | guitar focus (Auto) | 228 | 104 | 0.69 | 0.79 | 0.74 |
| | side channel (L−R), for reference | 202 | 49 | 0.80 | 0.70 | 0.75 |
| 80% right | whole mix | 64 | 151 | 0.30 | 0.22 | 0.25 |
| | guitar focus (Auto) | 227 | 162 | 0.58 | 0.79 | 0.67 |
| centre | whole mix | 80 | 144 | 0.36 | 0.28 | 0.31 |
| | guitar focus (Auto) | 82 | 153 | 0.35 | 0.28 | 0.31 |
| alone | mono | 242 | 47 | 0.84 | 0.84 | 0.84 |
| | guitar focus (Auto) | 242 | 47 | 0.84 | 0.84 | 0.84 |

Side (L−R) removes everything in the centre and is near-ideal only because these synthetic centre parts are perfectly centred; it fails completely on a centred guitar, so it is not offered as the automatic choice.

### Pentatonic box positions (2026-12-26)

Box breaks: fretted notes whose phrase (2 s, no rest > 0.8 s) spreads over more than 4 frets (`boxBreaks` in `guitar/Playability.ts`). String accuracy against the written fingering.

| Corpus | Engine | String accuracy (tab) | Box breaks |
|---|---|---|---|
| hand-written, 267 notes | beam 16, stretch rule only (before) | 81.6% | 17 |
| | beam 16, + box rule | 79.8% | 10 |
| | beam 16, + box rule + pentatonic boxes (Recording Analysis) | 81.6% | 6 |
| generated, 1440 notes | beam 16, stretch rule only (before) | 49.4% | 98 |
| | beam 16, + box rule | 46.9% | 19 |
| | beam 16, + box rule + pentatonic boxes | 54.4% | 18 |
| audio pipeline, 6 patterns × 2 conditions, 91 matched notes | before | 49.5% | 7 |
| | after | 49.5% | 3 |

Box penalty sweep (beam 8, with boxes; hand-written / generated accuracy, breaks): 0 → 83.9% / 55.4%, 27 / 61; 0.6 → 82.0% / 54.4%, 22 / 31; 1.5 (chosen) → 82.0% / 53.8%, 20 / 18; 3 → 20 / 9 breaks. 1.5 keeps accuracy at or above the old default while removing most box breaks.

### Palm mutes and accents (2026-12-27)

`src/benchmarks/palmMuteBenchmark.ts`, single-note analysis, 110 BPM eighths, 3 riffs × 3 seeds = 144 notes per condition (76 palm-muted, 40 accented); matched notes only (onset within 0.13 s, same pitch: 128 clean, 127 distorted).

| Condition | PM TP | PM FP | PM FN | PM precision | PM recall | Accent TP | FP | FN |
|---|---|---|---|---|---|---|---|---|
| clean | 66 | 0 | 10 | 1.00 | 0.87 | 22 | 5 | 18 |
| distorted | 63 | 0 | 12 | 1.00 | 0.84 | 1 | 1 | 39 |

False palm mutes on the 6 solo patterns (all notes ringing), eighths + sixteenths at 96 BPM: clean 1 of 188 notes (sixteenth tremolo), distorted 0 of 189. Decay threshold chosen from the measured distributions: ringing notes 9–57 dB/s (max), palm mutes median 110–131 dB/s, cut notes 500+ dB/s.

## Phase 4 — chord intelligence benchmark (§18–20)

`npm run bench` → `bench-results/chord-intel-<label>.md` (`chord-intel.bench.test.ts`, voicings in `chordCorpus.ts`).

**Corpus.** 29 voicings, each written as its real shape:
- power chords, open chords, E- and A-shape barres
- sevenths, sus chords, add9, E9 at the 7th fret
- inversions (D/F#, C/G)
- double stops, adjacent semitones (E4 + F4) and octaves
- slow (120 ms) ringing arpeggios

**Method.**
- Synthetic plucks, strummed 15 ms apart, through the real `AudioProcessor` in Polyphonic mode with the instrument range.
- Detector metrics are exact pitch+octave precision/recall, averaged over each fresh analysis from 0.3 to 1.2 s after the last string.
- The chord name is the top `detectChords` result for the most frequent detected set.
- The fingering metric runs the new solver on the *true* pitch set and compares its result with the real shape.

| Measure | Result |
|---|---|
| Detector precision (exact pitch + octave) | 0.919 |
| Detector recall (exact pitch + octave) | **0.743** |
| Pitch-class recall (octave forgiven) | 0.991 |
| False harmonic notes per analysis | 0.11 |
| Other false notes per analysis | 0.17 |
| Chord name correct (24 named cases) | 22 / 24 (fails: F5 with a false E4; C/G named Cadd9/G because of a false D4) |
| Fingering solver: real shape ranked first | **26 / 29** |
| Fingering solver: real shape in top 3 | **29 / 29** |

The 3 fingerings not ranked first are equally valid alternatives:
- D4+F#4 placed at frets 3/2 instead of 7/7.
- E4+F4 without the open string.
- E3+E4 with the open high E.

By kind (detector precision / recall):

| Kind | Precision / recall |
|---|---|
| power | 0.80 / 0.91 |
| open | 1.00 / 0.72 |
| barre | 1.00 / 0.61 |
| seventh | 0.96 / 0.82 |
| sus | 0.92 / 0.64 |

**The main detector weakness is octave doublings.** Recall is lost almost entirely on doubled pitches: G major is heard as G2 B2 D3 B3, and both G3 and G4 are missing. Pitch classes are complete (0.99), so chord names work, but exact octaves do not.

**Two fixes were tried and measured; neither was adopted.**

| Variant | Precision | Recall | False harmonics / analysis |
|---|---|---|---|
| Current detector (kept) | 0.919 | 0.743 | 0.11 |
| + doubling search by spectral smoothness (margin 1.3) | 0.856 | 0.759 | 0.45 |
| + doubling search (margin 2.0 / 3.5) | 0.901 / 0.909 | 0.748 / 0.743 | 0.21 / 0.18 |
| + octave verification (margin 1.0) | 0.925 | 0.698 | 0.06 |
| + octave verification (margin 1.3) | 0.925 | 0.666 | 0.04 |

- **Doubling search** (Klapuri-style spectral smoothness) adds upper octaves when the lower note's harmonics are stronger than its neighbours predict.
- **Octave verification** removes octave-up notes that the lower note explains.

Neither improves the precision/recall balance. On these signals, the harmonic amplitudes of a plucked string vary too much from harmonic to harmonic for smoothness to separate a doubling from the note's own partials. Both remain as off-by-default options (`doublings`, `verifyOctaves`) for testing on real recordings. Likely next steps are onset timing per string within the strum, inharmonicity, or a neural model, all of which need real recordings.

## Phase 5 — fretboard render performance (§25)

**Method.** `npm run test:e2e`, check "Fretboard rendering measured during a fast 48-note run": Simulation plays 48 notes at 100 ms per note on the Live page. `useRenderTimer` records the render + commit time of the fretboard component (only when `window.__renderTimes` exists, so normal use pays nothing). A requestAnimationFrame loop records frame pacing. The Performance Mode rows use the same run on the Performance page with automatic focus on, an upper-neck phrase and the history strip on. Headless Chrome, software rendering, in this container (2–4 shared cores); two or more runs per row, ranges shown.

| Stage | Render+commit median | p95 | FPS | Frames > 33 ms |
|---|---|---|---|---|
| Before (one SVG, nothing memoised) | 2.7–3.1 ms | ~7.7 ms | 51–55 | 28–51 |
| Static neck layer + marker layer | 2.3–2.8 ms | 4.8–6.5 ms | — | — |
| + memoised toolbar and legend | 1.7–2.3 ms | 3.5–5.2 ms | 56–58 | 10–21 |
| Performance Mode, vertical auto focus, before layer promotion | 1.5 ms | 3.6–4.6 ms | 40–43 | 89–95 |
| Performance Mode, vertical auto focus, layers promoted (`will-change`) | 1.2–1.3 ms | 2.5–3.6 ms | 54–57 | 14–30 |
| Performance Mode, horizontal auto focus, layers promoted | 1.3–1.4 ms | 3.4–3.5 ms | 50–53 | 23–25 |

React work per note is now about 1–2 ms. The remaining frame misses are paint/raster time in software rendering (glow filters and larger markers on the zoomed board); a GPU-composited browser should do better, but that is **not measured**. Promoting the two SVG layers mattered most on the zoomed board: the neck is no longer repainted when a marker changes.

## Phase 6 — theory assistant

**Chord estimation (experimental).** Unit test `phase6-theory.test.ts`. The synthetic backing track has 4 chords × 2 s (Am, F, C, G), each with a bass note and 6 harmonics, at 22.05 kHz. Result: 4/4 chords named correctly, boundaries within 0.5 s. On the e2e guitar WAV (single notes, no chords) it returns E/A labels, as expected for single notes. **No real backing tracks were measured**, so no accuracy claim is made.

**Render cost of note explanations.** Same 48-note run as Phase 5, Live page, exact position mode, headless Chrome:

| Live page state | FPS | Frames > 33 ms |
|---|---|---|
| Before Phase 6 | 57–58 | 11–16 |
| Before Phase 6, improvisation assistant on | 42 | 87 |
| Phase 6, explanation always on (first version) | 45–47 | 67–74 |
| + fixed-height explanation box | 54–55 | 27–31 |
| Phase 6 as shipped: explanations opt-in unless a progression or backing track is active | 58 | 11–13 |
| Phase 6 as shipped, progression on | 53 | 36 |

Updating the explanation text on every note cost more than the fretboard itself, because the panel's height changed and everything below it moved. The fixed-height box fixed most of it. The one-line summary in Performance Mode had no measurable cost (52 vs 51 fps).

## Phase 7 — offline analysis

**Same detector, offline.** On the solo patterns the offline analyser gives exactly the same precision/recall as `runDetector`, as expected: it is the same `AudioProcessor`. Speed on this container: 33–66× real time per phrase. The e2e test file (11.6 s) ran at 45×.

**Offline settings sweep.** All 6 patterns × 80/120/160 BPM × 2 and 4 notes per beat, clean, standard tuning. "String" counts notes matched by pitch and onset, against the string the generator used.

| Variant | Precision | Recall | F1 | String correct |
|---|---|---|---|---|
| clean profile, window 2048, beam 8 | 0.866 | 0.809 | 0.837 | 37.8 % |
| clean, 2048, beam 16 (shipped offline default) | 0.866 | 0.809 | 0.837 | 37.8 % |
| clean, window 4096, beam 16 | 0.767 | 0.710 | 0.738 | 45.9 % (of fewer matches) |
| lead profile, 2048, beam 16 | 0.860 | 0.819 | 0.839 | 36.1 % |

No offline-only gain was found, so offline uses the live settings. The string score is low because these patterns were written to stress *detection* (for example a chromatic run held on one string), not to be natural fingerings. The Phase 3 position benchmark is the reference for position accuracy.

**Chord analysis.** Synthetic strums of Am, C, G, E5 and F (from the Phase 4 corpus):

| Mode | Correct chord names |
|---|---|
| Auto | Am, C, G and F |
| Chords (polyphonic) | Am and G |

The other names are hurt by the detector's extra or late notes (Phase 4 limitation).

## Phase 9 — audio-visual fusion (SIMULATED camera)

`npm run bench` → `bench-results/vision-current.md`. There is no guitar video with known fingerings, so camera observations are **simulated** (`src/benchmarks/visionSim.ts`).

How the simulation works:
- The fretting fingertip sits on the true position.
- The other three fingers rest one per fret around it on nearby strings.
- Gaussian landmark noise is added, along with dropped frames and optional failures.

This measures the fusion logic, not computer-vision accuracy. Beam 8, no hints. The "online" column is the live display, as a share of notes with the right string.

| camera scenario | hand-written online | hand-written tab | generated online | generated tab |
|---|---|---|---|---|
| none (audio only) | 66.3% | 79.4% | 46.5% | 52.9% |
| good (σ 0.25 fret / 0.35 string, 95% frames) | 92.1% | 94.8% | 94.6% | 95.5% |
| typical (σ 0.5 / 0.7, 85% frames) | 92.5% | 94.4% | 93.1% | 94.1% |
| poor (σ 1 / 1.2, 60% frames) | 88.0% | 89.5% | 87.5% | 89.0% |
| typical, fretting tip occluded 30% | 89.1% | 92.1% | 91.7% | 92.6% |
| typical, one note of latency | 83.9% | 84.3% | 78.8% | 80.1% |
| typical, calibration off by +1 fret | 83.9% | 85.8% | 80.6% | 82.8% |
| typical, over-confident noise model | 84.6% | 87.3% | 87.2% | 88.8% |

All rows use the shipped settings: weight 0.5, with the camera hand hint.

Other findings:
- **Weight 1** was equal or worse than 0.5 when the hand hint was on.
- **Fingertip evidence alone (no hand hint)** gains less. Typical scenario: hand-written 85.0%, generated 82.2%.
- **An over-confident noise model without the hand hint made things worse:** hand-written 63.3%, below the 66.3% audio-only result. A camera that is trusted too much can hurt. That is why the camera's penalty is capped and its weight defaults to 0.5.
- **Latency and calibration errors cost the most.** Recalibrate when the guitar moves.

**Caveat.** The simulated hand always covers the note with one finger per fret, so the hand hint is very informative here. Real hands, real occlusion and pressing vs hovering will do worse by an unknown amount.

**Real model, measured in e2e (headless Chrome, software rendering):**
- MediaPipe Hand Landmarker found the hand in a real photo fed as the camera at 1280×720.
- It ran at about 3 fps, roughly 300 ms per frame.
- No GPU device has been measured yet.

## Phase 11 — performance targets and long-run checks (§40)

Measured in this container: Node 22 on a shared cloud CPU, and headless Chrome with software rendering. Real devices were not measured. "Asserted" means CI fails above the stated threshold. Those thresholds are looser than the targets, so slow CI runners do not cause flaky failures.

| Area | Target | Asserted | Measured |
|---|---|---|---|
| Mono analysis per 512-sample hop (budget 10.7 ms at 48 kHz) | < 2 ms mean | mean < 5.3 ms, p95 < 10.7 ms | mean 0.20 ms, p95 0.38 ms |
| Poly analysis per hop | < 5 ms mean | mean < 10.7 ms | mean 0.62 ms, p95 2.4 ms |
| Position tracker (beam 8) per note | < 0.5 ms | p95 < 2 ms | median 0.02 ms, p95 0.05 ms |
| Live fretboard render during a fast run | ≥ 50 fps, p95 render+commit < 8 ms | > 30 fps (e2e) | 56 fps, p95 6.0 ms |
| Offline analysis speed | ≥ 10× real time | — | 44–72× (generated sample dataset) |
| Hand tracking | ≥ 15 fps on a GPU | — | 3 fps / 300 ms per frame in headless software rendering (GPU not measured) |
| 40 s continuous playing (~300 notes) | heap growth < 15 MB, DOM nodes stable | yes (e2e) | heap 6.2 → 6.4 MB, nodes 2217 → 2219, listeners 447 → 447 |
| Layouts | no horizontal overflow | 9 pages × 5 sizes (e2e) | 45/45 pass, after fixing the Live page tab toolbar at 390 px |

The analysis lag the player feels is the onset latency and the window length from Phase 1, not the processing time above.

**Dataset runner, on the generated sample** (3 phrases, 28 notes, synthetic):
- F1 1.000
- String correct 26/28
- Median onset latency 56–72 ms

This only shows that the runner works. Real recordings are still needed (dataset/README.md).

## Not measured yet (needs a physical guitar or recordings)

Real-room microphone and DI recordings, distorted guitar, acoustic guitar, bends / vibrato / slides on a real string, string/fret identification accuracy, polyphonic accuracy on real chords, memory use over long sessions, render FPS on low-end hardware. The plan (Phase 11) is a labelled dataset from user-supplied or properly licensed recordings; none is bundled.
