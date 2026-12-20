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
* **V3 (`feature/ai-song-to-tab-v3`):** AI Song Studio — optional Python FastAPI backend on 127.0.0.1:8765 that
  separates a song into stems with Demucs (htdemucs_6s); stem mixer/player in the browser; browser-only mode
  when the backend is absent. **AI transcription of stems to tab is not built yet** (Milestone 2).

All audio processing is local; no uploads, analytics or paid APIs (binding rule).

## 2. State of the repository (2026-12-20)

| Item | State |
|---|---|
| Checked-out branch | `feature/ai-song-to-tab-v3` @ `d895ad1` (3 commits ahead of GitHub, not pushed) |
| Uncommitted work | "Suggested key & chords" panel (Live, Recording Analysis, Circle pages) and "highlight ringing tab notes" in Recording Analysis. Tests pass. Conflicts with the V2 tip in 2 files when integrated. |
| Untracked | `CLAUDE.md`, `.claude/rules/`, the five audit/handover docs, `fretboard-live-dist.zip`, `fretboard-live-source.zip` (do not commit the zips) |
| GitHub V2 | `f21a416`, 3 feature commits newer than what V3 contains (fret glow + Play tab, comfort frets, technique playback) |
| `main` | V1 only; it is the default branch on GitHub |
| Git identity | none configured; use one-shot `-c user.name=… -c user.email=…` when the owner asks for a commit |

## 3. Environment on this machine

* Windows 11, Windows PowerShell 5.1 (no PowerShell 7), Node 24.19, npm 11.17, Python 3.12.10 (`py -3.12`),
  FFmpeg (winget), Chrome at `C:\Program Files\Google\Chrome\Application\chrome.exe`.
* `python3` is the Microsoft Store alias and does not work (exit 9009).
* `npm` prints `Unknown env config "devdir"` on every run — a user-level npm setting, harmless.
* Backend data (jobs, models, token) lives in `%LOCALAPPDATA%\fretboard-live`, outside the repo.
* No Demucs weights are downloaded; real separation has never been run here.

## 4. Daily workflow

```powershell
npm install
npm run dev                      # http://localhost:5173
npm test; npm run typecheck; npm run lint; npm run build
```

Browser tests on Windows need two workarounds until KI-02/KI-03 are fixed:

```powershell
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
# make a real `python3` resolvable first (e.g. a python3.cmd shim on PATH that calls `py -3.12 %*`)
npm run test:e2e
$env:BACKEND_PYTHON = "$PWD\backend\.venv\Scripts\python.exe"
npm run test:e2e:studio
```

Backend (manual setup while `setup.ps1` is broken on PS 5.1, KI-01):

```powershell
py -3.12 -m venv backend\.venv
backend\.venv\Scripts\python -m pip install -r backend\requirements.txt -r backend\requirements-dev.txt
cd backend; .venv\Scripts\python -m ruff check .; .venv\Scripts\python -m pytest -q; .venv\Scripts\python -m app
```

Debug: `?debug` exposes `window.fretboardLive`; `?overlay=1&bg=transparent` renders the OBS overlay.

## 5. First tasks, in order

1. **Integrate branches** (BRANCH_INTEGRATION_PLAN.md §3): protect local work → fast-forward local V2 →
   merge V2 into V3 (measured: no conflicts, 333 tests pass) → re-apply local work resolving
   `TabSynth.ts` (take V2) and `AnalysisPage.tsx` (take V2, re-add key panel + row highlight; keep
   `modeOverride="smart"`). Push only when the owner asks.
2. **Unify "note is sounding"** (KI-06) on top of the merged code — one memoised ring model driving the
   ASCII glow, the table, the fretboard and the synth. Fixes the O(n²) per-frame cost too.
3. **Honesty fixes:** KI-11 (technique labels as estimates), KI-12 (articulation edit ≠ position edit), KI-57.
4. **Lifecycle races that can leave the mic/camera on:** KI-07, KI-08, KI-22, KI-25; then KI-05 (stale analysis).
5. **Overlay bridge Origin/Host checks** (KI-09).
6. **Windows/macOS scripts and CI:** KI-01, KI-02, KI-03, KI-14, KI-35, `.gitattributes` + `.gitignore` (KI-32),
   Windows and macOS smoke jobs (KI-36).
7. **Backend robustness:** KI-16, KI-18, KI-19, KI-15, KI-17, KI-37, KI-38.
8. Then V3 Milestone 2 (song-to-tab transcription) per V3_DEVELOPMENT_PLAN.md and docs/AI_TRANSCRIPTION.md.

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
