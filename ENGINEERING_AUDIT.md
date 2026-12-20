# Engineering audit — Fretboard Live (V1 / V2 / V3)

Date: 2026-12-20 · Auditor: independent review before hand-over from Cursor to Claude Code.
Repository: <https://github.com/mayva-tech/Real-time-Fretboard> · Local checkout: `C:\Projects\Real-Time-Fretboard` (Windows 11, PowerShell 5.1).

Companion documents: **KNOWN_ISSUES.md** (every finding with severity, files, root cause, evidence, fix,
regression test, complexity), **BRANCH_INTEGRATION_PLAN.md**, **CLAUDE.md**, **DEVELOPMENT_HANDOVER.md**.

## 1. Executive summary

* The codebase is in good shape for an AI-built project: clear module boundaries, a large deterministic
  test suite, honest labelling of experimental features, and a carefully hardened local backend.
  All gates pass on the current branch and on the simulated V2+V3 merge.
* **One Critical honesty defect** was found in *uncommitted* local work (estimated tab positions drawn as
  MIDI-confirmed, KI-04). It was fixed in the working tree during the audit, with a regression test.
* **High-severity issues (8):** Windows setup script aborts on PowerShell 5.1 (KI-01, reproduced);
  stale async results in Recording Analysis (KI-05); mic and webcam start/stop races that can leave a
  device open (KI-07, KI-08); the optional OBS WebSocket bridge accepts any web page (KI-09);
  slow main-thread technique synthesis on the V2 tip (KI-10); technique labels not marked as estimates
  (KI-11); `start.sh` broken on macOS (KI-14).
* **Branches:** `main` is still V1. V2 on GitHub is 6 commits ahead of the local V2 branch. Local V3 has
  3 unpushed commits. V2→V3 merges cleanly (measured) and the merged tree passes 333/333 tests.
  The uncommitted work conflicts with V2 in two files (see BRANCH_INTEGRATION_PLAN.md).
* **Not verified by anyone yet:** real Demucs separation quality (weights not downloaded), and
  real-guitar detection accuracy (all accuracy numbers are on synthetic signals). AI song-to-tab
  transcription (V3 Milestone 2) is **not implemented** — it is planned, and the UI says so.
* Totals: 1 Critical (fixed), 8 High, 24 Medium, 29 Low — 62 entries in KNOWN_ISSUES.md.

## 2. Scope and method

* Branches inspected: `main` (9ec214b), `origin/feature/fretboard-live-v2` (f21a416), local
  `feature/fretboard-live-v2` (701ee74), `origin/feature/ai-song-to-tab-v3` (80fb883), local
  `feature/ai-song-to-tab-v3` (d895ad1) plus uncommitted changes.
* Read-only code review in four areas (audio/input/overlay/vision; tablature/playback/export;
  backend/Studio/scripts security; hardcoded behaviour/dependencies/tests/tooling/rules), followed by
  spot-checks of every headline claim against the source before inclusion.
* Executed checks on the working tree, on a detached worktree of the V2 tip, and on a throw-away
  `--no-commit` merge worktree (all temporary worktrees were outside the repo and removed afterwards).
* Nothing was committed, pushed, merged, reset, or deleted in the project. The only source change is the
  KI-04 fix to uncommitted work created earlier in the same session (`src/pages/AnalysisPage.tsx`,
  `src/tests/tab-review.test.ts`).

## 3. Measured results

| Check | Working tree (V3 + local edits) | V2 tip (f21a416) | Simulated V3 ⊕ V2 merge |
|---|---|---|---|
| `npm test` (Vitest) | **321 / 321 pass** | 321 / 321 pass | **333 / 333 pass** |
| `npm run typecheck` (tsc -b, TS 7.0.2) | clean | clean | clean |
| `npm run lint` (oxlint) | 0 errors, 12 warnings (KI-62) | 0 errors | 0 errors |
| `npm run build` | OK | OK | OK |
| `npm run bench` | pass; fast-solo F1 0.815 (P 0.864, R 0.771); IOI 50–99 ms F1 0.548; string-skip F1 0.500; chord names 22/24, fingerings exact 26/29 | — | — |
| `npm audit` | 0 vulnerabilities | — | — |
| `npm run test:e2e` (real Chrome, generated WAV as fake mic) | **49 / 49 pass** (offline PWA, ScriptProcessor fallback, 45 responsive combinations, 40 s long-run: heap 6.1→7.1 MB, stable DOM/listener counts) — needed `CHROME_PATH` and a `python3` shim (KI-02/03) | — | — |
| `npm run test:e2e:studio` | **33 pass, 1 skip** (B2 real separation skipped: no htdemucs_6s weights) | — | — |
| Backend `ruff check .` | pass | — | — |
| Backend `pytest` (light venv, no torch) | 50 pass, 5 skip, **2 fail** on missing torch/demucs (KI-37) | — | — |
| `setup.ps1` Python probe under PS 5.1 | **throws** with only Python 3.12 installed (KI-01) | — | — |
| Secret scan of tracked files | none found | — | — |

