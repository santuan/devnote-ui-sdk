import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// The PWA/browser chrome follows the app surface: white by default and the
// dark --surface (#121212) when the device prefers dark. The manifest has no
// media queries, so the paired meta theme-color tags carry the switch.
const root = readFileSync(new URL('../routes/__root.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')

describe('PWA theme color', () => {
  test('declares a light default and a dark app-surface override', () => {
    expect(root).toContain("{ name: 'theme-color', content: '#ffffff' }")
    expect(root).toContain("content: '#121212'")
    expect(root).toContain("media: '(prefers-color-scheme: dark)'")
    const dark = /@media \(prefers-color-scheme: dark\)\s*\{([\s\S]*?)\n\}/.exec(css)?.[1] ?? ''
    expect(dark).toContain('--surface: #121212;')
  })
})
