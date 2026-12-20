# Branch integration plan

Audit date: 2026-12-20. Repository: <https://github.com/mayva-tech/Real-time-Fretboard>.
Nothing in this plan has been executed. No branch was merged, reset, rebased or pushed during the audit.
All merge results below come from `git merge-tree --write-tree` and from a throw-away worktree in `%TEMP%`
(deleted after the audit), not from the real checkout.

## 1. Current state

| Ref | Commit | Contents |
|---|---|---|
| `origin/main` = local `main` | `9ec214b` | V1 only (the original hand-off, 147 unit tests). `origin/HEAD` points here. |
| `origin/feature/fretboard-live-v2` | `f21a416` | V1 + 15 commits: V2 phases 1–12, Phase 3 follow-up, hand span, tab review/playback, fret-number glow, comfort frets, tab technique playback. |
| local `feature/fretboard-live-v2` | `701ee74` | **Stale: 6 commits behind its remote.** Do not build on it without `git pull --ff-only`. |
| `origin/feature/ai-song-to-tab-v3` | `80fb883` | V2 @ `ff8b1a5` + 3 V3 commits (AI Song Studio, FastAPI/Demucs backend, rules, CI fix). |
| local `feature/ai-song-to-tab-v3` (checked out) | `d895ad1` | `80fb883` + local merge of V2 @ `a589e79` (commits `b72fd16`, `a589e79`, merge `d895ad1`). **3 commits ahead, not pushed.** |
| local working tree | — | Uncommitted: "Suggested key & chords" panel (`src/components/KeyHarmonySuggest.tsx` new, `LivePage`, `AnalysisPage`, `CirclePage`, `theory/KeyDetector.ts`, `tests/theory.test.ts`) and "highlight ringing tab notes" (`analysis/TabSynth.ts`, `pages/AnalysisPage.tsx`, `tests/tab-review.test.ts`). Untracked: `CLAUDE.md`, `.claude/rules/`, `fretboard-live-dist.zip`, `fretboard-live-source.zip`, plus the audit documents. |

Topology:

```
9ec214b (main, V1)
   └─ 788daf0 … ff8b1a5 (V2 phases 1–12 + Phase 3 follow-up)   ← merge base of V2 and V3
         ├─ b72fd16 → a589e79 → 54a5283 → 06b4a86 → f21a416      origin/feature/fretboard-live-v2
         └─ 87e10af → 8f3e94f → 80fb883                           origin/feature/ai-song-to-tab-v3
                                   └─ d895ad1 (merge of a589e79)  local V3, unpushed
```

## 2. Divergence V2 ↔ V3

Since the merge base `ff8b1a5`:

* V2 changed 40 files in 6 commits (hand span, tab review, TabSynth, tab glow, comfort frets, technique playback).
* V3 changed 60 files in 3 commits, almost all new (`backend/`, `src/studio/`, `SongStudioPage`, studio e2e, scripts, docs).
* Files changed on **both** sides: `.cursor/rules/00-project-overview.mdc`, `README.md`, `src/store/AppStore.ts`.

### Measured merge result (committed branches only)

| Simulation | Conflicts | Result |
|---|---|---|
| `merge-tree origin/feature/ai-song-to-tab-v3 origin/feature/fretboard-live-v2` | none | tree `bf7bbcb` |
| `merge-tree d895ad1 (local V3) origin/feature/fretboard-live-v2` | none | same tree `bf7bbcb` |
| Throw-away worktree: `80fb883` + `--no-commit` merge of `f21a416` | none (auto-merged the 3 shared files) | **333 / 333 unit tests, `tsc -b` clean, oxlint 0 errors, `vite build` OK** |

Semantic review of the auto-merged files:

* `src/store/AppStore.ts`: V3 only adds `'studio'` to the `Page` union; V2 adds hand-span / comfort settings. Independent. OK.
* `.cursor/rules/00-project-overview.mdc`: V2 rewrote the `src/analysis/` line; V3 added the `src/studio/` and `backend/` lines. Both kept. OK. The test counts in it are stale on both sides (see KNOWN_ISSUES KI-13).
* `README.md`: both sides edited different sections. Re-check the test-count table after merging.

### Uncommitted local work vs the V2 tip

`git apply --check` of the uncommitted diff onto the merged tree:

