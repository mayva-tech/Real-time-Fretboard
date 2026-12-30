/**
 * Real-browser acceptance tests (Chrome + Playwright).
 * A generated guitar recording is fed in as Chrome's *fake microphone*, so the real
 * getUserMedia → AudioWorklet → Worker → UI path is exercised — no simulation.
 *
 *   npm run build && npm run test:e2e
 *
 * Env: CHROME_PATH (default /usr/bin/google-chrome), PLAYWRIGHT_MODULE (path to playwright).
 */
import { spawn, execFileSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, '..');
const pw = await import(process.env.PLAYWRIGHT_MODULE ?? 'playwright-core');
const { chromium } = pw;
const CHROME = process.env.CHROME_PATH ?? '/usr/bin/google-chrome';
const PORT = 4179;
const URL = `http://localhost:${PORT}/`;

const tmp = mkdtempSync(join(tmpdir(), 'fbl-'));
const wav = join(tmp, 'guitar.wav');
execFileSync('python3', [join(here, 'make-test-wav.py'), wav], { stdio: 'inherit' });

const server = spawn(process.execPath, [join(root, 'node_modules/vite/bin/vite.js'), 'preview', '--port', String(PORT), '--strictPort', '--bypass-lock'], { cwd: root, stdio: 'ignore' });
for (let i = 0; i < 50; i++) {
  if (await fetch(URL).then((r) => r.ok).catch(() => false)) break;
  await new Promise((r) => setTimeout(r, 200));
}

const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  — ' + detail : ''}`);
};

const browser = await chromium.launch({
  executablePath: CHROME,
  args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'],
});

