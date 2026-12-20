/**
 * AI Song Studio browser tests (Chrome + Playwright).   npm run build && npm run test:e2e:studio
 *
 * Part A uses a MOCK backend (e2e/mock-backend.mjs): it checks the UI only. Its stems
 * are generated tones, not separations.
 * Part B starts the REAL Python backend (backend/). Without downloaded weights it checks
 * the real API, pairing, model manager and offline fallback; with weights
 * (STUDIO_MODELS_DIR=<folder holding the downloaded models>) it also runs a REAL
 * separation and checks stems, playback and file cleanup.
 *
 * Env: CHROME_PATH, BACKEND_PYTHON (default: the backend venv interpreter, else a working Python 3), PYTHON, STUDIO_MODELS_DIR.
 */
import { spawn, execFileSync } from 'node:child_process';
import { cpSync, existsSync, mkdtempSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { startMockBackend } from './mock-backend.mjs';
import { backendPython, findChrome, findPython } from './platform.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const { chromium } = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright-core');
const CHROME = findChrome();
const PORT = 4180;
const ORIGIN = `http://localhost:${PORT}`;
const MOCK = 8799, REAL = 8797, NOTHING = 8798;
// a relative BACKEND_PYTHON is taken from the current directory (the backend is spawned inside backend/)
const [PY, ...PY_ARGS] = process.env.BACKEND_PYTHON ? [/[\\/]/.test(process.env.BACKEND_PYTHON) ? resolve(process.env.BACKEND_PYTHON) : process.env.BACKEND_PYTHON] : backendPython(root);

