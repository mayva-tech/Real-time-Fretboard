# Fretboard Live

Real-time guitar fretboard visualiser. Plug in (or mic up) a normal electric or acoustic guitar, press **Start Listening**, and the notes you play light up on a realistic 24-fret neck — horizontal, or vertical like a YouTube lesson overlay. Everything runs locally in the browser: no server, no paid APIs, no recordings leave your device.

> **V3 — AI Song-to-Guitar Tab Studio** (in progress) is on `feature/ai-song-to-tab-v3`. Milestone 1 (AI source separation) is implemented; see [V3 overview](#v3--ai-song-studio-milestone-1), [V3_DEVELOPMENT_PLAN.md](V3_DEVELOPMENT_PLAN.md) and [V3_BENCHMARKS.md](V3_BENCHMARKS.md).
>
> **V2** (all 12 phases) is on `feature/fretboard-live-v2`, not merged into `main`. Progress per phase: [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md). Measured numbers and how they were measured: [BENCHMARKS.md](BENCHMARKS.md).

## Documentation

| Document | What it covers |
|---|---|
| [docs/AUDIO.md](docs/AUDIO.md) | Signal path, latency budget, detection profiles, setup tips, troubleshooting |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Threads and data flow, modules, state, rendering, privacy, offline, extension points |
| [BENCHMARKS.md](BENCHMARKS.md) | Every measured number, how to reproduce it, what is synthetic or simulated |
| [DEVELOPMENT_PLAN.md](DEVELOPMENT_PLAN.md) | What each V2 phase delivered and its limitations |
| [dataset/README.md](dataset/README.md) | Benchmarking with your own recordings |
| [docs/SOURCE_SEPARATION.md](docs/SOURCE_SEPARATION.md) | V3: AI stem separation, model choice and licences, quality modes, validation status |
| [docs/AI_TRANSCRIPTION.md](docs/AI_TRANSCRIPTION.md) | V3: transcription plan for separated guitar stems (Milestone 2) |
| [backend/README.md](backend/README.md) | V3: optional local AI backend — install, hardware, API, security |

## V3 — AI Song Studio (Milestone 1)

Open a complete mixed song, separate it into **vocals, drums, bass, guitar, piano and other**
with an AI model running on your own computer, and listen to the estimated guitar stem against
the original on one synchronised transport. Guitar transcription, tab and fretboard sync from the
song are Milestone 2.

![AI Song Studio](docs/images/ai-song-studio-mock-backend.png)
*The studio UI during a browser test with the **mock backend** (`e2e/mock-backend.mjs`): the
"stems" in this picture are test tones, not a real separation.*

**Operating modes.** *Browser-only mode*: no backend, every V2 feature works as before.
*Local AI mode*: the optional Python backend is running on `127.0.0.1:8765`; the studio shows the
model, quality and processing device (CPU, NVIDIA CUDA, Apple MPS) it can use.

**Set up and start** (Node 20+, Python 3.10–3.13, FFmpeg recommended):

```bash
./setup.sh            # or: ./setup.sh --cpu (CPU-only PyTorch), --no-backend, --model
./start.sh            # backend on 127.0.0.1:8765 + web app on http://127.0.0.1:5173
# Windows: .\setup.ps1  then  .\start.ps1
```

**Separate a song.** AI Song Studio → download the model once (button in "Local AI backend") →
Open song (WAV, MP3, FLAC, M4A, AAC, OGG, AIFF; browser support for each varies, the backend
decodes all of them) → pick Fast / Balanced / High quality → Separate instruments. Then use the
presets (Original song, Guitar only, Guitar removed, No vocals, Drums and bass, Vocals and guitar),
mute/solo/volume/pan per stem, the A/B button, drag across a waveform to loop a section, and
download any stem as WAV.

**Honest limits.** Stems are AI estimates with bleed and artefacts; every guitar in the song
lands in one guitar stem. Synthetic and real-model timings are in V3_BENCHMARKS.md; licensed
multitracks have not been run, so do not treat those numbers as real-song quality. The
htdemucs_6s **weights' licence is unclear and likely non-commercial** (CC BY-NC, per the
Demucs author). Playback speed in the studio is fixed at 100% until the practice tools arrive.
Publishing separated stems of copyrighted songs may need the rights holder's permission.

**Privacy.** Audio never leaves the computer: the backend binds to localhost, checks Host and
Origin, needs a session token, and deletes job files on cancel, on request, or after 24 hours.

**Tests.** `npm test`, `npm run test:e2e`, `npm run test:e2e:studio` (mock-backend UI tests +
real-backend tests), and `cd backend && python -m pytest`.

