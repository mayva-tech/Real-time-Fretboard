# Known issues

Audit of 2026-12-20 (see ENGINEERING_AUDIT.md for method and evidence). Branches: `main` (V1),
`origin/feature/fretboard-live-v2` @ `f21a416`, local `feature/ai-song-to-tab-v3` @ `d895ad1` + uncommitted work.
Line numbers refer to the local working tree unless marked **V2 tip** (only on `f21a416`, which is not yet in V3).

Every entry was found by reading the code; entries marked **verified** were also reproduced or
re-checked by running something. Performance numbers marked "estimated" were not measured.

**Fix log (branch `integration/v2-v3-20261220`, not pushed).** An issue is marked **fixed** only when a
regression test that failed on the old code (or a measurement/reproduction stated in the entry) passes on
the new code. "Fixed (partly)" lists what is still open. Commits are named in each entry's *Resolution* line.

Severity: **Critical** = breaks a binding honesty/privacy rule or loses data; **High** = broken feature,
security exposure or resource leak a user will hit; **Medium** = real defect with a workaround or narrower
trigger; **Low** = hardening, correctness edge case, or cleanup. Complexity: S (< ½ day), M (½–2 days), L (more).

## Index

| ID | Sev. | Area | Title | Status |
|---|---|---|---|---|
| KI-04 | Critical | Analysis UI | Estimated tab positions drawn as MIDI-confirmed | **fixed** (978a563) |
| KI-01 | High | Windows | `setup.ps1` aborts on PowerShell 5.1 without Python 3.13 | **fixed** (944c80b), probe verified on PS 5.1 |
| KI-05 | High | Analysis | Stale async results overwrite a newly loaded recording | **fixed** (f296c39) |
| KI-07 | High | Audio | `AudioEngine.start()` ignores Stop; mic can stay open / two streams | **fixed** (3ebe84f) |
| KI-08 | High | Video | Fast camera switching leaks a live webcam stream | **fixed** (58680f2) |
| KI-09 | High | Overlay bridge | WebSocket bridge accepts any web page (no Origin/Host check) | **fixed** (94115a8, d545be1) |
| KI-10 | High | Tab playback (V2 tip) | Technique synthesis is per-sample O(contour) and runs on the main thread after every edit | **fixed** (53aa230), measured |
| KI-11 | High | Honesty | Techniques detected from audio are not labelled as estimates in table/exports | **fixed** (0921d56) |
| KI-14 | High (macOS) | Scripts | `start.sh` uses `wait -n`, exits at once on macOS bash 3.2 | **fixed** (944c80b); not yet run on macOS |
| KI-02 | Medium | Windows e2e | e2e defaults to Linux Chrome path and `backend/.venv/bin/python` | **fixed** (238e810) |
| KI-03 | Medium | Windows e2e | e2e calls `python3` (Windows Store stub) | **fixed** (238e810) |
| KI-06 | Medium | Tab playback | Three different "note is sounding" models; `playingAt` is O(n²) per frame | **fixed** (4f9ee9e) |
| KI-12 | Medium | Honesty | Editing articulation marks the *position* as user-edited | **fixed** (0921d56) |
| KI-13 | Medium | Docs | Stale test counts; ARCHITECTURE.md has no Song Studio | **fixed** |
| KI-15 | Medium | Backend security | Pairing hands the token to any local process / LAN when non-loopback | **fixed** |
| KI-16 | Medium | Backend | No bound on decoded size (decompression bomb) | **fixed** |
| KI-17 | Medium | Backend | Model verified by 32-bit hash prefix, then `torch.load(weights_only=False)` | **fixed (partly)** |
| KI-18 | Medium | Backend | Worker thread dies on `OSError`; queue stuck, then permanent 429 | **fixed** (this batch) |
| KI-19 | Medium | Backend | Cancel vs worker status race | **fixed** |
| KI-20 | Medium | Studio UI | Full decode for metadata; stem buffers never released | open |
| KI-21 | Medium | Studio UI | `StemPlayer.dispose()` races in-flight loads; `playing` never resets | **fixed** (this batch) |
| KI-22 | Medium | Vision | `startVision()` double-start / start-after-stop race | **fixed** |
| KI-23 | Medium | Audio | Polyphonic window is a fixed sample count (rate-dependent) | **fixed** |
| KI-24 | Medium | Audio | Start-up failure triggers auto-restart loop | **fixed** |
| KI-25 | Medium | Lifecycle | `pagehide` permanently disposes controller (bfcache) | **fixed** |
| KI-26 | Medium | MIDI | Each pitch-bend message causes two store updates | **fixed** |
| KI-27 | Medium | MIDI | Replugged device re-attaches even when MIDI is stopped | **fixed** |
| KI-28 | Medium | Tab review (V2 tip) | Tab review is bend-unaware (cut durations, double bends) | **fixed** |
| KI-29 | Medium | Tab playback (V2 tip) | Changing articulation does not change playback | **fixed** |
| KI-30 | Medium | Export | MusicXML hammer-on/pull-off/slide start/stop on the wrong note | **fixed** |
| KI-31 | Medium | Build | Vision assets downloaded without integrity check; silent offline skip | **fixed** |
| KI-32 | Medium | Git | `.gitignore` misses `*.zip`, `.env*`; no `.gitattributes`; branch state | **fixed (partly)** (3173d89): ignore rules + `.gitattributes`; branches await push decision |
| KI-34 | Medium | Tooling | No hook-dependency lint, no component tests | open |
| KI-33 | Low | Tooling | `strict` relies on the TS 7 default | open, verified |
| KI-35 | Low | Windows | Script robustness (exit codes, port readiness, strictPort, ExecutionPolicy) | **fixed (partly)** (944c80b); `-Cuda` open |
| KI-36 | Low | CI | Workflow injection, no `permissions`, no Windows/macOS jobs | open |
| KI-37 | Low | Backend tests | Two tests fail without torch/demucs instead of skipping | **fixed** |
| KI-38 | Low | Backend deps | Loose pins, no lock; `python-multipart>=0.0.9` | open |
| KI-39 | Low | Backend | Chunked uploads bypass the pre-read size limit | open |
| KI-40 | Low | Studio UI | XHR upload path never re-pairs after 401 | open |
| KI-41 | Low | Studio UI | Pairing-disabled mode has no token input | open |
| KI-42 | Low | Backend | Start-up recovery trusts `job.json`, deletes any folder in `jobs/` | open |
| KI-43 | Low | Backend | Non-ASCII `Authorization` header → 500 | open |
| KI-44 | Low | Backend | Token file briefly world-readable on POSIX; token printed | open |
| KI-45 | Low | Audio | Device lost during start-up reports a misleading worker timeout | open |
| KI-46 | Low | Audio | Worklet allocates a Float32Array per hop on the audio thread | open |
| KI-47 | Low | Audio | Avoidable allocations on the polyphonic hot path | open |
| KI-48 | Low | Audio | NoiseGate 4× max-hold clause can never fire | **fixed** |
| KI-49 | Low | Audio | ScriptProcessor fallback timestamps are ~1 buffer late | open |
| KI-50 | Low | Simulation | Simulation timer / pending-tone arrays grow unbounded | open |
| KI-51 | Low | Export | MIDI export: same-string overlaps, no bends, no program | open |
| KI-52 | Low | Export | TXT / MusicXML silently drop colliding notes | open |
| KI-53 | Low | Analysis | Old tab audio survives loading another recording | **fixed** (f296c39) |
| KI-54 | Low | UI | String number hardcoded as `6 - string` | open |
| KI-55 | Low | Tab playback (V2 tip) | Harmonics play the fretted pitch | open |
| KI-56 | Low | Analysis | Tab playback not blocked while live mic listens | **fixed** |
| KI-57 | Low | Honesty | Fallback scores shown as 100 % / 50 %; heuristic in a `probability` field | open |
| KI-58 | Low | UI copy | "~170 ms" latency copy hardcoded | open |
| KI-59 | Low | PWA | Vision JS chunk precached for every user | open |
| KI-60 | Low | Privacy | Studio backend URL may point off-machine | open |
| KI-61 | Low | Rules | Rule wording contradictions (probability vs score) | open |
| KI-62 | Low | Lint | 12 oxlint warnings (react purity, use-memo) | open, verified |
| KI-63 | High | Backend / privacy | Deleting a separation on Windows while a stem is streaming leaves the stems on disk but reports `deleted` | **fixed** (Phase 4 batch) |
| KI-64 | Medium | Backend | Guitar-presence verdict misfires (false absent/weak, false weak on a no-guitar song) | open, verified |

