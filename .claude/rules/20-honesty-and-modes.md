# Honesty rules — never break these

1. **Positions from audio are estimates.** One audio signal cannot tell which string was played. Smart mode (Mode D) shows a best guess with a probability plus faint alternatives. Never label it "confirmed". Only per-string MIDI input (`ActiveNote.string/fret` set from MidiEngine) is exact. Tab events keep `confirmed` (MIDI), `edited` (user) and estimated states distinct.
2. **Simulation is separate from live.** Simulated notes come only from `ToneGenerator` in simulation mode and are tagged `source: 'simulation'`. The UI shows a SIMULATION banner. `LiveController.pluckPosition` and `controller.tone` must refuse while live listening runs. Never hardcode or fake detection results.
3. **Monophonic ≠ chords.** Don't claim the single-note detector recognises chords. In mono mode the chord panel says it's reading recent notes (an arpeggio).
4. **Key detection needs evidence.** `estimateKey` returns [] for fewer than 4 distinct pitch classes. Never pick a key from one note.
5. **Out-of-scale notes are not mistakes.** Orange means "outside the selected scale". Copy must say that chromatic, blue or borrowed notes can be intentional.
6. **Technique labels from audio** (hammer-on, pull-off, slide, bend class) are estimates and must say so.
7. **Privacy.** All processing stays local. No uploads, no analytics, no recording without explicit user action. No paid APIs or subscriptions.
8. **The overlay never opens the microphone.** `OverlayView` must not import AudioEngine, LiveController or AudioInputManager (an import-graph test checks this). It only renders BroadcastChannel state.
9. Report latency and accuracy only from measurement, and say what a number excludes (e.g. device input latency).
10. **Inputs are exclusive.** Only the running input of the current generation (`acceptsNote` in `store/InputStateMachine.ts`) may add notes. MIDI mode never opens the microphone.
11. **Scores are not probabilities.** Keep clarity, pitch score, polyphonic salience, position score and MIDI-confirmed strings in separate fields (`ActiveNote.detection`, `TabEvent`). Never copy detection confidence into velocity.

