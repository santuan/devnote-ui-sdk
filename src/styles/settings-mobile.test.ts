import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Guards the settings dialog's phone layout: a bottom sheet with its tabs
// stacked above the panel, scrolling panels, wrapped actions, and the desktop-only
// Keys tab and Focus layout left out of the compact sheet. The behavior lives
// in the sheet and in the stylesheet, so these rules are the evidence.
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
    expect(notesApp).toContain('compact={settingsCompact()}')
    expect(notesApp).toContain("tab === 'keys' && settingsCompact() ? 'workspace' : tab")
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

  test('the compact sheet leaves out the Focus layout and the Keys tab', () => {
    expect(dialog).toMatch(
      /<Show when=\{!props\.compact\}>\s*<TabsTab value="keys">\{t\('settings\.tab\.keys'\)\}<\/TabsTab>/,
    )
    expect(dialog).toMatch(
      /<Show when=\{!props\.compact\}>\s*<TabsPanel value="keys" class="settings-panel">/,
    )
    expect(dialog).toMatch(
      /<Show when=\{!props\.compact\}>\s*<section>\s*<h3>\{t\('settings\.workspaceLayout'\)\}<\/h3>/,
    )
    expect(dialog).toContain(
      "if (compact && tab === 'keys') props.onTabChange('workspace')",
    )
    expect(block('.keymap-actions')).toContain('display: flex')
  })

  test('the lazy settings chunk answers a slow press before it arrives', () => {
    expect(notesApp).toContain('class="settings-loading"')
    expect(notesApp).toContain("t('settings.loading')")
    expect(notesApp).toContain('fallback={<Show when={settingsOpen()}><SettingsLoading /></Show>}')
  })
})
