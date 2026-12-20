/**
 * Cross-platform lookups for the e2e scripts: a Chromium browser, a working Python
 * (on Windows `python3` is usually the Microsoft Store stub, which exits 9009), and the
 * backend virtual-env interpreter (`Scripts\python.exe` on Windows, `bin/python` elsewhere).
 */
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';

const WIN = process.platform === 'win32';

export function findChrome() {
  if (process.env.CHROME_PATH) return process.env.CHROME_PATH;
  const pf = [process.env['PROGRAMFILES'], process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA].filter(Boolean);
  const candidates = WIN
    ? pf.flatMap((p) => [join(p, 'Google/Chrome/Application/chrome.exe'), join(p, 'Microsoft/Edge/Application/msedge.exe')])
    : process.platform === 'darwin'
      ? ['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome', '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge', '/Applications/Chromium.app/Contents/MacOS/Chromium']
      : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser', '/usr/bin/microsoft-edge'];
  const found = candidates.find((c) => existsSync(c));
  if (!found) throw new Error(`No Chrome/Edge found. Set CHROME_PATH. Looked in:\n  ${candidates.join('\n  ')}`);
  return found;
}

/** [command, ...prefixArgs] of a Python 3 that actually runs. */
export function findPython() {
  const tries = [
    ...(process.env.PYTHON ? [[process.env.PYTHON]] : []),
    ...(WIN ? [['py', '-3'], ['python'], ['python3']] : [['python3'], ['python']]),
  ];
  for (const t of tries) {
    const r = spawnSync(t[0], [...t.slice(1), '-c', 'import sys; print(sys.version_info[0])'], { encoding: 'utf8' });
    if (r.status === 0 && r.stdout.trim() === '3') return t;
  }
  throw new Error('No working Python 3 found (set PYTHON). On Windows the "python3" App Execution Alias is only a Store stub.');
}

export function backendPython(root) {
  const venv = WIN ? join(root, 'backend', '.venv', 'Scripts', 'python.exe') : join(root, 'backend', '.venv', 'bin', 'python');
  if (existsSync(venv)) return [venv];
  return findPython();
}
