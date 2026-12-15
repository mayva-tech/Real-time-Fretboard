#!/usr/bin/env node
/**
 * Puts the hand-tracking runtime next to the app so camera processing runs locally
 * (Phase 9). Copies the MediaPipe Tasks WebAssembly files from node_modules and, if it
 * is missing, downloads the hand landmark model once from Google's model storage.
 * Output: public/vision/ (gitignored). Runs before `dev` and `build`; never fails the
 * build: without the files the app shows "hand tracking unavailable".
 *
 * Usage: node scripts/vision-assets.mjs [--no-download]
 */
import { copyFileSync, existsSync, mkdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'public', 'vision');
const src = join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

mkdirSync(join(out, 'wasm'), { recursive: true });
for (const f of ['vision_wasm_internal.js', 'vision_wasm_internal.wasm']) {
  const from = join(src, f), to = join(out, 'wasm', f);
  if (!existsSync(from)) { console.warn(`[vision-assets] ${f} not found (is @mediapipe/tasks-vision installed?)`); continue; }
  if (!existsSync(to) || statSync(to).size !== statSync(from).size) copyFileSync(from, to);
}

const model = join(out, 'hand_landmarker.task');
if (existsSync(model) && statSync(model).size > 1e6) process.exit(0);
if (process.argv.includes('--no-download')) { console.warn('[vision-assets] model missing; skipped download'); process.exit(0); }
try {
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  writeFileSync(model, Buffer.from(await res.arrayBuffer()));
  console.log(`[vision-assets] downloaded hand_landmarker.task (${(statSync(model).size / 1e6).toFixed(1)} MB)`);
} catch (e) {
  console.warn(`[vision-assets] could not download the hand model (${e.message}). Hand tracking will be unavailable until it is present in public/vision/.`);
}
