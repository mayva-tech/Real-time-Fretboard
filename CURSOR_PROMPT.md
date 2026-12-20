# Paste this into Cursor (Agent / Composer) after opening the project folder

You are continuing work on **Fretboard Live**, an existing, working React + TypeScript + Vite + Tailwind app that listens to a guitar and lights up the played notes on a virtual fretboard in real time. Don't start over and don't scaffold a new project. Extend what's here.

## First, get oriented (do this before changing anything)
1. Read `README.md` and every file in `.cursor/rules/`. They are binding, especially `20-honesty-and-modes.mdc`.
2. Run `npm install`, then `npm test` and `npm run build` (expect no TypeScript errors). Report the results to me before editing. Test counts in this file are historical — trust `npm test`.
3. Skim `src/store/LiveController.ts`, `src/audio/AudioProcessor.ts`, `src/audio/NoteTracker.ts`, `src/guitar/FretboardModel.ts` and `src/components/Fretboard.tsx`. These are the core.

## How to work
- Make small, focused changes. After each one, run `npm test` and `npm run build`. Run `npm run test:e2e` when you touch audio, mic handling, the overlay or the main UI flow.
- Keep audio processing, guitar logic, music theory and rendering in their separate folders.
- Never fake detection results. Never mark audio-derived string/fret positions as confirmed. Keep Simulation mode clearly labelled and separate from live input. The overlay must never open the microphone.
- Measure latency and accuracy instead of claiming them.
- Don't add paid APIs, servers, analytics or anything that uploads audio.
- If a feature can't be made reliable, keep it modular and label it EXPERIMENTAL instead of hiding the limitation.

## Current state (at handoff)
- Done and tested: real mic input with device selection, gain/HPF/LPF/noise gate/calibration, MPM + YIN detection with octave correction, note tracking (onset, release, bends), horizontal and vertical 24-fret neck with left-handed view, zoom, full screen, visible fret range, realistic or equal spacing, themes, six label modes, position modes A–E, scales (18 + custom, pentatonic boxes, 3NPS, CAGED), chord recognition and explorer, circle of fifths with progressions and secondary/borrowed chords, key estimation, improvisation assistant, bend/vibrato analysis, live tablature (edit + TXT/JSON/MIDI export), practice exercises with IndexedDB history and heatmap, OBS overlay over BroadcastChannel, Web MIDI per-string input, simulation mode with diagnostics.
- Measured: pluck → UI 50–82 ms in Chrome with the built-in test tone (this excludes device input latency).
- EXPERIMENTAL: polyphonic detection (own harmonic-summation detector, ~170 ms window).
- Not yet verified with a real guitar, a real room mic or a MIDI pickup.

## Suggested next tasks (ask me which to do, or start with #1)
1. Real-guitar tuning pass: add a "Record 10 s diagnostic" button that logs per-frame RMS, frequency, clarity and tracker events to a downloadable JSON (local only), so thresholds (`gateDb`, `clarityThreshold`, onset ratios in `NoteTracker`) can be tuned against real recordings. Add a test that replays such a JSON through `NoteTracker`.
2. Optional Spotify Basic Pitch backend for polyphonic mode, lazy-loaded in a Web Worker behind the existing `PolyphonicDetector` interface, with its latency shown in the UI. Keep the current detector as the default.
3. PWA: offline support and install prompt (service worker caching `dist/`), keeping microphone permission flows clear.
4. Better OBS integration: a documented OBS Custom Browser Dock setup, and an overlay "test pattern" button.

Start with step "First, get oriented" and report back.
