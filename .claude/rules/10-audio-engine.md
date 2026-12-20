---
paths:
  - "src/audio/**/*"
  - "src/workers/**/*"
  - "public/worklets/**/*"
---

# Audio engine rules

- Signal path: source (mic OR simulation bus) → input gain → high-pass → low-pass → AudioWorklet → MessagePort → PitchWorker → main thread `LiveController`. Raw samples must never pass through the UI thread.
- NEVER connect the microphone to `ctx.destination` (feedback). The worklet is pulled through a muted sink (`sink.gain.value = 0`). An architecture test enforces this.
- getUserMedia must keep `echoCancellation`, `autoGainControl`, `noiseSuppression` = false.
- Exactly one microphone stream at a time. `AudioEngine.stop()` must stop every track, disconnect nodes, terminate the worker and close the AudioContext.
- Do not detect pitch from the loudest FFT bin. Monophonic detection is MPM (default) or YIN in time domain, followed by `correctOctave()`.
- Keep `AudioProcessor` pure and runnable in Node, because unit tests feed it generated signals. Don't put DOM or Web Audio APIs in it.
- Defaults: MPM, bufferSize 2048, hop 512. YIN at 1024 cannot resolve low E (documented, and covered by a test).
- `NoteTracker` handles onset (RMS attack against the envelope OR against the recent minimum, plus the pick-attack flag from `OnsetDetector`), release, median filtering, bend versus legato. V2 guards (options, defaults in `DEFAULT_TRACKER_PARAMS`): `onsetThreshold` (OnsetDetector ratio), `stabilityMargin` (3-frame stability rescue), `maxLegatoSemis` (bigger jumps without an attack release instead of gliding), `restartBlockSec` (no re-start of a just-released pitch without an attack), `minRepickSec`. `LEGACY_TRACKER` reproduces the pre-V2 tracker exactly (Legacy profile, the fallback). If you change it, run `src/tests/tracker.test.ts` and `src/tests/phase2-detection.test.ts`, then `npm run bench` and compare with BENCHMARKS.md (fast-solo F1). The "picked while previous note still rings" and "re-picked same note" cases are easy to break.
- `OnsetDetector`: high-frequency first-difference energy per 128-sample block against the mean of the previous 2 blocks. Rising edge only (comparing against a long minimum caused duplicate re-picks).
- `PitchDetector.rescueSubPeriod()`: when MPM returns a pitch below the range (chord/overlap mixtures), tries period / k inside the range.
- Detection profiles live in `DetectionProfiles.ts` (clean, acoustic, lead, distorted, chords, legacy, custom). `trackerFor(id, custom)` gives tracker options; a tracker change is a 'light' config change.
- `HybridFusion` (Auto mode, EXPERIMENTAL): mono path for single notes, switches to the poly note set on strums/double stops. Benchmarked below Single-note on solos and below Polyphonic on chords: do not make it the default without new numbers.
- Latency target: under 100 ms pluck → UI. Measure it (Simulation + diagnostics panel, or e2e) instead of claiming it.
- Polyphonic detection is EXPERIMENTAL (harmonic summation, ~170 ms window). Keep the label. Spotify Basic Pitch was evaluated in Phase 2 and not integrated (see BENCHMARKS.md); it would plug in behind `PolyphonicDetector.detect()`.
- Pitch range is never hardcoded: `rangeFor()` (src/audio/InstrumentRange.ts) derives it from tuning, frets, capo, A4 and bend allowance and is passed to both detectors via `ProcessorConfig.range`. `PolyphonicDetector` defaults (40–88) are only a fallback.
- `AudioProcessor.configure()` classifies changes (`classifyConfigChange`): light (gate, clarity) must not interrupt a sustained note; full (A4, mode, range) resets mono + poly state. `NoteTracker.reset()` must clear every field (a test compares `debugInternals()` to a fresh tracker).
- The worker must answer `init` with `ready`; the engine times out after 4 s. Engine faults go to `LiveController.onEngineFault` (auto-restart ≤ 2/min, then error).
- Channel selection lives in the worklet (`channel`: 'auto' | 'mix' | index). Auto uses hysteresis; keep the worklet test in `range-reset.test.ts` passing.

- Position estimation (src/guitar): `PositionService` is the controller's single entry point. It holds `PositionTracker`, a beam search (`DEFAULT_WEIGHTS` were fitted; `LEGACY_WEIGHTS` with width 1 reproduces the greedy estimator) and the V1 `PositionEstimator` as a fallback. It also holds `RegionTracker` (estimated region with lock) and `PositionPreferences` (learned corrections in localStorage). The tracker adds a playable `HandSpan` cost (settings `handSpanLimit/handSpanFrets/handSpanStrictness` → `settingsHandSpan`); `guitar/Playability.ts` checks finished tabs (out-of-reach notes, stretch pairs). Keep its rule identical to `handSpanCost`.
- Refinements may rewrite estimated tab entries; they must never touch `confirmed` (MIDI) or `edited` (user) entries. Run `src/tests/phase3-position.test.ts` and the position benchmark when you change costs.
- `TimbreFeatures` and `TimbreModel` are EXPERIMENTAL. Timbre is capped supporting evidence and off by default. Never present it as string identification.
- Chord shapes: `ChordFingering.solveFingering` places simultaneous notes as one playable shape (LiveController.updateChordShape). It never overrides MIDI-confirmed or user-edited positions. If nothing is playable, report it; never draw impossible tablature.
- `PolyphonicDetector` options `doublings` / `verifyOctaves` were measured in Phase 4 without a net gain and are off. Re-measure with `chord-intel.bench` before turning them on.