| File | Result |
|---|---|
| `src/components/KeyHarmonySuggest.tsx` (untracked, new) | no conflict (new file) |
| `src/theory/KeyDetector.ts`, `src/tests/theory.test.ts` | apply cleanly |
| `src/pages/LivePage.tsx`, `src/pages/CirclePage.tsx` | apply cleanly |
| `src/tests/tab-review.test.ts` | applies textually, **but imports `soundingTabAt`, which only exists in the local `TabSynth.ts`** |
| `src/analysis/TabSynth.ts` | **conflict** — V2 `f21a416` rewrote `renderTab` (technique pitch contours, palm mute, harmonics) |
| `src/pages/AnalysisPage.tsx` | **conflict** — V2 `54a5283`/`f21a416` added a Play-tab button, `playingAt` glow, `AsciiTab`, and changed `TabEditor` props |

V2 `54a5283` already implements "glow the fret number being played" in the ASCII tab (`playingAt` in
`guitar/TablatureGenerator.ts`, `components/AsciiTab.tsx`). The local change is partly redundant
(the V2 fretboard already lights the single tab position as an *estimate* via `smart` mode) and partly
complementary: table-row highlighting of every ringing note (also while paused/seeking) and a ring model
(`tabRingEnds`) that matches the synth, which is a better single source than `playingAt` (KI-06).
The local change originally forced `modeOverride="exact"`, which drew estimated positions as MIDI-confirmed;
that was corrected in the working tree during the audit (KI-04).

## 3. Recommended integration sequence

Do each step on a clean tree, one step per commit, and run the gates in §4 after every step.

1. **Protect the uncommitted work first** (no loss possible):
   `git stash push -u -m "pre-integration local work"` **or** commit it on a new branch
   `feature/key-suggest-and-tab-highlight` from `d895ad1`. Do not include the two `*.zip` archives.
2. **Fast-forward the stale local V2 branch:** `git switch feature/fretboard-live-v2 && git pull --ff-only`.
3. **Bring V3 up to date with V2:** on `feature/ai-song-to-tab-v3`, `git merge origin/feature/fretboard-live-v2`.
   Expected: no conflicts (measured). Run all gates. Push only when the owner asks.
4. **Re-apply the local work on top** (`git stash pop` or cherry-pick):
   * `KeyHarmonySuggest` / `KeyDetector.histogramFromNotes` / `LivePage` / `CirclePage` / `theory.test.ts`: apply as is.
   * `AnalysisPage.tsx`: resolve by **keeping V2's version** (Play tab, `AsciiTab`, `playingAt`, new `TabEditor` props)
     and then re-adding only: (a) the `KeyHarmonySuggest` panel and the `keyHist` memo, (b) the ringing-row
     highlight in the tab table, (c) `string`/`fret` on sounding notes **only when `n.confirmed`** (MIDI), keeping
     `modeOverride="smart"`. Never use `modeOverride="exact"` for audio-estimated tab notes (KNOWN_ISSUES KI-04).
   * `TabSynth.ts`: **take V2's version**. Do not re-add `tabRingEnds`/`soundingTabAt` there; instead fix KI-06
     (one shared "sounding at t" function) in `guitar/TablatureGenerator.ts` next to `playingAt`, precomputed per tab.
   * `tab-review.test.ts`: drop the `soundingTabAt` test; move an equivalent test to `tab-glow.test.ts` against the shared function.
5. **Only then** decide about `main`. `main` is still V1. Recommended: merge V3 (which contains V2) into `main`
   through a pull request with CI green, or fast-forward `main` to V2 first and then to V3. Keep the V3 backend
   optional (browser-only mode must keep passing `npm run test:e2e`).

## 4. Gates for every integration step

Windows (this machine) — see KNOWN_ISSUES KI-02/KI-03 for why the env vars are needed:

```powershell
npm test                     # expect ≥ 333 after step 3
npm run typecheck
npm run lint                 # 0 errors (12 warnings today)
npm run build
$env:CHROME_PATH = 'C:\Program Files\Google\Chrome\Application\chrome.exe'
# e2e needs a real `python3` on PATH (the Windows Store alias fails); see KI-03
npm run test:e2e             # 49 checks on the working tree today
npm run test:e2e:studio      # 33 pass + 1 skip (real separation needs weights)
cd backend; .venv\Scripts\python -m ruff check .; .venv\Scripts\python -m pytest -q
```

CI (`.github/workflows/ci.yml`) runs the same on Ubuntu for `main` and `feature/**` pushes and PRs.

## 5. Risks to watch during integration

* Three different "note is sounding" definitions (ASCII glow, fretboard, audio synth) — KI-06.
* Test-count statements in README, rules and CLAUDE.md will be wrong after the merge; update them from the actual `npm test` output.
* `origin/HEAD` points to `main` (V1). Anyone cloning gets V1. Change the default branch or merge to `main` once V3+V2 is verified.
* Do not merge `main` ← V3 before the Windows setup script is fixed (KI-01) if Windows users are expected to install from `main`.
