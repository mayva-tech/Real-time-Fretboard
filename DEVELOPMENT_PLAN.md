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

## Phase 2 — Professional audio detection engine ⏳ (next)

1. Fast-solo benchmark (§11): 60–200 BPM, quarter → sixteenth triplets, repeated notes, legato with **no** re-attack, string skipping, tremolo, ringing overlap, background noise. The current synthetic chromatic benchmark is too easy (F1 = 1.0 at 100 ms/note, see BENCHMARKS.md), so this comes first.
2. Detection profiles (§10): clean electric, acoustic, lead, distorted, chords, custom — persisted in localStorage.
3. Mono detector improvements (§9) driven by the benchmark: adaptive window, spectral octave check for distorted tones, adaptive gate, repeated-note onsets.
4. Hybrid Auto mode (§12): the state machine already has the `auto` detection state; fusion of the fast mono path with the poly detector.
5. ML evaluation (§13): Basic Pitch (TF.js / ONNX) offline first; integrate only with a measured gain.

## Phase 3 — Position intelligence ⏳
Beam search / Viterbi over fretboard paths, playing-region tracking with lock, optional timbre calibration, user corrections that re-rank.

## Phase 4 — Polyphonic chord intelligence ⏳
False-harmonic rejection (Drop C test still shows a spurious G3/C#6, see BENCHMARKS.md), constrained chord fingering solver, inversion / bass / alternative names.

## Phases 5–12 ⏳
Performance Mode UI, display modes and themes, auto-scroll/zoom, render performance, theory assistant, backing tracks, learning mode, offline file analysis, tab editing/export, overlay heartbeat + optional WebSocket bridge, webcam, computer-vision experiments, analytics, CI (started: `.github/workflows/ci.yml`), PWA, docs.

## Known limitations after Phase 1
- All detection accuracy numbers are from synthetic plucks and a generated WAV. No real-guitar recordings are in the repo yet.
- The polyphonic detector is still EXPERIMENTAL and adds false notes in some voicings.
- Device type ("USB audio" vs "Microphone") is guessed from the device label; browsers do not expose the transport.
- Auto-recovery restarts the whole engine (a short gap in detection); it does not resume mid-note.
