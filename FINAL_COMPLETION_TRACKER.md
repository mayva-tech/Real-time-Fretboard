# Fretboard Live — completion tracker

Living document for the autonomous completion programme. Status words mean:

| Status | Meaning |
|---|---|
| Not started | No implementation on the current branch |
| In progress | Being written now |
| Implemented | Code exists; tests may be incomplete |
| Tested | Automated tests pass for this item |
| Verified | Tested **and** confirmed on this machine (or by measurement) |
| Blocked | Cannot finish without hardware, a recording, a licence, or an owner decision |
| Deferred | Intentionally postponed, with a reason |

An implemented feature is not automatically verified.

**Branch:** `feature/fretboard-live-v3-integrated` (created 2026-12-20 from `integration/v2-v3-20261220` @ `cc4572b`). Not merged into `main`. Not pushed.

**Machine:** Windows 11, PowerShell 5.1, Node 24, Python 3.12.10, torch 2.16.0+cpu, demucs 4.1.0, Chrome. No NVIDIA GPU.

---

## Already done (do not repeat)

| Work | Status | Evidence |
|---|---|---|
| Repo protection (gitignore, backups, LF for `.sh`) | Verified | `3173d89`; local `backup/v3-local-unpushed-20261220`, `backup/wip-snapshot-20261220` |
| V2 + V3 merge (no rebuild) | Tested | `4f9ee9e` on `integration/v2-v3-20261220`; 369 unit tests, build OK |
| Key & chord suggestions | Tested | `b3583c1`, `978a563` |
| Tab playback highlighting (one ring model) | Tested | KI-06 / `4f9ee9e` |
| Technique-aware tab synth + worker | Verified | KI-10 / `53aa230`; 300-note render 5847 → 506 ms, bit-identical |
| Critical/high audit KI-04, 01, 05, 07, 08, 09, 10, 11, 14, 63 | Tested | See KNOWN_ISSUES.md fix log |
| Real htdemucs_6s on Windows CPU | Verified | V3_BENCHMARKS.md; 61 backend tests; studio e2e 35/35 × 3 |
| `start.ps1` browser-only fallback | Verified | earlier launch test; do not re-run unless scripts change |

---

## Part A — repository consolidation

| Task | Status | Notes |
|---|---|---|
| Preserve uncommitted / unpushed work | Verified | Working tree was clean at tracker creation; unpushed work lives on local branches |
| Dedicated integration branch | Implemented | `feature/fretboard-live-v3-integrated` |
| Merge into `main` | Deferred | Owner approval required |
| Push | Deferred | Stop-before-push standing rule |

---

## Part B — audit backlog (KNOWN_ISSUES.md)

### Critical / high

| ID | Status | Notes |
|---|---|---|
| KI-04 | Tested | Estimated tab positions no longer drawn as MIDI-confirmed |
| KI-01 | Verified | `setup.ps1 -BackendOnly -Cpu` ran under PS 5.1; Python 3.12 |
| KI-05, KI-53 | Tested | analysisStore generation token |
| KI-07 | Tested | AudioEngine.start cancellation |
| KI-08 | Tested | Webcam start/stop token |
| KI-09 | Tested | OBS bridge Origin/Host |
| KI-10 | Verified | measured |
| KI-11, KI-12 | Tested | technique estimates labelled; articulation edit ≠ position edit |
| KI-14 | Tested | `start.sh` portable; **not run on macOS bash 3.2** (Blocked: no Mac) |
| KI-63 | Verified | Windows delete-while-streaming |

No confirmed critical or high issue remains open except KI-14's macOS run (Blocked).

### Medium (pipeline-relevant first)

| ID | Status | Notes |
|---|---|---|
| KI-02, KI-03, KI-06, KI-12 | Tested | already fixed |
| KI-13 | Tested | counts point at `npm test`; ARCHITECTURE Song Studio section |
| KI-15 | Tested | loopback client + pairing off on public bind |
| KI-16 | Tested | sf.info layout check; FFmpeg stdout cap |
| KI-17 | Tested (partly) | full SHA-256 pinned; redirects off publisher refused; pickle load remains after hash verify |
| KI-18 | Tested | worker survives OSError; `/health` has `worker_alive` |
| KI-19 | Tested | `_claim` queued→decoding; cancel during `load_fn` stays cancelled |
| KI-20 | Deferred | LRU eviction fights A/B instant switch; metadata decode still open |
| KI-21 | Tested | dispose generation token; playing false at end; aux TAB clock |
| KI-22 | Tested | startGen + tracker promise; stale mediaTime skip; 300 ms hand decay |
| KI-23 | Tested | poly window ≥ 170 ms at 44.1/48/96 kHz; cadence ±10 % |
| KI-24 | Tested | start faults no longer auto-restart; WorkerTimeoutError rejects start() |
| KI-25 | Tested | bfcache stop+rebroadcast; real pagehide disposes |
| KI-26, KI-27 | Tested | pitch-bend coalesced to 50 ms; replug after Stop stays detached |
| KI-28, KI-29, KI-30 | Tested | bends skipped in review; picked ignores contour; MusicXML start/stop |
| KI-31 | Tested | pinned SHA-256, temp+rename, REQUIRE_VISION, --offline; corrupt file rejected |
| KI-32 | Tested (partly) | ignore rules; push still owner-gated |
| KI-34 | Deferred | no component-test harness yet |
| KI-64 | Open, verified | guitar-presence heuristic; needs real recordings to tune |

