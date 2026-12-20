import { describe, expect, it } from 'vitest';
import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(__dirname, '../..');
const SCRIPT = join(root, 'scripts/vision-assets.mjs');
const PINNED = 'fbc2a30080c3c557093b5ddfc334698132eb341044ccee322ccf8bcf3607cde1';

function sha256(buf: Buffer | string): string {
  return createHash('sha256').update(buf).digest('hex');
}

function fixture(dir: string): void {
  const wasm = join(dir, 'node_modules/@mediapipe/tasks-vision/wasm');
  mkdirSync(wasm, { recursive: true });
  writeFileSync(join(wasm, 'vision_wasm_internal.js'), 'wasm-js');
  writeFileSync(join(wasm, 'vision_wasm_internal.wasm'), Buffer.from('wasm-bin'));
}

function envFor(dir: string, extra: NodeJS.ProcessEnv = {}): NodeJS.ProcessEnv {
  return { ...process.env, REQUIRE_VISION: extra.REQUIRE_VISION ?? '', FRETBOARD_VISION_ROOT: dir, ...extra };
}

function run(dir: string, args: string[] = [], extra: NodeJS.ProcessEnv = {}) {
  return spawnSync(process.execPath, [SCRIPT, ...args], {
    encoding: 'utf8',
    timeout: 20000,
    env: envFor(dir, extra),
  });
}

/** Async spawn so an in-process HTTP server can answer the child (spawnSync blocks the event loop). */
function runAsync(dir: string, args: string[] = [], extra: NodeJS.ProcessEnv = {}): Promise<{ status: number | null; stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [SCRIPT, ...args], { env: envFor(dir, extra) });
    let stdout = '', stderr = '';
    child.stdout.on('data', (d: Buffer) => { stdout += d.toString(); });
    child.stderr.on('data', (d: Buffer) => { stderr += d.toString(); });
    const t = setTimeout(() => { child.kill(); reject(new Error(`vision-assets timed out\n${stdout}\n${stderr}`)); }, 10000);
    child.on('close', (status) => { clearTimeout(t); resolve({ status, stdout, stderr }); });
  });
}

function serve(body: Buffer): Promise<{ url: string; close: () => Promise<void> }> {
  return new Promise((resolve) => {
    const s = createServer((_req, res) => { res.writeHead(200); res.end(body); });
    s.listen(0, '127.0.0.1', () => {
      const port = (s.address() as AddressInfo).port;
      resolve({
        url: `http://127.0.0.1:${port}/hand_landmarker.task`,
        close: () => new Promise((done) => s.close(() => done())),
      });
    });
  });
}

describe('vision asset integrity (KI-31)', () => {
  it('pins a full SHA-256, not a size or prefix check', () => {
    const src = readFileSync(SCRIPT, 'utf8');
    expect(src).toMatch(new RegExp(`MODEL_SHA256 = '${PINNED}'`));
    expect(PINNED).toHaveLength(64);
    expect(src).not.toMatch(/size > 1e6/);
  });

  it('copies WASM when the destination hash differs from node_modules', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fbl-vision-'));
    try {
      fixture(dir);
      const destWasm = join(dir, 'public/vision/wasm');
      mkdirSync(destWasm, { recursive: true });
      writeFileSync(join(destWasm, 'vision_wasm_internal.js'), 'stale');
      writeFileSync(join(destWasm, 'vision_wasm_internal.wasm'), 'stale');
      const r = run(dir, ['--no-download']);
      expect(r.status).toBe(0);
      expect(readFileSync(join(destWasm, 'vision_wasm_internal.js'), 'utf8')).toBe('wasm-js');
      expect(readFileSync(join(destWasm, 'vision_wasm_internal.wasm'))).toEqual(Buffer.from('wasm-bin'));
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('rejects a corrupt model and does not keep it when download is skipped', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fbl-vision-'));
    try {
      fixture(dir);
      const model = join(dir, 'public/vision/hand_landmarker.task');
      mkdirSync(join(dir, 'public/vision'), { recursive: true });
      writeFileSync(model, Buffer.alloc(2_000_000)); // old script accepted anything > 1 MB
      const r = run(dir, ['--no-download'], { REQUIRE_VISION: '1' });
      expect(r.status).toBe(1);
      expect(r.stderr + r.stdout).toMatch(/integrity check|could not install the hand model/i);
      expect(existsSync(model)).toBe(false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('REQUIRE_VISION=1 fails when the model is missing and --no-download is set', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fbl-vision-'));
    try {
      fixture(dir);
      const r = run(dir, ['--offline'], { REQUIRE_VISION: '1' });
      expect(r.status).toBe(1);
      expect(r.stderr + r.stdout).toMatch(/skipped download|could not install/);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('without REQUIRE_VISION, a missing model only warns so the build can continue', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fbl-vision-'));
    try {
      fixture(dir);
      const r = run(dir, ['--no-download']);
      expect(r.status).toBe(0);
      expect(r.stderr + r.stdout).toMatch(/unavailable|skipped download/i);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('re-downloads a corrupt file when the fetched bytes match the pin', async () => {
    const payload = Buffer.from('hand-landmarker-fixture');
    const digest = sha256(payload);
    const server = await serve(payload);
    const dir = mkdtempSync(join(tmpdir(), 'fbl-vision-'));
    try {
      fixture(dir);
      const model = join(dir, 'public/vision/hand_landmarker.task');
      mkdirSync(join(dir, 'public/vision'), { recursive: true });
      writeFileSync(model, Buffer.from('corrupt-bytes'));
      const r = await runAsync(dir, [], {
        REQUIRE_VISION: '1',
        FRETBOARD_VISION_URL: server.url,
        FRETBOARD_VISION_SHA256: digest,
      });
      expect(r.status, r.stderr + r.stdout).toBe(0);
      expect(existsSync(model)).toBe(true);
      expect(sha256(readFileSync(model))).toBe(digest);
      expect(readFileSync(model)).toEqual(payload);
    } finally {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('does not install a download whose hash does not match the pin', async () => {
    const poison = Buffer.from('not-the-model');
    const server = await serve(poison);
    const dir = mkdtempSync(join(tmpdir(), 'fbl-vision-'));
    try {
      fixture(dir);
      const r = await runAsync(dir, [], {
        REQUIRE_VISION: '1',
        FRETBOARD_VISION_URL: server.url,
        FRETBOARD_VISION_SHA256: PINNED,
      });
      expect(r.status).toBe(1);
      expect(r.stderr + r.stdout).toMatch(/checksum mismatch/);
      expect(existsSync(join(dir, 'public/vision/hand_landmarker.task'))).toBe(false);
    } finally {
      await server.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
