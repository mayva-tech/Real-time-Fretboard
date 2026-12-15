# Advanced audio guide

How Fretboard Live turns sound into notes, what the settings do, and how to get the
best detection from your setup. Measured numbers are in [BENCHMARKS.md](../BENCHMARKS.md).

## Signal path

1. **Input.** `getUserMedia` with echo cancellation, noise suppression and auto-gain turned **off**, because those filters smear pitch.
   - Pick the device and the input channel in Settings.
   - *Auto* follows the channel that carries the guitar on multi-input interfaces.
2. **Conditioning.** Input gain, then a high-pass filter set just under the lowest note of your tuning, then a low-pass filter.
3. **Capture.** Audio arrives in 512-sample hops (10.7 ms at 48 kHz). It runs in an AudioWorklet, or in a ScriptProcessor fallback that adds about 21 ms and uses the first channel only.
4. **Analysis**, in a Web Worker, every hop:
   - **Noise gate** (dBFS).
   - **Pitch:** MPM (default) or YIN over a 1024, 2048 or 4096 window. An octave guard stops jumps to half or double frequency. The window is raised automatically for very low tunings.
   - **Note tracker.** A note starts after `stableFrames` agreeing frames, or sooner on a clear onset. Onsets come from a block-level attack detector on the signal's first difference, which emphasises the pick click (`onsetRatio`, `onsetThreshold`). Legato changes of up to `maxLegatoSemis` keep the note "connected". Re-picks are detected (`minRepickSec`). Notes release after `releaseSec` of silence or instability.
   - **Polyphonic detector** (Chords mode, experimental): harmonic salience over a longer window (about 170 ms).
   - **Hybrid (Auto) mode** (experimental): fuses the monophonic and polyphonic outputs.
5. **Main thread.**
   - String/fret estimation: a beam search over fingering paths with hand-continuity costs, learned corrections, optional timbre and camera evidence.
   - Technique labels: bends, vibrato, hammer-on/pull-off/slide.
   - Display, tab, overlay and practice statistics.

## Latency

What you feel is roughly the sum of:

| Part | Typical | Notes |
|---|---|---|
| Device input latency | 3–20 ms | Interface or driver. Browsers do not report it. |
| Capture hop | 10.7 ms | Plus about 21 ms with the ScriptProcessor fallback. |
| Analysis window fill | 20–43 ms | Half to all of a 2048 window at 48 kHz, depending on the onset path. |
| Confirmation frames | 0–3 hops | Lower with the *Lead / fast* profile. |
| Worker → UI → paint | 1–17 ms | Measured in Diagnostics as "Worker→UI delay". |

The built-in test tone measured 50–82 ms from pluck to note shown in Chrome, without device latency. *Diagnostics* (Live page, simulation panel) shows the sample rate, window, processing time per frame, frames per second and the capture path.

To lower latency:
- Use a DI or audio interface rather than a room microphone.
- Use the *Lead / fast* profile or a 1024 window (less reliable on low notes).
- Close other heavy tabs.

## Detection profiles

| Profile | Use it for | What changes |
|---|---|---|
| Clean electric | DI or a clean amp | Balanced defaults (MPM 2048) |
| Acoustic (mic) | Room microphone | Higher gate; tolerant of body resonance |
| Lead / fast | Fast runs, legato, tremolo | Shorter window, faster confirmation, slightly more false notes |
| Distorted | Overdrive and distortion | Stronger harmonic and noise rejection; attack detection not based on level |
| Chords | Strummed or held chords | Polyphonic detector (experimental) |
| Original V1 engine | Fallback | The V1 tracker unchanged |
| Custom | Fine-tuning | Exposes the tracker parameters above |

The defaults were chosen on synthetic benchmarks. If your guitar behaves differently, start from the closest profile and switch to *Custom*.

## Setup tips

- **Gain.** Set the meter so your hardest pick peaks around −12 to −6 dBFS. Clipping (red) causes octave errors.
- **Gate.** Raise it until the display stays quiet when you mute the strings. Too high and soft legato notes go missing.
- **Tuning and A4.** Set them in Settings. Detection range, filters and string/fret positions all follow the tuning, capo and fret count.
- **Calibration.** *Calibrate noise gate* (Settings) measures the noise floor while you mute the strings and sets the gate. *String timbre calibration* (experimental, optional) learns how each of your strings sounds, to help string choice.
- **String/fret accuracy.** One audio signal cannot say which string was played.
  - Lock the playing region, or correct a note once; the app learns from it.
  - A per-string MIDI pickup gives exact positions.
  - Camera tracking (experimental) can help.
- **Chords.** Mono mode shows one note. Use the *Chords* profile or a MIDI guitar for harmony; both are labelled experimental where they are.

## Troubleshooting

| Symptom | Try |
|---|---|
| No notes at all | Check the browser's microphone permission, the input device and channel, and that the meter moves. HTTPS or localhost is required. |
| Notes jump an octave | Lower the gain (clipping), use MPM, raise the window to 4096 for low tunings |
| Many false notes from room noise | Raise the gate, use the Acoustic profile, use a DI |
| Fast passages missed | Lead / fast profile, or a lower `stableFrames` in Custom |
| Wrong string shown | Lock the region, correct one note, enable timbre evidence, or use MIDI |
| Audio stops after a device change | The engine restarts itself (watchdog). Otherwise press Stop and then Start. |
| "Audio capture: ScriptProcessor (fallback)" | The browser lacks AudioWorklet. It works, with more latency. |
