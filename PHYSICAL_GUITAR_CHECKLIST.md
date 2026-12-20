# Physical guitar checklist

Automated tests use generated signals (`synthPluck`, `src/tests/signals.ts`). Those **do not** count as
hardware validation. Run this list only when a guitar, cable/mic, and (optionally) a MIDI pickup are present.

Do not mark a row done from simulation or from a recording that was not played for this pass.

## Setup

- [ ] App started (`.\start.ps1`); browser-only or local AI as labelled in the UI
- [ ] Chrome or Edge on this Windows machine; microphone permission granted
- [ ] Input device selected (mic or USB interface); listening started
- [ ] After Stop, the OS no longer shows this tab holding the microphone

## Pitch / fretboard (live)

- [ ] Open strings (E2 A2 D3 G3 B3 E4) light the expected pitch classes
- [ ] Chromatic scale, one octave
- [ ] Major scale and minor pentatonic in one position
- [ ] Fast alternate picking
- [ ] Repeated notes on one string
- [ ] Tremolo picking
- [ ] Hammer-ons / pull-offs (labels must say *estimate*)
- [ ] Slides, bends, vibrato (labels must say *estimate*)
- [ ] Double stops
- [ ] Open chords and a barre chord
- [ ] Clean electric, then distorted (octave errors and extra notes are expected — record them, do not “fix” by faking)

Positions from the microphone are **estimates**. Only a per-string MIDI pickup is confirmed.

## Recording analysis

- [ ] Record or upload an isolated guitar take → Generate TAB
- [ ] TAB is physically playable (hand span); wrong string/fret can be edited
- [ ] Edits survive reload of the project / analysis
- [ ] TAB playback is audible and the fretboard follows

## Song Studio (needs local backend + weights)

- [ ] Mixed song → separate → guitar stem is an **AI estimate**
- [ ] Generate TAB from the guitar stem
- [ ] Practice with guitar muted / backing remaining
- [ ] Overlay (`?overlay=1`) while playing; overlay must not open the microphone

## Camera (optional, experimental)

- [ ] Camera permission; Stop releases the camera
- [ ] Switching cameras stops tracking until Start tracking is clicked again
- [ ] Calibration reconstructs the neck; fingertip markers show uncertainty
- [ ] Camera never claimed as exact physical-string identification
