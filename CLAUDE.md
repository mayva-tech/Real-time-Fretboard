# Fretboard Live — instructions for Claude Code

Real-time guitar fretboard visualiser. The browser listens to a guitar (mic / USB interface / MIDI guitar),
detects notes locally and lights them up on an SVG fretboard. V2 adds recording analysis, tab editing and
playback; V3 adds an optional local Python backend (AI Song Studio, Demucs source separation).

Continue the existing React, TypeScript, Vite and Tailwind app. Use this checkout for edits; the separate
GitHub preview is for testing pushed revisions. Do not start over or scaffold a new project.

Path-scoped rules are in `.claude/rules/` (audio engine, honesty, UI, testing). They are binding.
Current defects and their fixes: `KNOWN_ISSUES.md`. Merge order: `BRANCH_INTEGRATION_PLAN.md`.
Full audit: `ENGINEERING_AUDIT.md`. Orientation for a new session: `DEVELOPMENT_HANDOVER.md`.

## Start of every session

1. `git status -sb` and `git branch -vv`. Work normally happens on `feature/fretboard-live-v3-integrated`
   (from `integration/v2-v3-20261220`). Do not merge to `main` or push unless the owner asks.
   The local `feature/fretboard-live-v2` branch can be stale; compare with `origin/` before using it.
2. Read README.md and `FINAL_COMPLETION_TRACKER.md`. For V3 read V3_DEVELOPMENT_PLAN.md and V3_BENCHMARKS.md.
   For V2 history read DEVELOPMENT_PLAN.md and BENCHMARKS.md. CURSOR_PROMPT.md is historical: its V2
   backlog and test counts are not current instructions.
3. Treat every test count written in a doc as stale; trust the output of `npm test`.

## Git and safety

- Protect local changes. Do not switch or reset branches, rebase, stash-drop, commit, or push unless asked.
- Do not merge branches automatically; follow BRANCH_INTEGRATION_PLAN.md when asked to integrate.
- This machine has no global Git identity. When the owner asks for a commit, use a one-shot identity
  (`git -c user.name=… -c user.email=… commit`) with the details the owner provides; never write it to config.
- Never commit `*.zip` hand-off archives, `backend/.venv/`, model weights, `public/vision/`, `.env` files,
  tokens, or anything from `%LOCALAPPDATA%\fretboard-live` (backend data dir).
- Do not delete files or make major architectural changes without the owner's agreement.

## Commands (Windows, PowerShell)

```powershell
npm install                 # predev/prebuild download the MediaPipe hand model into public/vision (internet needed)
npm run dev                 # http://localhost:5173 (mic needs localhost or HTTPS)
npm test                    # Vitest unit/regression suite (node env)
npm run typecheck           # tsc -b over app + tests
npm run lint                # oxlint (0 errors expected; a few react/* warnings exist)
npm run build               # tsc -b + vite build + generated service worker
npm run bench               # synthetic benchmarks; record in BENCHMARKS.md / V3_BENCHMARKS.md
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
npm run test:e2e            # real-browser checks; needs Chrome and a real `python3` on PATH (see KNOWN_ISSUES)
npm run test:e2e:studio     # Song Studio: part A mock backend, part B real backend (no weights → real separation skipped)
cd backend; .venv\Scripts\python -m ruff check .; .venv\Scripts\python -m pytest -q
```

Setup / launch: `.\setup.ps1 [-Cpu] [-NoBackend] [-Model]`, then `.\start.ps1`. KI-01 is fixed for Python 3.12
on Windows PowerShell 5.1 (`setup.ps1 -BackendOnly -Cpu` verified). Weights live in
`%LOCALAPPDATA%\fretboard-live\models` (full SHA-256 pinned in `backend/app/services/model_manager.py`).

Camera hand tracking is experimental. Positions from the camera are estimates with uncertainty; never label
a camera string/fret as confirmed. MediaPipe inference still runs on the UI thread (FPS-capped).

## Architecture boundaries (keep them)

- `src/audio/`, `src/workers/`, `public/worklets/` — capture and detection. `AudioProcessor` stays pure (runs in Node tests).
- `src/guitar/` — pitch → string/fret, position tracking, hand span, chord fingering, tablature.
- `src/theory/` — pure music theory. No React, no DOM.
- `src/analysis/` — offline analysis of a file, tab review, tab audio synthesis.
- `src/studio/` + `src/pages/SongStudioPage.tsx` — V3 front end; must work with the backend absent.
- `backend/` — optional FastAPI service on 127.0.0.1:8765 (Host/Origin/token checks in `app/security.py`).
- `src/components/`, `src/pages/`, `src/hooks/` — rendering only. All fretboard markers come from
  `computeMarkers()` in `src/guitar/FretboardModel.ts`; never compute positions in components.