## Run it

Requires Node 20+ and a Chromium-based browser (Chrome/Edge recommended; Firefox/Safari work without Web MIDI).

```bash
npm install
npm run dev          # http://localhost:5173  (microphone works on localhost)
```

Production build:

```bash
npm run build        # type-checks app + tests, outputs dist/
npm run preview      # http://localhost:4173
```

`dist/` is static and can be hosted anywhere over **HTTPS** (microphone access needs HTTPS or localhost). The build uses relative paths, so it also works from a sub-folder. `npm run build` first runs `scripts/vision-assets.mjs`, which copies the hand-tracking runtime from `node_modules` and downloads the 7.8 MB MediaPipe model only when the pinned SHA-256 is missing or does not match (camera tracking only). A missing model warns and the rest of the app still builds; set `REQUIRE_VISION=1` to fail, or pass `--no-download` / `--offline` to skip the network.

### Install as an app / use offline

The production build is a Progressive Web App:
- **Install:** Chrome and Edge show an install button in the address bar, or use *Settings → App & offline use → Install app*. On iPhone or iPad, use Share → *Add to Home Screen*. It opens in its own window, with shortcuts to Performance and Practice.
- **Offline:** after the first visit the whole app is cached, including audio analysis, practice, history and file analysis, so it works without a connection. Camera hand tracking works offline after its first use; its 22 MB of files are cached only when used.
- **Updates:** when a new version is deployed, the app shows *A new version is ready → Reload to update*. A running session is never replaced underneath you.
- **Not cached:** your audio, video and practice data. Those stay in the browser's own storage (see docs/ARCHITECTURE.md).
- **Debugging:** add `?nosw` to the URL to skip the service worker.

## Tests

```bash
npm test             # Vitest unit/integration tests on generated audio signals (run this for the current count)
npm run test:e2e     # real-browser checks: Chrome + Playwright, guitar WAV as a fake microphone
npm run test:e2e:studio  # Song Studio: mock backend (UI) + real backend (separation skipped without weights)
npm run bench        # synthetic benchmarks: pipeline, fast-solo (7 200 notes), chords, chord intelligence, positions → bench-results/
npm run lint && npm run typecheck   # what CI runs (.github/workflows/ci.yml) besides the above
```

`test:e2e` needs Python 3, Google Chrome (`CHROME_PATH`, default `/usr/bin/google-chrome`) (Playwright-core is a dev dependency and drives your installed Chrome; no browser download).

### What is verified automatically vs. what needs a real guitar

