# Fretboard Live V2 — development plan and tracker

Branch: `feature/fretboard-live-v2` (never merged into `main` automatically).
Status legend: ✅ done and covered by passing tests · 🟡 partial · 🧪 experimental · ⏳ planned · ⛔ blocked / needs hardware.

A phase is only marked ✅ when its acceptance tests pass. Numbers come from `BENCHMARKS.md`, which records how each was measured.

## Baseline (main @ 9ec214b, 2026-12-15)

| Check | Result |
|---|---|
| `npm test` | 147 / 147 passed (9 files) |
| `npm run build` | OK (`tsc -b` + `vite build`) |
| `npm run lint` | 0 errors, warnings only |
| `npm run test:e2e` (headless Chrome, fake-mic WAV) | 20 / 20 passed, test-tone → UI 50–70 ms |

## Phase 1 — Fix existing technical problems ✅

| § | Item | Status | Where | Tests |
|---|---|---|---|---|
| 3 | Dynamic pitch range from tuning, string count, frets, capo, A4 and bend range; mono **and** poly detectors updated live on settings change | ✅ | `audio/InstrumentRange.ts`, `AudioProcessor.configure`, `PolyphonicDetector.setRange`, `LiveController.engineConfig` | `range-reset.test.ts` (Drop C, B1 7-string, E1, 24-fret bend, capo, A4) |
| 3 | Analysis window raised automatically when the lowest string needs more periods (YIN / very low tunings) | ✅ | `effectiveWindow()` | `range-reset.test.ts` |
| 3 | High-pass filter never cuts the lowest string's fundamental | ✅ | `effectiveHighPass()` | `range-reset.test.ts` |
| 4 | Polyphonic confidence: fixed `0.6` removed; relative salience, absolute strength and temporal support kept per note | ✅ | `PolyNote`, `DetectionInfo`, `LiveController.onPoly` | `input-state.test.ts` |
| 4 | Signal clarity / pitch score / poly salience / position score / MIDI-confirmed string kept as separate fields; UI says "score (heuristic)" instead of "% likely" | ✅ | `AppStore.DetectionInfo`, `LiveNoteDisplay` | `input-state.test.ts` |
| 4 | Tab velocity no longer copies detection confidence (MIDI = real velocity, audio = RMS estimate flagged `velocityEstimated`) | ✅ | `TabEvent`, `addActive` | `input-state.test.ts` |
| 5 | Unified input state machine (idle, initializing, mic / USB audio / MIDI / simulation, mono / poly / auto / MIDI detection, error, stopping) with generation tokens | ✅ | `store/InputStateMachine.ts` | `input-state.test.ts` (pure) |
| 5 | MIDI notes ignored during microphone mode; no MIDI after Stop; stuck notes released on mode change | ✅ | `LiveController.onMidi`, `onSettings` | `input-state.test.ts` |
| 5 | MIDI-only operation never opens the microphone (Start MIDI) | ✅ | `LiveController.startMidi`, `AudioControls` | `input-state.test.ts` |
| 5 | All Notes Off (CC 123), All Sound Off (CC 120), velocity-0 Note On, configurable bend range (±2/12/24/48) | ✅ | `MidiEngine`, Settings → MIDI | `input-state.test.ts` |
| 5 | MIDI device disconnect/reconnect; audio device loss with auto-resume when the device returns | ✅ | `MidiEngine.onDisconnected/onReconnected`, `onAudioDeviceLost`, `refreshDevices` | `input-state.test.ts` |
| 5 | Duplicate active notes; start/stop and device-switch races | ✅ | `addActive`, generation checks in `start()` | `input-state.test.ts` |
| 6 | `NoteTracker.reset()` clears every internal field; `setOptions()` for light changes | ✅ | `NoteTracker` | `range-reset.test.ts` |
| 6 | Gate / clarity changes keep sustained notes; A4, mode, range changes fully reset mono + poly state | ✅ | `classifyConfigChange()` | `range-reset.test.ts`, `input-state.test.ts` |
| 7 | Worker init acknowledgement + timeout, error reporting, per-hop exception guard | ✅ | `PitchWorker`, `AudioEngine.start` | e2e (real worker) |
| 7 | Health watchdog (no frames for 2 s = stalled), AudioContext state monitoring, worklet `processorerror`, automatic restart (max 2/min) then a clear error | ✅ | `AudioEngine.checkHealth`, `LiveController.onEngineFault` | `input-state.test.ts` (fake engine); real-browser fault injection ⏳ |
| 7 | "Listening" is never shown while the engine is paused or failed; Resume audio button for suspended contexts | ✅ | `onContextState`, `AudioControls` | manual / e2e smoke |
| 8 | Channel selection: Automatic (hysteresis, no switch while a note sustains), Left, Right, any input N, stereo mix; active channel reported | ✅ | `public/worklets/capture-processor.js`, `AudioControls` | `range-reset.test.ts` (worklet loaded in a VM) |

Needs physical hardware to confirm (not claimed as verified): a real multi-channel USB interface, a real MIDI guitar hot-unplug, Bluetooth/USB mic disconnects on each OS.

## Phase 2 — Professional audio detection engine ✅ (with documented limitations)

All numbers are in BENCHMARKS.md (synthetic signals only).

1. ✅ **Fast-solo benchmark (§11).** `src/benchmarks/solo.bench.test.ts`: 7 200 notes. Covers 60–200 BPM, quarters to sixteenth triplets, six patterns (incl. legato with no re-attack, repeated notes, tremolo, string skipping) and clean / noisy / distorted. Measures precision, recall, F1, missed, false, duplicates, octave and pitch errors, onset median/p95/max, jitter and release latency. Baseline F1 0.694.
2. ✅ **Single-note detection (§9).**
   - New `OnsetDetector`: pick-attack detection from high-frequency energy.
   - Tracker guards: stability rescue, legato jump guard, restart block, 60 ms re-pick.
   - Sub-period rescue for mixtures.
   - F1 0.694 → 0.815 by default. Repeated notes 0.68 → 0.96, tremolo 0.62 → 0.92.
   - The original tracker is kept as `LEGACY_TRACKER` (Legacy profile), and it reproduces the baseline numbers.
3. ✅ **Detection profiles (§10).** Clean electric, Acoustic, Lead / fast, Distorted, Chords, Legacy and Custom (tracker sliders). They are persisted with the other settings, and a "modified" badge appears when the audio settings differ from the profile. Lead scores the best F1 (0.832, onset median 36 ms).
4. 🧪 **Hybrid Auto mode (§12) — EXPERIMENTAL.** `HybridFusion` uses the mono path for lines and switches to the poly set on strums or double stops.
   - Solo F1 0.703 (Polyphonic 0.153). Chord recall 0.67 (Polyphonic 0.89).
   - It misses some chords and double stops, so it is not the default. It gets better once Phase 4 removes false poly harmonics.
