/**
 * MOCK AI backend for UI tests ONLY. It implements the /api/v1 contract of backend/
 * but does NOT separate anything: every "stem" is a generated test tone. Tests that
 * use it check the studio UI (upload, progress, cancel, mixer, sync, downloads), never
 * separation quality. The real backend is tested by backend/tests and studio.e2e.mjs
 * part B.
 */
import http from 'node:http';
import { randomUUID } from 'node:crypto';

export const MOCK_STEMS = ['drums', 'bass', 'other', 'vocals', 'guitar', 'piano'];
const FREQ = { drums: 80, bass: 55, other: 330, vocals: 440, guitar: 196, piano: 262 };

export function toneWav(freq, seconds = 4, sr = 44100) {
  const n = Math.round(seconds * sr);
  const buf = Buffer.alloc(44 + n * 4);
  buf.write('RIFF', 0); buf.writeUInt32LE(36 + n * 4, 4); buf.write('WAVE', 8); buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16); buf.writeUInt16LE(1, 20); buf.writeUInt16LE(2, 22); buf.writeUInt32LE(sr, 24);
  buf.writeUInt32LE(sr * 4, 28); buf.writeUInt16LE(4, 32); buf.writeUInt16LE(16, 34); buf.write('data', 36); buf.writeUInt32LE(n * 4, 40);
  for (let i = 0; i < n; i++) {
    const v = Math.round(Math.sin((2 * Math.PI * freq * i) / sr) * 8000 * (1 - (i % sr) / sr));
    buf.writeInt16LE(v, 44 + i * 4); buf.writeInt16LE(v, 46 + i * 4);
  }
  return buf;
}

export function startMockBackend({ port, origin, slow = false }) {
  const token = 'mock-token';
  const jobs = new Map();
  const log = [];
  const peaks = Array.from({ length: 2400 }, (_, i) => (i % 2 ? 1 : -1) * Math.abs(Math.sin(i / 40)) * 0.5);
  const spectro = { frames: 60, bins: 16, fmin: 40, fmax: 8000, db_range: 80, data: Array.from({ length: 960 }, (_, i) => (i * 7) % 256) };
  const send = (res, status, body, headers = {}) => {
    res.writeHead(status, { 'Access-Control-Allow-Origin': origin, 'Content-Type': 'application/json', ...headers });
    res.end(typeof body === 'string' || Buffer.isBuffer(body) ? body : JSON.stringify(body));
  };
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    const p = url.pathname.replace('/api/v1', '');
    log.push(`${req.method} ${p}`);
    if (req.method === 'OPTIONS') {
      res.writeHead(200, { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'GET, POST, DELETE', 'Access-Control-Allow-Headers': 'Authorization, Content-Type' });
      return res.end();
    }
    if (p === '/health') return send(res, 200, { status: 'ok', version: '0.0.0-MOCK', api: 'v1', python: 'mock', torch: null, ffmpeg: false, pairing: true, capabilities: { separation: true, transcription: false } });
    if (p === '/session') return req.headers.origin === origin ? send(res, 200, { token }) : send(res, 403, { detail: 'origin' });
    if (req.headers.authorization !== `Bearer ${token}`) return send(res, 401, { detail: 'token' });
    if (p === '/models') return send(res, 200, { disk_free_bytes: 5e10, models_dir: '/mock', models: [{ id: 'htdemucs_6s', name: 'MOCK model', family: 'demucs', version: 'mock', url: '', sha256_prefix: '', stems: MOCK_STEMS, has_guitar_stem: true, license: 'MOCK', license_url: '', source_url: '', samplerate: 44100, notes: 'MOCK', installed: true, size_bytes: 1, sha256: null, downloaded_at: null, download: null, quality: { fast: { label: 'Fast', detail: '' }, balanced: { label: 'Balanced', detail: '' } } }] });
    if (p === '/devices') return send(res, 200, { default: 'auto', devices: [{ id: 'cpu', kind: 'cpu', name: 'Mock CPU', available: true, memory_gb: 8, warnings: [] }] });
    if (p === '/jobs' && req.method === 'POST') {
      let size = 0;
      req.on('data', (c) => { size += c.length; });
      req.on('end', () => {
        const id = randomUUID();
        const job = { id, filename: 'song.wav', format: 'wav', size_bytes: size, model: 'htdemucs_6s', quality: 'balanced', device: 'cpu', status: 'queued', stage: 'Waiting', progress: 0, error: null, created: Date.now() / 1000, updated: 0, audio: null, stems: [], timings: {}, stats: null, params: null, t0: Date.now() };
        jobs.set(id, job);
        send(res, 201, job);
      });
      return;
    }
    const m = p.match(/^\/jobs\/([\w-]+)(\/events|\/stems\/(\w+)(\/view)?)?$/);
    const job = m && jobs.get(m[1]);
    if (!job) return send(res, 404, { detail: 'Unknown job.' });
    const tick = () => {
      if (['cancelled', 'done', 'failed'].includes(job.status)) return;
      const el = (Date.now() - job.t0) / (slow ? 20000 : 1500);
      if (el >= 1) {
        Object.assign(job, { status: 'done', stage: 'Done', progress: 1, audio: { format: 'wav', samplerate: 44100, channels: 2, frames: 176400, duration: 4, size_bytes: job.size_bytes, decoder: 'mock' },
          stems: MOCK_STEMS.map((name) => ({ name, samplerate: 44100, channels: 2, frames: 176400, peak: 0.25, subtype: 'PCM_16', size_bytes: 705644 })),
          timings: { decode_s: 0.1, load_model_s: 0.1, separate_s: 1.2, write_s: 0.1, realtime_factor: 0.3 }, params: { quality: 'balanced', shifts: 1, overlap: 0.25, model_samplerate: 44100 },
          stats: { mix_rms_db: -20, reconstruction_error_db: -40, guitar_presence: 'present', stems: Object.fromEntries(MOCK_STEMS.map((s) => [s, { rms_db: -25, relative_db: -5 }])) } });
      } else Object.assign(job, { status: 'separating', stage: 'Separating instruments', progress: Math.round(el * 1000) / 1000 });
    };
    if (req.method === 'DELETE') {
      tick();
      if (['done', 'failed', 'cancelled'].includes(job.status)) { jobs.delete(job.id); return send(res, 200, { ...job, status: 'deleted' }); }
      Object.assign(job, { status: 'cancelled', stage: 'Cancelled' });
      return send(res, 200, job);
    }
    if (m[2] === '/events') {
      res.writeHead(200, { 'Access-Control-Allow-Origin': origin, 'Content-Type': 'text/event-stream' });
      const iv = setInterval(() => {
        tick();
        res.write(`event: job\ndata: ${JSON.stringify(job)}\n\n`);
        if (['cancelled', 'done', 'failed'].includes(job.status)) { clearInterval(iv); res.end(); }
      }, 150);
      req.on('close', () => clearInterval(iv));
      return;
    }
    if (m[4]) return send(res, 200, { name: m[3], samplerate: 44100, duration: 4, peaks, ...(m[3] === 'guitar' || m[3] === 'original' ? { spectrogram: spectro } : {}) });
    if (m[3]) return send(res, 200, toneWav(FREQ[m[3]] ?? 100), { 'Content-Type': 'audio/wav' });
    tick();
    return send(res, 200, job);
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, log, close: () => new Promise((r) => { server.closeAllConnections(); server.close(r); }) })));
}