---

## Critical

### KI-04 — Estimated tab positions drawn as MIDI-confirmed on the Analysis fretboard
- **Severity:** Critical (honesty rule 1). **Status:** fixed during the audit, committed in 978a563 (kept through the V2 merge, 4f9ee9e). **Complexity:** S.
- **Affected files:** `src/pages/AnalysisPage.tsx` (sounding notes, `FretboardView`), `src/guitar/FretboardModel.ts` 214–216, `src/components/NoteMarker.tsx` 100/110.
- **Root cause:** `livePositions()` treats any `ActiveNote` with `string`/`fret` as exact per-string MIDI (`estimated:false, probability:1` → `confirmed:true`, white ring). The uncommitted "highlight played note" change copied every tab event's estimated string/fret into the `ActiveNote` and forced `modeOverride="exact"`.
- **Evidence:** FretboardModel 214–216 `if (n.string !== undefined && n.fret !== undefined) return [{…, estimated: false, probability: 1}]`; AnalysisPage set `string: n.string, fret: n.fret` for all events.
- **Fix applied:** `string`/`fret` are only set when `n.confirmed` (per-string MIDI); otherwise the estimate is used with `modeOverride="smart"` (as committed code did).
- **Regression test (added):** `src/tests/tab-review.test.ts` › "soundingTabAt lights the exact tab position…" asserts estimated events give `estimated && !confirmed` markers and a `confirmed: true` event gives a confirmed marker.

---

## High

### KI-01 — `setup.ps1` aborts on Windows PowerShell 5.1 when Python 3.13 is missing
- **Severity:** High (setup fails on a default Windows install). **Complexity:** S.
- **Affected files:** `setup.ps1` lines 8, 20–22.
- **Root cause:** `$ErrorActionPreference='Stop'` + `& py "-$v" … 2>$null`. In PowerShell 5.1, redirected native stderr becomes an error record, which `Stop` turns into a terminating error, so the first missing version (3.13) kills the script before 3.12 is tried.
- **Evidence (verified):** the probe loop copied into a PS 5.1 script on this machine (Python 3.12.10 only) threw `No suitable Python runtime found`.
- **Fix:** run the probe with `$ErrorActionPreference='Continue'` locally (or `cmd /c "py -$v -c ""import sys"" 2>nul"`, or parse `py -0p`). Also add `$LASTEXITCODE` checks (KI-35).
- **Regression test:** CI job on `windows-latest` with `shell: powershell` running `.\setup.ps1 -NoBackend`, and a backend run with only Python 3.12 installed.
- **Resolution (944c80b):** `Test-Native` runs each probe with `Continue` scoped to the call; venv, pip, torch, device check and model download fail loudly on a non-zero exit. New `-Check` (prerequisite report, installs nothing) and `-BackendOnly`. Verified on this machine under Windows PowerShell 5.1.26100 with only Python 3.12: the old probe lines still throw `No suitable Python runtime found`; `setup.ps1 -Check` selects `py -3.12`. Test: `src/tests/launch-scripts.test.ts` (runs `-Check` under `powershell.exe` on Windows). The full install path was then run on the same machine under PS 5.1: `setup.ps1 -BackendOnly -Cpu` created the venv, installed torch 2.16.0+cpu / demucs 4.1.0 and the backend passed 61 tests including the real-model ones (V3_BENCHMARKS.md, real-model section). No Windows CI job yet (KI-36).

### KI-05 — Stale async results overwrite a newly loaded recording
- **Severity:** High. **Complexity:** S–M.
- **Affected files:** `src/analysis/analysisStore.ts` 67–87 (`loadRecording`), 90–109 (`runAnalysis`), 112–115 (`runHarmony`), 155–167 (`runTabReview`); same pattern in `src/backing/BackingController.ts` 143–157.
- **Root cause:** no generation/cancel token. `runAnalysis` writes the old file's notes/tab after a new load; `loadRecording` does not reset `analyzing`; `pitchMap ??= await buildPitchMap(...)` (line 161) assigns the **old** signal's pitch map after `loadRecording` set it to `null`, so later tab reviews correct notes against the wrong recording.
- **Evidence:** line 161 `pitchMap ??= await buildPitchMap(signal, …)`; no token in the module.
- **Fix:** module `let gen = 0`, bumped in `loadRecording`/`openLiveTab`; each async function captures it and discards results when it changed; reset `analyzing`/`reviewing` on load.
- **Regression test:** fake `analyzeRecording` behind a deferred; start analysis, load file B, resolve → `result === null`, tab empty. Same for `runTabReview` with a counting `buildPitchMap` mock.
- **Resolution (f296c39):** module generation token bumped by `newSession()` (load / live tab), which also resets `analyzing`, `reviewing`, progress and the cached signal/pitch map; every async step and progress callback checks it. Test `src/tests/analysis-store-race.test.ts` (4 cases, all 4 failed on the old code; 2 more added with KI-10 for the worker render). `BackingController` (same pattern) is not yet changed.

### KI-07 — `AudioEngine.start()` ignores Stop: mic opens after Stop, two streams can coexist
- **Severity:** High (privacy/"one stream" rule). **Complexity:** M.
- **Affected files:** `src/audio/AudioEngine.ts` 110–246; caller `src/store/LiveController.ts` 155–171, 270, 316, 380.
- **Root cause:** `stop()` sets `this.stopped = true`, but `start()` never re-checks after its awaits (`openInput`, worklet load, worker ready, `ctx.resume`). A Stop or device switch while `getUserMedia` is pending finds nothing to release; `start()` then builds the full graph on a live mic. The controller only stops it afterwards in its superseded branch.
- **Evidence:** `this.stopped` is only read in `fault()`/`checkHealth()` (lines 236, 254, 266); `start()` sets it false at 112 and proceeds through awaits unchecked.
- **Fix:** per-call `startToken`; after each await, if superseded/stopped, stop the new stream's tracks, close the context and abort. Assign `this.stream` right after `openInput`.
- **Regression test:** mocked `getUserMedia` returning a deferred; `start('microphone')` → `stop()` → resolve; assert the track's `stop()` was called and no context is open. Controller-level: device switch before the first stream resolves → at most one live track at any time.
- **Resolution (3ebe84f):** per-call `startToken` checked after every await; `stop()` bumps it and aborts a pending start (no 4 s worker-ready wait); a superseded start stops its own tracks, worker and context and throws `EngineAbortedError`, which `LiveController` ignores. `this.stream` is set right after the context is created. Test `src/tests/engine-lifecycle.test.ts` (4 cases; 3 failed on the old code, the 4th is the normal start/stop path).

### KI-08 — Fast camera switching leaks a live webcam stream
- **Severity:** High (camera light stays on until reload). **Complexity:** S.
- **Affected files:** `src/video/Webcam.ts` 36–64; `src/components/WebcamPanel.tsx` 48, 50.
- **Root cause:** `startCamera()` only stops the stream already in the store; two overlapping calls both open streams and the second overwrites the first without stopping it. `stopCamera()` during a pending `getUserMedia` is undone on resolve.
- **Evidence:** `stopCamera(); … await getUserMedia(…); cameraStore.set({ stream, … })`; selects are not disabled while `starting`.
- **Fix:** module `camToken`; discard (and stop) a stream whose token is stale; disable selects while starting.
- **Regression test:** two deferred `getUserMedia` calls resolved in either order → exactly one stream with live tracks; start → stop → resolve → `stream === null` and track stopped.
- **Resolution (58680f2):** module `camToken` bumped by `stopCamera`; a stream that arrives for a stale request has its tracks stopped; the `ended` handler of an old stream no longer clears the current one. Test `src/tests/webcam-lifecycle.test.ts` (4 cases, all failed on the old code). The selects are not disabled while starting (not needed for correctness now).