try {
  const ctx = await browser.newContext({ viewport: { width: 1500, height: 950 } });
  // Count microphone requests in every page of this context.
  await ctx.addInitScript(() => {
    window.__gumCalls = 0;
    const orig = navigator.mediaDevices?.getUserMedia?.bind(navigator.mediaDevices);
    if (orig) navigator.mediaDevices.getUserMedia = (c) => { window.__gumCalls++; return orig(c); };
  });
  const page = await ctx.newPage();
  const errors = [];
  page.on('pageerror', (e) => errors.push(e.message));
  await page.goto(URL + '?debug');
  await page.waitForFunction(() => window.fretboardLive);

  // Overlay window opened before listening starts
  const overlay = await ctx.newPage();
  await overlay.goto(URL + '?overlay=1&bg=dark');
  await page.bringToFront();

  // Record every note-on the app produces
  await page.evaluate(() => {
    window.__notes = [];
    window.fretboardLive.controller.subscribe((e) => { if (e.type === 'on') window.__notes.push({ midi: e.midi, source: e.source, t: performance.now() }); });
    window.__freqs = {};
    window.fretboardLive.controller.subscribePitch((t, f, c, m) => { (window.__freqs[m] ??= []).push(f); });
  });
  await page.click('[data-testid=start-listening]');
  await page.waitForFunction(() => window.fretboardLive.liveStore.get().listening, null, { timeout: 5000 });
  check('Start Listening opens the (fake) microphone', await page.evaluate(() => window.fretboardLive.controller.micActive));

  // Overlay must mirror live notes without its own microphone
  let overlaySaw = false;
  for (let i = 0; i < 60 && !overlaySaw; i++) {
    await overlay.waitForTimeout(100);
    overlaySaw = (await overlay.locator('[data-testid=live-marker]').count()) > 0;
  }
  const overlayGum = await overlay.evaluate(() => window.__gumCalls);
  check('Overlay receives live note events (acceptance 12)', overlaySaw);
  check('Overlay never requested the microphone (acceptance 12)', overlayGum === 0, `getUserMedia calls in overlay: ${overlayGum}`);
  await page.bringToFront();

  // Let the whole recording (≈ 11.6 s) play once more from wherever it is
  await page.waitForTimeout(12500);
  const notes = await page.evaluate(() => window.__notes);
  const freqs = await page.evaluate(() => window.__freqs);
  const seen = new Set(notes.map((n) => n.midi));
  const median = (a) => (a?.length ? [...a].sort((x, y) => x - y)[a.length >> 1] : 0);
  const cents = (f, ref) => 1200 * Math.log2(f / ref);
  for (const [label, m, hz] of [['1: open low E → E2 ≈ 82.41 Hz', 40, 82.41], ['2: open A → A2 ≈ 110 Hz', 45, 110], ['3: open high E → E4 ≈ 329.63 Hz', 64, 329.63], ['4: high E fret 12 → E5 ≈ 659.26 Hz', 76, 659.26]]) {
    const f = median(freqs[m]);
    check(`Acceptance ${label}`, seen.has(m) && Math.abs(cents(f, hz)) < 15, f ? `median ${f.toFixed(2)} Hz (${cents(f, hz).toFixed(1)} ¢)` : 'not detected');
  }
  const unexpected = notes.filter((n) => ![40, 45, 64, 76, 57].includes(n.midi));
  check('No spurious notes in live mode', unexpected.length <= 1, `${notes.length} note-ons, unexpected: ${unexpected.map((n) => n.midi).join(',') || 'none'}`);
  check('All live notes are tagged as live audio (acceptance 13)', notes.every((n) => n.source === 'live'));

  // Phase 3: smart mode shows an estimated playing region that can be locked
  const regionText = await page.textContent('[data-testid=playing-region]').catch(() => null);
  await page.click('[data-testid=region-lock]').catch(() => {});
  const locked = await page.evaluate(() => window.fretboardLive.settingsStore?.get().regionLock ?? null);
  await page.waitForTimeout(150);
  const unlockErr = await page.click('[data-testid=region-lock]').then(() => '', (e) => String(e).slice(0, 80));
  await page.waitForTimeout(150);
  const unlocked = await page.evaluate(() => window.fretboardLive.settingsStore.get().regionLock);
  check('Playing region is estimated in smart mode and can be locked / unlocked', !!regionText && /Frets|Open/.test(regionText) && Array.isArray(locked) && unlocked === null, `${(regionText ?? '').replace(/\s+/g, ' ')} · lock ${JSON.stringify(locked)} → ${JSON.stringify(unlocked)} ${unlockErr}`);

  // A3 in exact mode lights all four A3 positions
  await page.selectOption('[data-testid=position-mode]', 'exact');
  let a3cells = [];
  for (let i = 0; i < 140; i++) {
    a3cells = await page.$$eval('[data-testid=fretboard] [data-testid=live-marker][data-midi="57"]', (els) => els.map((e) => `${e.dataset.string}:${e.dataset.fret}`));
    if (a3cells.length) break;
    await page.waitForTimeout(100);
  }
  check('Acceptance 5: A3 lights every A3 position (exact mode)', ['0:17', '1:12', '2:7', '3:2'].every((c) => a3cells.includes(c)), a3cells.join(' '));
  await page.screenshot({ path: join(tmp, 'live-a3.png') });

  // Silence between notes clears the markers (muting)
  let cleared = false;
  for (let i = 0; i < 40 && !cleared; i++) {
    await page.waitForTimeout(100);
    cleared = (await page.locator('[data-testid=fretboard] [data-testid=live-marker]').count()) === 0;
  }
  check('Acceptance 8: silence removes the live indicators', cleared);

  // Live mode refuses simulated input
  await page.click('[data-testid="cell-1-3"]').catch(() => {});
  await page.waitForTimeout(300);
  check('Acceptance 13: clicking the neck in live mode injects nothing', (await page.evaluate(() => window.__notes.filter((n) => n.source !== 'live').length)) === 0);

  // Stop releases the microphone
  await page.click('[data-testid=stop-listening]');
  await page.waitForTimeout(400);
  const after = await page.evaluate(() => ({ mic: window.fretboardLive.controller.micActive, listening: window.fretboardLive.liveStore.get().listening }));
  check('Acceptance 11: Stop Listening releases the microphone', !after.mic && !after.listening);

  // Simulation mode: clearly labelled, separate source
  await page.click('[data-testid=start-sim]');
  await page.waitForSelector('[data-testid=sim-banner]');
  await page.click('[data-testid="sim-A2"]');
  await page.waitForTimeout(500);
  const simNote = await page.evaluate(() => window.__notes.filter((n) => n.source === 'simulation').map((n) => n.midi));
  check('Simulation mode is labelled and its notes are tagged as simulation', simNote.includes(45), `sim notes: ${simNote.join(',')}`);
  check('Simulation never opens the microphone', !(await page.evaluate(() => window.fretboardLive.controller.micActive)));
  await page.click('[data-testid=stop-sim]');

  // Vertical == horizontal information
  await page.evaluate(() => window.fretboardLive.settingsStore.set({ positionMode: 'exact' }));
  await page.click('[data-testid=start-sim]');
  await page.waitForTimeout(400);
  await page.click('[data-testid="sim-G3"]');
  await page.waitForTimeout(250);
  const grab = () => page.$$eval('[data-testid=fretboard] [data-testid=live-marker]', (els) => els.map((e) => `${e.dataset.string}:${e.dataset.fret}:${e.dataset.midi}`).sort().join(' '));
  const h = await grab();
  await page.click('[data-testid=orientation] [data-value=vertical]');
  await page.waitForTimeout(100);
  const v = await grab();
  check('Acceptance 10: horizontal and vertical show identical notes', h.length > 0 && h === v, `H[${h}] V[${v}]`);
  await page.click('[data-testid=orientation] [data-value=horizontal]');
  await page.click('[data-testid=stop-sim]');

  // Measured latency with the built-in test tone
  await page.click('[data-testid=start-sim]');
  await page.waitForTimeout(500);
  // first note after start-up includes worker/JIT warm-up — report it, but measure steady state
  await page.click('[data-testid="sim-B3"]');
  await page.waitForTimeout(900);
  const warm = await page.evaluate(() => window.fretboardLive.liveStore.get().diag.measuredDetectMs);
  console.log(`      (first note after engine start: ${warm?.toFixed(0)} ms — includes worker warm-up)`);
  const lat = [];
  for (const n of ['A2', 'E4', 'D3', 'G3', 'E2']) {
    await page.click(`[data-testid="sim-${n}"]`);
    await page.waitForTimeout(900);
    lat.push(await page.evaluate(() => window.fretboardLive.liveStore.get().diag.measuredDetectMs));
  }
  check('Measured detection latency (test tone → UI) below 100 ms', lat.every((x) => x !== null && x < 100), lat.map((x) => `${x?.toFixed(0)} ms`).join(', '));
  await page.click('[data-testid=stop-sim]');

  // watch every frame: the neck directly under a tab shows the same frets as the glowing numbers, clearly visible
  const neckFollowsTab = (tab, neck, ms) => page.evaluate(([tab, neck, ms]) => new Promise((done) => {
    const T = document.querySelector(`[data-testid=${tab}]`), N = document.querySelector(`[data-testid=${neck}]`);
    const under = T.getBoundingClientRect().bottom <= N.getBoundingClientRect().top && N.getBoundingClientRect().top - T.getBoundingClientRect().bottom < 40;
    const seen = new Set(), t0 = performance.now();
    let frames = 0, differ = 0, faintest = 1;
    const look = () => {
      const glow = [...T.querySelectorAll('[data-playing]')].map((e) => { seen.add(e.dataset.tabNote); return parseInt(e.textContent, 10); }).sort().join();
      const lit = [...N.querySelectorAll('[data-testid=live-marker]')];
      if (glow !== lit.map((e) => +e.dataset.fret).sort().join()) differ++;
      for (const e of lit) faintest = Math.min(faintest, +getComputedStyle(e).opacity);
      frames++;
      if (performance.now() - t0 < ms) requestAnimationFrame(look); else done({ under, frames, differ, notes: seen.size, faintest: +faintest.toFixed(2) });
    };
    requestAnimationFrame(look);
  }), [tab, neck, ms]);
  const followed = (r) => r.under && r.frames > 3 && r.differ === 0 && r.notes >= 1 && r.faintest >= 0.5;

  // Live tab playback: the number being played glows (2026-12-17)
  const savedTab = await page.evaluate(() => { const l = window.fretboardLive.liveStore.get(); const t = l.tab; window.fretboardLive.liveStore.set({ tab: [
    { id: 9001, midi: 45, string: 0, fret: 5, start: 0, duration: 0.4, confirmed: false },
    { id: 9002, midi: 52, string: 1, fret: 7, start: 0.6, duration: 0.4, confirmed: false },
    { id: 9003, midi: 57, string: 2, fret: 7, start: 1.2, duration: 0.4, confirmed: false }] }); return t; });
  await page.click('[data-testid=tab-playback]');
  const liveSync = await neckFollowsTab('tab-ascii', 'tab-fretboard', 750);
  check('Live tab: the neck under the tab lights the note that glows, without blinking', followed(liveSync), JSON.stringify(liveSync));
  // the second note, whenever this machine gets to it (there is a silent gap before it)
  const liveGlow = await (await page.waitForFunction(() => {
    const g = [...document.querySelectorAll('[data-testid=tab-ascii] [data-playing]')].map((e) => `${e.dataset.tabNote}:${e.textContent}`);
    return g.some((x) => x.startsWith('9002')) ? g : null;
  }, null, { timeout: 5000 }).catch(() => null))?.jsonValue() ?? [];
  await page.waitForTimeout(1500);
  const liveGlowAfter = await page.$$eval('[data-testid=tab-ascii] [data-playing]', (els) => els.filter((e) => e.dataset.tabNote.startsWith('900')).length); // detected notes (live) may glow
  check('Live tab: the number being played back glows, then stops', liveGlow.join() === '9002:7' && liveGlowAfter === 0, `during: ${liveGlow.join(' ')} · after: ${liveGlowAfter}`);
  await page.click('[data-testid=stop-sim]').catch(() => undefined);
  await page.evaluate((t) => window.fretboardLive.liveStore.set({ tab: t }), savedTab);

  // Rendering performance (Phase 5): a fast run of 48 notes in simulation; fretboard render+commit time and frame pacing
  await page.click('[data-testid=start-sim]');
  await page.waitForTimeout(400);
  const perf = await page.evaluate(async () => {
    window.__renderTimes = {};
    const frames = [];
    let last = performance.now(), run = true;
    const tick = (t) => { frames.push(t - last); last = t; if (run) requestAnimationFrame(tick); };
    requestAnimationFrame(tick);
    const seq = [];
    for (let i = 0; i < 48; i++) seq.push([45, 48, 50, 52, 55, 57, 60, 62, 64, 67, 69, 72][i % 12]);
    window.fretboardLive.controller.tone?.sequence(seq, 600); // 100 ms per note
    await new Promise((r) => setTimeout(r, 48 * 100 + 800));
    run = false;
    const q = (xs, p) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.min(s.length - 1, Math.floor(p * s.length))] : NaN; };
    const rt = window.__renderTimes.fretboard ?? [];
    return { renders: rt.length, med: q(rt, 0.5), p95: q(rt, 0.95), max: Math.max(...rt), frames: frames.length, fps: (frames.length * 1000) / frames.reduce((a, b) => a + b, 0), long: frames.filter((f) => f > 33).length };
  });
  await page.click('[data-testid=stop-sim]');
  check('Fretboard rendering measured during a fast 48-note run', perf.renders > 0 && perf.fps > 30,
    `${perf.renders} renders, render+commit median ${perf.med?.toFixed(2)} / p95 ${perf.p95?.toFixed(2)} / max ${perf.max?.toFixed(1)} ms; ${perf.fps.toFixed(0)} fps, ${perf.long} frames > 33 ms`);

  // Practice session is analysed and stored locally (IndexedDB)
  await page.click('[data-testid=nav-practice]');
  await page.click('[data-testid=start-sim]');
  await page.waitForTimeout(400);
  await page.click('[data-testid=practice-start]');
  await page.evaluate(() => window.fretboardLive.controller.tone?.sequence([57, 60, 62, 64, 67], 160));
  await page.waitForTimeout(2600);
  await page.click('[data-testid=practice-stop]');
  await page.waitForTimeout(400);
  const statsText = await page.textContent('[data-testid=practice-stats]');
  await page.click('[data-testid=nav-history]');
  await page.waitForTimeout(600);
  const histText = await page.textContent('[data-testid=history]');
  check('Practice statistics recorded and saved to IndexedDB history', /Notes detected\s*5/i.test(statsText ?? '') && /Sessions\s*1/.test(histText ?? ''), (statsText ?? '').replace(/\s+/g, ' ').slice(0, 120));
  // Analytics dashboard (Phase 10): trends, records, usage, heatmap, exports and re-import
  const ana = await page.evaluate(() => ({
    weekly: !!document.querySelector('[data-testid=weekly-chart] rect'),
    records: document.querySelectorAll('[data-testid=analytics-records] li').length,
    strings: document.querySelector('[data-testid=analytics-strings]')?.textContent ?? '',
    heatCells: [...document.querySelectorAll('[data-testid=analytics-heat] rect')].filter((r) => !r.getAttribute('fill')?.includes('0.04')).length,
  }));
  const csvDl = page.waitForEvent('download');
  await page.click('[data-testid=export-csv]');
  const csvPath = await (await csvDl).path();
  const csv = (await import('node:fs')).readFileSync(csvPath, 'utf8').trim().split('\n');
  const jsonDl = page.waitForEvent('download');
  await page.click('[data-testid=export-json]');
  const jsonPath = await (await jsonDl).path();
  await page.setInputFiles('[data-testid=import-json]', { name: 'backup.json', mimeType: 'application/json', buffer: (await import('node:fs')).readFileSync(jsonPath) });
  await page.waitForSelector('[data-testid=analytics-msg]', { timeout: 3000 }).catch(() => undefined);
  const imp = await page.textContent('[data-testid=analytics-msg]').catch(() => '');
  check('Analytics dashboard: weekly trend, records, estimated usage, heatmap; CSV/JSON export and re-import', ana.weekly && ana.records >= 3 && /est\./.test(ana.strings) && ana.heatCells >= 1 && csv.length === 2 && csv[0].startsWith('started,') && /Imported 0 sessions \(1 already here\)/.test(imp ?? ''),
    `${ana.records} records, ${ana.heatCells} heat cells, CSV ${csv.length - 1} row(s) × ${csv[0].split(',').length} columns; import: ${imp}`);
  await page.click('[data-testid=nav-live]');
  await page.click('[data-testid=stop-sim]');

  // Performance Mode (Phase 5): big note, drawer, automatic focus that follows the playing region
  await page.evaluate(() => window.fretboardLive.settingsStore.set({ positionMode: 'smart', regionLock: null, autoFocus: false, viewMode: 'full' }));
  await page.click('[data-testid=nav-perform]');
  await page.waitForSelector('[data-testid=performance-page]');
  await page.click('[data-testid=perform-sim]');
  await page.waitForTimeout(400);
  await page.click('[data-testid=perform-settings]');
  await page.selectOption('[data-testid=perform-view-mode]', 'auto-focus');
  const pfocus = await page.evaluate(async () => {
    const stack = () => document.querySelector('[data-testid=perform-fretboard] .fb-stack');
    const before = stack()?.getAttribute('data-focus') ?? null;
    // a phrase around the 5th–8th fret (A minor pentatonic box 1, upper strings)
    window.fretboardLive.controller.tone?.sequence([69, 72, 74, 76, 74, 72, 69, 67, 69, 72], 300);
    let note = '';
    const t0 = performance.now();
    while (performance.now() - t0 < 2600) {
      await new Promise((r) => setTimeout(r, 50));
      note ||= document.querySelector('[data-testid=perform-note]')?.textContent?.trim().replace('—', '') ?? '';
      window.__insight ||= document.querySelector('[data-testid=insight-role]')?.textContent ?? '';
    }
    const vb = document.querySelector('[data-testid=perform-fretboard] .fb-stack svg')?.getAttribute('viewBox');
    return { before, after: stack()?.getAttribute('data-focus') ?? null, note, vb, settings: window.fretboardLive.settingsStore.get().autoFocus };
  });
  check('Performance Mode shows the current note and auto focus zooms to the playing region', !!pfocus.note && pfocus.settings && pfocus.before === null && !!pfocus.after && !pfocus.after.startsWith('0-'),
    `note ${pfocus.note}, focus ${pfocus.before} → ${pfocus.after}, viewBox ${pfocus.vb}`);
  await page.screenshot({ path: join(tmp, 'perform.png'), fullPage: false });
  await page.selectOption('[data-testid=perform-view-mode]', 'full');
  await page.waitForTimeout(100);
  const pfull = await page.$eval('[data-testid=perform-fretboard] .fb-stack', (e) => e.getAttribute('data-focus'));
  check('Performance Mode view presets switch back to the full neck', pfull === null, `focus ${pfull}`);
  const insight = await page.evaluate(() => window.__insight);
  check('Performance Mode explains the note over the current chord', /chord tone|tension|passing|resolve/.test(insight), insight);
  await page.click('[data-testid=perform-stop]');
  await page.click('[data-testid=nav-live]');

  // Backing track (Phase 6): local file, chord timeline from the progression, synced to the assistant
  await page.setInputFiles('[data-testid=backing-file]', wav);
  await page.waitForFunction(() => document.querySelector('[data-testid=backing-time]')?.textContent?.includes('/ 0:11'), null, { timeout: 5000 });
  await page.fill('[aria-label="Tempo (BPM)"]', '120'); // 2 s per chord at 4 beats
  await page.click('[data-testid=backing-from-progression]');
  await page.click('[data-testid=backing-play]');
  await page.waitForTimeout(600);
  const c1 = await page.textContent('[data-testid=backing-chord]');
  const a1 = await page.textContent('[data-testid=improv-chord]');
  await page.waitForTimeout(2000);
  const c2 = await page.textContent('[data-testid=backing-chord]');
  const a2 = await page.textContent('[data-testid=improv-chord]');
  const btime = await page.textContent('[data-testid=backing-time]');
  await page.click('[data-testid=backing-play]');
  check('Backing track plays and its chord timeline drives the assistant', c1 !== '—' && c1 !== c2 && a1 === c1 && a2 === c2 && !btime.startsWith('0:00'),
    `${c1} → ${c2} (assistant ${a1} → ${a2}), at ${btime}`);
  await page.click('[data-testid=backing-estimate]');
  await page.waitForFunction(() => !document.querySelector('[data-testid=backing-estimate]')?.hasAttribute('disabled'), null, { timeout: 15000 });
  const est = await page.evaluate(() => [...document.querySelectorAll('[data-testid=backing-timeline] button')].map((b) => b.textContent).join(' '));
  const estErr = await page.$eval('[data-testid=backing-panel]', (e) => /failed|cannot/.test(e.textContent ?? ''));
  check('Experimental chord estimation runs on a decoded file', !estErr, `labels: ${est.slice(0, 80) || '(none: single-note test file)'}`);

  // Recording analysis (Phase 7): decode a file, analyse offline, synced fretboard, tab editing and export
  await page.click('[data-testid=nav-analyze]');
  await page.setInputFiles('[data-testid=analysis-file]', wav);
  await page.waitForSelector('[data-testid=analysis-run]', { timeout: 8000 });
  await page.click('[data-testid=analysis-run]');
  await page.waitForSelector('[data-testid=tab-table] tbody tr', { timeout: 20000 });
  const anotes = await page.$$eval('[data-testid=tab-table] tbody tr', (rows) => rows.map((r) => r.children[1].textContent));
  const focusMsg = await page.textContent('[data-testid=focus-info]').catch(() => '');
  check('Analysis: guitar focus reports a mono file honestly (focus needs stereo)', /mono recording/.test(focusMsg), focusMsg.slice(0, 100));

  check('Recording analysis transcribes the test file (E2 A2 E4 E5 A3)', ['E2', 'A2', 'E4', 'E5', 'A3'].every((n) => anotes.includes(n)) && anotes.length <= 7, anotes.join(' '));
  await page.click('[data-testid=tab-table] tbody tr:nth-child(3)'); // E4: jump there and select it
  await page.waitForTimeout(150);
  const synced = await page.$$eval('[data-testid=analysis-fretboard] [data-testid=live-marker]', (els) => els.map((e) => e.dataset.midi));
  const before = await page.$eval('[data-testid=tab-table] tbody tr:nth-child(3)', (r) => r.children[2].textContent);
  await page.click('[data-testid=tab-correct] button:not(.bg-emerald-500\\/20)');
  const edited = await page.$eval('[data-testid=tab-table] tbody tr:nth-child(3)', (r) => `${r.children[2].textContent} ${r.children[3].textContent}`);
  await page.click('[data-testid=tab-undo]');
  const undone = await page.$eval('[data-testid=tab-table] tbody tr:nth-child(3)', (r) => r.children[2].textContent);
  check('Analysis: fretboard follows the playback position; corrections can be undone', synced.includes('64') && edited.includes('edited') && undone === before,
    `markers at E4: ${synced.join(',')} · ${before} → ${edited} → undo ${undone}`);
  const playText = await page.textContent('[data-testid=tab-playability]');
  const flaggedRows = await page.$$eval('[data-testid=tab-table] tbody tr[data-reach=out]', (r) => r.length);
  const reported = /^(\d+) note/.exec((await page.$eval('[data-testid=tab-playability]', (e) => e.querySelector('[data-testid=tab-out-of-reach]')?.textContent ?? '')) || '')?.[1];
  check('Analysis: tab playability (hand span) is reported and matches the flagged rows', playText.includes('Playable') ? flaggedRows === 0 : Number(reported) === flaggedRows, `${playText.slice(0, 90)} · flagged rows ${flaggedRows}`);
  const [dl] = await Promise.all([page.waitForEvent('download', { timeout: 5000 }), page.click('[data-testid=export-musicxml]')]);
  const xmlPath = join(tmp, 'out.musicxml');
  await dl.saveAs(xmlPath);
  const { readFileSync } = await import('node:fs');
  const xml = readFileSync(xmlPath, 'utf8');
  check('MusicXML export downloads a TAB score', xml.includes('<score-partwise') && xml.includes('<sign>TAB</sign>') && (xml.match(/<fret>/g) ?? []).length >= 5, `${dl.suggestedFilename()} · ${xml.length} bytes`);
  await page.click('[data-testid=analysis-play]');
  await page.waitForTimeout(1200);
  const atime = await page.textContent('[data-testid=analysis-time]');
  await page.click('[data-testid=analysis-play]');
  check('Analysis playback runs', !atime.startsWith('0:00.0'), atime);
  // Tab playback and review (2026-12-17): hear the generated tab alone or with the recording, then review it
  await page.click('[data-testid=analysis-listen] button:has-text("Tab")');
  await page.waitForSelector('[data-testid=tab-audio]', { state: 'attached', timeout: 5000 });
  await page.waitForFunction(() => document.querySelector('[data-testid=tab-audio]')?.readyState >= 1, null, { timeout: 5000 });
  await page.click('[data-testid=analysis-play]');
  await page.waitForTimeout(900);
  const tabT = await page.$eval('[data-testid=tab-audio]', (e) => e.currentTime);
  await page.click('[data-testid=analysis-play]');
  await page.click('[data-testid=analysis-listen] button:has-text("Both")');
  await page.click('[data-testid=analysis-play]');
  await page.waitForTimeout(900);
  const both = await page.$$eval('audio:not([data-testid=arpeggio-audio])', (els) => els.map((e) => ({ t: e.currentTime, paused: e.paused })));
  await page.click('[data-testid=analysis-play]');
  check('Analysis: the generated tab plays alone and together with the recording', tabT > 0.3 && both.length === 2 && both.every((x) => x.t > 0.3) && Math.abs(both[0].t - both[1].t) < 0.25,
    `tab alone ${tabT.toFixed(2)} s · both ${both.map((x) => x.t.toFixed(2)).join(' / ')} s`);
  await page.click('[data-testid=tab-table] tbody tr:nth-child(2)'); // A2: jump there
  await page.click('[data-testid=tab-play]');
  const tabSync = await neckFollowsTab('analysis-tab', 'analysis-fretboard', 400);
  check('Analysis: the neck under the tab lights the note that glows, without blinking', followed(tabSync), JSON.stringify(tabSync));
  const glow = await page.$$eval('[data-testid=analysis-tab] [data-playing]', (els) => els.map((e) => e.textContent));
  const tabBtn = await page.textContent('[data-testid=tab-play]');
  await page.click('[data-testid=tab-play]');
  check('Analysis: Play tab plays the generated tab and the number being played glows', glow.length === 1 && /^\d+/.test(glow[0]) && /Pause/.test(tabBtn), `glowing: ${glow.join(' ')} · button: ${tabBtn}`);
  // distortion toggle: the tab is re-rendered through the amp, Blues/Metal offered, choice remembered
  const srcClean = await page.$eval('[data-testid=tab-audio]', (e) => e.src);
  await page.click('[data-testid=tab-distortion]');
  await page.waitForFunction((s0) => document.querySelector('[data-testid=tab-audio]')?.src !== s0, srcClean, { timeout: 5000 }).catch(() => undefined);
  const srcDist = await page.$eval('[data-testid=tab-audio]', (e) => e.src);
  const styleShown = !!(await page.$('[data-testid=tab-distortion-style]'));
  const saved = await page.evaluate(() => new Promise((r) => setTimeout(() => r(Object.values(localStorage).some((v) => v.includes('"tabDistortion":true'))), 400)));
  await page.click('[data-testid=tab-distortion]');
  check('Analysis: Distortion toggle re-renders the tab through the amp (Blues / Metal) and is remembered', srcDist !== srcClean && styleShown && saved, `re-rendered ${srcDist !== srcClean} · style ${styleShown} · saved ${saved}`);
  await page.click('[data-testid=tab-review-run]');
  await page.waitForSelector('[data-testid=tab-review-result]', { timeout: 20000 });
  const rev = await page.textContent('[data-testid=tab-review-result]');
  const afterNotes = await page.$$eval('[data-testid=tab-table] tbody tr', (rows) => rows.map((r) => r.children[1].textContent));
  check('Analysis: tab review compares with the recording and keeps the correct notes', /pass/.test(rev) && ['E2', 'A2', 'E4', 'E5', 'A3'].every((n) => afterNotes.includes(n)), `${rev.slice(0, 140)} · ${afterNotes.join(' ')}`);
  // Practice arpeggios written from the tab: playable box, playback with glowing notes, variations
  const boxesOk = await page.$$eval('[data-testid=arpeggio-chords] [data-frets]', (els) => els.length > 0 && els.every((e) => { const [a, b] = e.dataset.frets.split('-').map(Number); return b - a <= 3; }));
  const arp1 = await page.textContent('[data-testid=arpeggio-tab]');
  await page.click('[data-testid=arpeggio-play]');
  await page.waitForFunction(() => document.querySelector('[data-testid=arpeggio-audio]')?.currentTime > 0.3, null, { timeout: 8000 });
  const arpSync = await neckFollowsTab('arpeggio-tab', 'arpeggio-fretboard', 1500);
  check('Practice arpeggios: the neck lights every note that glows, without blinking', followed(arpSync) && arpSync.notes >= 3, JSON.stringify(arpSync));
  const arpGlow = await page.$$eval('[data-testid=arpeggio-tab] [data-playing]', (els) => els.length);
  const arpNeck = await page.$$eval('[data-testid=arpeggio-fretboard] [data-testid=live-marker]', (els) => els.length);
  await page.click('[data-testid=arpeggio-play]');
  // tap a chord: its notes on the neck, its part shaded in the exercise and in the tab it came from; tap again to clear
  const chordView = () => page.evaluate(() => {
    const q = (sel) => [...document.querySelectorAll(sel)];
    return { pressed: q('[data-testid=arpeggio-chords] [aria-pressed=true]').length, notes: document.querySelector('[data-testid=arpeggio-chord-notes]').textContent,
      arp: q('[data-testid=arpeggio-tab] [data-marked]').length, src: q('[data-testid=analysis-tab] [data-marked]').length,
      arpNotes: q('[data-testid=arpeggio-tab] [data-marked] [data-tab-note]').length, srcNotes: q('[data-testid=analysis-tab] [data-marked] [data-tab-note]').length };
  });
  const lastChord = page.locator('[data-testid=arpeggio-chords] button').last();
  await page.waitForFunction(() => /Play/.test(document.querySelector('[data-testid=arpeggio-play]').textContent));
  const idle = await chordView();
  await lastChord.click();
  await page.waitForTimeout(150);
  const tapped = await chordView();
  const scaleText = await page.textContent('[data-testid=arpeggio-scale]');
  const [lo, hi] = (await lastChord.getAttribute('data-frets')).split('-').map(Number);
  const neckNotes = await page.$eval('[data-testid=arpeggio-fretboard]', (n) => ({ markers: n.querySelectorAll('.fb-marker, .fb-live').length }));
  check('Practice arpeggios: the active scale and chord are named and marked on the neck', /Scale: (.+ (major|minor) \(|not clear)/.test(scaleText) && neckNotes.markers >= 4 && neckNotes.markers <= 6 * (hi - lo + 3), `${scaleText} · ${neckNotes.markers} notes in frets ${lo}–${hi}`);
  await lastChord.click();
  await page.waitForTimeout(150);
  const untapped = await chordView();
  check('Practice arpeggios: tapping a chord shows its notes and shades its part of both tabs', idle.pressed === 0 && idle.arp === 0 && tapped.pressed === 1 && /Chord: .+\(.+ .+\)/.test(tapped.notes) && tapped.arp === 6 && tapped.src >= 6 && tapped.arpNotes === 5 && tapped.srcNotes >= 1 && untapped.arp === 0 && untapped.src === 0, JSON.stringify({ idle, tapped, untapped }));
  let arp2 = arp1;
  for (let i = 0; i < 4 && arp2 === arp1; i++) { await page.click('[data-testid=arpeggio-new]'); arp2 = await page.textContent('[data-testid=arpeggio-tab]'); }
  check('Practice arpeggios: 4-fret boxes, playback lights tab and neck, new variation changes the line', boxesOk && arpGlow === 1 && arpNeck >= 1 && arp2 !== arp1, `boxes ok ${boxesOk}, glowing ${arpGlow}, neck ${arpNeck}, changed ${arp2 !== arp1}`);
  await page.screenshot({ path: join(tmp, 'analysis.png'), fullPage: true });

  // Hexatonic page: six-note scale in a five-fret position, tab and neck in step
  await page.click('[data-testid=nav-hexatonic]');
  await page.selectOption('[data-testid=hex-key]', { label: 'A' });
  await page.selectOption('[data-testid=hex-scale-select]', { label: 'Minor hexatonic' });
  const hexView = () => page.evaluate(() => ({
    scale: document.querySelector('[data-testid=hex-scale]').textContent,
    position: Number(document.querySelector('[data-testid=hex-positions] [aria-pressed=true]').dataset.position),
    frets: [...document.querySelectorAll('[data-testid=hex-tab] [data-tab-note]')].map((e) => parseInt(e.textContent, 10)).filter((f) => !Number.isNaN(f)),
    tab: document.querySelector('[data-testid=hex-tab]').textContent,
    markers: document.querySelectorAll('[data-testid=hex-fretboard] .fb-marker').length,
  }));
  const inPosition = (v) => v.frets.length > 8 && v.frets.every((f) => f >= v.position && f <= v.position + 4);
  const hexHome = await hexView();
  check('Hexatonic: A minor hexatonic opens at frets 5–9 with tab, scale notes and neck', /A minor hexatonic \(A B C D E G\)/.test(hexHome.scale) && hexHome.position === 5 && inPosition(hexHome) && hexHome.markers >= 12 && hexHome.markers <= 24, JSON.stringify({ ...hexHome, tab: undefined }));
  await page.click('[data-testid=hex-play]');
  await page.waitForFunction(() => document.querySelector('[data-testid=hex-audio]')?.currentTime > 0.3, null, { timeout: 8000 });
  const hexSync = await neckFollowsTab('hex-tab', 'hex-fretboard', 1500);
  check('Hexatonic: the neck lights every note that glows in the tab', followed(hexSync) && hexSync.notes >= 3, JSON.stringify(hexSync));
  await page.click('[data-testid=hex-play]');
  await page.click('[data-testid=hex-positions] [data-position="12"]');
  const hexHigh = await hexView();
  await page.selectOption('[data-testid=hex-scale-select]', { label: 'Blues' });
  await page.getByText('Six-note run').click();
  const hexRun = await hexView();
  check('Hexatonic: another position, scale and the six-note run rewrite the tab', hexHigh.position === 12 && inPosition(hexHigh) && /A blues \(A C D Eb E G\)/.test(hexRun.scale) && inPosition(hexRun) && hexRun.tab !== hexHigh.tab, `${hexRun.scale} · frets ${hexRun.position}–${hexRun.position + 4}`);

  // Chord melody page: three steps, playback, and practice that waits for the melody note
  await page.click('[data-testid=nav-chord-melody]');
  await page.selectOption('[data-testid=cm-tune]', { label: 'Amazing Grace' });
  const cmView = () => page.evaluate(() => ({
    notes: document.querySelectorAll('[data-testid=cm-tab] [data-tab-note]').length,
    grip: document.querySelector('[data-testid=cm-grip]')?.dataset.grip,
    markers: document.querySelectorAll('[data-testid=cm-fretboard] .fb-marker').length,
  }));
  const cmLevels = [];
  for (const level of ['melody', 'bass', 'full']) {
    await page.click(`[data-testid=cm-level] [data-value=${level}]`);
    await page.locator('[data-testid=cm-chords] button').nth(1).click();
    cmLevels.push(await cmView());
    await page.locator('[data-testid=cm-chords] button').nth(1).click();
  }
  const gripSize = (v) => v.grip.split(' ').filter((f) => f !== 'x').length;
  check('Chord melody: melody, bass and chords are added step by step under one fingering', cmLevels[0].notes < cmLevels[1].notes && cmLevels[1].notes < cmLevels[2].notes && gripSize(cmLevels[0]) === 1 && gripSize(cmLevels[1]) === 2 && gripSize(cmLevels[2]) >= 3 && cmLevels[2].markers >= 4, JSON.stringify(cmLevels));
  await page.click('[data-testid=cm-play]');
  await page.waitForFunction(() => document.querySelector('[data-testid=cm-audio]')?.currentTime > 1.8, null, { timeout: 8000 });
  const cmSync = await neckFollowsTab('cm-tab', 'cm-fretboard', 1500);
  check('Chord melody: chords ring in tab and neck together while the tune plays', followed(cmSync) && cmSync.notes >= 3, JSON.stringify(cmSync));
  await page.click('[data-testid=cm-play]');
  // the real detector hears simulated plucks: a wrong note waits, chord notes count, the melody note moves on
  await page.evaluate(() => window.fretboardLive.controller.start('simulation'));
  await page.click('[data-testid=cm-listen]');
  const cmStep = () => page.evaluate(() => Number(document.querySelector('[data-testid=cm-progress]')?.dataset.step ?? -1));
  const pluck = async (midi) => { await page.evaluate((m) => window.fretboardLive.controller.tone.pluck(m, { duration: 0.45 }), midi); await page.waitForTimeout(600); };
  await pluck(62);
  const cmWrong = await cmStep();
  const cmTotal = parseInt((await page.textContent('[data-testid=cm-progress]')).split(' of ')[1], 10);
  // names of the notes asked for → pitches
  const toMidi = (n) => { const [, l, a, o] = /^([A-G])([#b♯♭]?)(-?\d)$/.exec(n); return 12 * (Number(o) + 1) + { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 }[l] + (/[#♯]/.test(a) ? 1 : /[b♭]/.test(a) ? -1 : 0); };
  const cmSeen = [];
  for (let i = 0; i < cmTotal; i++) {
    const names = await page.locator('[data-testid=cm-now] > span').allTextContents();
    cmSeen.push(names.join('+'));
    for (const n of names) await pluck(toMidi(n));
    if (await cmStep() === i) await page.click('[data-testid=cm-skip]');
  }
  await page.waitForFunction(() => /Saved/.test(document.querySelector('[data-testid=cm-summary]')?.textContent ?? ''), null, { timeout: 4000 }).catch(() => undefined);
  const cmSummary = await page.textContent('[data-testid=cm-summary]').catch(() => 'no summary');
  const cmHeard = /Finished: (\d+) of (\d+) melody notes heard, (\d+) of (\d+)/.exec(cmSummary)?.slice(1).map(Number) ?? [0, 1, 0, 1];
  check('Chord melody: practice waits for the melody note, counts the chord and saves the run', cmWrong === 0 && cmHeard[0] / cmHeard[1] >= 0.8 && cmHeard[2] / cmHeard[3] >= 0.7 && /Saved/.test(cmSummary), `${cmSummary} · ${cmSeen.slice(0, 4).join(', ')}…`);
  await page.evaluate(() => window.fretboardLive.controller.stop());
  await page.waitForTimeout(200);
  // from silence, the page opens the microphone itself and closes it again
  await page.click('[data-testid=cm-listen]');
  await page.waitForFunction(() => window.fretboardLive.controller.micActive, null, { timeout: 5000 }).catch(() => undefined);
  const cmMicOn = await page.evaluate(() => window.fretboardLive.controller.micActive);
  await page.click('[data-testid=cm-stop]');
  await page.waitForTimeout(400);
  check('Chord melody: practice opens the microphone on click and closes it on stop', cmMicOn && !(await page.evaluate(() => window.fretboardLive.controller.micActive)), `on ${cmMicOn}`);
  await page.click('[data-testid=nav-live]');

  // Overlay link (Phase 8): heartbeat/status, a second app tab, bye on close clears the notes
  const ostatus = await overlay.$eval('[data-testid=overlay-root]', (e) => e.dataset.status);
  const main2 = await ctx.newPage();
  await main2.goto(URL + '?debug');
  await main2.waitForFunction(() => window.fretboardLive);
  await page.waitForTimeout(2300); // a couple of heartbeats
  const otherTabs = await page.evaluate(() => [...document.querySelectorAll('*')].length && window.fretboardLive.controller.overlay.session);
  await page.click('[data-testid=nav-settings]');
  const linkText = await page.textContent('[data-testid=overlay-link]');
  check('Overlay heartbeat: overlay connected; a second app tab is detected', ostatus === 'connected' && /1 other app tab/.test(linkText ?? '') && /[1-9] overlay/.test(linkText ?? ''), `overlay ${ostatus} · ${linkText?.replace(/\s+/g, ' ')} · session ${otherTabs}`);
  await page.click('[data-testid=nav-live]');
  await main2.close();

  // Close-down: a temporary app tab drives a fresh overlay, then closes → the overlay clears its notes
  const ctx3 = await browser.newContext({ viewport: { width: 900, height: 700 } });
  const app3 = await ctx3.newPage();
  await app3.goto(URL + '?debug');
  await app3.waitForFunction(() => window.fretboardLive);
  const ov3 = await ctx3.newPage();
  await ov3.goto(URL + '?overlay=1&bg=dark');
  await app3.bringToFront();
  await app3.evaluate(() => window.fretboardLive.settingsStore.set({ page: 'live', positionMode: 'exact', overlay: { ...window.fretboardLive.settingsStore.get().overlay, delayMs: 0 } }));
  await app3.click('[data-testid=start-sim]');
  await app3.waitForTimeout(400);
  await app3.evaluate(() => window.fretboardLive.controller.tone?.tone(220, 3));
  await ov3.waitForFunction(() => document.querySelectorAll('[data-testid=live-marker]').length > 0, null, { timeout: 4000 }).catch(() => undefined);
  const ovMarks = await ov3.$$eval('[data-testid=live-marker]', (els) => els.length);
  await app3.close({ runBeforeUnload: true });
  await ov3.waitForTimeout(600);
  const after3 = await ov3.evaluate(() => ({ marks: document.querySelectorAll('[data-testid=live-marker]').length, status: document.querySelector('[data-testid=overlay-root]').dataset.status }));
  check('Overlay clears stale notes when the app tab closes', ovMarks > 0 && after3.marks === 0 && after3.status === 'disconnected', `${ovMarks} markers while playing → ${after3.marks} after close (${after3.status})`);
  await ctx3.close();

  // Local WebSocket bridge: an overlay in a separate browser context (like an OBS Browser Source)
  const BPORT = 4189;
  const bridge = spawn(process.execPath, [join(root, 'bridge/ws-bridge.mjs'), '--port', String(BPORT)], { cwd: root, stdio: 'ignore' });
  try {
    for (let i = 0; i < 30; i++) { if (await fetch(`http://127.0.0.1:${BPORT}/health`).then((r) => r.ok).catch(() => false)) break; await new Promise((r) => setTimeout(r, 100)); }
    const obs = await browser.newContext({ viewport: { width: 400, height: 900 } });
    const obsPage = await obs.newPage();
    await obsPage.goto(`http://127.0.0.1:${BPORT}/?overlay=1&ws=auto&bg=transparent`);
    await page.evaluate((u) => window.fretboardLive.settingsStore.set({ bridgeUrl: u, positionMode: 'exact' }), `ws://127.0.0.1:${BPORT}/ws`);
    await obsPage.waitForFunction(() => document.querySelector('[data-testid=overlay-root]')?.dataset.ws === 'open', null, { timeout: 5000 }).catch(() => undefined);
    await page.click('[data-testid=start-sim]');
    await page.waitForTimeout(1200); // bridge connect + state
    await page.evaluate(() => window.fretboardLive.controller.tone?.tone(196, 2.5));
    await obsPage.waitForFunction(() => document.querySelectorAll('[data-testid=live-marker]').length > 0, null, { timeout: 5000 }).catch(() => undefined);
    const viaWs = await obsPage.$$eval('[data-testid=live-marker]', (els) => els.map((e) => e.dataset.midi));
    const obsGum = await obsPage.evaluate(() => window.__gumCalls ?? 0);
    check('Local WebSocket bridge feeds an overlay in a separate browser (OBS Browser Source)', viaWs.includes('55') && obsGum === 0, `markers via bridge: ${viaWs.join(',') || 'none'}`);
    await page.click('[data-testid=stop-sim]');
    await page.evaluate(() => window.fretboardLive.settingsStore.set({ bridgeUrl: '' }));
    await obs.close();
  } finally { bridge.kill(); }

  // Webcam panel (Phase 8): opens only on click, video only, fully released on stop
  await page.click('[data-testid=nav-perform]');
  await page.click('[data-testid=perform-settings]');
  await page.click('[data-testid=perform-camera-toggle]');
  await page.click('[aria-label="Close view settings"]');
  const camBefore = await page.evaluate(() => !!document.querySelector('[data-testid=webcam-video]')?.srcObject);
  await page.click('[data-testid=camera-start]');
  await page.waitForFunction(() => (document.querySelector('[data-testid=webcam-video]')?.videoWidth ?? 0) > 0, null, { timeout: 6000 }).catch(() => undefined);
  const cam = await page.evaluate(() => { const v = document.querySelector('[data-testid=webcam-video]'); const s = v?.srcObject; return { w: v?.videoWidth ?? 0, audio: s?.getAudioTracks().length ?? -1, mic: window.fretboardLive.controller.micActive }; });
  const camTrack = await page.evaluate(() => { window.__camTrack = document.querySelector('[data-testid=webcam-video]')?.srcObject?.getVideoTracks()[0]; return !!window.__camTrack; });
  await page.click('[data-testid=camera-stop]');
  const camEnded = await page.evaluate(() => window.__camTrack?.readyState);
  check('Webcam opens only on click, video only, and is released on stop', !camBefore && cam.w > 0 && cam.audio === 0 && !cam.mic && camTrack && camEnded === 'ended', `video ${cam.w}px wide, audio tracks ${cam.audio}, track after stop: ${camEnded}`);
  await page.evaluate(() => window.fretboardLive.settingsStore.set({ perfCamera: false }));
  await page.click('[data-testid=nav-live]');

  // Camera fretboard tracking (Phase 9, experimental): the real MediaPipe model on a real
  // hand photo fed as Chrome's fake camera. This checks the pipeline (model → calibration →
  // fingertip estimate → fusion), not accuracy on a real guitar (no such video is available).
  const handJpg = join(tmp, 'hand.jpg'), handY4m = join(tmp, 'hand.y4m');
  const gotHand = await fetch('https://storage.googleapis.com/mediapipe-assets/pointing_up.jpg').then(async (r) => {
    if (!r.ok) return false;
    writeFileSync(handJpg, Buffer.from(await r.arrayBuffer()));
    execFileSync('ffmpeg', ['-loglevel', 'error', '-y', '-loop', '1', '-i', handJpg, '-vf', 'scale=-2:720,pad=1280:720:(ow-iw)/2:0:color=gray', '-t', '1', '-r', '15', '-pix_fmt', 'yuv420p', handY4m]);
    return true;
  }).catch(() => false);
  if (!gotHand) console.log('SKIP  Camera fretboard tracking — hand test image or ffmpeg unavailable');
  else {
    const vb = await chromium.launch({ executablePath: CHROME, args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${handY4m}`, `--use-file-for-fake-audio-capture=${wav}`, '--autoplay-policy=no-user-gesture-required'] });
    try {
      const vp = await vb.newPage({ viewport: { width: 1500, height: 950 } });
      const verr = [];
      vp.on('pageerror', (e) => verr.push(e.message));
      await vp.goto(URL + '?debug');
      await vp.waitForFunction(() => window.fretboardLive);
      await vp.evaluate(() => window.fretboardLive.settingsStore.set({ page: 'perform', perfCamera: true, positionMode: 'smart', vision: { ...window.fretboardLive.settingsStore.get().vision, calibration: null, fusion: true } }));
      await vp.click('[data-testid=camera-start]');
      await vp.waitForFunction(() => (document.querySelector('[data-testid=webcam-video]')?.videoWidth ?? 0) > 0, null, { timeout: 6000 }).catch(() => undefined);
      await vp.click('[data-testid=vision-start]');
      await vp.waitForFunction(() => window.fretboardLive.visionStore.get().hands.length > 0, null, { timeout: 30000 }).catch(() => undefined);
      await vp.waitForTimeout(2500); // let the fps estimate settle
      const vs = await vp.evaluate(() => { const v = window.fretboardLive.visionStore.get(); return { status: v.status, backend: v.backend, hands: v.hands.length, fps: v.fps, ms: v.inferMs, tip: v.hands[0]?.landmarks[8], w: v.videoW, h: v.videoH }; });
      check('Hand tracking runs locally on camera frames (MediaPipe, on-demand model)', vs.status === 'running' && vs.hands === 1, `${vs.hands} hand on a ${vs.w}×${vs.h} photo, ${vs.backend}, ${vs.fps.toFixed(1)} fps, ${vs.ms.toFixed(0)} ms/frame (headless, software rendering)`);
      if (vs.tip) {
        // calibrate a board so the index fingertip falls at fret ~10 on the A string (string 1)
        const tx = vs.tip.x * vs.w, ty = vs.tip.y * vs.h;
        const xb = 1 - Math.pow(2, -9.7 / 12); // board x of the tip (12th fret = 0.5)
        const a = 600 * (xb / 0.5), b = 600 - a, hgt = 150;
        const pts = [[tx - a, ty + 0.2 * hgt], [tx - a, ty - 0.8 * hgt], [tx + b, ty + 0.2 * hgt], [tx + b, ty - 0.8 * hgt]];
        await vp.click('[data-testid=vision-calibrate]');
        for (const [x, y] of pts) {
          const c = await vp.evaluate(([x, y]) => { const s = document.querySelector('[data-testid=vision-overlay]'); const p = new DOMPoint(x, y).matrixTransform(s.getScreenCTM()); return { x: p.x, y: p.y }; }, [x, y]);
          await vp.mouse.click(c.x, c.y);
        }
        await vp.waitForTimeout(600);
        const est = await vp.evaluate(() => { const f = window.fretboardLive.visionStore.get().frame; const t = f?.tips.find((x) => x.finger === 'index'); return { cal: !!window.fretboardLive.settingsStore.get().vision.calibration, fret: t?.fret, str: t?.stringPos, lines: document.querySelectorAll('[data-testid=vision-overlay] line').length }; });
        check('Guided calibration maps the fingertip onto the fretboard', est.cal && est.fret === 10 && Math.abs(est.str - 1) < 0.5 && est.lines > 20, `index fingertip → fret ${est.fret}, string ${est.str?.toFixed(2)}; ${est.lines} grid lines drawn`);
        // fusion: G3 (196 Hz) can be played at A10, D5, open G or low-E 15
        const playG = async () => {
          await vp.evaluate(() => window.fretboardLive.controller.start('simulation'));
          await vp.waitForTimeout(400);
          await vp.evaluate(() => window.fretboardLive.controller.tone?.tone(196, 1.2));
          await vp.waitForFunction(() => window.fretboardLive.liveStore.get().activeNotes.some((n) => n.midi === 55 && n.estimate), null, { timeout: 4000 }).catch(() => undefined);
          const e = await vp.evaluate(() => window.fretboardLive.liveStore.get().activeNotes.find((n) => n.midi === 55)?.estimate);
          await vp.evaluate(() => window.fretboardLive.controller.stop());
          await vp.waitForTimeout(800);
          return e ? `${e.string}:${e.fret}` : 'none';
        };
        await vp.evaluate(() => window.fretboardLive.settingsStore.set({ vision: { ...window.fretboardLive.settingsStore.get().vision, fusion: false } }));
        const audioOnly = await playG();
        await vp.evaluate(() => window.fretboardLive.settingsStore.set({ vision: { ...window.fretboardLive.settingsStore.get().vision, fusion: true } }));
        const fused = await playG();
        check('Camera evidence moves the estimated position to where the fingertip is', fused === '1:10' && audioOnly !== '1:10', `G3 audio only → string:fret ${audioOnly}; with camera → ${fused}`);
      }
      await vp.click('[data-testid=camera-stop]');
      await vp.waitForTimeout(300);
      const off = await vp.evaluate(() => window.fretboardLive.visionStore.get().status);
      check('Tracking stops with the camera; no page errors', off === 'off' && verr.length === 0, `status ${off}${verr.length ? '; ' + verr.join(' | ') : ''}`);
    } finally { await vb.close(); }
  }

  // Phase 12: installable PWA — manifest + service worker, works offline, update prompt
  {
    const ctxP = await browser.newContext({ viewport: { width: 1280, height: 800 } });
    const pp = await ctxP.newPage();
    const perr = [];
    pp.on('pageerror', (e) => perr.push(e.message));
    await pp.goto(URL + '?debug');
    await pp.evaluate(() => navigator.serviceWorker.ready.then(() => true));
    await pp.reload();
    await pp.waitForFunction(() => window.fretboardLive && !!navigator.serviceWorker.controller, null, { timeout: 8000 }).catch(() => undefined);
    const cdpP = await ctxP.newCDPSession(pp);
    const inst = await cdpP.send('Page.getInstallabilityErrors').catch((e) => ({ installabilityErrors: [{ errorId: String(e) }] }));
    const man = await pp.evaluate(async () => { const m = await (await fetch('manifest.webmanifest')).json(); const ok = await Promise.all(m.icons.map((i) => fetch(i.src).then((r) => r.ok))); return { name: m.name, display: m.display, icons: ok.filter(Boolean).length, controlled: !!navigator.serviceWorker.controller }; });
    // Playwright contexts are incognito; Chrome reports that as an installability error of the browser mode, not of the app
    const errs = inst.installabilityErrors.map((e) => e.errorId).filter((e) => e !== 'in-incognito');
    check('PWA: manifest, icons and service worker make the app installable', man.controlled && errs.length === 0 && man.icons === 4 && man.display === 'standalone', `controlled ${man.controlled}, ${man.icons} icons, installability errors: ${errs.join(',') || 'none'}`);

    // offline: reload with no network, then analyse audio
    await ctxP.setOffline(true);
    await pp.reload();
    await pp.waitForFunction(() => window.fretboardLive, null, { timeout: 8000 }).catch(() => undefined);
    let offNotes = [];
    if (await pp.evaluate(() => !!window.fretboardLive).catch(() => false)) {
      await pp.evaluate(() => window.fretboardLive.controller.start('simulation'));
      await pp.waitForTimeout(500);
      await pp.evaluate(() => window.fretboardLive.controller.tone?.tone(196, 1.2));
      await pp.waitForTimeout(1200);
      offNotes = await pp.evaluate(() => window.fretboardLive.liveStore.get().history.map((h) => h.midi));
      await pp.evaluate(() => window.fretboardLive.controller.stop());
    }
    const navOk = await pp.$('[data-testid=nav-settings]').then(Boolean);
    check('PWA: opens and detects notes with the network off', navOk && offNotes.includes(55), `app loaded offline: ${navOk}; notes ${offNotes.join(',') || 'none'}`);
    await ctxP.setOffline(false);

    // update: ship a changed sw.js; the app offers "Reload to update" and switches version
    const swFile = join(root, 'dist', 'sw.js');
    const original = (await import('node:fs')).readFileSync(swFile, 'utf8');
    const v0 = await pp.evaluate(() => window.fretboardLive.pwaStore.get().version);
    try {
      writeFileSync(swFile, original.replace(/const VERSION = "[^"]+"/, 'const VERSION = "e2e-update"'));
      await pp.evaluate(() => navigator.serviceWorker.getRegistration().then((r) => r?.update()));
      await pp.waitForSelector('[data-testid=pwa-update]', { timeout: 8000 }).catch(() => undefined);
      const offered = !!(await pp.$('[data-testid=pwa-update]'));
      if (offered) {
        await Promise.all([pp.waitForNavigation({ timeout: 8000 }).catch(() => undefined), pp.click('[data-testid=pwa-update]')]);
        await pp.waitForFunction(() => window.fretboardLive?.pwaStore.get().version, null, { timeout: 8000 }).catch(() => undefined);
      }
      const v1 = await pp.evaluate(() => window.fretboardLive?.pwaStore.get().version ?? null).catch(() => null);
      check('PWA: a new version is offered and applied on "Reload to update"', offered && v1 === 'e2e-update' && v0 !== v1 && perr.length === 0, `offered ${offered}; version ${v0} → ${v1}${perr.length ? '; errors ' + perr.join(' | ') : ''}`);
    } finally {
      writeFileSync(swFile, original);
    }
    await ctxP.close();
  }

  // Phase 11: compatibility fallback — no AudioWorklet → ScriptProcessor capture still detects notes
  const ctxNW = await browser.newContext({ viewport: { width: 1200, height: 800 } });
  await ctxNW.addInitScript(() => { delete window.AudioWorkletNode; });
  const nw = await ctxNW.newPage();
  await nw.goto(URL + '?debug');
  await nw.waitForFunction(() => window.fretboardLive);
  await nw.evaluate(() => window.fretboardLive.controller.start('simulation'));
  await nw.waitForTimeout(500);
  await nw.evaluate(() => window.fretboardLive.controller.tone?.tone(220, 1.5));
  await nw.waitForFunction(() => window.fretboardLive.liveStore.get().activeNotes.some((n) => n.midi === 57), null, { timeout: 4000 }).catch(() => undefined);
  const nwr = await nw.evaluate(() => ({ cap: window.fretboardLive.liveStore.get().diag.capture, notes: window.fretboardLive.liveStore.get().history.map((h) => h.midi) }));
  await nw.evaluate(() => window.fretboardLive.controller.stop());
  check('Without AudioWorklet, the ScriptProcessor fallback still detects notes', nwr.cap === 'script-processor' && nwr.notes.includes(57), `capture ${nwr.cap}, notes ${nwr.notes.join(',') || 'none'}`);
  await ctxNW.close();

  // Phase 11: responsive layouts — no horizontal page overflow on any page at five screen sizes
  const sizes = [[390, 844], [768, 1024], [1024, 768], [1440, 900], [1920, 1080]];
  const pages = ['perform', 'live', 'analyze', 'scales', 'chords', 'circle', 'practice', 'hexatonic', 'chord-melody', 'history', 'settings'];
  const ctxR = await browser.newContext();
  const rp = await ctxR.newPage();
  await rp.goto(URL + '?debug');
  await rp.waitForFunction(() => window.fretboardLive);
  const overflows = [];
  for (const [w, h] of sizes) {
    await rp.setViewportSize({ width: w, height: h });
    for (const pg of pages) {
      await rp.evaluate((p) => window.fretboardLive.settingsStore.set({ page: p }), pg);
      await rp.waitForTimeout(250);
      const o = await rp.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
      if (o > 1) overflows.push(`${pg}@${w}: ${o}px`);
    }
  }
  check('Responsive layouts: 11 pages × 5 screen sizes without horizontal overflow', overflows.length === 0, overflows.length ? overflows.join(', ') : `${sizes.length * pages.length} page/size combinations checked`);
  await ctxR.close();

  // Phase 11: extended operation — 40 s of continuous playing; bounded state and heap
  const ctxL = await browser.newContext({ viewport: { width: 1440, height: 900 } });
  const lp = await ctxL.newPage();
  await lp.goto(URL + '?debug');
  await lp.waitForFunction(() => window.fretboardLive);
  await lp.evaluate(() => window.fretboardLive.settingsStore.set({ page: 'live' }));
  const cdp = await ctxL.newCDPSession(lp);
  await cdp.send('Performance.enable');
  const heap = async () => { await cdp.send('HeapProfiler.collectGarbage'); const m = await cdp.send('Performance.getMetrics'); const g = (n) => m.metrics.find((x) => x.name === n)?.value ?? 0; return { heap: g('JSHeapUsedSize') / 1e6, nodes: g('Nodes'), listeners: g('JSEventListeners') }; };
  await lp.evaluate(() => window.fretboardLive.controller.start('simulation'));
  const phrase = [57, 60, 62, 64, 67, 69, 72, 69, 67, 64, 62, 60];
  const play = (secs) => lp.evaluate(async ([ph, secs]) => {
    const end = performance.now() + secs * 1000;
    while (performance.now() < end) { window.fretboardLive.controller.tone?.sequence(ph, 480); await new Promise((r) => setTimeout(r, ph.length * 125 + 50)); }
  }, [phrase, secs]);
  await play(8);
  const h0 = await heap();
  await play(32);
  const h1 = await heap();
  const sizesL = await lp.evaluate(() => { const l = window.fretboardLive.liveStore.get(); return { history: l.history.length, tab: l.tab.length, released: l.released.length, active: l.activeNotes.length, listening: l.listening }; });
  await lp.evaluate(() => window.fretboardLive.controller.stop());
  check('Extended operation (40 s, ~300 notes): state stays bounded and the heap does not keep growing', sizesL.listening && sizesL.history <= 500 && sizesL.released <= 9 && h1.heap - h0.heap < 15 && h1.nodes - h0.nodes < 2000,
    `heap ${h0.heap.toFixed(1)} → ${h1.heap.toFixed(1)} MB, DOM nodes ${h0.nodes} → ${h1.nodes}, listeners ${h0.listeners} → ${h1.listeners}; history ${sizesL.history}, released ${sizesL.released}`);
  await ctxL.close();

  // Mobile layout
  const mobile = await browser.newPage({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
  await mobile.goto(URL);
  await mobile.waitForTimeout(500);
  const overflow = await mobile.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  check('Acceptance 15: mobile layout has no horizontal page overflow', overflow <= 1, `overflow ${overflow}px`);
  await mobile.screenshot({ path: join(tmp, 'mobile.png'), fullPage: false });

  check('No uncaught page errors', errors.length === 0, errors.join(' | '));
  console.log(`\nScreenshots in ${tmp}`);
} finally {
  await browser.close();
  server.kill();
}
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} browser checks passed`);
process.exit(failed.length ? 1 : 0);
