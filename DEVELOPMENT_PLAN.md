# Fretboard Live V2 — development plan and tracker

Branch: `feature/fretboard-live-v2` (never merged into `main` automatically).
Status legend: ✅ done and covered by passing tests · 🟡 partial · 🧪 experimental · ⏳ planned · ⛔ blocked / needs hardware.

A phase is only marked ✅ when its acceptance tests pass. Numbers come from `BENCHMARKS.md`, which records how each was measured.

## Baseline (main @ 9ec214b, 2026-12-15)

| Check | Result |
|---|---|
| `npm test` | 147 / 147 passed (9 files) |
| `npm run build` | OK (`tsc -b` + `vite build`) |
| `npm run lint` | 0 errors, warnings only |
| `npm run test:e2e` (headless Chrome, fake-mic WAV) | 20 / 20 passed, test-tone → UI 50–70 ms |

## Phase 1 — Fix existing technical problems ✅

| § | Item | Status | Where | Tests |
|---|---|---|---|---|
| 3 | Dynamic pitch range from tuning, string count, frets, capo, A4 and bend range; mono **and** poly detectors updated live on settings change | ✅ | `audio/InstrumentRange.ts`, `AudioProcessor.configure`, `PolyphonicDetector.setRange`, `LiveController.engineConfig` | `range-reset.test.ts` (Drop C, B1 7-string, E1, 24-fret bend, capo, A4) |
| 3 | Analysis window raised automatically when the lowest string needs more periods (YIN / very low tunings) | ✅ | `effectiveWindow()` | `range-reset.test.ts` |
| 3 | High-pass filter never cuts the lowest string's fundamental | ✅ | `effectiveHighPass()` | `range-reset.test.ts` |
| 4 | Polyphonic confidence: fixed `0.6` removed; relative salience, absolute strength and temporal support kept per note | ✅ | `PolyNote`, `DetectionInfo`, `LiveController.onPoly` | `input-state.test.ts` |
| 4 | Signal clarity / pitch score / poly salience / position score / MIDI-confirmed string kept as separate fields; UI says "score (heuristic)" instead of "% likely" | ✅ | `AppStore.DetectionInfo`, `LiveNoteDisplay` | `input-state.test.ts` |
| 4 | Tab velocity no longer copies detection confidence (MIDI = real velocity, audio = RMS estimate flagged `velocityEstimated`) | ✅ | `TabEvent`, `addActive` | `input-state.test.ts` |
| 5 | Unified input state machine (idle, initializing, mic / USB audio / MIDI / simulation, mono / poly / auto / MIDI detection, error, stopping) with generation tokens | ✅ | `store/InputStateMachine.ts` | `input-state.test.ts` (pure) |
| 5 | MIDI notes ignored during microphone mode; no MIDI after Stop; stuck notes released on mode change | ✅ | `LiveController.onMidi`, `onSettings` | `input-state.test.ts` |
| 5 | MIDI-only operation never opens the microphone (Start MIDI) | ✅ | `LiveController.startMidi`, `AudioControls` | `input-state.test.ts` |
| 5 | All Notes Off (CC 123), All Sound Off (CC 120), velocity-0 Note On, configurable bend range (±2/12/24/48) | ✅ | `MidiEngine`, Settings → MIDI | `input-state.test.ts` |
| 5 | MIDI device disconnect/reconnect; audio device loss with auto-resume when the device returns | ✅ | `MidiEngine.onDisconnected/onReconnected`, `onAudioDeviceLost`, `refreshDevices` | `input-state.test.ts` |
| 5 | Duplicate active notes; start/stop and device-switch races | ✅ | `addActive`, generation checks in `start()` | `input-state.test.ts` |
| 6 | `NoteTracker.reset()` clears every internal field; `setOptions()` for light changes | ✅ | `NoteTracker` | `range-reset.test.ts` |
| 6 | Gate / clarity changes keep sustained notes; A4, mode, range changes fully reset mono + poly state | ✅ | `classifyConfigChange()` | `range-reset.test.ts`, `input-state.test.ts` |
| 7 | Worker init acknowledgement + timeout, error reporting, per-hop exception guard | ✅ | `PitchWorker`, `AudioEngine.start` | e2e (real worker) |
| 7 | Health watchdog (no frames for 2 s = stalled), AudioContext state monitoring, worklet `processorerror`, automatic restart (max 2/min) then a clear error | ✅ | `AudioEngine.checkHealth`, `LiveController.onEngineFault` | `input-state.test.ts` (fake engine); real-browser fault injection ⏳ |
| 7 | "Listening" is never shown while the engine is paused or failed; Resume audio button for suspended contexts | ✅ | `onContextState`, `AudioControls` | manual / e2e smoke |
| 8 | Channel selection: Automatic (hysteresis, no switch while a note sustains), Left, Right, any input N, stereo mix; active channel reported | ✅ | `public/worklets/capture-processor.js`, `AudioControls` | `range-reset.test.ts` (worklet loaded in a VM) |