### KI-09 — Overlay WebSocket bridge accepts any web page
- **Severity:** High while `npm run bridge` runs (privacy rule 7; forged overlay content on stream). **Complexity:** S.
- **Affected files:** `bridge/ws-bridge.mjs` 31–56, 64–75; `src/store/OverlayBridge.ts` 69–77.
- **Root cause:** binding to `127.0.0.1` stops other machines, not other web pages in the user's browser; WebSockets are not covered by CORS. No `Origin` or `Host` check on upgrade or HTTP. Any visited site can read state messages (notes, full Settings incl. `deviceId`) and inject `state`/`bye` messages into the OBS overlay. HTTP side is open to DNS rebinding.
- **Evidence:** upgrade handler checks only `sec-websocket-key` and `upgrade`; the header comment claims "nothing is reachable from the network".
- **Fix:** on upgrade, allow absent Origin (OBS/CLI) or an allow-list (`http://127.0.0.1:PORT`, `http://localhost:PORT`, `http://localhost:5173`, `--allow-origin`); reject non-local `Host`; optional pairing token; warn on non-loopback `--host`.
- **Regression test:** Node test: upgrade with `Origin: https://evil.example` → destroyed/403; with local Origin → 101; `Host: attacker.example` → 403.
- **Resolution (94115a8, d545be1):** Host must be a loopback name on the bridge's port; a browser Origin must be the bridge itself, `localhost`/`127.0.0.1`/`[::1]` on 5173 or 4173, or one passed with `--allow-origin` / `BRIDGE_ALLOWED_ORIGINS`; no Origin (OBS plug-ins, scripts) is allowed; refused upgrades get a raw 403; a non-loopback `--host` prints a warning. Test `src/tests/ws-bridge-security.test.ts` spawns the real bridge (3 cases). The old bridge, run on port 18787, answered 101 to `Origin: https://evil.example` and to `Host: attacker.example`. The e2e overlay check now passes `--allow-origin` for its preview port (README documents the flag). No pairing token (optional in the fix list).

### KI-10 — V2 tab technique synthesis is expensive and synchronous (V2 tip)
- **Severity:** High (UI freeze on long tabs; cost estimated, not measured). **Complexity:** M.
- **Affected files (V2 tip):** `src/analysis/TabSynth.ts` 34–40, 58–67, 115–118; `src/analysis/analysisStore.ts` `renderTabAudio`; `src/pages/AnalysisPage.tsx` re-render 250 ms after every tab change; `src/guitar/PitchContour.ts` 40.
- **Root cause:** `techniqueCents` is called per output sample and recomputes `Math.max(...c)`/`Math.min(...c)` over the whole contour plus a `Math.pow`. Contours are kept for any ≥ 8-cent deviation, so ordinary jitter puts most notes on this path. Runs on the main thread, then builds a full WAV.
- **Evidence:** `const span = c?.length ? Math.max(...c) - Math.min(...c) : 0;` inside the per-sample function.
- **Fix:** precompute per-note contour statistics once (closure); run the synth in a worker; cache per-note buffers keyed by note content and re-mix only changed notes.
- **Regression test:** benchmark/timing budget (e.g. 300 notes with 60-point contours); unit test that `techniqueCents` output is identical before/after refactor.
- **Resolution (53aa230), measured:** `techniqueCurve(note, prevMidi)` works out the contour statistics once per note. Rendered audio is bit-identical (checksum of a 120-note, 40 s render unchanged; `tab-synth-perf.test.ts` compares against the old function sample by sample). `npm run bench` › tab synth, Node 24, 48 kHz, renderTab + WAV encode, median of 3: 300 notes with 60-point contours **5847 → 506 ms**; 4-min tab, 1000 notes, 70 % with contours **9530 → 1168 ms**; same without contours 710 → 642 ms. Rendering now also runs in a Web Worker (`TabSynthClient` + `workers/TabSynthWorker.ts`, latest request per caller wins, in-thread fallback), so edits no longer block the UI; `renderTabAudio` is async and drops renders for an old tab or session. Not done: per-note buffer caching (each edit still re-renders the whole tab, off the main thread).

### KI-11 — Techniques detected from audio are not labelled as estimates
- **Severity:** High (honesty rule 6). **Complexity:** S–M.
- **Affected files:** `src/analysis/OfflineAnalyzer.ts` (V2 tip 186–190, 293–299), `src/store/LiveController.ts` (V2 tip 898), `src/pages/AnalysisPage.tsx` articulation cell, `src/guitar/TablatureGenerator.ts` (ASCII header, `toJson`, `toMusicXml`).
- **Root cause:** `NoteTracker` supplies `estimated`, but it is never stored on `TabEvent`; V2 adds automatic `bend`/`vibrato` labels from contours. Table shows `{n.articulation ?? 'picked'}`; MusicXML writes `<bend-alter>` as notation; exports do not say techniques are estimated.
- **Fix:** `articulationEstimated?: boolean` on `TabEvent` (cleared by user edit); "(est.)" in the table; note in ASCII/JSON/MusicXML headers.
- **Regression test:** analysing a synthesised bent note gives `articulationEstimated: true`; `toJson` contains it; ASCII header mentions estimated techniques.
- **Resolution (0921d56):** `TabEvent.articulationEstimated` is set by the offline analyzer, by live audio notes and by contour-detected bend/vibrato (never for MIDI); the table shows "(est.)"; the ASCII header, JSON (`articulationSource`, top-level note), MusicXML (`miscellaneous-field name="techniques"`) and the print header say when techniques are estimated. Tests `src/tests/technique-honesty.test.ts` (failed on the old code) and the live-path case in `input-state.test.ts`.

### KI-14 — `start.sh` exits immediately on macOS default bash
- **Severity:** High for macOS users (MPS is an advertised target). **Complexity:** S.
- **Affected files:** `start.sh` 4, 9, 18.
- **Root cause:** `wait -n` needs bash ≥ 4.3; macOS ships 3.2. With `set -e` and the EXIT trap, both servers are killed right after start.
- **Evidence:** line 18 `wait -n "${PIDS[@]}"`.
- **Fix:** portable poll loop (`while kill -0 … ; do sleep 1; done`) or fall back on `BASH_VERSINFO`.
- **Regression test:** `macos-latest` CI step: `bash start.sh &`, poll `/api/v1/health` and the Vite port, then SIGINT.
- **Resolution (944c80b):** a `kill -0` poll loop replaces `wait -n`; Vite runs with `--strictPort`. `src/tests/launch-scripts.test.ts` rejects bash ≥ 4 features and CRLF, and runs the script with stub backend/npm processes: it returns about 1 s after the backend exits and stops the web server. Run here with Git Bash 5.3 only; **not yet run on macOS bash 3.2** (no Mac available; KI-36 macOS CI job still open).

---

## Medium

### KI-02 — e2e scripts default to Linux-only paths
- **Severity:** Medium (`npm run test:e2e` / `test:e2e:studio` fail on Windows out of the box). **Complexity:** S.
- **Affected files:** `e2e/acceptance.e2e.mjs` 20 (`CHROME_PATH ?? '/usr/bin/google-chrome'`); `e2e/studio.e2e.mjs` 28 (`backend/.venv/bin/python`).
- **Root cause:** written for the Linux CI runner only.
- **Evidence (verified):** both pass on Windows only with `CHROME_PATH`, `BACKEND_PYTHON` and a `python3` shim (49/49, 33/33 + 1 skip).
- **Fix:** probe known Chrome/Edge locations per platform (`process.platform === 'win32'`); use `backend\.venv\Scripts\python.exe` on Windows.
- **Regression test:** Windows CI job running both e2e suites without env overrides.
- **Resolution (238e810):** `e2e/platform.mjs` finds Chrome/Edge per OS (or `CHROME_PATH`) and the backend venv's `Scripts\python.exe` / `bin/python`. On this Windows machine `npm run test:e2e` passes 51/51 with only `CHROME_PATH` unset or set. No Windows CI job yet (KI-36).

### KI-03 — e2e calls `python3`, which is the Microsoft Store stub on Windows
- **Severity:** Medium. **Complexity:** S.
- **Affected files:** `e2e/acceptance.e2e.mjs` 26; `e2e/studio.e2e.mjs` 32.
- **Root cause:** `execFileSync('python3', …)`; on Windows `python3` resolves to the App Execution Alias stub (exit 9009).
- **Evidence (verified):** exit 9009 on this machine.
- **Fix:** try `process.env.PYTHON`, then `python3`, `python`, `py -3`; or generate the test WAV in Node (the generator is simple synthesis) and drop the Python dependency.
- **Regression test:** same Windows CI job as KI-02.
- **Resolution (238e810):** `findPython()` tries `PYTHON`, then `py -3`, `python`, `python3`, and accepts one only if it really reports Python 3, so the Store stub is skipped.