5. ✅ **ML evaluation (§13).** Spotify Basic Pitch was run on 45 benchmark cases: F1 0.619 vs 0.824 for the V2 tracker, and real-time factor 2.23 on the CPU backend. CREPE, SwiftF0 and guitar-tab models were reviewed.
   - **Not integrated**: no measured gain and no streaming latency.
   - Kept as the candidate for offline file analysis (Phase 11) and a future poly backend (`PolyphonicDetector.detect()`).
   - Reproducible via `export-ml.bench.test.ts` and `ml-score.bench.test.ts`.

Not done in Phase 2 (moved on, with reasons):
- **Spectral octave check for distorted tones.** A harmonic-profile octave lock was tried and removed: real re-picks and octave errors overlapped, and F1 fell to 0.747.
- **Adaptive window and gate.** These were not attempted. The Lead profile covers the short-window case.
- **String-skip regression.** Precision on string skipping fell 0.63 → 0.53, with more duplicates and octave errors when the previous string keeps ringing loudly. This is the top remaining mono problem.

## Phase 3 — Intelligent guitar position detection ✅ (with documented limitations)

Numbers are in BENCHMARKS.md: the position benchmark has 13 hand-written phrases plus 60 generated ones. All are synthetic fingerings, not real-guitar data.

1. ✅ **Multi-hypothesis tracking (§14).** `PositionTracker` runs a beam search over fingering paths (an HMM-style model: positions are hidden states, and each path carries its own hand position).
   - Fingering paths kept is configurable from 1 to 32; the default is 8.
   - The live display shows the best current position immediately, with alternatives.
   - Later notes revise earlier tab entries, which are marked "refined". User-corrected and MIDI-confirmed entries are never revised.
   - Tablature accuracy with no hints: 65.5% → 79.4% (hand-written) and 45.2% → 52.9% (generated). The live display is about level with V1.
   - The V1 greedy estimator is kept as a selectable fallback (Settings → Position estimation).
2. ✅ **Playing region (§15).** `RegionTracker` turns the hand estimate into a named 5-fret region.
   - It moves only after 3 notes in a new area, or immediately for a jump of 6 or more frets.
   - A lock button sits next to the estimated region in smart mode. A locked region restricts the estimate.
   - It is always labelled "Est. region", because it comes from pitch and phrase continuity only.
3. 🧪 **String timbre (§16) — EXPERIMENTAL.**
   - Harmonic-balance features are computed at each note-on in the worker (8 Goertzel harmonics).
   - A calibration in Settings asks the player to play A3 and E4 on 4 strings each.
   - A per-guitar model gives each string a likelihood, using only calibrated pitches within ±4 semitones.
   - In the tracker this is capped, supporting evidence only. It is off by default and has not been validated on a real guitar.
   - Inharmonicity, the most physically string-specific cue, was not used: a 2048-sample window cannot resolve it.
4. ✅ **User correction and learning (§17).** Clicking a tab note offers the other positions of that pitch.
   - A correction updates the tab, pins that note in the tracker and re-decodes its neighbours.
   - It also records a preference per pitch and hand area, stored on this device only. "Forget" in Settings clears it.

Limitations:
- Pitch alone cannot tell the same phrase played in two positions apart. Without a hint, online accuracy stays near 46–66%. One correction or a region lock gives 77–92%.
- The fitted weights come from synthetic phrases. They need re-fitting on real labelled playing (Phase 11 dataset).
- With a region locked, the beam's live display was 3 points below V1 on the hand-written set. Fixed in the follow-up below.

### Phase 3 follow-up (after Phase 12)

- ✅ **Region-locked weights.** `REGION_WEIGHTS` are used whenever a playing region is locked. Inside a known region, string changes and distance from the hand matter again. They were fitted by grid search (80 sets) on the generated corpus and checked on the hand-written phrases.
- **Live string accuracy with a locked region:**

  | Phrases | Before | After | V1 |
  |---|---|---|---|
  | Generated | 81.8% | 84.6% | 82.4% |
  | Hand-written | 88.8% | 91.4% | 92.1% |

  Tab accuracy: 91.8% hand-written, 85.5% generated. A regression test keeps the beam above V1 on the generated phrases with the region locked.
- ⚠️ **No-hint live accuracy is at its ceiling.** Two things were tried; neither raised the live guess:
  - a "position span" cost (one finger per fret over the last 3–5 notes), 16 variants
  - about 80 weight sets

  The same melody can be played in several positions with identical pitches, so a live (causal) guess cannot know which one before later notes arrive. The tab, which can use later notes, does better (79% vs 66% hand-written). Real gains here need extra information: one correction, a region lock, the camera, timbre, or a MIDI pickup.

### Playable hand span (user request, 2026-12-17)

Request: generated tab must stay within frets a normal hand can reach, unless the note is an open string.

- ✅ **Hand-span cost in the beam tracker** (`HandSpan`, `handSpanCost` in `PositionTracker.ts`). Fretted notes played within `shiftSec` of each other (default 0.6 s) must lie within `maxStretch` frets (default 4). Each fret beyond that costs 20 per note pair, so an in-span fingering wins whenever one exists. Open strings (and frets at or below the capo) are exempt; so is a legato note on the same string as the previous one (a slide). It is a strong cost, not a hard rule: if a phrase truly has no in-span fingering, a jump is still written rather than the note dropped.
- ✅ **Settings → Position estimation → Playable hand span**: on by default; normal 0.6 s, strict 1 s, fast runs only 0.35 s, or off; max stretch 3–6 frets. Applies to the live tab and to Recording Analysis (beam engine; the V1 greedy fallback is unchanged).
- ✅ **Playability check on the analysed tab** (`guitar/Playability.ts`, Tablature editor). It reports notes that are out of reach of their neighbours and highlights them in the note table; one button removes them (one undo step). In a simulated solo with band bleed, most leftover stretches involve a wrong note (a pitch from another instrument or an octave error) that has no in-span fingering at all; the check flags them for review rather than deleting silently.
- **Measured** (beam 8 unless noted; see BENCHMARKS.md):
  - Final-tab stretches (0.6 s / 4 frets): hand-written 8 → 4, generated 8 → 0.
  - Tab accuracy: hand-written 79.4% → 80.9%, generated 52.9% → 49.4%. The generated phrases shift position quickly by construction (their reference tabs contain 67 such stretches, the hand-written ones 9), so forbidding stretches costs accuracy there.
  - Simulated moderate-tempo solo with bleed (beam 16, 1 964 notes, 20% wrong): stretch pairs 111 → 66; after removing the flagged out-of-reach notes, 9. No notes are flagged on the clean corpora.
  - With a locked region the live display moves 91.4% → 91.0% (hand-written) and 84.6% → 84.2% (generated).
- ⚠️ Not yet checked on a real recording; the bleed scenario is simulated. Real fast position shifts (more than 4 frets inside 0.6 s, not by a slide) will be re-fingered into one position; choose "fast runs only" or turn the limit off for such playing.

### Tab playback and review (user request, 2026-12-17)

Request: in Recording Analysis, play the generated tab, play it together with the recording, and have a review adjust the tab until the two agree; the tab alone should be checkable by ear for whether it sounds playable.