Needs physical hardware to confirm (not claimed as verified): a real multi-channel USB interface, a real MIDI guitar hot-unplug, Bluetooth/USB mic disconnects on each OS.

## Phase 2 — Professional audio detection engine ✅ (with documented limitations)

All numbers are in BENCHMARKS.md (synthetic signals only).

1. ✅ **Fast-solo benchmark (§11).** `src/benchmarks/solo.bench.test.ts`: 7 200 notes. Covers 60–200 BPM, quarters to sixteenth triplets, six patterns (incl. legato with no re-attack, repeated notes, tremolo, string skipping) and clean / noisy / distorted. Measures precision, recall, F1, missed, false, duplicates, octave and pitch errors, onset median/p95/max, jitter and release latency. Baseline F1 0.694.
2. ✅ **Single-note detection (§9).**
   - New `OnsetDetector`: pick-attack detection from high-frequency energy.
   - Tracker guards: stability rescue, legato jump guard, restart block, 60 ms re-pick.
   - Sub-period rescue for mixtures.
   - F1 0.694 → 0.815 by default. Repeated notes 0.68 → 0.96, tremolo 0.62 → 0.92.
   - The original tracker is kept as `LEGACY_TRACKER` (Legacy profile), and it reproduces the baseline numbers.
3. ✅ **Detection profiles (§10).** Clean electric, Acoustic, Lead / fast, Distorted, Chords, Legacy and Custom (tracker sliders). They are persisted with the other settings, and a "modified" badge appears when the audio settings differ from the profile. Lead scores the best F1 (0.832, onset median 36 ms).
4. 🧪 **Hybrid Auto mode (§12) — EXPERIMENTAL.** `HybridFusion` uses the mono path for lines and switches to the poly set on strums or double stops.
   - Solo F1 0.703 (Polyphonic 0.153). Chord recall 0.67 (Polyphonic 0.89).
   - It misses some chords and double stops, so it is not the default. It gets better once Phase 4 removes false poly harmonics.
5. ✅ **ML evaluation (§13).** Spotify Basic Pitch was run on 45 benchmark cases: F1 0.619 vs 0.824 for the V2 tracker, and real-time factor 2.23 on the CPU backend. CREPE, SwiftF0 and guitar-tab models were reviewed.
   - **Not integrated**: no measured gain and no streaming latency.
   - Kept as the candidate for offline file analysis (Phase 11) and a future poly backend (`PolyphonicDetector.detect()`).
   - Reproducible via `export-ml.bench.test.ts` and `ml-score.bench.test.ts`.

Not done in Phase 2 (moved on, with reasons):
- **Spectral octave check for distorted tones.** A harmonic-profile octave lock was tried and removed: real re-picks and octave errors overlapped, and F1 fell to 0.747.
- **Adaptive window and gate.** These were not attempted. The Lead profile covers the short-window case.
- **String-skip regression.** Precision on string skipping fell 0.63 → 0.53, with more duplicates and octave errors when the previous string keeps ringing loudly. This is the top remaining mono problem.