### KI-06 — Three "note is sounding" models; `playingAt` is O(n²) per frame
- **Severity:** Medium. **Complexity:** S–M.
- **Affected files:** V2 tip `src/guitar/TablatureGenerator.ts` 47–57 (`playingAt`: until next onset on **any** string, ≥ 0.12 s), V2 tip `src/analysis/TabSynth.ts` 105 (audio: until next note on the **same** string, 0.25–2.5 s, palm mute 0.1–0.18 s), V2 tip `src/pages/AnalysisPage.tsx` 121 (fretboard: `max(0.08, duration)`); local `src/analysis/TabSynth.ts` `soundingTabAt` (sorts every frame); `TabEditor`/`AsciiTab` re-render every frame.
- **Root cause:** each feature computes ringing independently, per animation frame, from the unsorted tab. `playingAt` runs `starts.find` from index 0 for every past note.
- **Evidence:** a held bass note stops glowing in the ASCII tab when a melody note starts on another string while it is still audible; V2 `tab-glow.test.ts` line 22 locks in that behaviour.
- **Fix:** one articulation-aware `tabRingEnds(tab)` (local work already has the same-string model), memoised per tab, queried by binary search; drive ASCII glow, table row, fretboard and `renderTab` from it; keep `Set` identity when unchanged; `React.memo` table rows.
- **Regression test:** random tabs: an id glows exactly when the synth contributes non-zero signal (10 ms sampling); fast vs naive agreement; 5000-note query < 1 ms.
- **Resolution (4f9ee9e, during the V2 merge):** `src/guitar/TabTiming.ts` (`tabRingEnds`, `buildRingIndex`, `soundingAt`) is the one ring model for the synth, the ASCII glow, the table rows and the fretboard; queries use binary search on a per-tab index. `tab-glow.test.ts` now checks that a held note on another string keeps glowing (the old V2 expectation was the bug), cross-checks glow against the synth's actual output per note, and checks 5000-note fast/naive agreement with < 1 ms per query. Not done: `React.memo` on table rows.

### KI-12 — Articulation edits mark the position as user-edited
- **Severity:** Medium (honesty: exported as `positionSource: 'user'`, counted as confirmed, skipped by review). **Complexity:** S.
- **Affected files:** `src/guitar/TabEditor.ts` 18–19; effects in `TablatureGenerator.toJson`, ASCII header, V2 tip `TabReview.ts` 285/314.
- **Root cause / evidence:** `case 'articulation': … { ...t, articulation: e.articulation, edited: true }` — `edited` is documented as "user corrected the position".
- **Fix:** separate `articulationEdited` flag; `edited` only for `move`.
- **Regression test:** `applyEdit(tab, {kind:'articulation'})` leaves `edited` undefined; `toJson` still reports `estimated`.
- **Resolution (0921d56):** the editor sets `articulationEdited` (and clears `articulationEstimated`), never `edited`; JSON gives `articulationSource: 'user'` with `positionSource` unchanged. Because the old flag also kept the tab review from deleting such notes, the review now explicitly never removes a note whose technique the user set (it may still correct its pitch). Tests in `technique-honesty.test.ts`.

### KI-13 — Stale documentation and test counts
- **Severity:** Medium (the testing rule requires an accurate README). **Complexity:** S.
- **Affected files:** `README.md` 95 ("292"), `.cursor/rules/00-project-overview.mdc` ("292 tests", "46 real-browser checks", debug handle lists 3 of 5 objects), `CURSOR_PROMPT.md`, `V3_DEVELOPMENT_PLAN.md` 17, `V3_BENCHMARKS.md` 22 ("304/304"), `docs/ARCHITECTURE.md` (no studio/backend section), README architecture tree (missing `studio/`, `backend/`, most of `guitar/`).
- **Root cause:** counts written into prose; docs not updated with V3.
- **Evidence (verified):** working tree 321 tests, merged V2+V3 333, e2e 49 checks, studio e2e 33 + 1 skip.
- **Fix:** replace hard counts with "run `npm test`" or regenerate them; add a Song Studio/backend section to ARCHITECTURE.md.
- **Regression test:** optional script that fails CI when README's count differs from `vitest --reporter=json` totals.
- **Resolution:** README / `.cursor/rules/00-project-overview.mdc` / `CURSOR_PROMPT.md` no longer pin a Vitest or e2e count; `docs/ARCHITECTURE.md` has a Song Studio/backend section and the README tree lists `studio/` and `backend/`. Historical snapshots in `V3_BENCHMARKS.md` stay as measurements. No CI count-lock script (optional).

### KI-15 — Pairing gives the session token to any local process (and LAN when non-loopback)
- **Severity:** Medium; High if `FRETBOARD_HOST` is non-loopback. **Complexity:** S–M.
- **Affected files:** `backend/app/api/health.py` 30–40; `backend/app/config.py` 13–18, 43; `backend/app/__main__.py` 16–21.
- **Root cause:** `/session` trusts the `Origin` header, which only browsers enforce. `curl -H "Origin: http://localhost:5173" …/api/v1/session` returns the token. Default allow-list trusts generic Vite ports any local project can use. On `0.0.0.0` only a warning is printed.
- **Evidence:** `if origin is None or origin not in s.allowed_origins: raise …; return {"token": s.token}`.
- **Fix:** force `pairing=False` on non-loopback binds; require loopback `request.client.host` for `/session`; consider a one-time console code; document the trust model.
- **Regression test:** pytest: allowed Origin from client `192.168.1.5` → 403; `Settings(host="0.0.0.0")` ⇒ pairing off.
- **Resolution:** `is_loopback_client` (allows Starlette `testclient`) gates `/session`; `Settings.__post_init__` and `from_env` force `pairing=False` on a public bind. Tests: `test_pairing_refused_from_non_loopback_client`, `test_public_bind_forces_pairing_off`. A local process on loopback that can send an Origin header can still fetch the token — paste-from-console remains the stronger option (`FRETBOARD_PAIRING=0`).

### KI-16 — No bound on decoded audio size
- **Severity:** Medium (local DoS from a user-chosen file). **Complexity:** M.
- **Affected files:** `backend/app/services/audio_processor.py` 84–99, 111–121; `separation_engine.py` 57–59; `job_manager.py` 274.
- **Root cause:** M4A/AAC go through FFmpeg with `capture_output=True` and no duration cap; FLAC sample rate/channel count are unchecked before `sf.read`; >2 channels rejected only after full decode; `d.T.copy()` doubles peak memory.
- **Evidence:** line 92 `subprocess.run(cmd, capture_output=True, timeout=600, …)`.
- **Fix:** `sf.info` checks (≤ 192 kHz, ≤ 2 ch) before reading; FFmpeg `-t max_duration -ac 2` and a byte cap on stdout (or ffprobe first); move the channel check into `decode`.
- **Regression test:** 8-channel 384 kHz FLAC rejected before `sf.read` (monkeypatched to fail if called); fake endless ffmpeg → bounded `AudioError`.
- **Resolution:** `_reject_layout` runs on `sf.info` before `sf.read`; FFmpeg is `Popen` with `-t`/`-ac 2` and a stdout byte cap, killed on overrun. Tests: `test_high_rate_multichannel_rejected_before_read`, `test_ffmpeg_stdout_capped`.

### KI-17 — Model integrity: 32-bit hash prefix, then unsafe pickle load
- **Severity:** Medium. **Complexity:** S.
- **Affected files:** `backend/app/services/model_manager.py` 51–52, 190–192, 242.
- **Root cause:** download accepted when SHA-256 starts with `34c22ccb` (2³² second preimage), the full hash is then recorded (trust on first use), and the file is loaded with `torch.load(weights_only=False)` (arbitrary code). `urllib` follows redirects to any host.
- **Fix:** pin the full SHA-256 in `REGISTRY`; refuse redirects off `dl.fbaipublicfiles.com`; try `weights_only=True` with `add_safe_globals` for Demucs classes.
- **Regression test:** opener returns bytes matching the prefix but not the full hash → status `error`, nothing in the manifest.
- **Resolution:** `htdemucs_6s.sha256` is pinned to `34c22ccb381c6f9fdbf324f04e1e2fe21aaaf293f5ded163a162697ff9a02ddd`; prefix-only match is not enough when `sha256` is set. `RestrictedRedirectHandler` refuses HTTPS redirects off `dl.fbaipublicfiles.com`. `torch.load(weights_only=False)` remains: Demucs checkpoints are a pickled model and `weights_only=True` cannot load them. Load happens only after `verify()` matches the published digest. Tests: `test_full_hash_mismatch_leaves_nothing`, `test_redirect_off_publisher_host_refused`.

