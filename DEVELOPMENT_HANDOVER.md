# Development handover — Fretboard Live

For the next developer (Claude Code or human) taking over from the Cursor sessions. Read this first, then
CLAUDE.md (rules), KNOWN_ISSUES.md (what is broken), BRANCH_INTEGRATION_PLAN.md (how to merge), and
ENGINEERING_AUDIT.md (evidence).

## 1. What the product is

A local-only, browser-based guitar fretboard visualiser:

* **V1 (main):** live pitch detection from a mic/USB interface/MIDI guitar, SVG fretboard (horizontal/vertical),
  scales, chords, circle of fifths, OBS overlay, practice exercises, PWA.
* **V2 (`feature/fretboard-live-v2`):** detection profiles, polyphonic and Auto (experimental) modes, smart
  position tracking, Recording Analysis (offline analysis → editable tab with undo/redo, exports TXT/JSON/MIDI/
  MusicXML), tab review against the recording, tab audio playback with techniques, hand-span checks,
  comfort-fret limits, experimental camera hand tracking, backing tracks.
* **V3 (`feature/fretboard-live-v3-integrated`):** AI Song Studio — optional Python FastAPI backend on
  127.0.0.1:8765 that separates a song into stems with Demucs (htdemucs_6s); stem mixer/player in the browser;
  browser-only mode when the backend is absent. Guitar-stem → TAB exists (`src/studio/StemTranscribe.ts`).
  Stems and camera positions are estimates. htdemucs_6s weights are likely CC BY-NC.

All audio processing is local; no uploads, analytics or paid APIs (binding rule).

## 2. State of the repository (2026-12-20, updated)

| Item | State |
|---|---|
| Working branch | `feature/fretboard-live-v3-integrated` (from `integration/v2-v3-20261220`). Not merged to `main`. Not pushed. |
| Living tracker | `FINAL_COMPLETION_TRACKER.md` — do not restart completed phases |
| `main` | V1 only; it is the default branch on GitHub |
| Git identity | none configured; use one-shot `-c user.name=May Villa -c user.email=mayva.tech@gmail.com` when the owner asks for a commit |
| Weights | `%LOCALAPPDATA%\fretboard-live\models`; SHA-256 `34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd` |

## 3. Environment on this machine

* Windows 11, Windows PowerShell 5.1 (no PowerShell 7), Node 24.19, npm 11.17, Python 3.12.10 (`py -3.12`),
  FFmpeg (winget), Chrome at `C:\Program Files\Google\Chrome\Application\chrome.exe`.
* `python3` is the Microsoft Store alias and does not work (exit 9009).
* `npm` prints `Unknown env config "devdir"` on every run — a user-level npm setting, harmless.
* Backend data (jobs, models, token) lives in `%LOCALAPPDATA%\fretboard-live`, outside the repo.
* Real htdemucs_6s weights are downloaded on this machine; CPU-only (no NVIDIA GPU). See V3_BENCHMARKS.md.

## 4. Daily workflow

```powershell
npm install
npm run dev                      # http://localhost:5173
npm test; npm run typecheck; npm run lint; npm run build
```

Browser tests:

```powershell
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run test:e2e
$env:BACKEND_PYTHON = "$PWD\backend\.venv\Scripts\python.exe"
npm run test:e2e:studio
```

Backend:

```powershell
.\setup.ps1 -BackendOnly -Cpu   # KI-01 fixed on PS 5.1 + Python 3.12
cd backend; .venv\Scripts\python -m ruff check .; .venv\Scripts\python -m pytest -q
.\start.ps1
```

Debug: `?debug` exposes `window.fretboardLive`; `?overlay=1&bg=transparent` renders the OBS overlay.

## 5. First tasks, in order

Do not restart completed phases. Continue from `FINAL_COMPLETION_TRACKER.md`.

1. **KI-24** start-up auto-restart loop (AudioEngine / LiveController).
2. **KI-13** stale documentation counts (README, ARCHITECTURE.md Song Studio section).
3. **KI-25** `pagehide` / bfcache disposal.
4. Monophonic detection weaknesses in BENCHMARKS.md (string-skip duplicates, octave errors) — only with
   `npm run bench` against the recorded fast-solo F1; do not weaken assertions.
5. Physical guitar pass: `PHYSICAL_GUITAR_CHECKLIST.md` (needs the owner and a guitar).
6. Push / merge to `main` only when the owner names the destination.

Each KNOWN_ISSUES entry names the regression test to add with the fix. Follow the testing rule:
re-run only the failing file until green, then the full suite once.

## 6. Things that need a human / hardware

* Real-guitar accuracy, latency with a real interface, MIDI-guitar behaviour (per-string pickups), OBS overlay
  in a real OBS instance.
* Real Demucs separation quality (download htdemucs_6s via the backend model manager; weights are likely
  CC BY-NC — non-commercial use only).
* Running `setup.ps1`/`start.ps1` end to end after KI-01 is fixed; `start.sh` on a Mac after KI-14.
* Decisions for the owner: when to push the 3 unpushed V3 commits; whether `main` should become V2+V3; whether
  to keep `.cursor/rules` and `.claude/rules` both (they will drift — KI-61).

## 7. Key files

| Concern | Files |
|---|---|
| Live audio | `src/audio/AudioEngine.ts`, `public/worklets/capture-processor.js`, `src/workers/PitchWorker.ts`, `src/audio/AudioProcessor.ts`, `src/audio/NoteTracker.ts` |
| Live brain / stores | `src/store/LiveController.ts`, `src/store/AppStore.ts`, `src/store/InputStateMachine.ts` |
| Positions | `src/guitar/PositionService.ts`, `PositionTracker.ts`, `FretboardModel.ts` (`computeMarkers`, `livePositions`) |
| Tab | `src/guitar/TablatureGenerator.ts`, `TabEditor.ts`, `src/analysis/OfflineAnalyzer.ts`, `TabReview.ts`, `TabSynth.ts`, `analysisStore.ts`, `src/pages/AnalysisPage.tsx` |
| Key suggestions (local, uncommitted) | `src/components/KeyHarmonySuggest.tsx`, `src/theory/KeyDetector.ts` (`estimateKey`, `histogramFromNotes`) |
| Studio | `src/studio/*`, `src/pages/SongStudioPage.tsx`, `backend/app/**` |
| Overlay | `src/pages/OverlayView.tsx`, `src/store/OverlayBridge.ts`, `src/store/OverlayProtocol.ts`, `bridge/ws-bridge.mjs` |
| Tests | `src/tests/*.test.ts`, `src/benchmarks/*.bench.test.ts`, `e2e/*.e2e.mjs`, `backend/tests/` |
| Docs | `README.md`, `docs/ARCHITECTURE.md` (needs a Studio section), `docs/AUDIO.md`, `DEVELOPMENT_PLAN.md`, `BENCHMARKS.md`, `V3_DEVELOPMENT_PLAN.md`, `V3_BENCHMARKS.md` |