## Phase 3 — Intelligent guitar position detection ✅ (with documented limitations)

Numbers are in BENCHMARKS.md: the position benchmark has 13 hand-written phrases plus 60 generated ones. All are synthetic fingerings, not real-guitar data.

1. ✅ **Multi-hypothesis tracking (§14).** `PositionTracker` runs a beam search over fingering paths (an HMM-style model: positions are hidden states, and each path carries its own hand position).
   - Fingering paths kept is configurable from 1 to 32; the default is 8.
   - The live display shows the best current position immediately, with alternatives.
   - Later notes revise earlier tab entries, which are marked "refined". User-corrected and MIDI-confirmed entries are never revised.
   - Tablature accuracy with no hints: 65.5% → 79.4% (hand-written) and 45.2% → 52.9% (generated). The live display is about level with V1.
   - The V1 greedy estimator is kept as a selectable fallback (Settings → Position estimation).
2. ✅ **Playing region (§15).** `RegionTracker` turns the hand estimate into a named 5-fret region.
   - It moves only after 3 notes in a new area, or immediately for a jump of 6 or more frets.
   - A lock button sits next to the estimated region in smart mode. A locked region restricts the estimate.
   - It is always labelled "Est. region", because it comes from pitch and phrase continuity only.
3. 🧪 **String timbre (§16) — EXPERIMENTAL.**
   - Harmonic-balance features are computed at each note-on in the worker (8 Goertzel harmonics).
   - A calibration in Settings asks the player to play A3 and E4 on 4 strings each.
   - A per-guitar model gives each string a likelihood, using only calibrated pitches within ±4 semitones.
   - In the tracker this is capped, supporting evidence only. It is off by default and has not been validated on a real guitar.
   - Inharmonicity, the most physically string-specific cue, was not used: a 2048-sample window cannot resolve it.
4. ✅ **User correction and learning (§17).** Clicking a tab note offers the other positions of that pitch.
   - A correction updates the tab, pins that note in the tracker and re-decodes its neighbours.
   - It also records a preference per pitch and hand area, stored on this device only. "Forget" in Settings clears it.

Limitations:
- Pitch alone cannot tell the same phrase played in two positions apart. Without a hint, online accuracy stays near 46–66%. One correction or a region lock gives 77–92%.
- The fitted weights come from synthetic phrases. They need re-fitting on real labelled playing (Phase 11 dataset).
- With a region locked, the beam's live display is 3 points below V1 on the hand-written set.

## Phase 4 — Polyphonic chord intelligence ✅ (detector gain not achieved; documented)

All numbers are in BENCHMARKS.md.

1. ⚠️ **Multi-note detection (§18).** A 29-voicing benchmark was built. The detector scores precision 0.92, exact-octave recall 0.74 and pitch-class recall 0.99.
   - Two octave fixes were implemented and measured: doubling search by spectral smoothness, and octave verification.
   - Neither improved the precision/recall balance, so both stay as off-by-default options and the detector is unchanged.
   - **Octave doublings remain the main gap.** They need real recordings, plus per-string onset timing, inharmonicity or a neural model.
2. ✅ **Playable chord-fingering solver (§19).** `ChordFingering.solveFingering` enforces:
   - one pitch per string
   - valid frets and capo
   - at most 4 fingers after the best (partial) barre
   - a span of at most 5 frets

   It ranks shapes by span, neck height, inner muted strings, crossed voices, open strings and the previous hand position. It returns alternatives with relative weights, the barre and the finger count.
   - When nothing is playable it reports why instead of inventing tablature.
   - On the true pitch sets the real shape is ranked first for 26/29 voicings and is in the top 3 for 29/29.
   - In Polyphonic and Auto modes, simultaneous notes are now placed on the fretboard and in the tab as one shape. MIDI and user-corrected positions are never moved.
