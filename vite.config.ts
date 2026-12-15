import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig, type Plugin } from 'vite'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'

/**
 * Writes dist/sw.js from src/pwa/sw-template.js with the list of files to precache
 * (everything in dist except the on-demand hand-tracking files and source maps) and a
 * version hash of their contents, so every build that changes a file ships a new
 * service worker (Phase 12, §42).
 */
function serviceWorker(): Plugin {
  let outDir = 'dist'
  return {
    name: 'fretboard-live-sw',
    apply: 'build',
    configResolved(c) { outDir = c.build.outDir },
    closeBundle() {
      const files: string[] = []
      const walk = (d: string) => {
        for (const f of readdirSync(d)) {
          const p = join(d, f)
          if (statSync(p).isDirectory()) walk(p)
          else files.push(relative(outDir, p).split(sep).join('/'))
        }
      }
      walk(outDir)
      const precache = files.filter((f) => !f.startsWith('vision/') && f !== 'sw.js' && !f.endsWith('.map')).sort()
      const h = createHash('sha256')
      for (const f of precache) h.update(f).update(readFileSync(join(outDir, f)))
      const version = h.digest('hex').slice(0, 12)
      const tpl = readFileSync('src/pwa/sw-template.js', 'utf8')
      writeFileSync(join(outDir, 'sw.js'), tpl.replace("'__VERSION__'", JSON.stringify(version)).replace('= __PRECACHE__;', `= ${JSON.stringify(['./', ...precache], null, 1)};`))
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss(), serviceWorker()],
  worker: { format: 'es' },
  test: {
    include: ['src/tests/**/*.test.ts'],
    environment: 'node',
  },
} as never)
