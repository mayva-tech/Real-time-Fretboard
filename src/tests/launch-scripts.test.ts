import { describe, expect, it } from 'vitest';
import { spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const root = join(__dirname, '../..');
const WIN = process.platform === 'win32';

function findBash(): string | null {
  const candidates = WIN ? ['C:/Program Files/Git/bin/bash.exe', 'C:/Program Files (x86)/Git/bin/bash.exe'] : ['/bin/bash', '/usr/bin/bash'];
  return candidates.find((c) => existsSync(c)) ?? null;
}
const bash = findBash();

describe('launch scripts', () => {
  it('start.sh uses no bash ≥ 4 features (macOS ships bash 3.2) (KI-14)', () => {
    const src = readFileSync(join(root, 'start.sh'), 'utf8');
    const code = src.split('\n').filter((l) => !l.trimStart().startsWith('#')).join('\n');
    expect(code).not.toMatch(/wait\s+-n|mapfile|readarray|declare\s+-A|\$\{\w+,,\}|\$\{\w+\^\^\}/);
    expect(src.includes('\r')).toBe(false); // CRLF breaks bash
  });

  it.runIf(bash)('start.sh exits when the backend dies and stops the web server (KI-14)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'fbl-start-'));
    try {
      copyFileSync(join(root, 'start.sh'), join(dir, 'start.sh'));
      mkdirSync(join(dir, 'node_modules'));
      mkdirSync(join(dir, 'backend/.venv/bin'), { recursive: true });
      mkdirSync(join(dir, 'bin'));
      const py = join(dir, 'backend/.venv/bin/python');
      writeFileSync(py, '#!/usr/bin/env bash\nsleep 1\nexit 3\n');
      writeFileSync(join(dir, 'bin/npm'), '#!/usr/bin/env bash\necho $$ > "$(dirname "$0")/../npm.pid"\nexec sleep 30\n');
      chmodSync(py, 0o755);
      chmodSync(join(dir, 'bin/npm'), 0o755);
      const t0 = Date.now();
      const r = spawnSync(bash!, ['-c', 'PATH="$PWD/bin:$PATH" bash ./start.sh; echo "exit=$?"; sleep 0.3; if kill -0 "$(cat npm.pid)" 2>/dev/null; then echo npm-alive; else echo npm-stopped; fi'],
        { cwd: dir, encoding: 'utf8', timeout: 20000 });
      const took = Date.now() - t0;
      expect(r.stdout).toContain('npm-stopped');
      expect(took).toBeLessThan(10000); // returns ~1 s after the backend exits, not after npm's 30 s
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }, 25000);

  it.runIf(WIN)('setup.ps1 -Check runs under Windows PowerShell 5.1 and probes Python without crashing (KI-01)', () => {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(root, 'setup.ps1'), '-Check'], { encoding: 'utf8', timeout: 60000 });
    expect(r.status, r.stderr).toBe(0);
    expect(r.stdout).toMatch(/PowerShell: 5\.1|PowerShell: [67]\./);
    expect(r.stdout).toMatch(/Python: +(Python 3\.1[0-3]|none of 3\.10-3\.13 found)/);
    expect(r.stderr).not.toMatch(/No suitable Python runtime found/);
  }, 70000);
});