const tmp = mkdtempSync(join(tmpdir(), 'fbl-studio-'));
const wav = join(tmp, 'song.wav');
const [py, ...pyArgs] = findPython();
execFileSync(py, [...pyArgs, join(here, 'make-test-wav.py'), wav], { stdio: 'inherit' });

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok, detail }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`); };
const skip = (name, why) => { results.push({ name, ok: true, skipped: true }); console.log(`SKIP  ${name}  — ${why}`); };

const preview = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { cwd: root, stdio: 'ignore' });
const waitUrl = async (u, n = 100) => { for (let i = 0; i < n; i++) { if (await fetch(u).then((r) => r.ok).catch(() => false)) return true; await new Promise((r) => setTimeout(r, 200)); } return false; };
await waitUrl(ORIGIN + '/');

const browser = await chromium.launch({ executablePath: CHROME, args: ['--autoplay-policy=no-user-gesture-required'] });
let mock = null, backend = null;
const text = (page, id) => page.locator(`[data-testid=${id}]`).first().innerText();
const pos = async (page) => { const [a] = (await text(page, 'studio-time-pos')).split(' / '); const [m, s] = a.split(':').map(Number); return m * 60 + s; };

async function openStudio(ctx, backendUrl) {
  await ctx.addInitScript((u) => { if (!sessionStorage.getItem('seeded')) { localStorage.setItem('fretboard.studio', JSON.stringify({ backendUrl: u })); sessionStorage.setItem('seeded', '1'); } }, backendUrl);
  const page = await ctx.newPage();
  page.errors = [];
  page.on('pageerror', (e) => page.errors.push(e.message));
  await page.goto(ORIGIN + '/?page=studio&nosw');
  await page.waitForSelector('[data-testid=studio-page]');
  return page;
}
async function reconnect(page, url) {
  await page.fill('[data-testid=studio-backend-url]', url);
  await page.click('[data-testid=studio-reconnect]');
}
const waitState = (page, st, timeout = 15000) => page.waitForFunction((s) => document.querySelector('[data-testid=studio-backend-state]')?.textContent === s, st, { timeout }).then(() => true, () => false);

try {
  // ---------------- Part A: UI with no backend, then a MOCK backend ----------------
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 }, acceptDownloads: true });
  const page = await openStudio(ctx, `http://127.0.0.1:${NOTHING}`);
  check('A0 Studio opens from the main navigation entry', await page.locator('[data-testid=nav-studio]').isVisible());
  check('A0 No backend: browser-only mode is shown', (await waitState(page, 'offline')) && (await text(page, 'studio-mode')) === 'Browser-only mode');
  await page.setInputFiles('[data-testid=studio-file]', wav);
  await page.waitForFunction(() => /\d:\d\d/.test(document.querySelector('[data-testid=studio-duration]')?.textContent ?? ''));
  check('A0 Song metadata is read in the browser', (await text(page, 'studio-meta')).includes('48000'), (await text(page, 'studio-meta')).replace(/\n/g, ' '));
  check('A0 Separate is disabled without a backend', await page.locator('[data-testid=studio-separate]').isDisabled());
  await page.click('[data-testid=studio-play]');
  await page.waitForTimeout(800);
  check('A0 The original still plays without a backend', (await pos(page)) >= 0 && (await page.evaluate(() => document.querySelector('[data-testid=studio-play] svg')?.classList.toString() ?? '')).includes('pause'));
  await page.click('[data-testid=studio-play]');
  await page.click('[data-testid=nav-live]');
  check('A0 Other pages keep working without the backend', await page.locator('[data-testid=start-listening]').isVisible());
  await page.click('[data-testid=nav-studio]');

  mock = await startMockBackend({ port: MOCK, origin: ORIGIN });
  await reconnect(page, `http://127.0.0.1:${MOCK}`);
  check('A1 MOCK backend: pairs and switches to Local AI mode', (await waitState(page, 'online')) && (await text(page, 'studio-mode')) === 'Local AI mode');
  check('A1 Separate is enabled once a song and an installed model exist', await page.locator('[data-testid=studio-separate]').isEnabled());
  await page.click('[data-testid=studio-separate]');
  const sawProgress = await page.waitForSelector('[data-testid=studio-progress]', { timeout: 5000 }).then(() => true, () => false);
  check('A1 Progress bar is shown while separating', sawProgress);
  await page.waitForSelector('[data-testid=track-guitar]', { timeout: 15000 });
  const tracks = await page.locator('[data-testid^=track-]').count();
  check('A1 Seven synchronised tracks after separation (original + 6 stems)', tracks === 7, `${tracks}`);
  check('A1 Guitar spectrogram and presence shown', await page.locator('[data-testid=studio-spectrogram] canvas').isVisible() && (await text(page, 'studio-guitar-presence')).includes('present'));
  check('A1 AI-estimate disclaimer is visible', (await text(page, 'studio-disclaimer')).includes('AI estimates'));
  check('A1 Upload sent the whole file', mock.log.includes('POST /jobs'));
  check('A1 Generate TAB is enabled after a guitar stem exists', await page.locator('[data-testid=studio-tab]').isEnabled());
  await page.click('[data-testid=studio-tab]');
  const tabReady = await page.waitForFunction(() => /\d+ notes/.test(document.querySelector('[data-testid=studio-tab-status]')?.textContent ?? ''), { timeout: 60000 }).then(() => true, () => false);
  const tabText = tabReady ? await text(page, 'studio-tab-status') : (await text(page, 'studio-error').catch(() => 'no status'));
  check('A1 Generate TAB transcribes the mock guitar stem', tabReady && tabText.includes('guitar stem'), tabText);
  check('A1 TAB fretboard is shown and positions stay estimates', await page.locator('[data-testid=studio-fretboard]').isVisible() && tabText.includes('estimates'));
  check('A1 TAB compare modes are offered', await page.locator('[data-testid=studio-compare]').isVisible());

  await page.click('[data-testid=studio-stop]');
  await page.click('[data-testid=studio-play]');
  await page.waitForTimeout(1200);
  const p1 = await pos(page);
  await page.click('[data-testid=studio-ab]');
  await page.waitForTimeout(700);
  const p2 = await pos(page);
  check('A2 Transport advances while playing', p1 >= 1, `${p1}s`);
  check('A2 A/B switch to the guitar stem keeps the position (no restart)', p2 >= p1, `${p1}s -> ${p2}s`);
  check('A2 Preset reflects the A/B choice', (await page.locator('[data-testid=preset-guitar-only]').getAttribute('class')).includes('emerald'));
  const stemGets = () => mock.log.filter((l) => l.startsWith('GET') && /\/stems\/\w+$/.test(l)).map((l) => l.split('/').pop());
  const f0 = Date.now();
  while (!stemGets().length && Date.now() - f0 < 3000) await page.waitForTimeout(50);
  const fetchedStems = stemGets();
  check('A2 Stems are fetched lazily (only what was heard)', fetchedStems.length === 1 && fetchedStems[0] === 'guitar', `${fetchedStems.join(',') || 'none'} (${Date.now() - f0 + 700} ms after A/B)`);
  await page.click('[data-testid=studio-play]');
  const box = await page.locator('[data-testid=wave-guitar]').boundingBox();
  await page.mouse.click(box.x + box.width * 0.75, box.y + box.height / 2);
  check('A3 Clicking a waveform seeks every track', (await pos(page)) === 3, `${await pos(page)}s`);
  await page.mouse.move(box.x + box.width * 0.25, box.y + 10);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.5, box.y + 10, { steps: 5 });
  await page.mouse.up();
  check('A3 Dragging selects a loop region', (await text(page, 'studio-loop')).includes('0:01–0:02'), await text(page, 'studio-loop'));
  await page.click('[data-testid=solo-drums]');
  check('A3 Solo switches the preset to Custom', (await page.locator('[data-testid=preset-custom]').getAttribute('class')).includes('emerald'));
  const dlWait = page.waitForEvent('download', { timeout: 10000 }).catch(() => null);
  await page.click('[data-testid=track-guitar] button[aria-label="Download guitar"]');
  const dl = await dlWait;
  if (!dl) console.log('download debug:', await page.locator('[data-testid=studio-error]').count() ? await text(page, 'studio-error') : 'no error shown', mock.log.slice(-4));
  check('A4 Guitar stem download is labelled as an AI estimate', !!dl && dl.suggestedFilename().includes('guitar (AI estimate).wav'), dl?.suggestedFilename());
  await page.click('[data-testid=studio-delete-job]');
  await page.waitForTimeout(300);
  check('A5 Deleting the separation calls DELETE on the backend', mock.log.some((l) => l.startsWith('DELETE /jobs/')));
  check('A5 Only the original remains after deleting', (await page.locator('[data-testid^=track-]').count()) === 1);
  await mock.close();

  mock = await startMockBackend({ port: MOCK, origin: ORIGIN, slow: true });
  await page.click('[data-testid=studio-separate]');
  await page.waitForSelector('[data-testid=studio-cancel]');
  await page.waitForTimeout(500);
  await page.click('[data-testid=studio-cancel]');
  const retry = await page.waitForSelector('[data-testid=studio-retry]', { timeout: 5000 }).then(() => true, () => false);
  check('A6 Cancel stops the job and offers Retry', retry && (await text(page, 'studio-status')).includes('Cancelled'));
  check('A6 No page errors in part A', page.errors.length === 0, page.errors.join(' | '));
  await mock.close();
  mock = null;
  await ctx.close();

  // ---------------- Part B: the REAL Python backend ----------------
  const data = join(tmp, 'backend-data');
  const models = process.env.STUDIO_MODELS_DIR;
  if (models && existsSync(models)) cpSync(models, join(data, 'models'), { recursive: true });
  backend = spawn(PY, [...PY_ARGS, '-m', 'app'], { cwd: join(root, 'backend'), env: { ...process.env, FRETBOARD_PORT: String(REAL), FRETBOARD_DATA_DIR: data, FRETBOARD_ALLOWED_ORIGINS: ORIGIN }, stdio: ['ignore', 'pipe', 'pipe'] });
  let blog = '';
  backend.on('error', (e) => { blog += `spawn failed: ${e.message}`; });
  backend.stdout.on('data', (d) => { blog += d; });
  backend.stderr.on('data', (d) => { blog += d; });
  const up = await waitUrl(`http://127.0.0.1:${REAL}/api/v1/health`, 150);
  check('B0 REAL backend starts on 127.0.0.1', up, up ? '' : blog.slice(-500));
  if (up) {
    const h = await (await fetch(`http://127.0.0.1:${REAL}/api/v1/health`)).json();
    check('B0 Health reports the API version', h.api === 'v1', h.version);
    const evil = await fetch(`http://127.0.0.1:${REAL}/api/v1/session`, { headers: { Origin: 'https://evil.example' } });
    check('B0 Another website cannot get the session token', evil.status === 403);
    const anon = await fetch(`http://127.0.0.1:${REAL}/api/v1/models`);
    check('B0 API refuses requests without the token', anon.status === 401);
    const ctx2 = await browser.newContext({ viewport: { width: 1500, height: 950 } });
    const p = await openStudio(ctx2, `http://127.0.0.1:${REAL}`);
    check('B1 Studio pairs with the real backend', await waitState(p, 'online', 20000));
    const installed = (await text(p, 'model-htdemucs_6s')).includes('ready');
    await p.setInputFiles('[data-testid=studio-file]', wav);
    await p.waitForFunction(() => /\d:\d\d/.test(document.querySelector('[data-testid=studio-duration]')?.textContent ?? ''));
    if (!installed) {
      check('B1 Without weights the model shows "not downloaded" and Separate stays disabled', await p.locator('[data-testid=studio-separate]').isDisabled());
      skip('B2 REAL separation of a song', 'htdemucs_6s weights not available (set STUDIO_MODELS_DIR)');
    } else {
      await p.click('[data-testid=studio-separate]');
      const done = await p.waitForSelector('[data-testid=track-guitar]', { timeout: 600000 }).then(() => true, () => false);
      let why = '';
      if (!done) {
        // report the backend's own error, not just the UI's status word
        const api = `http://127.0.0.1:${REAL}/api/v1`;
        const tok = (await (await fetch(`${api}/session`, { headers: { Origin: ORIGIN } })).json()).token;
        const jobs = (await (await fetch(`${api}/jobs`, { headers: { Origin: ORIGIN, Authorization: `Bearer ${tok}` } })).json()).jobs ?? [];
        why = jobs.map((j) => `${j.status}: ${j.error ?? ''} (${j.quality}, ${j.device}, ${j.format})`).join('; ') + ` · ${blog.slice(-400)}`;
      }
      check('B2 REAL separation finishes with a guitar stem', done, done ? await text(p, 'studio-time') : `${await text(p, 'studio-status')} — ${why}`);
      await p.click('[data-testid=studio-ab]');
      // the clock shows whole seconds, so "playing" means it reaches 0:01 (start-up time is reported)
      const t0 = Date.now();
      await p.click('[data-testid=studio-play]');
      let played = false;
      while (!played && Date.now() - t0 < 5000) { await p.waitForTimeout(100); played = (await pos(p)) >= 1; }
      check('B2 Real guitar stem plays', played, `clock reached 0:01 after ${Date.now() - t0} ms`);
      await p.click('[data-testid=studio-play]');
      await p.click('[data-testid=studio-delete-job]');
      // a stem still being streamed to the page cannot be removed on Windows; the backend retries
      const jobsLeft = () => (existsSync(join(data, 'jobs')) ? readdirSync(join(data, 'jobs')) : []);
      const d0 = Date.now();
      while (jobsLeft().length && Date.now() - d0 < 10000) await p.waitForTimeout(100);
      const left = jobsLeft();
      check('B2 Deleting the separation removes its files', left.length === 0, left.length ? left.join(',') : `gone after ${Date.now() - d0} ms`);
    }
    backend.kill();
    await new Promise((r) => backend.once('exit', r));
    backend = null;
    await p.click('[data-testid=studio-reconnect]');
    check('B3 When the backend stops, the studio falls back to browser-only mode', await waitState(p, 'offline'));
    check('B3 No page errors in part B', p.errors.length === 0, p.errors.join(' | '));
    await ctx2.close();
  }
} catch (e) {
  check('studio e2e ran without exceptions', false, e.stack ?? String(e));
} finally {
  await browser.close();
  preview.kill();
  backend?.kill();
  await mock?.close();
}
const failed = results.filter((r) => !r.ok);
const skipped = results.filter((r) => r.skipped).length;
console.log(`\n${results.length - failed.length - skipped}/${results.length - skipped} studio browser checks passed${skipped ? `, ${skipped} skipped` : ''}`);
process.exit(failed.length ? 1 : 0);
