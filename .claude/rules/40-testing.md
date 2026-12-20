# Testing

- After any application code or build configuration change: `npm test` and `npm run build` must both pass. If you changed audio, UI flow, overlay or mic handling, also run `npm run test:e2e`.
- Use deterministic generated signals (`src/tests/signals.ts`, `synthPluck` from `ToneGenerator`), not recorded files. Never weaken an assertion just to get green. Fix the code, or explain why the expectation was wrong.
- New pure logic (theory, guitar, DSP) gets unit tests in `src/tests/`.
- Keep the acceptance-test table in README.md accurate. Clearly separate what's automated from what needs a physical guitar, mic or MIDI pickup.
- When re-running after a failure, re-run only the failing file (`npx vitest run src/tests/<file>`) until it passes, then run the full suite once.
- V3: `npm run test:e2e:studio` (part A MOCK backend = UI only; part B REAL backend, real separation only with STUDIO_MODELS_DIR). Backend: `cd backend && ruff check . && python -m pytest`; real-model tests need FRETBOARD_REAL_MODEL=1 and downloaded weights.

