#!/usr/bin/env node
/**
 * Puts the hand-tracking runtime next to the app so camera processing runs locally
 * (Phase 9). Copies the MediaPipe Tasks WebAssembly files from node_modules and, if it
 * is missing or fails its pinned SHA-256, downloads the hand landmark model from
 * Google's model storage (write to a temp file, hash, then rename).
 *
 * Output: public/vision/ (gitignored). Default: a missing/corrupt model only warns, so
 * the rest of the app still builds. REQUIRE_VISION=1 fails the process. --no-download /
 * --offline never hits the network (CI).
 *
 * Usage: node scripts/vision-assets.mjs [--no-download|--offline]
 */
import { createHash, randomBytes } from 'node:crypto';
import { copyFileSync, existsSync, mkdirSync, readFileSync, renameSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const MODEL_URL = 'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';
/** SHA-256 of MediaPipe Hand Landmarker float16/1 (7 819 105 bytes). Size alone is not integrity. */
export const MODEL_SHA256 = 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1';
export const WASM_FILES = ['vision_wasm_internal.js', 'vision_wasm_internal.wasm'];

export class VisionAssetsError extends Error {
  constructor(message) {
    super(message);
    this.name = 'VisionAssetsError';
  }
}

export function sha256buf(buf) {
  return createHash('sha256').update(buf).digest('hex');
}

export function sha256file(path) {
  return sha256buf(readFileSync(path));
}

export function requireVision() {
  const v = process.env.REQUIRE_VISION;
  return v === '1' || v === 'true';
}

function noDownloadFlag(argv) {
  return argv.includes('--no-download') || argv.includes('--offline');
}

function atomicWrite(dest, buf) {
  const tmp = `${dest}.${randomBytes(6).toString('hex')}.tmp`;
  writeFileSync(tmp, buf);
  try {
    if (existsSync(dest)) unlinkSync(dest);
    renameSync(tmp, dest);
  } catch {
    copyFileSync(tmp, dest);
    try { unlinkSync(tmp); } catch { /* ignore */ }
  }
}

export function copyWasm({ root, out, wasmSrc }) {
  const srcDir = wasmSrc ?? join(root, 'node_modules', '@mediapipe', 'tasks-vision', 'wasm');
  mkdirSync(join(out, 'wasm'), { recursive: true });
  const missing = [];
  for (const f of WASM_FILES) {
    const from = join(srcDir, f);
    const to = join(out, 'wasm', f);
    if (!existsSync(from)) { missing.push(f); continue; }
    if (!existsSync(to) || sha256file(to) !== sha256file(from)) copyFileSync(from, to);
  }
  return { missing, ok: missing.length === 0 };
}

export async function ensureModel({ out, url, sha256, fetchImpl, noDownload }) {
  const model = join(out, 'hand_landmarker.task');
  const expected = sha256.toLowerCase();
  if (existsSync(model)) {
    const got = sha256file(model);
    if (got === expected) return { ok: true, downloaded: false };
    console.warn(`[vision-assets] existing model failed integrity check (got ${got.slice(0, 12)}…); removing`);
    unlinkSync(model);
  }
  if (noDownload) return { ok: false, downloaded: false, reason: 'missing; skipped download (--no-download/--offline)' };

  const fetchFn = fetchImpl ?? globalThis.fetch;
  const res = await fetchFn(url);
  if (!res.ok) return { ok: false, downloaded: false, reason: `HTTP ${res.status}` };
  const buf = Buffer.from(await res.arrayBuffer());
  const got = sha256buf(buf);
  if (got !== expected) {
    return { ok: false, downloaded: false, reason: `checksum mismatch (got ${got}, expected ${expected})` };
  }
  atomicWrite(model, buf);
  return { ok: true, downloaded: true };
}

export async function ensureVisionAssets(opts = {}) {
  const argv = opts.argv ?? process.argv.slice(2);
  const root = opts.root ?? process.env.FRETBOARD_VISION_ROOT ?? join(dirname(fileURLToPath(import.meta.url)), '..');
  const out = opts.out ?? join(root, 'public', 'vision');
  const hard = opts.require ?? requireVision();
  const noDownload = opts.noDownload ?? noDownloadFlag(argv);
  const envUrl = process.env.FRETBOARD_VISION_URL;
  const envSha = process.env.FRETBOARD_VISION_SHA256;
  const url = opts.url ?? (envUrl || MODEL_URL);
  const sha256 = (opts.sha256 ?? (envSha || MODEL_SHA256)).toLowerCase();

  mkdirSync(out, { recursive: true });
  const wasm = copyWasm({ root, out, wasmSrc: opts.wasmSrc });
  if (!wasm.ok) {
    const msg = `${wasm.missing.join(', ')} not found (is @mediapipe/tasks-vision installed?)`;
    if (hard) throw new VisionAssetsError(msg);
    console.warn(`[vision-assets] ${msg}`);
  }

  const model = await ensureModel({ out, url, sha256, fetchImpl: opts.fetch, noDownload });
  if (model.ok) {
    if (model.downloaded) {
      const mb = (statSync(join(out, 'hand_landmarker.task')).size / 1e6).toFixed(1);
      console.log(`[vision-assets] downloaded hand_landmarker.task (${mb} MB, sha256 ${sha256.slice(0, 12)}…)`);
    }
  } else {
    const msg = `could not install the hand model (${model.reason}). Hand tracking will be unavailable until a matching file is present in public/vision/.`;
    if (hard) throw new VisionAssetsError(msg);
    console.warn(`[vision-assets] ${msg}`);
  }
  return { wasmOk: wasm.ok, modelOk: model.ok, downloaded: !!model.downloaded };
}

function isDirectRun() {
  const invoked = process.argv[1];
  if (!invoked) return false;
  try {
    return fileURLToPath(import.meta.url).toLowerCase() === resolve(invoked).toLowerCase();
  } catch {
    return false;
  }
}

if (isDirectRun()) {
  ensureVisionAssets().then((r) => {
    process.exit(r.wasmOk && r.modelOk ? 0 : (requireVision() ? 1 : 0));
  }).catch((e) => {
    const msg = e instanceof Error ? e.message : String(e);
    if (e instanceof VisionAssetsError || requireVision()) {
      console.error(`[vision-assets] ${msg}`);
      process.exit(1);
    }
    console.warn(`[vision-assets] ${msg}`);
    process.exit(0);
  });
}