### KI-18 — Job worker thread can die silently
- **Severity:** Medium. **Complexity:** S.
- **Affected files:** `backend/app/services/job_manager.py` 79–89, 178, 251–261, 304–316.
- **Root cause:** `_run` catches only `JobError`. An `OSError` from `_save` (disk full; Windows `PermissionError` from `os.replace` while antivirus holds `job.json`) inside `_finish` ends the thread; queued jobs never run and after 4 the API answers 429 permanently. `create()` can leave a phantom queued job.
- **Fix:** catch `Exception` in `_run`, log, best-effort mark failed; make status saves tolerant; expose worker liveness in `/health`.
- **Regression test:** monkeypatch `_save` to raise once during `_finish`; a second job still reaches `done`.
- **Resolution:** `_run` catches unexpected errors, prints the traceback, marks the job failed and keeps taking work; `_save` swallows `OSError` (in-memory status is kept). `/health` reports `worker_alive`. Test: `test_worker_survives_unexpected_error_and_runs_the_next_job` (OSError on the first `process`, second job `done`). Phantom queued jobs from a crash during `create()` are not yet covered.

### KI-19 — Cancel and worker overwrite each other's status
- **Severity:** Medium-Low. **Complexity:** S.
- **Affected files:** `backend/app/services/job_manager.py` 194–201, 256–259, 268–271.
- **Root cause:** check-then-act on a snapshot outside `_lock`; a cancelled job can become `failed` (input purged mid-decode) or come back to `decoding`.
- **Fix:** atomic `_transition(jid, expected, new)` under the lock; worker claims queued→decoding atomically.
- **Regression test:** blocking `load_fn`; cancel in the window → final status `cancelled`, `error is None`.
- **Resolution:** `_claim(queued→decoding)` is atomic; `_update` is a no-op when status is already `cancelled`. Test: `test_cancel_during_blocking_load_stays_cancelled`.

### KI-20 — Studio browser memory for long songs
- **Severity:** Medium. **Complexity:** M.
- **Affected files:** `src/studio/studioStore.ts` 141–143; `src/studio/StemPlayer.ts` 48–77; `src/pages/SongStudioPage.tsx` 33.
- **Root cause:** whole file decoded in an `OfflineAudioContext` just for duration/channels; decoded stems are never evicted (all 7 stay resident after cycling presets); buffers survive navigation.
- **Fix:** read metadata from headers or a short slice; reject over-long files client-side; LRU-evict muted stems; dispose on page leave.
- **Regression test:** fake loader: after switching presets back to `original`, ≤ N buffers resident.