- ✅ **Tab playback** (`analysis/TabSynth.ts`). The tab is rendered as plucked-string audio (Karplus–Strong), played as written: one note per string (the next note on a string stops the last), hammer-ons/pull-offs/slides not re-picked. Playback → **Recording / Tab / Both**, with separate volumes in Both; speed, loop and seek apply to both and the tab stays within 50 ms of the recording. The rendering follows every edit (debounced), so after a correction you hear the new tab. Also works for the live tab opened without a recording (Tab only).
- ✅ **Review tab against recording** (`analysis/TabReview.ts`). Builds a harmonic pitch map of the recording (16 kHz, 2048-point FFT, 20 ms hop; harmonics 1–6 and odd harmonics 1/3/5 per semitone) and checks every estimated note: octave errors (odd-harmonic test), semitone errors (a neighbour that starts with the note and is clearly stronger), extra notes (pitch neither heard nor starting there), and length (how long the pitch rings). Changed notes get a new string/fret inside the hand span. It runs pass after pass until a pass changes no pitch (at most 4 passes, at most one octave and one semitone change per note, so it cannot oscillate). A run of the same pitch (repeats, tremolo) only changes as a whole. MIDI-confirmed and edited notes are never touched. The whole review is one Undo step; changed notes are marked "reviewed (octave/semitone/length)" in the note table.
- **Measured** (synthetic, `src/benchmarks/reviewBenchmark.ts`: 6 patterns × clean/distorted × 4 seeds, 90 BPM eighths; tabs with ~15% injected wrong pitches and ~12% extra notes):
  - Solo: 71% of wrong pitches fixed, 71% of extra notes removed, 0 of 768 correct notes harmed.
  - With a simulated band (bass on every beat, held chord, noise hits): 53% fixed, 30% of extra notes removed, 2 of 768 correct notes harmed.
- ⚠️ Heuristic. The "agreement" percentage shown is the review's own criterion (notes it would leave alone), not ground truth. A note masked by other instruments can be judged wrongly, and pitches missing from the tab are not added (in a band mix they would mostly be other instruments). Not yet checked on a real recording. The synth is a plucked-string model, not an amp/guitar simulation; bends and vibrato are played at the fretted pitch.

### Glowing tab numbers and Play tab (user request, 2026-12-17)

- ✅ The ASCII tab is laid out with each note's column (`layoutAsciiTab`; `toAsciiTab` gives the same text) and rendered by `components/AsciiTab.tsx`. The fret number being played glows yellow and is kept in view inside the tab box.
- ✅ Recording Analysis: glows during playback (Recording, Tab or Both), from each note's start until it ends or the next note starts (`playingAt`); chord notes glow together. A **Play tab** button in the Tablature editor plays the generated tab from the playback position.
- ✅ Live Fretboard: the number glows during *Play back* of the live tab, and while listening the notes sounding now glow.
- Tests: unit (`tab-glow.test.ts`) and two browser checks (51/51).

### Hard-to-press frets on the thick strings (user request, 2026-12-17)

- ✅ The tab does not use frets above 17 on the lowest string or above 19 on the next two (standard tuning: low E, A, D); such a note goes to a thinner string. Shared helper `tabPositions` / `comfortFrets` in `FretboardMapper.ts`, used by the beam tracker, the V1 greedy estimator, chord shapes (`solveFingering`), the tab review and the live fallback. A pitch is never dropped: if no other position exists, the high one is kept.
- ✅ Settings → Position estimation → *Hard-to-press frets on thick strings*: Avoid (default) / Allow, both limits adjustable. Fretboard highlighting (all positions of a pitch) and the manual "move to" choices are not limited.
- Tests: unit (tracker, chord solver, defaults). Position benchmark numbers are unchanged (the corpora never use those frets).

### Techniques in tab playback (user request, 2026-12-20)

- ✅ **Pitch contour per note** (`guitar/PitchContour.ts`): cents from the written note every 20 ms, recorded from the pitch tracker while a single note sounds, live (`LiveController`, stored on the tab entry at note-off; picked notes whose contour shows a bend or vibrato get that articulation) and in Recording Analysis (`TabEvent.pitchCents`, plus `bendCents`).
- ✅ **Bend chains joined** (`mergeBendChains`): the single-note tracker follows a bend about 75 cents, then re-anchors, so a whole-tone bend arrived as A3 → Bb3 → B3 "hammer-ons". Analysis now joins a chain into one bent note when the pitch glides continuously through each link; real hammer-ons and slides over frets (pitch jumps) are kept apart. Not done for the live tab yet (its entries are already shown); there each piece plays its own part of the glide.
- ✅ **Technique synth** (`analysis/TabSynth.ts`): the pitch follows the measured contour (bend, release, vibrato as played); otherwise templates: vibrato ±30 cents at 5.5 Hz, bend to the measured amount or a whole tone, slide gliding in from the previous note on the string. Hammer-on/pull-off/slide without pick attack; palm mute dark and short; harmonic bell-like (natural harmonics are not detected from audio: set them in the editor, tab mark `*`, MusicXML `<harmonic>`). MusicXML bends now carry the measured amount.
- ✅ Used by Recording Analysis (Tab / Both / Play tab) and by the live tab's *Play back*, which now renders audio through an audio element (no longer the simulation engine, so playback never feeds the detector) and glows notes from the audio clock.
- Tests: pitch of rendered bends/vibrato/contours measured by autocorrelation; a rendered bend analysed back keeps its bend and plays back bent; chain joining; 321 unit, 51/51 browser.

### Main-guitar focus in full-band recordings (user request, 2026-12-22)

Request: when a recording has other instruments, transcribe only the one prominent guitar (lead or rhythm).

- ✅ **Pan focus** (`analysis/GuitarFocus.ts`, azimuth masking after Avendano 2003 / Barry et al. 2004). In most stereo mixes vocal, bass, kick and snare are in the centre and guitars are panned. The pan position of every time-frequency bin is measured; the guitar's position is the panned group where most pitched notes start (onset energy on tonal peaks, 150 Hz–4 kHz, drums excluded), chosen when it has at least a fifth of the centre's onset energy. Bins at that position are kept (±0.1, faded to ±0.2) and resynthesised; notes, positions and the tab review use that signal.
- ✅ Recording Analysis → **Guitar focus**: Auto (default) / Set position (slider) / Off. After analysis it says where the guitar was found; Playback → **Focused guitar** lets you hear exactly what was transcribed. A mono file or a centred guitar is reported as such (the whole mix / the centre is used).
- **Measured** (`src/benchmarks/mixBenchmark.ts`: 3 guitar phrases with rests over bass, electric-piano chords, a voice-like melody and drums; clean and distorted guitar, 3 seeds each, 288 guitar notes per row; note F1):

  | Guitar in the mix | Whole mix | Guitar focus (Auto) |
  |---|---|---|
  | Panned 60% left | 0.27 | 0.74 |
  | Panned 80% right | 0.25 | 0.67 |
  | Centre | 0.31 | 0.31 (no change) |
  | Guitar alone | 0.84 | 0.84 (no loss) |