3. ✅ **Chord recognition (§20).** The chord readout now shows:
   - name, root, chord tones, intervals and inversion (most of these already existed)
   - bass note, the notes heard and the likely shape (frets, fingers, barre, "other shapes are close")
   - a "no playable shape" warning
   - alternative names
   - compatible scales, arpeggio ideas and resolution chords (new `resolutionChords`, functional rules of thumb)

   Chord names are right for 22/24 named voicings from the detected sets.

## Phase 5 — Performance Mode, display modes, focus and render performance ✅

Measurements are in BENCHMARKS.md (Phase 5 section).

1. ✅ **Performance Mode (§21).** New first nav entry, `pages/PerformancePage.tsx`. It has:
   - a large fretboard and a large current note with octave, plus an optional tuner under it
   - a small input meter, key/scale, chord name and the estimated playing region (with lock)
   - Start / Simulation / Stop, full screen, the minimal OBS overlay button
   - a settings drawer and an optional note-history strip

   The Live page is unchanged and stays the advanced dashboard.
2. ✅ **View modes and themes (§22).** `store/ViewModes.ts` maps 7 presets to plain settings patches: full neck, automatic focus, manual fret range, chord shape, scale practice, improvisation and note trails. Orientation (horizontal/vertical) and the minimal YouTube overlay are separate choices. New **Minimalist** theme next to rosewood, maple, ebony and studio.
3. ✅ **Automatic focus and zoom (§23).** `useAutoFocus` turns the smoothed `RegionTracker` estimate into a window of N frets. The fretboard animates its SVG viewBox with requestAnimationFrame (no React render per frame). Settings: visible frets, transition time, sensitivity (notes in a new area before the view moves), manual region lock. Vertical focus keeps the board height fixed so the range is really drawn larger.
4. ✅ **Note indicators (§24).**
   - Existing colour layers kept (live green, root red, chord blue, scale outline, target yellow, outside orange, previous purple, dimmed dashed alternatives).
   - Colour presets: default, colour-blind safe (Okabe–Ito) and high contrast.
   - Optional glow; adjustable fade time for previous notes (note trails).
   - Size follows velocity (MIDI velocity, or the estimated pluck strength from audio); opacity follows detection strength.
   - Bends offset the marker across the string; a detected vibrato wobbles the live markers (off with reduced motion).
   - Three states: provisional (dashed hollow ring, Auto mode before confirmation), estimated (normal), confirmed (white ring, only exact per-string MIDI or a clicked position).
5. ✅ **Render performance (§25).** The neck is a memoised static SVG layer; markers are a separate light SVG layer on top; both layers are promoted to their own compositing layer. Toolbar and legend are memoised. Render time and frame pacing are measured in e2e.

**Limitations.** Frame rates are from headless Chrome with software rendering in a container, not from real devices; low-end phones are not measured. Focus follows the *estimated* region, so wrong position estimates move the view to the wrong place (the lock overrides it). Velocity from audio is an estimate of pluck strength, not true velocity.

## Phases 6–12 ⏳
Theory assistant, backing tracks, learning mode, offline file analysis, tab editing/export, overlay heartbeat + optional WebSocket bridge, webcam, computer-vision experiments, analytics, CI (started: `.github/workflows/ci.yml`), PWA, docs.

## Known limitations after Phase 3
- Position estimates are pitch + continuity heuristics fitted on synthetic fingerings; real-guitar string/fret accuracy is not measured yet.
- Fast-solo F1 is 0.55 at 50–99 ms per note (≥ 12 notes/s); octave errors on pentatonic and string-skip lines remain ~100–150 per 1 200 notes.
- Auto (hybrid) mode is experimental and below Polyphonic on chords.
- All detection accuracy numbers are from synthetic plucks and a generated WAV. No real-guitar recordings are in the repo yet.
- The polyphonic detector is still EXPERIMENTAL and adds false notes in some voicings.
- Device type ("USB audio" vs "Microphone") is guessed from the device label; browsers do not expose the transport.
- Auto-recovery restarts the whole engine (a short gap in detection); it does not resume mid-note.
