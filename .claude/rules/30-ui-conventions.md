---
paths:
  - "src/components/**/*"
  - "src/pages/**/*"
  - "src/hooks/**/*"
  - "src/index.css"
---

# UI conventions

- Look and feel: premium dark DAW style. Charcoal panels (`.panel`, `Panel` from `components/ui.tsx`), rosewood neck, metallic strings and frets, subtle glow. Reuse the `ui.tsx` primitives (Panel, Field, Select, Slider, Toggle, Segmented, Stat, Badge, Button) instead of new ad-hoc styles.
- Note colours come from `settings.colors` (live green, root red, chord blue, scale white outline, target yellow, outside orange, recent purple). Never hardcode them in markers.
- All fretboard rendering goes through `computeMarkers()` (FretboardModel) + `Fretboard.tsx` with `computeGeometry()`. Don't compute positions inside components. This keeps horizontal, vertical and overlay identical; a test enforces that.
- `Fretboard.tsx` is two stacked SVGs: a memoised static neck (`BoardLayer`) and a marker layer (`MarkerLayer`). Never put per-note state into the board layer. Automatic focus animates the viewBox of both via requestAnimationFrame; don't turn it into React state.
- Performance Mode (`pages/PerformancePage.tsx`) is the simple view; the Live page is the advanced dashboard. View-mode presets are plain settings patches in `store/ViewModes.ts`.
- Marker states: provisional (dashed ring), estimated, confirmed (white ring, exact per-string only). Never show an audio estimate as confirmed.
- Marker priority: live > liveAlt > recent > target > root > chord > scale > heat.
- State: `useSettings(selector)` / `useLive(selector)` via `useSyncExternalStore`. Selectors must return primitives or stored references (never build new objects or arrays in a selector).
- Subscribe to the last note with `useLastMidi()` (a primitive), not to `activeNotes`, when only the note matters. Text that changes on every note must sit in a fixed-height box: a height change moves and repaints the whole page (measured in BENCHMARKS Phase 6).
- The theory assistant explains notes against `useHarmony()` (backing track > progression > detected chord > tonic of the key).
- High-rate values (levels, confidence) are read from `fast` in LiveController inside `requestAnimationFrame`, not through React state. Don't push per-audio-frame updates into React.
- Add `data-testid` to interactive elements that tests use. Existing ids (start-listening, start-sim, stop-sim, cell-S-F, live-marker, position-mode, orientation, sim-<Note>, nav-<page>, practice-start/stop, perform-*, perform-fretboard…) are used by e2e, so don't rename them.
- Responsive: no horizontal page overflow at 390 px. Grid children need `min-w-0` (`.panel` already has it).
- Accessibility: aria-labels on icon buttons, sliders and selects. Respect `prefers-reduced-motion`.