Benchmarks are synthetic (generated plucks). They are regression guards, not real-guitar accuracy.
Latency numbers in README (50–82 ms) are historical; the e2e only asserts < 100 ms.

## 4. Findings by requested area

### 4.1 Bugs, architecture weaknesses, incomplete work
Architecture boundaries (audio/worker, guitar, theory, analysis, rendering, studio, backend) are respected;
`AudioProcessor` is pure and runs in Node; markers all flow through `computeMarkers`.
Weak points are **async lifecycle** (no generation tokens in `analysisStore`, `AudioEngine.start`, `Webcam`,
`VisionController`, `StemPlayer`) — KI-05, KI-07, KI-08, KI-21, KI-22, KI-24, KI-25 — and **duplicated
timing logic** in tab playback (KI-06). Incomplete by design: AI transcription (V3 Milestone 2), real
separation verification, Windows/macOS script verification. No TODO/FIXME/"not implemented" markers exist.

### 4.2 Regressions from recent commits
* `f21a416` (V2 technique playback) + `a589e79` (tab review): review is bend-unaware → truncated or double
  bends (KI-28); articulation edits do not change playback (KI-29); per-sample cost (KI-10).
* `54a5283` (fret glow): `playingAt` O(n²) per frame and a third "sounding" definition (KI-06).
* Local uncommitted tab highlight: KI-04 (fixed).
* No regression found in the V3 commits relative to V2 behaviour (V2 suites pass on the merged tree).

### 4.3 V2 / V3 divergence and merge conflicts
Measured with `git merge-tree` and a test merge: **no conflicts**, 3 files auto-merged
(`.cursor/rules/00-project-overview.mdc`, `README.md`, `src/store/AppStore.ts`, all semantically independent).
Uncommitted local work conflicts in `src/analysis/TabSynth.ts` and `src/pages/AnalysisPage.tsx`.
Full sequence: BRANCH_INTEGRATION_PLAN.md.

### 4.4 Pitch detection, tab generation, playback, technique reproduction
* Pitch: MPM/YIN time-domain with octave correction, sample-rate-aware windows, mic processing flags off,
  no feedback path — verified correct. Polyphonic window is not sample-rate-aware (KI-23). NoiseGate
  max-hold is dead code (KI-48). Fallback timestamps under-read latency (KI-49).
* Tab generation: string index convention, MIDI timing and MusicXML timing verified correct. Defects:
  MusicXML legato start/stop placement (KI-30), MIDI overlaps/no program (KI-51), silent drops (KI-52),
  articulation edit sets `edited` (KI-12), techniques not labelled estimated (KI-11).
* Playback/technique reproduction (V2 tip): KI-10, KI-28, KI-29, KI-55, KI-56, KI-53.

### 4.5 AI separation and transcription infrastructure
* Separation: real Demucs `apply_model` with documented parameters, lazy torch import, verified model registry,
  device manager that never silently falls back. **Quality not measured** (no weights; B2 e2e skipped).
* Transcription: **not implemented** (`/health` capabilities `transcription: False`; UI button disabled with
  "next milestone"). `docs/AI_TRANSCRIPTION.md` is a plan.
* Robustness gaps: decode-size bomb (KI-16), worker death (KI-18), cancel race (KI-19), model integrity (KI-17),
  browser memory for long songs (KI-20), dispose race (KI-21).
* FAKE separators exist only in `backend/tests/conftest.py`; the mock backend only in `e2e/` and labels itself MOCK.

### 4.6 Memory leaks, race conditions, performance
* Leaks: webcam stream (KI-08), MediaPipe tracker (KI-22), stem buffers (KI-20), old tab audio (KI-53),
  simulation timers (KI-50). The 40 s e2e long-run shows no live-mode heap or listener growth.
* Races: KI-05, KI-07, KI-19, KI-21, KI-22, KI-24, KI-25, KI-27, KI-45.
* Performance: KI-06, KI-10, KI-26, KI-46, KI-47.

