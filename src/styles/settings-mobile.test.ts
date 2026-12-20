import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Guards the settings dialog's phone layout: a bottom sheet with its tabs
// stacked above the panel, scrolling panels, wrapped actions and keymap rows
// whose buttons stay together. The behavior lives in the sheet and in the
// stylesheet, so these rules are the evidence.
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')
const dialog = readFileSync(new URL('../components/settings-dialog.tsx', import.meta.url), 'utf8')
const notesApp = readFileSync(new URL('../components/notes-app.tsx', import.meta.url), 'utf8')

function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const found = new RegExp(`(?:^|\\n)${escaped} \\{([\\s\\S]*?)\\n\\}`).exec(css)
  expect(found, `${selector} has no block in src/styles/app.css`).not.toBeNull()
  return found![1]!
}

describe('settings on a phone', () => {
  test('presents as a bottom sheet on small touch screens and stacks its tabs', () => {
    expect(dialog).toMatch(/<Dialog[\s\S]{0,160}presentation="auto"/)
    expect(dialog).toContain("orientation={props.compact ? 'horizontal' : 'vertical'}")
    expect(notesApp).toContain('compact={viewport().width <= 640}')
    const sheet = block(".settings-dialog[data-presentation='sheet']")
    expect(sheet).toMatch(/width:\s*100%;/)
    expect(sheet).toContain('--available-height')
    expect(sheet).toContain('safe-area-inset-bottom')
    const horizontal = block(".settings-tabs[data-orientation='horizontal']")
    expect(horizontal).toContain('grid-template-columns: minmax(0, 1fr)')
    expect(horizontal).toContain('grid-template-rows: auto minmax(0, 1fr)')
    expect(css).toMatch(
      /\.settings-tabs\[data-orientation='horizontal'\] \[data-slot='tabs-tab'\] \{\s*white-space: nowrap;/,
    )
  })

  test('the data panel scrolls and long actions wrap inside the sheet', () => {
    expect(dialog).toMatch(/<TabsPanel value="data"[\s\S]{0,240}<ScrollArea/)
    expect(block('.dialog-actions')).toContain('flex-wrap: wrap')
    expect(css).toMatch(
      /\.settings-dialog \.dialog-actions \[data-slot='button'\],[^{]*\{[^}]*white-space: normal;/,
    )
  })

  test('keymap rows keep the two buttons together under the name and keys', () => {
    expect(block('.keymap-actions')).toContain('display: flex')
    expect(css).toMatch(
      /@media \(max-width: 40rem\) \{[\s\S]*?\.keymap-actions \{\s*grid-column: 1 \/ -1;/,
    )
  })

  test('the lazy settings chunk answers a slow press before it arrives', () => {
    expect(notesApp).toContain('class="settings-loading"')
    expect(notesApp).toContain("t('settings.loading')")
    expect(notesApp).toContain('fallback={<Show when={settingsOpen()}><SettingsLoading /></Show>}')
  })
})