### Low

Address only items with a clear user or safety benefit. KI-35 partly fixed; KI-36 (Windows/macOS CI) is owner/CI; KI-37 skip-without-torch **fixed**; KI-48 NoiseGate **fixed**; KI-56 tab-vs-mic **fixed**; KI-38 pins; KI-57 honesty of fallback scores. Others deferred unless they fall out of a related change.

---

## Part C — real AI guitar source separation

| Task | Status | Notes |
|---|---|---|
| Local AI environment (CPU) | Verified | setup.ps1, torch CPU, FFmpeg 9.0.2 |
| GPU / CUDA | Blocked | no NVIDIA GPU |
| Download + checksum htdemucs_6s | Verified | `%LOCALAPPDATA%\fretboard-live\models`; SHA prefix `34c22ccb`; likely CC BY-NC |
| Real-model tests | Verified | 4 tests, including cancel + sync |
| Synthetic quality / speed / memory | Verified | V3_BENCHMARKS.md |
| Licensed real multitracks | Blocked | none provided; do not search personal folders |
| Alternative guitar models | Deferred | full-band SI-SDR is poor on *synthetic* mixes; swapping models needs real stems to judge |

---

## Part D — song → TAB (highest product objective)

| Task | Status | Notes |
|---|---|---|
| Generate TAB from guitar stem | Verified | Studio e2e A1: 4 notes from mock guitar stem; button was a placeholder |
| Full-song / loop-section analysis | Tested | `sliceSeconds` + offset; e2e uses full song |
| Mono (lead) / poly (rhythm, chords) | Tested | mode selector; default lead = MPM mono |
| Unified note events (`sourceStem`, `engine`) | Tested | AnalyzedNote / TabEvent / toTabEvents |
| No-guitar guard | Tested | refuse `absent` / near-silence |
| Fretboard synced to studio transport | Verified | e2e: studio-fretboard visible; smart/estimated, never confirmed |
| Open in tab editor | Implemented | `openStudioTabInEditor` → Recording Analysis |
| MIDI / MusicXML / ASCII export | Implemented | same exporters as Recording Analysis |
| Original vs TAB vs guitar vs backing+TAB | Tested | StemPlayer `setAux` same clock (unit); e2e sees compare UI |
| Mix vs stem F1 gate | Tested | isolated guitar F1 > mix with competing guitar-range line; stem F1 ≥ 0.7 |
| Basic Pitch re-evaluation on stems | Not started | V2: F1 0.619 vs MPM 0.824 on fast solos; adopt only if it wins on stems |
| GuitarSet / TabCNN | Blocked | no licensed weights in-tree; research code without weights is not integrated |

---

## Parts E–K (after the pipeline is Tested)

| Area | Status | Notes |
|---|---|---|
| E Fingering / alternatives / techniques | Not started | PositionService + ChordFingering already exist; alternatives UI is the gap |
| F Tab synth quality (samples, more techniques) | Deferred | Karplus–Strong + contours already work; samples need a licence |
| G Key / chords / circle / solo analysis | Implemented (partial) | key panel exists; solo workspace does not |
| H Dual fretboard / overlay polish | Implemented (partial) | overlay must stay mic-free |
| I Learn-any-song / adaptive / highway | Not started | |
| J Mixer completeness / lead-rhythm / projects | Partial | mixer exists; no OPFS projects; no fake lead/rhythm stems |
| K Profiling / long-song memory / camera | Partial | KI-22 start race + stale frames Tested; MediaPipe still on UI thread; KI-20 deferred |

---

## Blockers (need a human)

1. **No Mac** — KI-14 cannot be verified on bash 3.2.
2. **No NVIDIA GPU** — CUDA path unmeasured.
3. **No licensed real songs** — cannot claim real-recording separation or transcription quality.
4. **Physical guitar / MIDI pickup / OBS** — Phase 9; never fabricate.
5. **Owner: push, merge to main, commercial vs CC BY-NC weights.**
