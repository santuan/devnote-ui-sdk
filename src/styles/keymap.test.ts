import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Guards DESIGN.md › Command menu and keymap. The keycap is the only place a
// shortcut is written, and it is written twice: once in the palette, once in the
// keymap editor. It has no DOM test here, so the stylesheet is the evidence:
//   - a keycap is monospaced, so `Ctrl+K` and `Ctrl+/` are the same width and the
//     chips read as a column instead of as text;
//   - the editor's keys hold one measure, so the chips and the controls beside
//     them never step from row to row.
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')

/** The declarations of a selector's own block, or a failure naming it. */
function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const found = new RegExp(`(?:^|\\n)${escaped} \\{([\\s\\S]*?)\\n\\}`).exec(css)

  expect(found, `${selector} has no block in src/styles/app.css`).not.toBeNull()
  return found![1]!
}

describe('keycap', () => {
  test('is set in the mono face, and the face is declared once', () => {
    expect(block('.binding-key')).toContain('font-family: var(--font-mono)')
    // The stack lives in `:root`, not repeated per consumer.
    expect(css.match(/--font-mono:/g)).toHaveLength(1)
  })

  test('keeps tabular figures for the fallback face', () => {
    expect(block('.binding-key')).toContain('font-variant-numeric: tabular-nums')
  })
})

describe('keymap columns', () => {
  test('the keys hold one measure and end before the controls', () => {
    const row = block('.keymap-row')

    expect(row).toContain('minmax(9rem, 1fr)')
    // A definite measure is what stops the column from stepping per chord; a
    // longer chord may still take the room it needs.
    expect(row).toContain('minmax(6rem, max-content)')
    expect(block('.keymap-row .binding-keys')).toContain('justify-content: flex-end')
  })
})