### KI-21 — `StemPlayer.dispose()` races in-flight loads; `playing` never resets
- **Severity:** Medium (previous song's audio can play as the new song). **Complexity:** S.
- **Affected files:** `src/studio/StemPlayer.ts` 51–61, 160–171; `src/studio/studioStore.ts` 133–139.
- **Root cause:** `dispose()` does not clear `this.loading`; a pending decode later writes into the new session; `onended` is nulled so `playing` stays true at the end when not looping.
- **Fix:** generation counter checked before `buffers.set`; clear `loading`; end-of-playback timer.
- **Regression test:** deferred loader: load → dispose → load new → resolve first; buffer belongs to the new song; `playing` false after `duration`.
- **Resolution:** `StemPlayer.gen` is bumped in `dispose()`; in-flight loads abort before writing a buffer; `loading` is cleared. A timer sets `playing` false at the end of a non-looping song (`onEnded`). Tests in `src/tests/studio.test.ts`. An extra `setAux` buffer (generated TAB) shares the same clock.

### KI-22 — `startVision()` double-start / start-after-stop
- **Severity:** Medium. **Complexity:** S.
- **Affected files:** `src/vision/VisionController.ts` 67–89, 130–135.
- **Root cause:** `running` set only after two awaits; two clicks create two MediaPipe trackers (one leaked) and two frame loops; `stopVision()` during the awaits is ignored.
- **Fix:** cache the tracker promise; start token bumped by `stopVision`; guard on `status === 'loading'`.
- **Regression test:** fake tracker factory behind a deferred: two starts → factory called once, one loop; start → stop → resolve → status `off`.
- **Resolution:** `startGen` token, cached `trackerPromise`, `setTrackerFactoryForTests`. Duplicate `mediaTime` frames are skipped; hands decay/clear after ~300 ms; `disposeVision` closes a tracker that resolved after stop. MediaPipe `detectForVideo` still runs on the UI thread (the API takes `HTMLVideoElement`); FPS cap is the mitigation. Camera evidence remains an estimate and does not confirm a physical string. Tests: `src/tests/vision-lifecycle.test.ts`.

### KI-23 — Polyphonic analysis window depends on the device sample rate
- **Severity:** Medium (poly accuracy and benchmarks silently differ at 44.1/96 kHz). **Complexity:** M.
- **Affected files:** `src/audio/AudioProcessor.ts` 94, 199–215; `src/audio/PolyphonicDetector.ts` 52.
- **Root cause:** fixed 8192-sample frame every `round(2048/hop)` hops: 170 ms at 48 kHz, 85 ms at 96 kHz (≈ 5.9 Hz bins vs 4.9 Hz semitone at E2).
- **Fix:** window = next pow2 ≥ 0.17·sr (grow ring for 96 kHz); cadence from a target period.
- **Regression test:** E2+G#2 strum via `synthPluck` at 44.1/48/96 kHz in poly mode: both notes found; analyses/s within ±10 %.
- **Resolution:** `polyAnalysisWindow` / `polyHopEvery` keep ~170 ms of audio and ~42.7 ms cadence at 44.1/48/96 kHz; the analysis ring grows when the window exceeds 16 384 samples. Test: `KI-23 poly window follows sample rate` in `src/tests/poly.test.ts`. Monophonic fast-solo weaknesses (string-skip duplicates, octave errors) are unchanged — see BENCHMARKS.md.

### KI-24 — Start-up failure triggers auto-restart
- **Severity:** Medium. **Complexity:** S.
- **Affected files:** `src/audio/AudioEngine.ts` 208–217; `src/store/LiveController.ts` 150, 260–273; `src/workers/PitchWorker.ts` 60.
- **Root cause:** a worker init error both rejects `ready` and calls `fault(fatal)`; the controller's fault handler (active during initialising) restarts, superseding and swallowing the original error; mic reopened up to twice more. `'worker-timeout'` fault kind is never emitted.
- **Fix:** no `fault()` while the ack is pending; controller ignores faults unless `phase === 'running'`.
- **Regression test:** fake engine fires fatal fault then rejects → phase `error`, `recoveries === 0`, one factory call.
- **Resolution:** worker init errors and `WorkerTimeoutError` reject `start()` only; `ackPending` gates `fault()`. `onEngineFault` returns unless `phase === 'running'`. Tests: `a fatal fault during start does not auto-restart (KI-24)` in `input-state.test.ts`; worker init/timeout cases in `engine-lifecycle.test.ts`. Running-session auto-restart (max 2/min) is unchanged.

### KI-25 — `pagehide` permanently disposes the controller
- **Severity:** Medium (broken state after back/forward cache restore). **Complexity:** S.
- **Affected files:** `src/store/LiveController.ts` 98, 937–944, 953; `src/store/OverlayBridge.ts` 40.
- **Root cause:** `pagehide` also fires for bfcache (`persisted`); `dispose()` unsubscribes settings, clears timers, closes the overlay channel; nothing handles `pageshow`. Listeners are never removed.
- **Evidence:** line 953 `window.addEventListener('pagehide', () => controller.dispose());`.
- **Fix:** on `pagehide` only `stop()` + post `bye`; full dispose only when `!e.persisted`, or rebuild on `pageshow`.
- **Regression test:** dispatch `pagehide{persisted:true}` + `pageshow{persisted:true}`; settings changes still reach the controller; overlay still receives `state`.
- **Resolution:** Controller listens for `pagehide`/`pageshow` (removed on `dispose`). bfcache (`persisted`) calls `stop()` and re-broadcasts on `pageshow`; a real hide disposes. OverlayBridge removes its `pagehide` listener in `close()`. Test: `src/tests/page-lifecycle.test.ts`.

### KI-26 — MIDI pitch bend: two store updates per message
- **Severity:** Medium (per-string pickups send hundreds of bends/s). **Complexity:** S.
- **Affected files:** `src/store/LiveController.ts` 693–699.
- **Root cause:** each bend maps all active notes into a new array via `liveStore.set` and then sets `technique` (violates "high-rate values through `fast` + rAF"); overlay never sees bends.
- **Fix:** write cents to `fast`; flush to the store ≤ every 50 ms in one `set`.
- **Regression test:** 1000 synchronous bends → subscriber notifications bounded by a small constant; final cents equal the last bend.
- **Resolution:** first bend in a 50 ms window flushes immediately; later bends coalesce. Overlay `broadcast()` runs on the flush so OBS sees cents. Test: `MIDI pitch-bend coalesces store updates (KI-26)` in `input-state.test.ts`.

### KI-27 — MIDI device re-attaches after replug even when stopped
- **Severity:** Medium (weakens the "inputs are exclusive" double guard). **Complexity:** S.
- **Affected files:** `src/midi/MidiEngine.ts` 47–58, 81–84; `src/store/LiveController.ts` 239.
- **Root cause:** `detach()` keeps `selectedId`; reconnect calls `select(port.id)` unconditionally.
- **Fix:** `wantAttached` flag set by `select()`, cleared by `detach()`.
- **Regression test:** fake MIDIAccess: select → detach → disconnect/connect → `attached === false`.
- **Resolution:** `select()` sets `wantAttached`; `detach()` clears it. Replug while wanted still re-attaches. Tests in `technique-tab-midi.test.ts`.

### KI-28 — Tab review is bend-unaware (V2 tip)
- **Severity:** Medium (interaction of `a589e79` review and `f21a416` contours). **Complexity:** M.
- **Affected files (V2 tip):** `src/analysis/TabReview.ts` 251–255, 263–273, 304, 312–321.
- **Root cause:** ring length measured only at the written pitch, so bends get truncated; semitone fix moves `midi` to the bent pitch but keeps `pitchCents` ⇒ double bend in playback.
- **Fix:** skip pitch/length review for bent or contoured notes, or rebase `pitchCents` by `(old − new)·100`.
- **Regression test:** synthesised bent note → analyse → review: `midi` unchanged, duration ≥ 0.8×, playback pitch at 1.0 s within 35 cents of +200.
- **Resolution:** `hasExpressivePitch` skips octave/semitone/length; extra notes can still be removed. Test in `tab-review.test.ts`.

### KI-29 — Changing articulation doesn't change playback (V2 tip)
- **Severity:** Medium. **Complexity:** S.
- **Affected files (V2 tip):** `src/analysis/TabSynth.ts` 37–40, 115.
- **Root cause:** measured contour wins for every articulation except bend/vibrato thresholds, so a bend changed to `picked` still plays bent.
- **Fix:** use the contour only for pitch-moving articulations, or drop `pitchCents` on articulation edit.
- **Regression test:** `picked` note with a bend contour: pitch at 0.7 s within 15 cents of the written note.
- **Resolution:** `techniqueCurve` uses `pitchCents` only for bend/vibrato/slide. Test in `tab-techniques.test.ts`.

### KI-30 — MusicXML legato/slide markings on the wrong note
- **Severity:** Medium (export correctness; pre-dates V2). **Complexity:** S.
- **Affected files:** `src/guitar/TablatureGenerator.ts` 181–185 (V2 tip 218–223).
- **Root cause:** articulation is stored on the destination note but exported as `type="start"` there, with no `stop`.
- **Fix:** emit `start` on the previous note on the same string and `stop` on the current one.
- **Regression test:** two notes, second a hammer-on: first `<note>` has `type="start"`, second `type="stop"`.
- **Resolution:** `legatoStartStop` in `TablatureGenerator.ts`. Test in `phase7-analysis.test.ts`.

### KI-31 — Vision assets downloaded without integrity; silent offline skip
- **Severity:** Medium. **Complexity:** S.
- **Affected files:** `scripts/vision-assets.mjs`; `package.json` predev/prebuild; `.github/workflows/ci.yml` 25.
- **Root cause:** model accepted if size > 1 MB, WASM by size only, no hash; network failure only warns, so builds ship without hand tracking.
- **Fix:** pinned SHA-256, write to temp then rename, `REQUIRE_VISION=1` to fail hard, offline flag for CI.
- **Regression test:** corrupted file is rejected and re-downloaded.
- **Resolution:** `scripts/vision-assets.mjs` pins the full SHA-256 of MediaPipe Hand Landmarker float16/1 (`fbc2a30080c3c557…`), hashes the existing file (size is not enough), writes downloads to a temp name and only keeps them on a full-hash match, recopies WASM when the destination hash differs from `node_modules`, `--no-download`/`--offline` skip the network, and `REQUIRE_VISION=1` fails the process. Default remains: warn so the rest of the app still builds. Tests in `src/tests/vision-assets.test.ts` (corrupt >1 MB file is removed; good bytes re-download; poison bytes are not installed).

### KI-32 — Git hygiene: ignore rules, line endings, branch state
- **Severity:** Medium. **Complexity:** S.
- **Affected files:** `.gitignore`; missing `.gitattributes`; refs.
- **Root cause / evidence (verified):**
  - `fretboard-live-dist.zip` and `fretboard-live-source.zip` are untracked and **not ignored** (risk of committing the hand-off archives); `.env*`, `coverage/`, `*.egg-info`, dataset audio are not ignored.
  - No `.gitattributes`; with `core.autocrlf=true` the working copies of `start.sh`/`setup.sh` are CRLF (`git ls-files --eol`: `i/lf w/crlf`). Copying the checkout into WSL/macOS breaks them.
  - Local `feature/fretboard-live-v2` is 6 commits behind origin; local V3 is 3 commits ahead (unpushed); `origin/HEAD` → `main` = V1; no Git identity configured on this machine.
- **Fix:** add `*.zip`, `.env*`, `coverage/`, `backend/*.egg-info`, `dataset/**/*.{wav,flac,mp3}`; add `.gitattributes` with `*.sh text eol=lf`, `*.ps1 text eol=crlf`; follow BRANCH_INTEGRATION_PLAN.md.
- **Regression test:** `git check-ignore fretboard-live-source.zip` succeeds; `git ls-files --eol '*.sh'` shows `w/lf` after renormalisation.
- **Resolution (3173d89), partly:** ignore rules for archives, `.env*`, keys, coverage, egg-info, recordings/audio, model weights and the backend token; `.gitattributes` (`*.sh` LF, `*.ps1` CRLF, binaries). Both zips are ignored; no tracked file became ignored; `start.sh`/`setup.sh` are LF in the working copy. Still open: the branch state (local V3 ahead of origin, integration branch unpushed) awaits the owner's push decision.

### KI-34 — No hook-dependency lint and no component tests
- **Severity:** Medium. **Complexity:** M.
- **Affected files:** `.oxlintrc.json`; `vite.config.ts` 47 (`environment: 'node'`); 8 `eslint-disable-line react-hooks/exhaustive-deps` comments that do nothing under oxlint (`AnalysisPage.tsx`, `ImprovPanel.tsx`, `PerformancePage.tsx`, `ChordDisplay.tsx` ×2, `LiveNoteDisplay.tsx`, `OverlayView.tsx`, `ChordExplorer.tsx`); untested modules: `analysisStore` (beyond `computePeaks`), `studioStore`, `OverlayBridge`, `KeyHarmonySuggest`, `PracticeDb`, `BackingController`, `VisionController`.
- **Fix:** enable `react/exhaustive-deps: warn`; jsdom + Testing Library for a few smoke tests (KeyHarmonySuggest empty state < 4 pitch classes; Analysis fretboard estimated state).
- **Regression test:** the smoke tests themselves.

---

## Low

### KI-33 — TypeScript strictness relies on the TS 7 default
- **Files:** `tsconfig.app.json`, `tsconfig.test.json`, `tsconfig.node.json`. **Complexity:** S.
- **Root cause / evidence (verified):** no `"strict"` in `--showConfig`; a probe file with implicit `any` and `null`→`string` fails under TS 7.0.2 defaults, so strict is effectively on today. A tool or TS version with another default would silently loosen checks. Also: app config includes `src/benchmarks/**`, test config re-checks all of `src`, and `vite.config.ts`/`vitest.bench.config.ts` end with `as never`.
- **Fix:** set `"strict": true` explicitly; exclude benchmarks from the app program; type the Vite config via `vitest/config`.
- **Regression test:** `npm run typecheck` stays green.

### KI-35 — Windows script robustness
- **Files:** `setup.ps1` 31–40; `start.ps1` 6–9; `vite.config.ts`; `README.md` 42. **Complexity:** S.
- **Root cause:** no `$LASTEXITCODE` checks for venv/pip/torch; backend started without readiness check (busy port 8765 fails silently → browser-only mode); no `--strictPort` (Vite moves to 5174, which the backend Origin list rejects → 403); README omits ExecutionPolicy; no `-Cuda` switch (PyPI torch on Windows is CPU-only).
- **Fix:** exit-code checks; poll `/api/v1/health` ~15 s; `--strictPort`; README line `powershell -ExecutionPolicy Bypass -File .\setup.ps1`; optional `-Cuda`.
- **Regression test:** Windows CI smoke; `start.ps1` fails loudly when 8765 is occupied.
- **Resolution (944c80b), partly:** exit-code checks in `setup.ps1`; `start.ps1` polls `/api/v1/health` for up to 15 s and warns when the backend exits or does not answer; both start scripts use `--strictPort` (checked: a second Vite on a busy 5173 exits with code 1 instead of moving to 5174); the `setup.ps1` header shows the ExecutionPolicy bypass. Still open: `-Cuda` switch; the busy-8765 path was not reproduced yet (no backend installed at the time).

### KI-36 — CI workflow hardening
- **Files:** `.github/workflows/separation-benchmark.yml` 6–10, 36; `.github/workflows/ci.yml`. **Complexity:** S.
- **Root cause:** `--quality ${{ inputs.quality }}` interpolated into `run:` (free-text input ⇒ shell injection by anyone who can dispatch); no `permissions:`; actions pinned to tags; `pip-audit -r` may download CUDA torch inside a 30-min job; only Ubuntu runs, so KI-01/KI-14 shipped undetected.
- **Fix:** `type: choice` + pass via `env`; `permissions: contents: read`; audit the installed venv; Windows/macOS smoke jobs.
- **Regression test:** `actionlint`/`zizmor` in CI.

### KI-37 — Backend tests fail instead of skipping without torch/demucs
- **Files:** `backend/tests/test_models.py::test_quality_modes_are_real_apply_model_parameters`, `backend/tests/test_separation_engine.py::test_alignment_with_identity_model`. **Complexity:** S.
- **Evidence (verified):** in a venv with the light dependencies, pytest = 50 passed, 5 skipped, 2 failed (`ModuleNotFoundError` demucs / torch).
- **Fix:** `pytest.importorskip("demucs")` / `("torch")` like the other heavy tests.
- **Regression test:** pytest in a light venv: 0 failures.
- **Resolution:** `test_quality_modes_are_real_apply_model_parameters` skips without demucs; `test_alignment_with_identity_model` skips without torch or demucs.

### KI-38 — Python dependency pinning
- **Files:** `backend/requirements.txt`, `requirements-dev.txt`. **Complexity:** S.
- **Root cause:** floor-only pins, no lock/hashes; `python-multipart>=0.0.9` is below 0.0.18 (multipart DoS fixes); `torchaudio` not imported by `app/`. htdemucs_6s weights likely CC BY-NC — README/setup should state non-commercial use.
- **Fix:** `pip-compile --generate-hashes` lock (CPU/CUDA variants), `python-multipart>=0.0.18`, upper bounds on majors.
- **Regression test:** CI installs with `--require-hashes`.

### KI-39 — Chunked uploads bypass the pre-read size limit
- **Files:** `backend/app/security.py` 52–58; `backend/app/services/job_manager.py` 145–157. **Complexity:** S–M.
- **Root cause:** limit checked only when `Content-Length` exists; chunked bodies are spooled to the system temp dir before `create()` enforces 300 MB; active-job count checked before the long upload. Token required, so local only.
- **Fix:** require `Content-Length` on `/api/v1/jobs` (411) or count bytes in `receive`; reserve the slot first; disk quota.
- **Regression test:** chunked POST > `max_upload_mb=1` → 411/413, nothing left in temp or `jobs/`.

### KI-40 — XHR upload never re-pairs after a 401
- **Files:** `src/studio/BackendClient.ts` 96–103, 123–139. **Complexity:** S.
- **Root cause:** only `req()` retries after re-pairing; uploads use XHR. After a backend restart, Separate fails until something else calls `req()`.
- **Fix:** on 401 in XHR, clear token, `pair()`, resend once.
- **Regression test:** mock backend rotates its token after pairing → Separate still creates a job.

### KI-41 — Pairing-disabled mode has no token input
- **Files:** `backend/app/api/health.py` 37; `backend/README.md` 45; `src/studio/BackendClient.ts` 75. **Complexity:** S.
- **Root cause:** the error tells the user to paste the token, but `setToken` is never called from the UI.
- **Fix:** token field (memory/sessionStorage only) shown when `health.pairing === false`.
- **Regression test:** mock backend `pairing:false` + pasted token → `online`.

### KI-42 — Start-up recovery trusts `job.json`
- **Files:** `backend/app/services/job_manager.py` 91–124. **Complexity:** S.
- **Root cause:** any non-job folder in `jobs/` is `rmtree`d; `job["id"]` not validated against the folder name; a malformed file crashes start-up; recovered failed jobs keep `input.*`.
- **Fix:** only touch UUID-named dirs, require `id == dir name`, per-entry try/except, consistent purge.
- **Regression test:** non-UUID folder survives; `"id": "../x"` skipped and app starts.

### KI-43 — Non-ASCII `Authorization` header gives a 500
- **Files:** `backend/app/security.py` 50. **Complexity:** S.
- **Root cause:** `secrets.compare_digest` raises `TypeError` on non-ASCII `str`.
- **Fix:** compare UTF-8 bytes.
- **Regression test:** `Authorization: Bearer é` → 401.

### KI-44 — Token file permissions and console print
- **Files:** `backend/app/__main__.py` 23–30. **Complexity:** S.
- **Root cause:** `write_text` then `chmod 600` (umask window on POSIX); token printed even when pairing is on. Windows `%LOCALAPPDATA%` is user-private.
- **Fix:** `os.open(..., 0o600)`, data dir `0o700`, print only when pairing is off.
- **Regression test:** POSIX: file mode 0600, dir 0700.

### KI-45 — Device lost during start-up reports a worker timeout
- **Files:** `src/audio/AudioEngine.ts` 179, 222–232; `src/store/LiveController.ts` 248–258; `src/store/InputStateMachine.ts` 60–62. **Complexity:** S.
- **Root cause:** `INPUT_LOST` ignored in `initializing`; start waits 4 s and reports "worker did not respond".
- **Fix:** accept `INPUT_LOST` while initialising, or reject `ready` with an abort mapped to the device-lost message.
- **Regression test:** fake engine fires `onDeviceLost` during start → device-lost error, no timeout text.

### KI-46 — Worklet allocates a buffer per hop on the audio thread
- **Files:** `public/worklets/capture-processor.js` 111–118; ScriptProcessor path in `AudioEngine.ts` 156–159. **Complexity:** M.
- **Root cause:** buffer is transferred and a new `Float32Array` allocated ~94×/s on the real-time thread (GC risk → dropped quanta).
- **Fix:** buffer pool recycled by the worker.
- **Regression test:** worklet harness with an echoing port: ≤ N distinct ArrayBuffers over 1000 quanta.

### KI-47 — Allocations on the polyphonic hot path
- **Files:** `src/audio/PolyphonicDetector.ts` 86–90, 99–119, 268–274; `src/store/LiveController.ts` 496–524, 562–568. **Complexity:** S.
- **Root cause:** `Math.hypot` per bin, per-candidate arrays, sorted noise-floor copy; main thread processes `poly` every hop (94 Hz) though analysis runs at ~23 Hz.
- **Fix:** `Math.sqrt`, preallocated typed arrays, send `poly` only on fresh analyses.
- **Regression test:** bench budget for `analyze()`; count `updateChordShape` calls per 100 identical frames.

### KI-48 — NoiseGate maximum-hold clause can never fire
- **Files:** `src/audio/NoiseGate.ts` 24–30. **Complexity:** S.
- **Root cause / evidence:** in the hysteresis band the else-branch sets `lastAbove = time` every hop, so `time - lastAbove > holdSec*4` is never true in-band; a hum 0–6 dB under threshold keeps the gate open indefinitely.
- **Fix:** separate `lastStrong` timestamp set only at/above threshold.
- **Regression test:** one hop at threshold+3 dB, then threshold−3 dB for 1 s → gate closes after ~200 ms.
- **Resolution:** `lastStrong` is only updated when `db >= threshold`. A signal lingering in the hysteresis band closes after 4× hold. Test `src/tests/noise-gate.test.ts`.

### KI-49 — ScriptProcessor fallback timestamps ~1 buffer late
- **Files:** `src/audio/AudioEngine.ts` 152–158. **Complexity:** S.
- **Root cause:** `t0 = playbackTime - len/sr` marks the end of the input block; `pipelineMs` under-reads (rule 9).
- **Fix:** `playbackTime - 2·len/sr`; label fallback latency approximate.
- **Regression test:** extracted pure timestamp helper.

### KI-50 — Simulation bookkeeping grows without bound
- **Files:** `src/audio/ToneGenerator.ts` 79, 198–201; `src/store/LiveController.ts` 172, 473–479. **Complexity:** S.
- **Root cause:** fired `setTimeout` ids never removed; `pendingTones` pruned only on `noteOn`.
- **Fix:** remove ids in the callback; prune by age.
- **Regression test:** 1000 plucks with fake timers → `timers.length === 0`; pending bounded.

### KI-51 — MIDI export issues
- **Files:** `src/guitar/TablatureGenerator.ts` 108–115 (V2 tip 146–152). **Complexity:** S.
- **Root cause:** note-off not clamped to the next same-string onset (overlapping same-pitch notes cut each other); bends/contours not exported; no program change (plays as piano).
- **Fix:** clamp, optional pitch-bend events with RPN range, program 25/26.
- **Regression test:** parse bytes; note-on/off pairs nest per channel and pitch.

### KI-52 — TXT / MusicXML silently drop colliding notes
- **Files:** `src/guitar/TablatureGenerator.ts` 57, 168 (V2 tip 81, 205). **Complexity:** S.
- **Root cause:** ASCII grid sized before nudging; MusicXML drops a second note on the same string in one sixteenth.
- **Fix:** size after nudging; shift colliding notes to the next slot.
- **Regression test:** every note id appears in `layoutAsciiTab` and the MusicXML note count.

### KI-53 — Old tab audio survives loading another recording
- **Files:** `src/analysis/analysisStore.ts` 67–73, 121–132. **Complexity:** S.
- **Root cause:** `loadRecording`/`openLiveTab` do not revoke/clear `tabAudio`; Play stays enabled and plays the previous tab.
- **Fix:** revoke and null `tabAudio` on load.
- **Regression test:** after `renderTabAudio` then `loadRecording`, `revokeObjectURL` called and `tabAudio === null`.
- **Resolution (f296c39):** `newSession()` revokes and clears `tabAudio`; covered by `analysis-store-race.test.ts` (load and live-tab cases).

### KI-54 — String number hardcoded as `6 - string`
- **Files:** `src/pages/AnalysisPage.tsx` (PianoRoll title), `src/components/NoteHistory.tsx` 16. **Complexity:** S.
- **Fix:** use `tuning.length - string`. **Regression test:** formatter unit test with a 7-string tuning.

### KI-55 — Harmonic playback uses the fretted pitch (V2 tip)
- **Files (V2 tip):** `src/analysis/TabSynth.ts` 112; `src/guitar/TablatureGenerator.ts` 122. **Complexity:** S.
- **Root cause:** `harmonicTone(midiToFreq(n.midi))`; natural harmonics at frets 7/5/4 sound +19/+24/+28 over the open string.
- **Fix:** harmonic-series pitch from open string and fret. **Regression test:** string 0 fret 7 harmonic = MIDI 40+19.

### KI-56 — Analysis tab playback not blocked while the live mic listens
- **Files:** `src/pages/AnalysisPage.tsx` `playAll`/`playTab` (V2 `TabView.tsx` 42 has the guard). **Complexity:** S.
- **Root cause:** synthesised tab played to speakers can be re-detected by a running mic.
- **Fix:** reuse the TabView guard. **Regression test:** e2e: Play tab refuses while mic listening.
- **Resolution:** `liveMicWouldHearSpeakers()` (`listening && source === 'live'`) is shared by `TabView` and `AnalysisPage`. Play tab / Play back / analysis Play are disabled with `data-testid="tab-play-blocked"` copy while the mic is live; MIDI and simulation still allow playback. Tests: `src/tests/playback-guard.test.ts` and the architecture import check. Full e2e of the button is still a physical-mic scenario.

### KI-57 — Fallback scores presented as measurements
- **Files:** `src/pages/AnalysisPage.tsx` (`confidence: n.detectionConfidence ?? 1`, `probability: n.positionScore ?? 0.5`). **Complexity:** S.
- **Root cause:** made-up 100 %/50 % for edited/imported events; a heuristic score stored in a field named `probability` (rule 11).
- **Fix:** leave undefined and render "—". **Regression test:** marker strength undefined for an event without scores.

### KI-58 — "~170 ms" latency copy is hardcoded
- **Files:** `src/pages/LivePage.tsx` 32, 40; `src/audio/DetectionProfiles.ts` 57. **Complexity:** S.
- **Fix:** derive from the configured window and sample rate (see KI-23). **Regression test:** helper returns 186 ms at 44.1 kHz for 8192.

### KI-59 — Vision chunk precached for every user
- **Files:** `vite.config.ts` 30. **Complexity:** S.
- **Root cause:** precache excludes `vision/` but not `assets/vision_bundle-*.js` (154 KB), contrary to README "cached only when used".
- **Fix:** exclude `/vision_bundle-/`. **Regression test:** build, assert `dist/sw.js` precache list has no `vision_bundle`.

### KI-60 — Studio backend URL can point off-machine
- **Files:** `src/studio/BackendClient.ts`, settings persistence. **Complexity:** S.
- **Root cause:** any host accepted; a non-local URL would upload the song off the machine (privacy rule 7).
- **Fix:** restrict to loopback or show an explicit warning. **Regression test:** unit test rejects `http://example.com:8765`.

### KI-61 — Rule wording contradictions
- **Files:** `.cursor/rules/20-honesty-and-modes.mdc` and `.claude/rules/20-honesty-and-modes.md` rule 1 ("best guess with a probability") vs rule 11 ("Scores are not probabilities"); testing rule scope differs between the two copies; `CURSOR_PROMPT.md` still reads as instructions. **Complexity:** S.
- **Fix:** "with a heuristic score"; one wording for the testing rule; mark CURSOR_PROMPT.md historical (CLAUDE.md now does).
- **Regression test:** n/a (docs).

### KI-62 — oxlint warnings
- **Files:** `OverlayView.tsx` 29, `ChordDisplay.tsx` 19/21, `useNow.ts` 11, `ChordExplorer.tsx` 18, plus `only-export-components`. **Complexity:** S.
- **Evidence (verified):** `npm run lint` → 0 errors, 12 warnings (`react(purity)` for `performance.now` in render, `react(use-memo)` deps).
- **Fix:** move clock reads into effects/rAF refs; fix memo deps.
- **Regression test:** `npm run lint` with `--deny-warnings` in CI once clean.

## Found after the audit (Phase 4, real model on Windows)

### KI-63 — Delete reports success while separated audio stays on disk (Windows)
- **Severity:** High (privacy: the user asked for the files to be removed). **Complexity:** S.
- **Affected files:** `backend/app/services/job_manager.py` (`cancel_or_delete`, `cleanup`).
- **Root cause:** `shutil.rmtree(..., ignore_errors=True)`. On Windows an open file cannot be removed; the Studio is often still streaming a stem when the user presses Delete, so the `stems` folder survived, the error was swallowed and the API answered `deleted`. The job was already dropped from the registry, so the TTL sweep never retried; only a backend restart removed the folder.
- **Evidence (verified):** API reproduction against the real backend: a stem download held open during `DELETE` → `deleted`, `stems/` still present after the download finished. The studio e2e check "Deleting the separation removes its files" failed with real weights.
- **Resolution:** `_remove_dir` deletes and, if anything is left, answers `deleting` and retries in a background thread (0.1 s doubling to 5 s) until the folder is gone; `cleanup` uses the same path. After the fix: folder gone 105–113 ms after delete in three studio e2e runs; in the reproduction, gone within 0.5 s of the download closing.
- **Regression tests:** `backend/tests/test_jobs.py::test_delete_while_a_file_is_locked_reports_deleting_and_finishes_later` (simulated lock, all OSes) and `::test_delete_during_an_open_stem_handle_removes_the_files_after_release` (real open handle); both failed before the fix. The studio e2e check now waits up to 10 s and reports the time.

### KI-64 — Guitar-presence verdict misfires
- **Severity:** Medium (shown to the user as a hint). **Complexity:** M (needs real recordings to tune).
- **Affected files:** `backend/app/services/separation_engine.py` / job stats (`guitar_presence`, `guitar_relative_db`).
- **Evidence (verified, synthetic mixes):** guitar + bass → `absent` at Balanced and High; 12 s full band → `weak` at Fast; 3-minute no-guitar song → `weak` at Balanced. Numbers in V3_BENCHMARKS.md.
- **Fix:** tune on real, licensed recordings (level relative to the mix alone is not enough); until then keep presenting it as an estimate.
- **Regression test:** extend `benchmarks/separation_bench.py` cases with expected verdicts once tuned.
