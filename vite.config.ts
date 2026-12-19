import { defineConfig } from 'vite'
import { tanstackStart } from '@tanstack/solid-start/plugin/vite'
import solid from '@solidjs/vite-plugin'

export default defineConfig({
  server: {
    port: 3000,
  },
  resolve: {
    tsconfigPaths: true,
    // `@tanstack/db` is imported directly, so it must be a direct dependency:
    // as a transitive-only dependency pnpm leaves a hard-linked directory at
    // `node_modules/@tanstack/db` while the persistence packages read their own
    // copy under `.pnpm/`, and Rolldown keys modules by path. Two module copies
    // mean two `Symbol()` identities, so a persisted transaction never sees its
    // own accepted receipt and every write hangs. The dedupe is the guard: it
    // keeps one identity even if the dependency graph changes again.
    dedupe: ['@tanstack/db', '@tanstack/db-ivm'],
  },
  plugins: [
    tanstackStart({
      spa: {
        enabled: true,
      },
    }),
    solid({ ssr: true }),
  ],
  optimizeDeps: {
    exclude: [
      '@ui-sdk/core',
      '@tanstack/browser-db-sqlite-persistence',
      '@journeyapps/wa-sqlite',
    ],
  },
})
