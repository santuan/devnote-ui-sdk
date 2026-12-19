import { defineConfig } from '@playwright/test'

/**
 * Browser tests run against the production preview, because the startup split
 * (dynamic notes app, database, editor) only exists in the built bundle. They
 * use the Chrome already installed on the machine; no browser download.
 */
export default defineConfig({
  testDir: './e2e',
  timeout: 30_000,
  fullyParallel: false,
  workers: 1,
  use: {
    baseURL: 'http://127.0.0.1:4173',
    channel: 'chrome',
    // Route-gating tests need the real network for chunks; the PWA spec opts
    // back in for its offline reload.
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  webServer: {
    // Never reuse a server: a preview left on the port can serve an older build
    // and silently pass or fail the wrong bundle. The strict port makes that a
    // clear startup failure instead of a different port.
    command: 'pnpm build && pnpm preview --port 4173 --strictPort',
    url: 'http://127.0.0.1:4173',
    reuseExistingServer: false,
    timeout: 120_000,
  },
})
