# Fretboard Live V3 — AI Song-to-Guitar Tab Studio: development tracker

Branch `feature/ai-song-to-tab-v3`, created from `feature/fretboard-live-v2` @ `ff8b1a5`
(the latest verified V2 commit: all 12 V2 phases + Phase 3 follow-up). Nothing is merged into
`main` or the V2 branch. Measured numbers live in `V3_BENCHMARKS.md`.

Priority pipeline: **Complete song → AI guitar separation → guitar transcription → playable TAB →
synchronised fretboard → interactive practice.**

## Phase 0 — audit (done)

- Branches: `main` (V1), `feature/fretboard-live-v2` (V2, 12 phases), no uncommitted changes.
- Architecture confirmed (docs/ARCHITECTURE.md): React 19 + TS + Vite, stores outside React,
  AudioWorklet → Worker detection, `analysis/OfflineAnalyzer` runs the live detectors offline on a
  whole file (mono mix-down at 48 kHz), `guitar/PositionService` beam search + `ChordFingering`
  solver, `TabEditor` undo/redo, MusicXML/MIDI/ASCII exports.
- All files named in the V3 brief exist. Baseline at this Phase 0 audit: 292 unit tests, 46 browser checks, build and
  type check clean, fast-solo F1 0.815 (synthetic). Outstanding V2 limits that matter for V3:
  string-skip duplicates and octave errors in mono detection, polyphonic detector experimental,
  no real-guitar measurements, the offline analyser mixes to mono before analysis.

## Milestone 1 — functional source separation ✅ (real-model run pending)

Delivered:
- `backend/`: optional FastAPI service on 127.0.0.1:8765. Health, session pairing, models
  (list/download/cancel/delete), devices, jobs (upload, status, SSE progress, cancel, delete),
  stems and waveform/spectrogram views. One worker thread, persistent `job.json`, restart recovery,
  24 h TTL cleanup, queue limit.
- Separation engine on `demucs.apply.apply_model` with htdemucs_6s; stems keep the original rate,
  channel count and length; Fast / Balanced / High map to real `shifts` / `overlap` values.
- Model manager: registry of verified models only, download with progress, SHA-256 prefix check
  + full-hash pinning, cache, delete, licence text.
- Device manager: CPU, CUDA, Apple MPS detection, warnings, explicit device selection that never
  silently falls back.
- Security: localhost bind, Host-header check (DNS rebinding), Origin allow-list, bearer token
  (pairing only for allowed origins), size/duration limits, content sniffing, FFmpeg with forced
  demuxer and `file`-only protocol, generated job ids, no shell.
- AI Song Studio page (nav "AI Song Studio", lazy-loaded): drag-and-drop/open, validation,
  metadata, model/quality/device pickers, progress, cancel, retry, model manager, operating-mode
  badge; synchronised multitrack player (one Web Audio clock), mute/solo/volume/pan, 7 presets,
  A/B original vs guitar, waveforms, guitar spectrogram, drag-to-loop, stem download, delete.
- Setup/launch scripts (`setup.sh`, `start.sh`, `setup.ps1`, `start.ps1`), CI for backend lint,
  tests and studio browser tests, manual separation-benchmark workflow.
- Docs: `docs/SOURCE_SEPARATION.md`, `docs/AI_TRANSCRIPTION.md`, `backend/README.md`.

Open in Milestone 1:
- **Real separation measured on Windows CPU** (2026-12-20): see V3_BENCHMARKS.md. GPU still unmeasured (no NVIDIA GPU). Licensed real songs still not provided.
- Weights licence is likely CC BY-NC (author's statement): non-commercial use.

## Milestone 2 — song-to-tab pipeline (in progress on `feature/fretboard-live-v3-integrated`)

Done:
1. Transcribe the guitar stem with the V2 analyser (stereo → mono only at the analysis step). Loop range is honoured; mix is used (and labelled) when there is no stem.
3. Unified note events (`sourceStem`, `engine`), no-guitar guard (no transcription from an `absent` or silent stem).
5. Fretboard synchronised to the studio transport (estimated positions); open in the tab editor; TXT/JSON/MIDI/MusicXML export; Original / Guitar / TAB / Guitar+TAB / Backing+TAB on one clock.
6. Synthetic gate: isolated guitar F1 beats a mix that contains a competing guitar-range line (`src/tests/stem-transcribe.test.ts`). Studio e2e: mock guitar stem → 4 notes, estimates labelled.

Open:
2. Evaluate Basic Pitch on guitar stems; integrate only if it beats B on the labelled set. (V2: Basic Pitch F1 0.619 vs MPM 0.824 on fast solos — not adopted.)
4. Offline position optimisation (wider beam vs Viterbi, benchmarked), playable-tab checks.
6. Remaining A–E on licensed real stems (none provided).

## Milestones 3–6

3 Studio: editable tab in the studio, section looping UI, pitch-preserving speed, exports
(stems mix WAV, MIDI, MusicXML), timeline zoom. 4 Learning: backing tracks with live detection,
dual fretboards, key/chord analysis, solo analysis, adaptive speed. 5 Advanced (only where
validated): lead/rhythm, multiple guitar voices, neural guitar transcription, techniques,
structure. 6 Production: real-recording benchmarks, persistence of song projects (OPFS/IndexedDB
with consent), performance, security review, docs.
