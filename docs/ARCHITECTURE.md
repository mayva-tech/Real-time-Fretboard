# Architecture

Fretboard Live is a static single-page app (Vite + React 19 + TypeScript). Everything
runs in the browser: there is no backend. The only optional server is the local
WebSocket bridge for OBS (`bridge/ws-bridge.mjs`).

## Threads and data flow

```
 microphone / interface ──► AudioContext graph (main thread owns it, audio thread runs it)
   gain → high-pass → low-pass → capture
                                   │  AudioWorklet (public/worklets/capture-processor.js),
                                   │  or the ScriptProcessor fallback on browsers without one
                                   ▼  512-sample hops + audio-clock time, over a MessagePort
                        PitchWorker (Web Worker)  ── AudioProcessor: gate → pitch (MPM/YIN)
                                   │                 → NoteTracker (onsets, legato, release)
                                   │                 → PolyphonicDetector / HybridFusion
                                   ▼  frames + note events (postMessage)
                        LiveController (main thread)
                          ├─ PositionService → PositionTracker (beam search over string/fret)
                          │      ◄─ learned corrections, timbre evidence, camera evidence (vision/)
                          ├─ TechniqueDetector (bends, vibrato, legato labels)
                          ├─ liveStore (active notes, history, tab, heat, diagnostics)
                          ├─ OverlayBridge ──► BroadcastChannel / WebSocket bridge ──► overlay windows, OBS
                          └─ practice listeners ──► usePracticeSession ──► IndexedDB (PracticeDb)
                        React UI (pages/, components/) reads stores with useSyncExternalStore
```

MIDI guitars bypass the audio path. `MidiEngine` turns MIDI channels into strings
(`MidiChannelMapper`), which gives exact positions.

## Modules

| Folder | Responsibility |
|---|---|
| `src/audio/` | `AudioEngine` (graph, worker, watchdog, capture fallback), `AudioProcessor` (per-hop pipeline, shared by the worker, offline analysis and benchmarks), `PitchDetector`, `NoteTracker`, `OnsetDetector`, `PolyphonicDetector`, `HybridFusion`, `DetectionProfiles`, `InstrumentRange`, `ToneGenerator` (simulation), `TimbreFeatures` |
| `src/workers/` | `PitchWorker`: runs `AudioProcessor` off the main thread |
| `src/guitar/` | Fret maths (`FretboardMapper`), position estimation (`PositionTracker` beam search with a playable hand-span cost, `Playability` checks on finished tabs, `PositionEstimator` V1 greedy, `PositionService`, `PositionPreferences`, `PlayingRegion`, `TimbreModel`), `ChordFingering`, `TechniqueDetector`, `TablatureGenerator` (ASCII, JSON, MusicXML, print), `TabEditor`, `FretboardModel` (orientation-independent markers) |
| `src/theory/` | Notes, scales and patterns, chords, key detection, circle of fifths, `ImprovisationEngine` |
| `src/backing/` | Backing-track player, chord timeline, experimental chroma chord estimator |
| `src/analysis/` | `OfflineAnalyzer` (whole-file analysis with the live pipeline), `TabSynth` (tab → plucked-string audio), `TabReview` (tab vs recording corrections) and its store |
| `src/practice/` | Exercises, `ArpeggioGenerator` (chords of a tab → melodic arpeggios inside a small fret box, pure), `Hexatonic` (six-note scales, their chords and neck positions; lines written by `ArpeggioGenerator`), `Tunes` + `ChordMelody` (tune → playable grips with the melody on top, learning steps, and the wait-for-the-note rules, pure), `PracticeDb` (IndexedDB), `Analytics` (pure session/history/export functions) |
| `src/store/` | `createStore` (tiny external store), `AppStore` (persisted `settingsStore` + `liveStore`), `LiveController`, `InputStateMachine`, `OverlayBridge` + `OverlayProtocol`, `ViewModes` |
| `src/video/`, `src/vision/` | Webcam; EXPERIMENTAL camera fretboard tracking (calibration homography, MediaPipe hand tracker, fingertip estimates, fusion) |
| `src/pwa/` | Service-worker template and registration (install, offline, update prompt) |
| `src/benchmarks/` | Synthetic corpora, scorers, simulated camera, dataset runner (`npm run bench`) |
| `bridge/` | Dependency-free WebSocket relay + static server for OBS Browser Sources |
| `scripts/` | `vision-assets.mjs` (copies the MediaPipe runtime, fetches the hand model) |

## State

- `settingsStore`: persisted to `localStorage` (`fretboard-live:settings:v1`). New keys merge over the defaults, so old saved settings keep working.
- `liveStore`: not persisted. Arrays are capped: history 500, tab 2000, released 9. The long-run e2e test checks these caps.
- Selectors passed to `useStore` must return primitives or stored references, never fresh objects.
- Text that changes on every note is placed in fixed-height boxes. Layout shift cost about 10 fps (measured in Phase 6).

## Rendering

The fretboard is two stacked SVGs:
- a memoised board layer
- a marker layer that re-renders per note

Both use `will-change: transform`. Automatic focus animates the SVG `viewBox` with `requestAnimationFrame`. Horizontal and vertical views share `FretboardModel`, so they show the same information. The e2e suite measures render time during a 48-note run.

## Persistence and privacy

| Data | Where it is kept |
|---|---|
| Settings | localStorage |
| Practice sessions | IndexedDB (`fretboard-live` / `sessions`) |
| Learned fingering corrections and timbre samples | localStorage |
| App files | Cache Storage (service worker) |

Audio and video are never stored or uploaded. Recording Analysis reads a file you open, in memory only. The vision runtime and model are served by the app itself.

## Offline / PWA

`vite.config.ts` builds `dist/sw.js` from `src/pwa/sw-template.js`:
- The precache list is every built file except `vision/` and source maps.
- The version is a content hash of those files.
- Navigations are answered with the cached `index.html`.
- `vision/` files are cached the first time they are used.
- A new version waits until the player presses *Reload to update*.

Worklet modules bypass service workers. The engine therefore fetches the worklet source and loads it from a blob URL, so audio capture works offline.

## Extension points

- `HandTracker`: any landmark model.
- `TrackerContext.positionEvidence` / `stringEvidence` / `handHint`: extra evidence for string/fret choice.
- `PolyphonicDetector.detect()`: an ML transcription model.
- `DetectionProfiles`: new playing situations.
- `dataset/`: your own labelled recordings for benchmarks.

## Testing

| Command | What it covers |
|---|---|
| `npm test` | Unit and integration tests on generated signals |
| `npm run test:e2e` | Real Chrome with a fake microphone WAV and fake camera, the overlay and bridge, fallbacks, layouts, a long run and the PWA |
| `npm run bench` | Report-only benchmarks |

CI runs all three (`.github/workflows/ci.yml`).