- ❌ Tried and not shipped: harmonic/percussive separation before detection (helped the mix slightly, cost 9 points of recall on a lone guitar) and a note filter keeping only notes with a pick attack (dropped most legato and many picked guitar notes). 
- ⚠️ Limits: no help when the guitar shares the centre with the vocal, or for mono files; real separation needs a source-separation model (V3 branch work). Synthetic mixes only so far; real mixes have reverb and stereo effects that spread the guitar's position.
- 🐞 Fixed: Recording Analysis marked many plain notes as bends (the tracker's bend flag fired while it handed over to the next note), and with technique playback they were played bent. Bends now come only from the measured pitch contour held for ≥ 80 ms; contours drop the hand-over jump at their end. Test: no bends on bend-free phrases.

### Pentatonic box positions (user request, 2026-12-26)

Request: when the tab is generated, prioritise notes in the pentatonic box, near each other, within a 4-fret range, not stretching the fingers.

- ✅ **Box rule** (`boxCost` in `guitar/PositionTracker.ts`): within a phrase (2 s back, no rest over 0.8 s), fretted notes must fit in a `maxStretch`-fret window (4 by default, Settings → hand span), 1.5 per fret over. The phrase restarts at a slide of ≥ 4 frets on one string (how a hand changes box); open strings are exempt. This adds to the existing 0.6 s stretch rule, which allowed the hand to wander between boxes over a longer run.
- ✅ **Pentatonic boxes**: Recording Analysis detects the key from the notes (duration-weighted Krumhansl–Schmuckler; major → relative minor) and, when that pentatonic covers ≥ 80% of the music, prefers positions where the phrase stays in one of its five box shapes (`pentatonicBoxes`, octave copies included). A seven-note scale played evenly (~70%) gets no boxes, so open-position scales are not forced into box shapes. Fretboard Live uses the boxes of the key chosen in Settings when the chosen scale is minor/major pentatonic or blues. The tab editor says which boxes were used.
- **Measured** (position corpora, beam 16; "box breaks" = fretted notes whose phrase spreads over more than 4 frets):

  | Corpus | String accuracy before → after | Box breaks before → after |
  |---|---|---|
  | Hand-written (267 notes) | 81.6% → 81.6% | 17 → 6 |
  | Generated pentatonic/scale walks (1440 notes) | 49.4% → 54.4% | 98 → 18 |
  | Audio pipeline, 6 synthetic patterns × clean/distorted (91 matched notes) | 49.5% → 49.5% | 7 → 3 |

- ⚠️ Accuracy is against the fingering the phrase was written with; those phrases sometimes shift where a box would not, so staying in the box can disagree with the original player. Without a clear pentatonic key only the 4-fret box rule applies, and on the generated corpus that matches the original fingering less often (beam 8: 49.4% → 45.8%) while cutting box breaks 103 → 21.

### Dynamics and expression in tab playback (user request, 2026-12-27)

Request: play the tab with dynamics, not notes that just end: sustain, bends, palm mutes, emphasis and musicality.

- ✅ **Sustain** (`analysis/TabSynth.ts`): a note rings until the next note on its string, at least 0.35 s past its detected end; the last note before a rest (≥ 0.45 s) rings out (+1.4 s, up to 3.5 s) with a gentle fade. Before, every note stopped 0.15 s after its detected end.
- ✅ **Dynamics** (`noteDynamics`): loudness follows each note's measured picking strength, ranked across the tab (0.45…1) so the contrast is audible; accents ×1.3; the first note after a rest and the top note of each phrase ×1.08; harder notes are plucked brighter. `expressive: false` keeps the old rendering.
- ✅ **Palm mute detection** (`analysis/NoteDynamics.ts`, single-note analysis): the attack is found again at the energy rise (detection lags the pick by up to 0.1 s), then the decay of the 5 ms envelope is measured from 20 ms after the peak to the next attack. 85–250 dB/s = palm mute (ringing notes decay ~10–60 dB/s; faster than 250 = a note cut dead). Palm mutes play as a dark, low-passed thump that dies in ~0.1 s.
- ✅ **Accents**: attack ≥ 2.5 dB above the median of its ±4 neighbours of the same kind (muted vs open).
- ✅ Tab shows a technique row above the strings: `PM----` runs and `>` accents (also in TXT export/print).
- **Measured** (`benchmarks/palmMuteBenchmark.ts`: 3 riffs mixing palm-muted chugs and ringing notes, 3 seeds, 144 notes per condition; false palm mutes on the 6 solo patterns at eighths and sixteenths, all ringing):

  | | Palm mute precision | recall | False palm mutes on ringing notes | Accent precision | recall |
  |---|---|---|---|---|---|
  | Clean | 1.00 | 0.87 | 1 / 188 | 0.81 | 0.55 |
  | Distorted | 1.00 | 0.84 | 0 / 189 | — | 0.03 |

- ⚠️ Limits: synthetic palm mutes only (real ones vary with palm pressure; a very light mute rings too long to be caught). A note stopped by lifting the fretting finger (staccato) also dies fast and is read as palm-muted. Distortion compresses the level, so accents are not found on distorted guitar. Chord/auto analysis does not detect palm mutes yet. Playback dynamics never invent bends or vibrato: those come only from the measured pitch or the tab's own marks.

### Distortion toggle for tab playback (user request, 2026-12-27)

Request: a toggle that adds distortion to the played notes, for a blues / metal electric guitar tone.

- ✅ `ampTone` in `analysis/TabSynth.ts` (`renderTab({ tone })`): **Blues** = low cut 90 Hz, mid hump 800 Hz, asymmetric soft clip at ≈ ×14 (even harmonics; soft picking stays cleaner), warm top (3.6/4.2 kHz). **Metal** = tight low cut 140 Hz, two high-gain stages (≈ ×60), scooped mids (−6 dB at 500 Hz), presence +3 dB at 2.5 kHz, top cut 5 kHz. Output level matched to the clean RMS (×0.8). The whole tab goes through the amp together, so chords intermodulate like a real amp.
- ✅ **Distortion on/off** button with a Blues / Metal choice next to Play tab (Recording Analysis) and Play back (Fretboard Live tab); saved in settings. In Recording Analysis switching it re-renders the tab and playback carries on from the same place; in Fretboard Live it applies from the next Play back.
- Tests: upper harmonics (4–16) vs the lowest three, on an attack window: blues ≥ 1.3× clean, metal ≥ 2× blues; distorted note sustains ≥ 1.5× longer; silence stays silent; clean unchanged. Browser check: the toggle re-renders the tab audio and is remembered.
- ⚠️ A simple waveshaper + filters, not an amp/cabinet model from measurements; it affects playback only (never analysis, exports or the tab review).

### Practice arpeggios from the tab (user request, 2026-12-27)

Request: melodic arpeggios for practice based on the generated tab, without jumping frets or much finger stretching.

- ✅ `practice/ArpeggioGenerator.ts` (pure): one chord per bar of the tab (the strummed chord, otherwise the triad of the detected key that fits the notes best), then one bar of eighth notes per chord. Hard limits: 4-fret box per chord (5 optional), hand shift ≤ 2 frets between chords, same or next string only, leaps ≤ 9 semitones, comfortable frets per string. Within them it picks the smoothest line that spells each chord and follows a melodic shape.
- ✅ **Practice arpeggios** panel in Recording Analysis (also for a live tab opened with Edit): play/loop, tempo, new variation, melodic / chord tones only, glowing tab and neck, distortion, TXT/MIDI/MusicXML/print.
- Tests: the limits are checked on every note for 600 random chord sequences (all chord types, 5 tunings, capo 0–3, both spans); chords, register, repeatability. One browser check.
- ⚠️ Bars follow the tab's tempo setting (tempo is not detected), so a wrong tempo splits the chords in the wrong places. Chords from single notes are estimates. "Melodic" is a set of rules, not measured with listeners.

### Tab and fretboard together (user request, 2026-12-27)

Request: show the fretboard and the tab together, with the played notes highlighted on the fretboard.

- ✅ `components/TabFretboard.tsx`: tab with a horizontal neck directly under it, used by the main tab in Recording Analysis (the neck moved there from above the editor), the Fretboard Live tab and Practice arpeggios. One set of note ids drives both. The neck shows only the tab's notes (chord tones too for arpeggios), not the scale from Settings.
- ✅ Fixed: markers faded in from invisible each time a note was lit or released, so the playing note blinked off the neck. They now start at 60 % and grow.
- Tests: browser checks watch every frame of playback in all three places (same frets in tab and neck, marker never under 50 % opacity).

### Tappable chords in Practice arpeggios (user request, 2026-12-27)

- ✅ Tapping a chord names its notes, shows them on the neck and shades its part of the exercise and of the tab it came from (`markedColumns` in TablatureGenerator, `marked` in AsciiTab). Tap again to clear. While playing, a tap jumps there and the shading follows the music; Play starts from the tapped chord.
- ✅ Fixed: a long tab scrolled its box to the wrong place, so the playing note could be out of sight.
- Tests: column ranges (unit), tap and clear (browser).

### Active scale in Practice arpeggios (user request, 2026-12-28)

- ✅ The neck shows the active scale (the tab's key) as rings only in the five frets around the hand position of the current chord (Leandro: "4fret only", then "4-5fret"; `scaleFrets`). The arpeggios themselves stay within 4 frets, with the chord notes filled, the chord root red and the playing note green. The scale and the chord are named with their notes above the tab, and the colours are explained under the neck.
- ✅ `computeMarkers`: `scaleWindow` limits the scale to some frets; `scaleBackdrop` keeps red for the chord's root. Open strings are now marked when the hand is in first position.

### Hexatonic arpeggio practice (user request, 2026-12-28)

Request: a separate hexatonic arpeggio practice mode with tab and fretboard, on the same five-fret idea.

- ✅ New **Hexatonic** page (`pages/HexatonicPage.tsx`, `?page=hexatonic`): key, six-note scale, five-fret position, and three styles (melodic, chord tones only, six-note run). 5 frets by default, 4 optional. Key and scale are remembered and separate from the app's key.
- ✅ `practice/Hexatonic.ts` (pure): scales with chords made only of their own notes, positions along the low string, the run. Lines come from `generateArpeggios` with the new `scale` and `position` options.
- ✅ `components/ArpeggioPlayer.tsx`: playback, chords, tab with neck and exports, moved out of ArpeggioPanel and shared by both.
- ✅ ScaleEngine: minor, major and lydian hexatonic added, so they are in the Scale Explorer too.
- Tests: every key, scale and position in standard tuning, plus drop D and capo 3 samples, all styles and both spans: only scale notes, one position, no string skips, ends on the key note. Three browser checks.
- ⚠️ In tunings with wider gaps between strings (drop D) the run can miss a scale note on the low strings, because five frets do not reach it.

### Chord melody practice trainer (user request, 2026-12-30)

Request: "add a chord melody practice trainer feature". The tunes, the three steps and the waiting mode are design choices.

- ✅ New **Chord Melody** page (`pages/ChordMelodyPage.tsx`, `?page=chord-melody`): tune, key, neck area, learning step and four-bar parts. Playback, tab, neck and exports come from `ArpeggioPlayer`; a chord box (`GripDiagram`) shows the shape.
- ✅ `practice/ChordMelody.ts` (pure): grips of at most 4 fingers in a 4-fret box (open strings exempt), melody always on top, smallest hand moves, chords ring until a melody note needs the string or fingers. `practice/Tunes.ts`: five public-domain tunes and one study written for the app.
- ✅ "Play it yourself" (`hooks/useChordMelodyTrainer.ts`): each step is passed when its melody note is detected; chord notes are counted, not required. The run is saved with the other practice sessions.
- ✅ Tab, neck and MusicXML can use three beats per bar.
- Tests: every tune in every key and both neck areas, in standard tuning, drop D and capo 3 (playable, melody complete and on top); four browser checks, one with simulated plucks through the real detector.
- ⚠️ Not tried with a real guitar. Single-note detection needs chords rolled; strumming needs Auto or Polyphonic mode, which are experimental.

## Phase 4 — Polyphonic chord intelligence ✅ (detector gain not achieved; documented)

All numbers are in BENCHMARKS.md.

1. ⚠️ **Multi-note detection (§18).** A 29-voicing benchmark was built. The detector scores precision 0.92, exact-octave recall 0.74 and pitch-class recall 0.99.
   - Two octave fixes were implemented and measured: doubling search by spectral smoothness, and octave verification.
   - Neither improved the precision/recall balance, so both stay as off-by-default options and the detector is unchanged.
   - **Octave doublings remain the main gap.** They need real recordings, plus per-string onset timing, inharmonicity or a neural model.
2. ✅ **Playable chord-fingering solver (§19).** `ChordFingering.solveFingering` enforces:
   - one pitch per string
   - valid frets and capo
   - at most 4 fingers after the best (partial) barre
   - a span of at most 5 frets

   It ranks shapes by span, neck height, inner muted strings, crossed voices, open strings and the previous hand position. It returns alternatives with relative weights, the barre and the finger count.
   - When nothing is playable it reports why instead of inventing tablature.
   - On the true pitch sets the real shape is ranked first for 26/29 voicings and is in the top 3 for 29/29.
   - In Polyphonic and Auto modes, simultaneous notes are now placed on the fretboard and in the tab as one shape. MIDI and user-corrected positions are never moved.
3. ✅ **Chord recognition (§20).** The chord readout now shows:
   - name, root, chord tones, intervals and inversion (most of these already existed)
   - bass note, the notes heard and the likely shape (frets, fingers, barre, "other shapes are close")
   - a "no playable shape" warning
   - alternative names
   - compatible scales, arpeggio ideas and resolution chords (new `resolutionChords`, functional rules of thumb)

   Chord names are right for 22/24 named voicings from the detected sets.

## Phase 5 — Performance Mode, display modes, focus and render performance ✅

Measurements are in BENCHMARKS.md (Phase 5 section).

1. ✅ **Performance Mode (§21).** New first nav entry, `pages/PerformancePage.tsx`. It has:
   - a large fretboard and a large current note with octave, plus an optional tuner under it
   - a small input meter, key/scale, chord name and the estimated playing region (with lock)
   - Start / Simulation / Stop, full screen, the minimal OBS overlay button
   - a settings drawer and an optional note-history strip

   The Live page is unchanged and stays the advanced dashboard.
2. ✅ **View modes and themes (§22).** `store/ViewModes.ts` maps 7 presets to plain settings patches: full neck, automatic focus, manual fret range, chord shape, scale practice, improvisation and note trails. Orientation (horizontal/vertical) and the minimal YouTube overlay are separate choices. New **Minimalist** theme next to rosewood, maple, ebony and studio.
3. ✅ **Automatic focus and zoom (§23).** `useAutoFocus` turns the smoothed `RegionTracker` estimate into a window of N frets. The fretboard animates its SVG viewBox with requestAnimationFrame (no React render per frame). Settings: visible frets, transition time, sensitivity (notes in a new area before the view moves), manual region lock. Vertical focus keeps the board height fixed so the range is really drawn larger.
4. ✅ **Note indicators (§24).**
   - Existing colour layers kept (live green, root red, chord blue, scale outline, target yellow, outside orange, previous purple, dimmed dashed alternatives).
   - Colour presets: default, colour-blind safe (Okabe–Ito) and high contrast.
   - Optional glow; adjustable fade time for previous notes (note trails).
   - Size follows velocity (MIDI velocity, or the estimated pluck strength from audio); opacity follows detection strength.
   - Bends offset the marker across the string; a detected vibrato wobbles the live markers (off with reduced motion).
   - Three states: provisional (dashed hollow ring, Auto mode before confirmation), estimated (normal), confirmed (white ring, only exact per-string MIDI or a clicked position).
5. ✅ **Render performance (§25).** The neck is a memoised static SVG layer; markers are a separate light SVG layer on top; both layers are promoted to their own compositing layer. Toolbar and legend are memoised. Render time and frame pacing are measured in e2e.

**Limitations.** Frame rates are from headless Chrome with software rendering in a container, not from real devices; low-end phones are not measured. Focus follows the *estimated* region, so wrong position estimates move the view to the wrong place (the lock overrides it). Velocity from audio is an estimate of pluck strength, not true velocity.

## Phase 6 — Real-time theory assistant ✅ (automatic chord estimation experimental)

1. ✅ **Improvisation assistant (§26).** Every note is explained against one current chord (`hooks/useHarmony.ts`). The chord comes from, in order: the backing-track timeline, the progression, a chord detected from simultaneous notes, otherwise the tonic chord of the key (and the UI says which).
   - `adviseNote` now also returns the tension name over the chord (b9, 9, #9, 11, #11, b13, 13), the passing notes up to the next chord tone, and a short label for glancing while playing ("b7 · chord tone").
   - The prompt's example is a unit test: G over Am7 in A minor gives "minor 7th, chord tone, resolve to A or E, A minor pentatonic".
   - On the fretboard: chord tones (blue) and resolution targets (yellow). By default they appear only within 2 frets of the estimated playing region ("nearby arpeggio positions"); this can be switched off.
   - Performance Mode shows a one-line summary under the current note. The Live page shows the full explanation when a progression or backing track is active, or when "Explain every note" is on.
2. ✅ **Backing tracks (§27).** `backing/BackingController.ts` + `components/BackingTrackPanel.tsx` (Live page, and a toggle in Performance Mode). It supports:
   - a local file (anything the browser decodes), play/pause, seek, volume
   - speed 0.5–1.25× with pitch preserved, loop and A–B loop
   - a chord timeline from the progression at a chosen tempo, beats per chord and start offset; manual chord marks at the playback position; click to jump
   - ⚠️ EXPERIMENTAL automatic chord estimation (`backing/ChordEstimator.ts`): chroma + major/minor triad templates + majority filter. It recovers Am–F–C–G from a synthetic track exactly; real recordings are not measured. Sevenths, sus chords and slash chords are not recognised.

   The current chord drives the assistant and the fretboard. Timeline times are track time, so slowing down keeps the sync. The track plays through its own audio element and is never connected to the analysis graph, so a direct guitar input cannot pick it up. With a microphone the UI asks for headphones; the mic can still hear the speakers, and nothing in software can fully prevent that.
3. ✅ **Learning mode (§28).** New pattern drill: the selected pentatonic box, CAGED shape or 3-notes-per-string pattern, note by note up and back down. The exact octave is required, and feedback says "right note, wrong octave". The other §28 exercises already existed (memorisation, scales, arpeggios, chord tones, intervals, ear training, picking/timing, bends, vibrato, free improvisation).

**Limitations.** Explanations are rule-based music theory, not a model of style. Chord estimation is untested on real recordings. "Nearby" depends on the estimated playing region. Exercise feedback uses detected pitch and octave; the string is only checked where a prompt names one.

## Phase 7 — Recording analysis and tablature ✅

1. ✅ **Recording analysis (§29).** New "Recording Analysis" page (`pages/AnalysisPage.tsx`, `analysis/`).
   - Opens any file the browser can decode (WAV, MP3, FLAC, M4A, Ogg), resampled to 48 kHz mono.
   - Waveform with click-to-seek and drag-to-loop (A–B), play/pause, speed 0.25–1.5× with pitch kept.
   - **Offline analysis** (`analysis/OfflineAnalyzer.ts`) runs the same `AudioProcessor` as live mode at about 35–65× real time on this machine, in single-note, Auto or chord mode. Notes get start/end, estimated velocity, detection strength, bend and vibrato flags.
   - Positions: multi-hypothesis tracker (beam 16) for lines, chord-fingering solver for simultaneous notes (onsets within 50 ms, or 200 ms in chord modes because the polyphonic detector reports a strum over ~150 ms). Polyphonic flickers under 100 ms are dropped offline.
   - Piano roll with autoscroll (5/10/30 s or whole file), chord row with names and shapes, experimental harmony row (Phase 6 chroma estimator), and a fretboard that follows playback.
   - **Offline-only accuracy gain: none found.** A larger window (4096) lowered F1 from 0.837 to 0.738, and a wider beam (16 vs 8) changed nothing on the solo benchmark. The analyser takes the detector config as input, so a heavier model can be added there later.
2. ✅ **Tablature (§30).**
   - Editor with undo/redo (buttons, Ctrl+Z / Ctrl+Y): move a note to another string/fret, change its articulation, delete it. It follows playback and autoscrolls.
   - The note table keeps separate columns for position score, articulation, velocity (marked est. for audio), detection strength and source (MIDI / file / live / simulation). Estimated, MIDI-confirmed and edited positions are shown differently.
   - Exports: TXT (vibrato `~`, palm mute `m` added), JSON, MIDI, **MusicXML** (TAB staff with string/fret, chords, hammer-on/pull-off/slide/bend/vibrato, 4/4 quantised to sixteenths) and **printable** tab.
   - The Live page tab gains MusicXML export and "Edit", which opens it in the editor.

**Limitations.**
- MusicXML has no ties: notes are cut at the barline, and a chord takes its shortest note's length.
- Palm mutes are not detected, only editable.
- Slides, hammer-ons and pull-offs come from the existing heuristic articulation estimates.
- Chord-mode analysis inherits the polyphonic detector's octave errors (Phase 4).
- Long files are analysed on the main thread in chunks: the page stays responsive but is slower than a worker would be.

## Phase 8 — Overlay, OBS bridge and webcam ✅

1. ✅ **Overlay (§31).**
   - Protocol v2 (`store/OverlayProtocol.ts`): a session id per app tab, sequence numbers and a heartbeat every second.
   - The overlay locks onto one app tab, and reports other tabs on both sides. It detects a silent tab after 3 s, or a "bye" when a tab closes, clears stale notes once, and then reconnects to the next tab it hears. `&session=` pins one tab.
   - The overlay re-announces itself every 5 s, so Settings shows how many overlays are connected.
   - New options: note size, own fret range, visual delay, key/chord label, note trails and hidden status text, plus double-click for full screen. Existing options (orientation, background, size, text size, colours, scale display) are kept. BroadcastChannel is unchanged as the default transport.
2. ✅ **Independent OBS Browser Source (§32).** `bridge/ws-bridge.mjs` (`npm run bridge`) is a dependency-free WebSocket relay (RFC 6455 text frames) that also serves `dist/`, so OBS can load the overlay from it.
   - It binds to 127.0.0.1 only and relays note events, never audio.
   - The app connects to it when a bridge URL is set and reconnects with backoff. The overlay uses it with `&ws=auto`.
   - The browser-only route (overlay window + Window Capture) still needs nothing extra.
3. ✅ **Webcam (§33).** A Performance Mode panel (`video/Webcam.ts`, `components/WebcamPanel.tsx`):
   - The camera opens only on click and is never restored after a reload. It requests video only.
   - Camera and resolution choice, mirror, crop (zoom + pan as CSS transforms), and three layouts: side by side, stacked, or a corner inset on the fretboard.
   - Picture-in-picture and full-screen video. All tracks stop on Stop, on closing the panel or on leaving the page, and a disconnected camera is reported.

**Limitations.**
- The bridge must be started by the user; browsers cannot open a server.
- Delay is a fixed offset, not automatic audio/video sync.
- Recording the video is left to OBS or a screen recorder; the app does not record video.
- Session pinning uses an id that changes when the app tab reloads.

## Phase 9 — Computer vision (EXPERIMENTAL) ✅

1. ✅ **Camera fretboard tracking (§34).** `vision/HandTracker.ts`: a `HandTracker` interface (extension point for other models or an OpenCV pipeline) with a MediaPipe Hand Landmarker implementation (Apache-2.0).
   - The WebAssembly runtime and model are copied/downloaded into `public/vision/` by `scripts/vision-assets.mjs` (before `dev`/`build`, gitignored), so nothing is fetched from a CDN and frames stay on the device.
   - The model loads only when the player presses *Start tracking*, with the GPU delegate and a CPU fallback.
   - `vision/VisionController.ts` reads frames from a detached `<video>` of the webcam stream, throttled to a chosen rate (10–30 fps), and stops with the camera.
   - Perspective: a planar homography (`vision/FretboardCalibration.ts`). OpenCV.js was not needed for four-point calibration.
2. ✅ **Guided calibration (§35).** Four clicks: both outer strings at the nut and at a reference fret (5, 7, 9, 12 or 15).
   - Frets follow the 12th-root-of-2 rule, and strings are evenly spaced between the outer ones.
   - Bad point orders and points that are too close together are rejected with a message.
   - The calibration rescales to another camera resolution. Recalibrate and clear buttons are provided.
   - The calibrated grid is drawn on the video so the player can check it.
3. ✅ **Finger position estimates (§36).** `vision/FingerEstimator.ts`:
   - The fretting hand is the one with the most fingertips on the board.
   - Each fingertip gets a continuous fret/string position, the fret space it would sound, and a fret/string uncertainty. The uncertainty comes from the landmark noise converted through the local board resolution, widened for fast movement (blur proxy) and for low tracker confidence (occlusion).
   - Pressed vs hovering cannot be told apart (documented).
4. ✅ **Audio-visual fusion (§37).** `vision/VisionFusion.ts`: audio decides the pitch, and the camera re-weights that pitch's candidate positions in the beam tracker. It works in two ways:
   - `positionEvidence`: the log-likelihood of the nearest fingertip, with a floor for camera errors. The penalty is capped at 4, and open strings are neutral.
   - `handHint`: the camera-observed hand centre replaces the tracker's own guess for shift costs.

   Stale frames, a weak hand score or no fingertips on the board give no evidence. The freshness window adapts to the measured processing rate. Settings: on/off and camera weight (default 0.5).

**Results.**
- Simulated camera benchmark (`src/benchmarks/visionSim.ts`, BENCHMARKS.md):
  - Live string accuracy, hand-written phrases: 66.3% → 92.5% at typical noise.
  - Live string accuracy, generated phrases: 46.5% → 93.1% at typical noise.
  - Still above audio-only with a 1-fret calibration error, one note of latency, 30% occlusion or an over-confident noise model.
- Real model in Chrome (e2e): one hand found on a real hand photo used as the fake camera; calibration put the index fingertip on fret 10, string 1. With the camera, G3 moved from D-string fret 5 to A-string fret 10, as the fingertip showed.

**Limitations.**
- No guitar video with ground-truth fingerings exists in the repo. The real-world gain is unmeasured, and the simulated hand model (one finger per fret around the note) is favourable to the hand hint.
- Throughput was 3 fps (~300 ms per frame) in headless Chrome with software rendering. Real GPUs were not measured.
- The fretboard is assumed planar, with straight strings and no lens distortion. The calibration must be redone when the guitar or camera moves; there is no automatic neck tracking (planned extension: detect the neck and track the four calibration points).
- The camera cannot detect pressure, so a hovering finger can mislead. That is why the evidence is capped and weighted.
- The greedy (V1) position engine ignores the camera; only the beam tracker uses it.

## Phase 10 — Practice analytics ✅

1. ✅ **Session analytics (§38).** `practice/Analytics.ts` `analyzeSession()` runs on every saved session and is stored as `PracticeRecord.analytics`. Older sessions still load and show "—" where data is missing. It records:
   - notes per minute, fastest 2 s burst and median inter-onset interval
   - string usage and neck-position bands (open, 1–4, 5–8, 9–12, 13+)
   - the share of positions that were estimated
   - bends (count and mean size) and notes with vibrato
   - full scale-degree counts

   The practice hook now records, per note, whether its position was estimated (a new `estimated` flag on practice note events), its maximum bend and whether it had vibrato.
2. ✅ **History.** Range filter, weekly totals (Monday start, empty weeks shown), streak, personal records, summed heatmap, degree, string and band totals, and a two-session comparison that marks which direction is better.
3. ✅ **Dashboard.** The *Progress & Analytics* page (replaces Performance History) shows:
   - a weekly bar chart and six single-measure trend lines (no dual axes)
   - bar lists for degrees, strings and positions
   - a strings × frets heatmap in one hue
   - hover titles on every mark, and the sessions table

   Estimated values carry an **est.** tag, and records are labelled as measured or estimated.
4. ✅ **Reports.** CSV, JSON backup with import (skips sessions that are already present) and a printable HTML report (print or save as PDF). Data stays in IndexedDB unless exported. "Clear all" asks for confirmation.

**Results.**
- 10 new unit tests.
- e2e: a practice session saved, then the dashboard rendered with 4 records and 5 heat cells. CSV had 1 row × 18 columns. Re-importing the JSON backup added 0 duplicates.
- Checked visually with 18 seeded sessions.

**Limitations.**
- Only Practice-page sessions are recorded; free playing on the Live page is not logged.
- String usage, position usage, coverage and the heatmap inherit the position estimator's accuracy.
- Bend and vibrato counts are heuristic.
- "Fastest burst" counts detected notes, so missed or extra detections affect it.

## Phase 11 — Quality, CI and compatibility ✅

1. ✅ **Benchmark dataset (§39).** The format is documented in `dataset/README.md`. Each recording must carry its own licence and source. Pieces:
   - `src/benchmarks/dataset.ts`: manifest validation, a WAV reader (PCM 8/16/24/32-bit and float), evaluation through `OfflineAnalyzer`, and a generated sample.
   - Runner: `DATASET=… npm run bench -- dataset`. It reports F1, octave errors, onset latency, string accuracy and speed.

   No recordings are bundled. User-supplied recordings stay out of git.
2. ✅ **Performance targets (§40).** The targets table is in BENCHMARKS.md. `src/tests/phase11-perf.test.ts` asserts per-hop analysis and per-note position budgets in CI. e2e covers render fps.
3. ✅ **CI (§41).** `.github/workflows/ci.yml` runs, in order:
   - lint, typecheck, unit/integration tests
   - `npm run build`, which now fetches the vision assets
   - the browser suite (fake mic, fake camera, bridge, fallbacks, layouts, long run)
   - benchmarks as non-blocking reports, uploaded as an artifact
4. ✅ **Compatibility fallbacks.**
   - Without AudioWorklet, capture falls back to a ScriptProcessorNode. It runs on the main thread, adds about 21 ms of buffering and uses the first channel only. Diagnostics show which capture path is running, and e2e covers it with the worklet deleted.
   - The Settings compatibility list now also covers WebAssembly, the video-frame callback and service workers, with the fallback for each missing feature.
5. ✅ **Responsive layouts.** e2e checks 9 pages × 5 sizes (390 to 1920 px wide). This found and fixed a 95 px overflow on the Live page at phone width.
6. ✅ **Memory and extended operation.** A 40 s e2e run of continuous notes. It forces GC through CDP and compares the heap, DOM nodes and listeners, and checks that live-state arrays stay bounded.

**Limitations.**
- Performance numbers come from one cloud machine and headless Chrome; there are no phone or low-end device measurements.
- The long-run test is 40 s, not hours.
- Without BroadcastChannel (very old browsers) the overlay needs the WebSocket bridge; there is no localStorage fallback.
- The ScriptProcessor fallback cannot pick an input channel.

## Phase 12 — PWA and documentation ✅

1. ✅ **Installable, offline, cached (§42).**
   - `public/manifest.webmanifest`: standalone display, 192/512 and maskable icons rendered from the favicon, and Performance/Practice shortcuts (`?page=`).
   - Service worker generated at build time (`src/pwa/sw-template.js` + the plugin in `vite.config.ts`). The precache list is every built file except `vision/`, and the version is a content hash.
   - Navigations are answered with the cached app shell. `vision/` is cached on first use. New versions wait for *Reload to update*.
   - Registration lives in `src/pwa/registerSW.ts`, with a one-time "works offline" notice, a Settings panel (offline status, version, install button) and the `?nosw` escape hatch.
   - Fixes found by the offline test:
     - Worklet modules bypass service workers, so the capture worklet is now fetched and loaded from a blob URL, with the ScriptProcessor fallback if that fails.
     - The hand model is now fetched with GET (it was HEAD) and passed as a buffer, so it is cached and works offline.
2. ✅ **Documentation (§43).**
   - README: documentation index, install/offline section, updated architecture tree and test counts.
   - `docs/ARCHITECTURE.md`: threads and data flow, modules, state rules, rendering, privacy, PWA, extension points.
   - `docs/AUDIO.md`: signal path, latency budget, profiles, setup and troubleshooting.
   - `dataset/README.md` (Phase 11).

**Results.** e2e, in real Chrome:
- Chrome reports no installability errors, except `in-incognito`, which comes from the test browser mode.
- All 4 icons load.
- With the network off, the app reloads, starts audio and detects G3 (55).
- A changed `sw.js` is offered as an update and applied on click (version changed).
- Hand tracking was also verified to start offline after a first online use (manual Playwright run).

**Limitations.**
- iOS Safari supports install through Add to Home Screen only, and its offline caching limits are stricter. Not tested on a device.
- The first visit must be online.
- Hosting must serve `sw.js` from the app folder; any static host does.

## V2 summary

All 12 phases are implemented on `feature/fretboard-live-v2`, and nothing is merged into `main`.

**Experimental and labelled in the UI:**
- polyphonic and hybrid detection
- the chord estimator for backing tracks
- timbre evidence
- camera fretboard tracking

**Still unmeasured** (these need a real guitar or recordings; see BENCHMARKS.md, "Not measured yet"):
- real-guitar detection
- string/fret accuracy
- camera gains
- device latency
 backing tracks, learning mode, offline file analysis, tab editing/export, overlay heartbeat + optional WebSocket bridge, webcam, computer-vision experiments, analytics, CI (started: `.github/workflows/ci.yml`), PWA, docs.

## Known limitations after Phase 3
- Position estimates are pitch + continuity heuristics fitted on synthetic fingerings; real-guitar string/fret accuracy is not measured yet.
- Fast-solo F1 is 0.55 at 50–99 ms per note (≥ 12 notes/s); octave errors on pentatonic and string-skip lines remain ~100–150 per 1 200 notes.
- Auto (hybrid) mode is experimental and below Polyphonic on chords.
- All detection accuracy numbers are from synthetic plucks and a generated WAV. No real-guitar recordings are in the repo yet.
- The polyphonic detector is still EXPERIMENTAL and adds false notes in some voicings.
- Device type ("USB audio" vs "Microphone") is guessed from the device label; browsers do not expose the transport.
- Auto-recovery restarts the whole engine (a short gap in detection); it does not resume mid-note.
