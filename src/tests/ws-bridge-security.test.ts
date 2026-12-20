import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { spawn, type ChildProcess } from 'node:child_process';
import { request } from 'node:http';
import { join } from 'node:path';

// Runs the real bridge (bridge/ws-bridge.mjs) on a random port and talks raw HTTP to it.
let proc: ChildProcess;
let port = 0;

beforeAll(async () => {
  proc = spawn(process.execPath, [join(__dirname, '../../bridge/ws-bridge.mjs'), '--port', '0', '--allow-origin', 'https://studio.example'], { stdio: ['ignore', 'pipe', 'pipe'] });
  port = await new Promise<number>((resolve, reject) => {
    proc.stdout!.on('data', (d: Buffer) => { const m = /127\.0\.0\.1:(\d+)/.exec(d.toString()); if (m) resolve(+m[1]); });
    proc.on('exit', (c) => reject(new Error(`bridge exited ${c}`)));
  });
});
afterAll(() => { proc?.kill(); });

/** status line of an upgrade (101 / 403) or HTTP request */
function send(headers: Record<string, string>, upgrade = true): Promise<number> {
  return new Promise((resolve) => {
    const req = request({ host: '127.0.0.1', port, path: upgrade ? '/ws' : '/health', headers: {
      ...(upgrade ? { Connection: 'Upgrade', Upgrade: 'websocket', 'Sec-WebSocket-Key': 'dGhlIHNhbXBsZSBub25jZQ==', 'Sec-WebSocket-Version': '13' } : {}),
      ...headers,
    } });
    req.on('upgrade', (res, socket) => { socket.destroy(); resolve(res.statusCode ?? 0); });
    req.on('response', (res) => { res.resume(); resolve(res.statusCode ?? 0); });
    req.on('error', () => resolve(-1));
    req.end();
  });
}

describe('OBS WebSocket bridge refuses other web pages (KI-09)', () => {
  const host = () => `127.0.0.1:${port}`;
  it('a foreign website cannot connect', async () => {
    expect(await send({ Host: host(), Origin: 'https://evil.example' })).toBe(403);
    expect(await send({ Host: host(), Origin: 'null' })).toBe(403);
  });
  it('a DNS-rebinding Host is refused for WebSocket and HTTP', async () => {
    expect(await send({ Host: `attacker.example:${port}` })).toBe(403);
    expect(await send({ Host: `attacker.example:${port}` }, false)).toBe(403);
  });
  it('the bridge page itself, the local app and OBS clients without Origin connect', async () => {
    expect(await send({ Host: host(), Origin: `http://127.0.0.1:${port}` })).toBe(101);
    expect(await send({ Host: `localhost:${port}`, Origin: 'http://localhost:5173' })).toBe(101);
    expect(await send({ Host: host() })).toBe(101);
    expect(await send({ Host: host(), Origin: 'https://studio.example' })).toBe(101); // --allow-origin
    expect(await send({ Host: host() }, false)).toBe(200);
  });
});
