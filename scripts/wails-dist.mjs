// TanStack Start in SPA mode emits the prerendered shell as `_shell.html`.
// Wails' asset server looks for `index.html` at the root of the embedded
// directory to locate it, so the desktop build writes a copy beside it.
// The copy is build output (`dist/` is ignored); it is never committed.
import { copyFileSync, existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const clientDir = new URL('../dist/client/', import.meta.url)
const shell = fileURLToPath(new URL('_shell.html', clientDir))
const index = fileURLToPath(new URL('index.html', clientDir))

if (!existsSync(shell)) {
  console.error(`Missing ${shell}; run \`pnpm build\` first.`)
  process.exit(1)
}

copyFileSync(shell, index)
console.log('wrote dist/client/index.html from _shell.html')
