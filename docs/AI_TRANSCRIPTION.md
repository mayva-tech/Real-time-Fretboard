# Guitar transcription from separated stems (V3)

Status: **Milestone 2 in progress on `feature/fretboard-live-v3-integrated`.** The AI Song Studio
"Generate guitar TAB" button runs the V2 OfflineAnalyzer on the guitar stem (or the mix, labelled
as such, when there is no stem). Positions and techniques stay estimates. Basic Pitch is **not**
wired in: V2 measured F1 0.619 vs MPM 0.824 on synthetic fast solos (BENCHMARKS.md). Re-evaluate
on guitar stems before adopting it.

## Unified note-event schema (target)

Milestone 2 extends V2's `AnalyzedNote` (`src/analysis/OfflineAnalyzer.ts`) rather than adding a
parallel type, so the tab editor, exports and fretboard keep working:

| field | source | note |
|---|---|---|
| id, midi, start, end | detector | name/octave/frequency are derived from midi + tuning A4 |
| velocity | signal level at onset | an estimate of pluck strength; never the detection confidence |
| confidence | detector | heuristic strength 0–1, **not** a calibrated probability |
| bendCurve, vibrato | pitch track | continuous cents, so a bend stays one note |
| articulation | technique detector | always labelled "estimated" |
| sourceStem, engine | pipeline | e.g. `guitar` / `mpm-mono`, `basic-pitch` |
| string, fret, positionScore, alternatives | position engine | estimates; `positionScore` is a ranking score |

## Engines to evaluate (same stems, same scoring)

| Engine | Kind | Status / what must be verified |
|---|---|---|
| V2 MPM/YIN mono tracker | streaming, monophonic | exists; baseline (fast-solo F1 0.815 on synthetic) |
| V2 polyphonic / hybrid | streaming, polyphonic | exists, EXPERIMENTAL |
| Spotify Basic Pitch | offline, polyphonic, pitch bends | V2 evaluated it only on synthetic fast solos. Re-evaluate on separated guitar stems; check licence and runtime packaging |
| Guitar-specific (TabCNN, GuitarSet-trained, Fretting-Transformer style) | tab-aware | look for published, licensed weights; research code without weights is not integrated |

## Benchmark plan (V3_BENCHMARKS.md, Milestone 2)

A. V2 analyser on the full mix · B. V2 analyser on the guitar stem · C. Basic Pitch on the guitar
stem · D. a guitar-specific model if one qualifies · E. an ensemble if it helps.
Metrics: note precision/recall/F1 (onset ±50 ms, pitch exact), octave errors, onset and duration
error, chord accuracy, string/fret accuracy where references exist (GuitarSet), runtime, peak memory.

Data: the synthetic multitrack cases from `backend/benchmarks/synth.py` (they carry the true guitar
notes), GuitarSet (check its licence, CC BY 4.0 at last check) mixed with synthetic accompaniment,
and user-supplied multitracks through the dataset folder format. No commercial songs in the repo.

Gate: separation must improve transcription F1 over the full mix (B > A) on the labelled set before
"transcribe the guitar stem" becomes the default.
