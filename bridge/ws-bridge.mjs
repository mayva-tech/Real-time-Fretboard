#!/usr/bin/env node
/**
 * Fretboard Live — optional local overlay bridge (Phase 8, §32).
 *
 * BroadcastChannel only connects pages of the same browser. An OBS Browser Source
 * is a separate browser, so it cannot hear the app. This tiny relay fixes that:
 *
 *   npm run build && npm run bridge          (serves dist/ and relays on ws://127.0.0.1:8787/ws)
 *   App:  Settings → Overlay → Bridge URL = ws://127.0.0.1:8787/ws
 *   OBS:  Browser Source URL = http://127.0.0.1:8787/?overlay=1&ws=auto&bg=transparent
 *
 * No dependencies (RFC 6455 text frames only). Listens on 127.0.0.1 only, so other machines
 * cannot reach it; no audio ever passes through it — only note events and settings.
 * Binding to loopback does not stop *web pages* in your browser (WebSockets ignore CORS), so:
 *  - the Host header must name this machine (blocks DNS rebinding);
 *  - a browser Origin must be this bridge, the local dev/preview app, or one passed with
 *    --allow-origin (blocks other websites from reading or forging overlay state).
 *    Clients without an Origin header (OBS plug-ins, scripts) are local programs and allowed.
 * Options: --port 8787  --host 127.0.0.1  --dist ./dist  --allow-origin https://a,https://b
 */
import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile, stat } from 'node:fs/promises';
import { extname, join, normalize, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const arg = (name, def) => { const i = process.argv.indexOf(`--${name}`); return i > 0 ? process.argv[i + 1] : def; };
const PORT = Number(arg('port', process.env.BRIDGE_PORT ?? 8787));
const HOST = arg('host', '127.0.0.1');
const DIST = resolve(arg('dist', join(dirname(fileURLToPath(import.meta.url)), '..', 'dist')));
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.webmanifest': 'application/manifest+json' };
const MAX_FRAME = 4 * 1024 * 1024;

const LOOPBACK = new Set(['127.0.0.1', 'localhost', '[::1]']);
const hostsFor = (port) => new Set([...LOOPBACK, HOST.includes(':') && !HOST.startsWith('[') ? `[${HOST}]` : HOST].map((h) => `${h}:${port}`));
const ALLOWED_ORIGINS = new Set([
  ...[...LOOPBACK].flatMap((h) => [PORT, 5173, 4173].map((p) => `http://${h}:${p}`)),
  ...String(arg('allow-origin', process.env.BRIDGE_ALLOWED_ORIGINS ?? '')).split(',').map((s) => s.trim()).filter(Boolean),
]);
if (!LOOPBACK.has(HOST) && HOST !== '::1') console.warn(`WARNING: --host ${HOST} is not a loopback address; other machines on the network can reach the bridge.`);

/** null when the request may proceed, else the reason it is refused */
function refuse(req) {
  const port = server.address()?.port ?? PORT;
  const host = String(req.headers.host ?? '').toLowerCase();
  if (!hostsFor(port).has(host)) return 'Host not allowed';
  const origin = req.headers.origin;
  const self = [...LOOPBACK].map((h) => `http://${h}:${port}`);
  if (origin !== undefined && !ALLOWED_ORIGINS.has(origin) && !self.includes(origin)) return 'Origin not allowed (start the bridge with --allow-origin to add one)';
  return null;
}

const clients = new Set();

const server = createServer(async (req, res) => {
  const why = refuse(req);
  if (why) { res.writeHead(403, { 'content-type': 'text/plain' }).end(why); return; }
  // static files from dist/ so an OBS Browser Source can load the overlay from here
  try {
    const url = new URL(req.url ?? '/', 'http://x');
    if (url.pathname === '/health') { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify({ ok: true, clients: clients.size })); return; }
    let p = normalize(decodeURIComponent(url.pathname)).replace(/^(\.\.[/\\])+/, '');
    let file = join(DIST, p);
    if (!file.startsWith(DIST)) { res.writeHead(403).end(); return; }
    const s = await stat(file).catch(() => null);
    if (!s || s.isDirectory()) file = join(DIST, 'index.html');
    const body = await readFile(file);
    res.writeHead(200, { 'content-type': MIME[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(body);
  } catch {
    res.writeHead(404, { 'content-type': 'text/plain' });
    res.end(`Not found. Build the app first (npm run build) or pass --dist. Serving from ${DIST}`);
  }
});

server.on('upgrade', (req, socket) => {
  const key = req.headers['sec-websocket-key'];
  if (!key || req.headers.upgrade?.toLowerCase() !== 'websocket') { socket.destroy(); return; }
  const why = refuse(req);
  if (why) { socket.end(`HTTP/1.1 403 Forbidden\r\nContent-Type: text/plain\r\nConnection: close\r\n\r\n${why}`); return; }
  const accept = createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
  socket.write(`HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`);
  socket.setNoDelay(true);
  clients.add(socket);
  let buf = Buffer.alloc(0);
  let fragments = [];
  socket.on('data', (chunk) => {
    buf = Buffer.concat([buf, chunk]);
    for (;;) {
      const f = parseFrame(buf);
      if (!f) break;
      buf = buf.subarray(f.length);
      if (f.opcode === 0x8) { socket.end(frame(Buffer.alloc(0), 0x8)); return; }
      if (f.opcode === 0x9) { socket.write(frame(f.payload, 0xa)); continue; }
      if (f.opcode === 0x1 || f.opcode === 0x0) {
        fragments.push(f.payload);
        if (f.fin) {
          const text = Buffer.concat(fragments);
          fragments = [];
          const out = frame(text, 0x1);
          for (const c of clients) if (c !== socket && !c.destroyed) c.write(out);
        }
      }
    }
    if (buf.length > MAX_FRAME) socket.destroy();
  });
  const drop = () => clients.delete(socket);
  socket.on('close', drop);
  socket.on('error', drop);
});

function parseFrame(b) {
  if (b.length < 2) return null;
  const fin = (b[0] & 0x80) !== 0, opcode = b[0] & 0x0f, masked = (b[1] & 0x80) !== 0;
  let len = b[1] & 0x7f, off = 2;
  if (len === 126) { if (b.length < 4) return null; len = b.readUInt16BE(2); off = 4; }
  else if (len === 127) { if (b.length < 10) return null; len = Number(b.readBigUInt64BE(2)); off = 10; }
  if (len > MAX_FRAME) return { fin: true, opcode: 0x8, payload: Buffer.alloc(0), length: b.length };
  const maskOff = off; if (masked) off += 4;
  if (b.length < off + len) return null;
  const payload = Buffer.from(b.subarray(off, off + len));
  if (masked) for (let i = 0; i < len; i++) payload[i] ^= b[maskOff + (i & 3)];
  return { fin, opcode, payload, length: off + len };
}

function frame(payload, opcode) {
  const len = payload.length;
  const head = len < 126 ? Buffer.from([0x80 | opcode, len]) : len < 65536 ? Buffer.from([0x80 | opcode, 126, len >> 8, len & 0xff]) : (() => { const h = Buffer.alloc(10); h[0] = 0x80 | opcode; h[1] = 127; h.writeBigUInt64BE(BigInt(len), 2); return h; })();
  return Buffer.concat([head, payload]);
}

server.listen(PORT, HOST, () => {
  const port = server.address().port;
  console.log(`Fretboard Live bridge on http://${HOST}:${port}  (WebSocket ws://${HOST}:${port}/ws, serving ${DIST})`);
  console.log(`OBS Browser Source: http://${HOST}:${port}/?overlay=1&ws=auto&bg=transparent`);
});