- Stores live outside React (`src/store/AppStore.ts`, `analysisStore`, `studioStore`), read with
  `useSyncExternalStore` selectors that return primitives or stored references.
- Consult docs/ARCHITECTURE.md and docs/AUDIO.md when changing a boundary and keep them in sync.

## Honesty rules (never break — full text in `.claude/rules/20-honesty-and-modes.md`)

1. Positions from audio are estimates; only per-string MIDI is confirmed. Keep `confirmed` / `edited` / estimated distinct.
2. Simulation is separate from live, tagged `source: 'simulation'`, with a visible banner.
3. The monophonic detector does not recognise chords.
4. `estimateKey` returns [] for fewer than 4 distinct pitch classes. A suggested key is an estimate and is only applied when the user presses Use.
5. Out-of-scale notes are not mistakes.
6. Technique labels from audio (hammer-on, pull-off, slide, bend class, vibrato) are estimates and say so.
7. Privacy: everything local. No uploads, analytics, paid APIs, or recording without an explicit user action.
8. The overlay never opens the microphone (`OverlayView` import-graph test).
9. Latency/accuracy numbers only from measurement, stating what they exclude.
10. Inputs are exclusive (`acceptsNote` generation tokens). MIDI mode never opens the microphone.
11. Scores are not probabilities; keep clarity, pitch score, salience, position score, velocity separate.
12. V3: stems are AI estimates and are labelled so. FAKE separators exist only in tests. Browser-only mode and
    mock tests never prove real separation quality. htdemucs_6s weights are likely CC BY-NC (non-commercial).

## Key implementation rules (details in `.claude/rules/`)

- Never connect the microphone to `ctx.destination`. getUserMedia keeps echoCancellation / autoGainControl /
  noiseSuppression off. One mic stream at a time; `AudioEngine.stop()` stops tracks, disconnects, terminates the worker, closes the context.
- Pitch is MPM (default) or YIN in the time domain + `correctOctave()`; never loudest-FFT-bin. Range comes from `rangeFor()`, never hardcoded.
- `NoteTracker` changes: run `src/tests/tracker.test.ts`, `src/tests/phase2-detection.test.ts`, then `npm run bench`
  and compare fast-solo F1 (0.815 today) with BENCHMARKS.md.
- Position/tab changes: run `src/tests/phase3-position.test.ts`, `hand-span.test.ts` and the position benchmark.
  Refinements never touch `confirmed` or `edited` tab entries. After the V2 tip is merged, every tab string/fret
  choice must go through `tabPositions(midi, {…, maxFrets})`, never raw `positionsForMidi`.
- High-rate values go through `fast` + `requestAnimationFrame`, not React state. Keep existing `data-testid`s (e2e uses them).
- No horizontal overflow at 390 px; aria-labels on icon buttons, sliders, selects.

## Testing rules

- After any application or build-config change: `npm test` and `npm run build` must pass. Audio, mic, overlay or
  main UI-flow changes also need `npm run test:e2e`. Studio/backend changes need `npm run test:e2e:studio`
  and the backend ruff + pytest.
- Use deterministic generated signals (`src/tests/signals.ts`, `synthPluck`), not recordings.
- Never weaken an assertion to get green; fix the code or explain why the expectation was wrong.
- New pure logic (theory, guitar, DSP, analysis) gets unit tests in `src/tests/`.
- Re-run only the failing file (`npx vitest run src/tests/<file>`) until it passes, then the full suite once.
- Keep the README acceptance table honest: separate what is automated from what needs a real guitar, mic, MIDI pickup or model weights.

## Debug

- `?debug` exposes `window.fretboardLive = { controller, liveStore, settingsStore }`.
- `?overlay=1[&bg=transparent|dark|green&orientation=vertical|horizontal&from=5&to=17]` renders the OBS overlay.

## Remaining priorities (do not restart completed work)

See `FINAL_COMPLETION_TRACKER.md` and `KNOWN_ISSUES.md`. Highest remaining after KI-15/16/17/19/22/23:

- P1: KI-24 start-up auto-restart; KI-13 stale docs; monophonic weaknesses in BENCHMARKS.md (string-skip
  duplicates, octave errors) — change `NoteTracker` only with `npm run bench` vs the recorded F1.
- P1: KI-25 pagehide/bfcache; KI-20 studio memory (LRU deferred — fights A/B).
- P2: fingering alternatives UI, OPFS projects, beginner/advanced modes.
- Blocked without the owner: push, merge to `main`, licensed real songs, physical guitar
  (`PHYSICAL_GUITAR_CHECKLIST.md`), Mac, NVIDIA GPU.

Pairing (`GET /api/v1/session`) is loopback-only and is forced off on a public bind. The backend must stay on
`127.0.0.1` by default.