| Acceptance test | How it is verified |
|---|---|
| 1–4 Open E2 / A2 / E4 and E5 (12th fret) | Unit (plucked-string synthesis through the whole pipeline) **and** real Chrome via fake-mic WAV: 82.40 Hz, 109.97 Hz, 329.90 Hz, 662.07 Hz (the WAV's E5 is itself 7 ¢ sharp) |
| 5 A3 highlights all A3 positions | Unit + browser (S6/F17, S5/F12, S4/F7, S3/F2) |
| 6 Fret-range mode excludes outside positions | Unit |
| 7 Alternate tunings recalculate | Unit (Drop D, DADGAD, capo) |
| 8 Muting clears indicators | Unit (released < 200 ms) + browser |
| 9 Noise below gate → no notes | Unit (‑65 dBFS noise, plus broadband noise above the gate) |
| 10 Horizontal = vertical information | Unit (geometry) + browser (identical marker sets) |
| 11 Stop releases the microphone | Browser (track ended, AudioContext closed) |
| 12 Overlay gets notes without its own mic | Browser (`getUserMedia` calls in overlay = 0) + static import-graph test |
| 13 Simulation and live are separated | Browser (source tags, neck clicks ignored while live) |
| 14 Builds without TypeScript errors | `npm run build` (`tsc -b` over app and tests) |
| 15 Desktop and mobile | Browser at 1500 px and 390 px (no horizontal overflow) |

**Not verifiable here — needs your guitar:** real-room microphone behaviour, your audio interface, actual string bends/vibrato/hammer-ons, and per-string MIDI pickups. The synthetic tests are a strong proxy, but please try a few notes on the real instrument.

### Measured performance (this build)

* Analysis cost: ~1 ms per 512-sample hop (MPM, 2048 window) in a Web Worker.
* Pluck → note shown in the UI, measured in Chrome with the built-in test tone: **50–82 ms** (first note after start ≈ 50–120 ms while the worker warms up). This excludes your audio hardware's input latency, which browsers do not expose; the UI shows a separate *estimated* processing delay.
* Buffer-size evaluation (`npm test` prints the table): MPM is correct for all 10 reference pitches at 1024/2048/4096 samples; YIN misses low E at 1024. Default: MPM @ 2048.

## Features

* **Audio engine** — `getUserMedia` with echo-cancellation/AGC/noise-suppression off → gain → high-/low-pass filters → AudioWorklet → dedicated MessagePort → Web Worker (MPM via Pitchy, or YIN). RMS meter, clipping detection, noise gate with hysteresis, octave-error correction, adaptive smoothing, onset/release detection, input calibration, device selection, device-loss handling. The input is never routed to the speakers.
* **Performance Mode** — the simple view: a big fretboard, a big current note (with optional tuner), input meter, key, chord and playing region, Start/Stop and full screen. A drawer holds 7 view modes (full neck, automatic focus, manual fret range, chord shape, scale practice, improvisation, note trails), theme, labels, colour presets (default, colour-blind safe, high contrast), fade time, glow and focus settings. Automatic focus zooms to the estimated playing region with a smooth transition. The Live page remains the full dashboard.
* **Fretboard** — SVG rosewood/ebony/maple/"studio"/minimalist neck, metallic wound/plain strings, fret wires, inlays (double at 12/24), 12/15/21/22/24 frets, visible-range selection, realistic or equal spacing, left/right-handed, zoom, full screen, marker size, customisable colours, six label modes.
* **Position modes** — A Exact pitch · B All octaves · C Fret range · D Smart (weighted estimate with confidence + faint alternatives, never shown as confirmed) · E MIDI per-string.
* **Chord shapes** — in Polyphonic / Auto mode, simultaneous notes are placed as one *playable* shape (one note per string, ≤ 4 fingers with barres, span ≤ 5 frets) with alternatives; impossible sets are flagged instead of drawn. The chord readout adds bass note, shape, scales, arpeggios and typical resolutions.
* **Smart position tracking** — keeps several fingering paths (beam search) so later notes can fix the tablature of earlier ones; shows an *estimated* playing region you can lock; tab corrections re-anchor the estimate and are learned on this device (Settings → Position estimation → Forget). Generated tab keeps nearby fretted notes within a playable hand span (default 4 frets within 0.6 s; open strings and slides exempt; Settings → Position estimation), and avoids hard-to-press high frets on the thick strings (low E above 17, A and D above 19), and Recording Analysis flags notes that are out of reach — often wrong notes from other instruments — so you can remove them. Optional string-timbre calibration (**experimental**, off by default). The V1 greedy estimator remains as a fallback.
* **Detection modes** — Single note (fast, default) · Polyphonic (**experimental**, harmonic-summation multi-pitch, ~170 ms window) · Auto · hybrid (**experimental**: single-note path for lines, switches to the polyphonic set on strums and double stops) · MIDI. One input state machine (`store/InputStateMachine.ts`) decides which input may add notes, so MIDI never leaks into audio mode, nothing arrives after Stop, and a superseded start (device switch, double click) cannot take over.
* **Detection profiles** (Settings) — Clean electric (default), Acoustic, Lead / fast, Distorted, Chords, Legacy (the pre-V2 tracker, kept as a fallback) and Custom (sliders for the tracker parameters). Each profile's fast-solo benchmark score is in BENCHMARKS.md.
* **Any tuning** — the detectors search the range of *your* instrument (tuning, string count, fret count, capo, A4, plus a 3-semitone bend allowance), so Drop C, B standard, 7-string and 24-fret bends are covered. The analysis window and the high-pass filter adapt when a very low string needs it.
* **Multi-channel interfaces** — Input channel: Automatic (follows the channel with the guitar, never switches while a note rings), Left, Right, any input N, or stereo mix. The channel in use is shown.
* **MIDI guitar** — press **Start MIDI** in MIDI mode: the microphone is not opened. Per-string channels, velocity, velocity-0 Note On, All Notes Off / All Sound Off, configurable pitch-bend range (±2/12/24/48), hot-unplug and reconnect.
* **Reliability** — the analysis worker must acknowledge start-up; a watchdog detects a stalled pipeline, a suspended or closed AudioContext, or a crashed worklet. The engine restarts itself (max twice a minute), otherwise the app shows a clear error. It never shows "Listening" while detection is not running.
* **Theory assistant** — every note is explained against the current chord (backing track, progression, detected chord, or the key's tonic): degree, chord tone or tension (9, 11, 13…), passing notes, where to resolve, compatible scales. Chord tones and resolution targets appear on the neck near where you are playing. Performance Mode shows a one-line version.
* **Backing tracks** — open a local audio file; volume, speed (pitch kept), loop and A–B loop; a chord timeline from your progression and tempo, from your own marks, or estimated automatically (**experimental**, major/minor triads only). The current chord lights up on the neck. With a microphone, use headphones.
* **Theory** — 18 scales + custom, pentatonic boxes, 3-notes-per-string, CAGED regions, relative/parallel keys, chord recognition with inversions/slash chords/alternatives, chord explorer, interactive circle of fifths (diatonic chords, progressions, voice-leading, secondary dominants, borrowed chords), key estimation (Krumhansl–Schmuckler, never from a single note), improvisation assistant that explains *why* a note works.
* **Technique** — bend amount and class (¼, ½, 1, 1½), vibrato rate/depth/consistency, hammer-on/pull-off/slide estimates (labelled as estimates).
* **Recording analysis** — open a recording (WAV, MP3, FLAC, M4A… whatever the browser decodes). Waveform, play / slow down / loop a section, offline note and chord analysis with the live detector (~40× real time), piano roll, chord row, a fretboard that follows playback, and an editable tab. Everything stays on the device.
* **Tab playback and review** — in Recording Analysis, listen to the generated tab on its own (does it sound playable?) or together with the recording, and run *Review tab against recording*: it fixes octave and semitone errors, removes extra notes and sets note lengths, pass after pass until the tab and recording agree (heuristic; one Undo step). The fret number being played glows yellow in the tab, here and on the Live page. Tab playback plays the techniques: bends, releases and vibrato follow the pitch measured in your playing; slides, hammer-ons/pull-offs, palm mutes and harmonics have their own sound.
* **Tablature** — live tab from detected notes; an editor with undo/redo for string/fret, articulation and deletes; export TXT / JSON / MIDI (per-string channels) / MusicXML (TAB staff) / print. Estimated vs MIDI-confirmed vs user-corrected positions are distinguished, and velocity, detection strength and position score are kept as separate fields.
* **Practice** — free improvisation, note memorisation, scale, scale-pattern drills (pentatonic boxes, CAGED, 3-notes-per-string, exact octave), arpeggio, chord-tone targeting, interval recognition, ear training, timing (metronome), bend accuracy, vibrato consistency; statistics, heatmap, history in IndexedDB.
* **Progress & Analytics** — time ranges (7/30/90 days, all), minutes per week, practice streak, personal records, trends for accuracy, pitch error, timing spread, notes per minute, fastest burst and coverage, scale-degree totals, string and neck-position usage, a summed fretboard heatmap, technique counts, a side-by-side comparison of any two sessions, and exports (CSV, JSON backup with re-import, printable report / PDF). Values that depend on string/fret estimates are marked **est.**; all data stays in the browser until you export it.
* **OBS / YouTube overlay** — `?overlay=1` (options `&bg=transparent|dark|green&orientation=vertical|horizontal&from=5&to=17&delay=120&controls=0&session=…`). Note size, own fret range, visual delay (to match a lagging camera), key/chord label, note trails, hidden status text, double-click for full screen. The app sends a heartbeat: a closed or frozen app tab is detected within 3 s and the overlay clears its notes, then reconnects; with several app tabs open the overlay follows one and says so. The overlay never opens the microphone.
* **Local bridge for OBS Browser Sources** (optional) — `npm run build && npm run bridge` starts a tiny dependency-free relay on `127.0.0.1:8787` that also serves the app. Set the bridge URL in Settings → Overlay, then use `http://127.0.0.1:8787/?overlay=1&ws=auto&bg=transparent` as the Browser Source. Only note events pass through it, never audio, and it only listens on this computer. Because any web page could otherwise talk to a local WebSocket, it only accepts the app from its own address and from the usual dev/preview addresses (`localhost:5173`, `localhost:4173`); if you serve the app elsewhere, add it with `npm run bridge -- --allow-origin http://localhost:PORT`.
* **Webcam panel** (Performance Mode) — opens the camera only when you press its button (video only), camera and resolution choice, mirror, crop, side-by-side / stacked / corner layouts, picture-in-picture and full-screen video, for lesson recordings with your real guitar next to the virtual neck.
* **Fretboard tracking from the camera (EXPERIMENTAL)** — on the webcam panel: hand landmarks from MediaPipe Hand Landmarker running locally (model and WebAssembly are served by the app itself, loaded only when you press *Start tracking*; frames are never stored or sent), a 4-click guided calibration (nut and a reference fret, both outer strings), the calibrated frets/strings drawn on the video so you can check them, each fingertip's estimated fret and string with an uncertainty circle, and optional fusion: audio decides the pitch, the camera re-weights *where* on the neck it is. `npm run vision:assets` (run automatically before `dev`/`build`) fetches the 7.8 MB hand model once.
* **Simulation mode** — clearly labelled; synthetic plucks/tones/sequences/chords/bends/vibrato are fed through the *real* detector (no microphone), plus a diagnostics panel.

## Honest limitations

* A single audio signal cannot tell which string was played. Smart mode ranks positions by hand continuity, region, scale pattern and style — it is an estimate.
* Monophonic detection cannot recognise chords; use Polyphonic (experimental) or a MIDI guitar. Polyphonic detection can miss octave doublings and occasionally adds a note in dense voicings. Spotify Basic Pitch was evaluated and not bundled: on the fast-solo benchmark it scored F1 0.62 against 0.82 for the built-in tracker, and it ran slower than real time on CPU (BENCHMARKS.md). `PolyphonicDetector.detect()` is the seam to plug it in.
* Hammer-on / pull-off / slide labels from audio are heuristics.
* Every "confidence" in the UI is a heuristic score (pitch clarity × stability, relative polyphonic salience, position-estimator score). None is a calibrated probability.
* "USB audio" vs "Microphone" is guessed from the device name; browsers do not report the connection type.
* Camera fretboard tracking is experimental. Its benefit was measured on **simulated** camera observations only (BENCHMARKS.md, Phase 9); no guitar video with known fingerings has been tested. The camera cannot tell a pressed finger from a hovering one, needs recalibration when the guitar or camera moves, and in headless software rendering processed only ~3 frames/s (a GPU is expected to be much faster, not measured).
* Benchmarks use generated audio. To measure real recordings, add your own (licensed) takes in the format described in [dataset/README.md](dataset/README.md) and run `DATASET=path npm run bench -- dataset`.
* Browsers without AudioWorklet fall back to a ScriptProcessor capture: it works, with about 21 ms more latency and first-channel input only.
* OBS Browser Sources run in OBS's own browser: they receive notes through the optional local bridge (`npm run bridge`). Without it, Window Capture of the overlay window (green/dark background) is the route.

## Architecture

```
src/
  audio/    AudioEngine, AudioInputManager, AudioProcessor (per-hop pipeline), PitchDetector (MPM/YIN + octave guard),
            PolyphonicDetector, HybridFusion, NoiseGate, NoteTracker, ToneGenerator (simulation), Calibration
  workers/  PitchWorker            public/worklets/capture-processor.js (AudioWorklet)
  midi/     MidiEngine, MidiChannelMapper
  guitar/   FretboardMapper, FretboardModel, PositionService → PositionTracker (beam) + PositionEstimator (V1),
            Playability, PositionPreferences, PlayingRegion, TimbreModel, ChordFingering, TuningManager,
            TechniqueDetector, TablatureGenerator, TabEditor
  theory/   NoteUtils, ScaleEngine, ChordEngine, KeyDetector, CircleOfFifths, ImprovisationEngine
  practice/ Exercises, PracticeDb (IndexedDB), Analytics
  analysis/ OfflineAnalyzer, TabSynth, TabReview, analysisStore
  backing/  backing tracks, chord timeline
  studio/   AI Song Studio (BackendClient, StemMixer, StemPlayer, studioStore) — works with the backend absent
  store/    AppStore (settings + live state), LiveController, OverlayBridge + OverlayProtocol, improvStore
  pwa/      service-worker template + registration (install, offline, update prompt)
  video/    Webcam (explicit-click camera, video only)
  vision/   EXPERIMENTAL camera fretboard tracking: calibration homography, HandTracker (MediaPipe), fingertip estimates, audio-visual fusion
  components/, pages/, hooks/, utils/ (FrequencyUtils, FFT)
  tests/    Vitest suites + deterministic signal generators
backend/    optional local FastAPI/Demucs service (127.0.0.1:8765); Host/Origin/token checks
e2e/        Playwright acceptance run with a generated guitar WAV as fake microphone (+ fake camera, PWA, layouts, long run)
            studio.e2e.mjs: Song Studio mock + real backend
bridge/     local WebSocket relay for OBS            scripts/  vision asset fetcher
dataset/    format for your own benchmark recordings  docs/     architecture, audio, source separation, transcription
```

Debug handle: open the app with `?debug` to expose `window.fretboardLive` (`controller`, `liveStore`, `settingsStore`, `visionStore`, `pwaStore`).