### 4.7 Backend security and local file handling
Verified correct: 127.0.0.1 default bind, Host allow-list (DNS rebinding), Origin allow-list, CORS without
credentials, `secrets.token_urlsafe(32)` + `compare_digest`, token required on all `/api/*` except health/session
(including `/docs`), token kept in browser memory only, server-generated UUID job ids validated before path joins,
stem-name allow-list, upload filename reduction, streamed upload with cap, magic-byte sniffing, FFmpeg without
shell, `-nostdin`, `-protocol_whitelist file`, forced demuxer, atomic `job.json`, TTL janitor, full-hash re-check on
load, licence surfaced. Gaps: KI-15 (pairing trust), KI-16, KI-17, KI-39, KI-42, KI-43, KI-44, KI-60.
The overlay bridge (`bridge/ws-bridge.mjs`) is the weakest local surface (KI-09).

### 4.8 Hardcoded, simulated or unverified functionality
Simulation is banner-labelled and source-tagged; experimental modes are labelled; benchmark docs state what is
synthetic. Issues: KI-04 (fixed), KI-11, KI-57 (fallback scores shown as measured), KI-58 (hardcoded latency copy),
README latency figure historical (4.1 note). Unverified: real-guitar accuracy, real separation, Windows/macOS scripts
(V3_DEVELOPMENT_PLAN states they were never executed; KI-01 and KI-14 confirm they are broken).

### 4.9 Dependencies
npm: 0 audit findings; all runtime dependencies used (`tonal` lightly — could be narrowed); vision chunk precached
for everyone (KI-59); vision assets fetched without integrity (KI-31). Python: floor-only pins, no lock,
`python-multipart>=0.0.9` (KI-38); `demucs==4.1.0` pinned; weights licence likely CC BY-NC.

### 4.10 Missing tests
No tests for `studioStore`, `OverlayBridge`, `analysisStore` (beyond peaks), `KeyHarmonySuggest`, `PracticeDb`,
`BackingController`, `VisionController`, `registerSW`; no component tests at all; no hook-dependency lint (KI-34).
Each KNOWN_ISSUES entry lists the regression test that would have caught it.

### 4.11 Tests, lint, typecheck, builds
See §3. TS 7 strict defaults are in effect (probe verified) but not explicit (KI-33).

### 4.12 Windows install and launch
`setup.ps1` broken on PS 5.1 (KI-01); no exit-code checks, no backend readiness check, no `--strictPort`,
ExecutionPolicy undocumented (KI-35); e2e scripts not Windows-ready (KI-02, KI-03); `.sh` files CRLF in Windows
checkouts (KI-32). CI runs only on Ubuntu (KI-36). `npm run dev` itself works on Windows (dev server verified).
The environment prints `npm warn Unknown env config "devdir"` — a user-level npm setting, harmless.

### 4.13 Git configuration and GitHub sync
Remote `origin` (HTTPS). No `user.name`/`user.email` configured (commits so far used one-shot `-c` flags).
`core.autocrlf=true`, no `.gitattributes`. `*.zip` hand-off archives untracked but not ignored. Branch state:
`main` = V1 = `origin/HEAD`; local V2 6 behind; local V3 3 ahead unpushed; uncommitted work present (KI-32).
No secrets found in tracked files; the only large tracked file is `docs/images/ai-song-studio-mock-backend.png` (840 KB).

### 4.14 Cursor rules → CLAUDE.md
`.cursor/rules/*.mdc` (5 files) and an untracked `.claude/rules/*.md` (4 near-copies) plus an untracked
`CLAUDE.md` existed. CLAUDE.md was extended (all original instructions kept) with the project overview, commands
for Windows, architecture boundaries, all honesty rules (plus V3 stem/licence rule), audio/position/UI rules,
testing rules, Git safety and the post-merge `tabPositions` rule. Stale counts were removed from it. Remaining
contradictions in the rule files themselves: KI-61. `.cursor/rules` were left untouched so Cursor keeps working.

## 5. Recommended order of work

1. Commit or stash the local work safely, then integrate V2 into V3 (BRANCH_INTEGRATION_PLAN.md).
2. Honesty: KI-11, KI-12, KI-57.
3. Device lifecycle and privacy: KI-07, KI-08, KI-09, KI-22, KI-25.
4. Data correctness: KI-05, KI-53, KI-28, KI-29, KI-30.
5. Windows/macOS: KI-01, KI-02, KI-03, KI-14, KI-35, KI-32, then add Windows/macOS CI (KI-36).
6. Backend robustness: KI-16, KI-18, KI-19, KI-15, KI-17, KI-37, KI-38.
7. Performance: KI-06, KI-10, KI-26, KI-47.
8. Docs: KI-13, KI-61.
