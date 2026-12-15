# Benchmark dataset format (Phase 11, §39)

No recordings are bundled with this repository. Add your own recordings (or recordings
whose licence allows it) to measure detection and string/fret accuracy on real audio.

## Layout

```
my-dataset/
  manifest.json
  take-01.wav
  take-02.wav
```

`manifest.json`:

```json
{
  "name": "my-strat-di",
  "description": "Stratocaster, neck pickup, DI into an interface, standard tuning",
  "entries": [
    {
      "id": "take-01",
      "audio": "take-01.wav",
      "license": "CC-BY-4.0",
      "source": "Recorded by me, 2026-12-15",
      "instrument": "electric guitar",
      "capture": "di",
      "tuning": [40, 45, 50, 55, 59, 64],
      "a4": 440,
      "mode": "mono",
      "notes": [
        { "midi": 45, "onset": 0.512, "end": 0.95, "string": 0, "fret": 5 },
        { "midi": 48, "onset": 1.020, "end": 1.40, "string": 0, "fret": 8 }
      ]
    }
  ]
}
```

- `audio`: WAV (PCM 8/16/24/32-bit or float), any sample rate. Only the first channel is used.
- `license` and `source` are required. Do not add recordings you are not allowed to use.
- `notes`: ground truth. `onset`/`end` are in seconds, and `midi` is the sounding pitch. `string` (0 = lowest) and `fret` are optional. When present, string accuracy is reported.
- `capture`: `di`, `mic`, `midi-render` or `synthetic`. Results are reported per capture type.
- `mode`: the detection mode to evaluate (`mono`, `poly` or `auto`).

### Getting ground truth

- **MIDI guitar:** record the audio and the per-string MIDI at the same time. MIDI channel = string gives exact string/fret labels.
- **Tab-synced takes:** play a known tab to a click and derive the onsets from the tempo. Check them in the Recording Analysis page.
- **Hand labelling:** use the Recording Analysis page's waveform, then the tab editor.

## Running

```
DATASET=path/to/my-dataset npm run bench -- dataset
```

The report is written to `bench-results/dataset-<name>.md`. It covers note F1, precision and recall, octave errors, median onset latency, string accuracy and processing speed.

Without `DATASET`, a small generated sample is written to `bench-results/sample-dataset/` and evaluated. It is synthetic and only proves the pipeline works.

The `bench-results/` folder is gitignored, so nothing you add there is committed.
