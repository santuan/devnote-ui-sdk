import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Guards the sidebar's bottom-sheet menus: the row areas open a controlled menu
// through their own right-click/long-press/context-menu-key handler (a
// MenuContextTrigger menu is always a popover), the menus ask for
// `presentation="auto"`, and the sheet keeps room for the phone's bottom inset.
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')
const app = readFileSync(new URL('../components/notes-app.tsx', import.meta.url), 'utf8')
const area = readFileSync(new URL('../components/context-menu-area.tsx', import.meta.url), 'utf8')
const saved = readFileSync(
  new URL('../components/saved-workspaces-control.tsx', import.meta.url),
  'utf8',
)

function sheetRule(source: string): string {
  const match = /\.sidebar-menu\[data-presentation='sheet'\]\s*\{([^}]*)\}/.exec(source)
  expect(match, 'the sheet safe-area rule is gone').not.toBeNull()
  return match![1] ?? ''
}

describe('the sidebar context menu area', () => {
  test('right-click opens a controlled menu at the pointer, and keyboard opens it at the row', () => {
    expect(area).toContain('event.preventDefault()')
    expect(area).toContain('if (props.disabled) return')
    expect(area).toContain('props.controller.open({ anchor')
    expect(area).toContain('event.button !== 2')
    expect(area).toContain('!event.ctrlKey')
    expect(area).toContain("pointerType !== 'touch'")
    expect(area).toContain("pointerType !== 'pen'")
    expect(area).toContain('{ x: event.clientX, y: event.clientY }')
  })

  test('touch long press uses bindHold the way ui-sdk does and cleans it up', () => {
    expect(area).toContain('bindHold(element, {')
    expect(area).toContain('keys: []')
    expect(area).toContain('disabled: () => !!props.disabled')
    expect(area).toContain("onPress: ({ input }) => input === 'touch'")
    expect(area).toContain('onHold: ({ event }) =>')
    expect(area).toContain('onCleanup(() => stopHold?.())')
  })

  test('touch native mode leaves the browser context menu to the browser', () => {
    expect(area).toContain("touch?: 'hold' | 'native'")
    expect(area).toContain("if (props.touch !== 'native')")
    expect(area).toContain('NATIVE_TOUCH_WINDOW_MS')
    expect(area).toContain("props.touch === 'native' && fromTouch")
    expect(area).toContain("event.pointerType === 'touch' || event.pointerType === 'pen'")
  })
})

describe('the sidebar row menus', () => {
  test('no sidebar row uses MenuContextTrigger any more', () => {
    expect(app).not.toContain('MenuContextTrigger')
    expect(app.match(/<ContextMenuArea/g) ?? []).toHaveLength(3)
    expect(app).toContain('data-testid="folder-context"')
    expect(app).toContain('data-testid="note-context"')
    expect(app).toContain('data-testid="vault-file-context"')
  })

  test('a row controller opens the menu with presentation auto and the shared class', () => {
    expect(app).toContain('const rowMenu = createMenuController()')
    expect(app.match(/controller=\{rowMenu\}/g) ?? []).toHaveLength(6)
    expect(app.match(/presentation="auto"/g) ?? []).toHaveLength(5)
    expect(app).toMatch(/controller=\{listMenu\}[\s\S]{0,80}presentation="auto"/)
    expect(app).toMatch(/controller=\{logoMenu\}[\s\S]{0,120}presentation="auto"/)
    expect(app.match(/class="[^"]*\bsidebar-menu\b[^"]*"/g)?.length ?? 0).toBeGreaterThanOrEqual(4)
    // The saved-workspaces selector keeps ui-sdk's default grouped popover at
    // every width; its menu does not ask for sheet presentation.
    expect(saved).not.toContain('presentation="auto"')
    expect(saved).not.toContain('sidebar-menu')
  })

  test('each row menu names the row it acts on', () => {
    expect(app).toContain("t('note.menuAria'")
    expect(app).toContain("t('folder.menuAria'")
    expect(app).toContain("t('vault.menuAria'")
    expect(app).toContain("t('panel.listMenuAria'")
  })

  test('the collapsed logo sheet shows each action label, not just its icon', () => {
    expect(app.match(/<span class="panel-logo-label">/g) ?? []).toHaveLength(3)
    expect(app).toContain("{t('app.searchNotes')}</span>")
    expect(app).toContain("{t('settings.saved.regionAria')}</span>")
    expect(app).toContain("{t('app.settings')}</span>")
    expect(css).toMatch(/\.panel-logo-label \{\s*display: none;\s*\}/)
    expect(css).toMatch(
      /\.panel-logo-menu\[data-presentation='sheet'\] \.panel-logo-label \{\s*display: inline;\s*\}/,
    )
    const sheetAction =
      /\.panel-logo-menu\[data-presentation='sheet'\] \.panel-logo-action \{([^}]*)\}/.exec(css)?.[1] ??
      ''
    expect(sheetAction).toContain('justify-content: flex-start')
    expect(sheetAction).toContain('width: 100%')
    expect(sheetAction).toContain('padding-inline: calc(var(--ui-spacing) * 2)')
  })
})

describe('sheet safe-area styling', () => {
  test('the sheet keeps room for the phone bottom inset, leaving the rest to ui-sdk', () => {
    const rule = sheetRule(css)

    expect(rule).toContain(
      'padding-bottom: max(calc(var(--ui-spacing) * 1), env(safe-area-inset-bottom));',
    )
    expect(rule, 'the sheet translation belongs to ui-sdk').not.toContain('translate')
  })

  test('the note body context menu sheet also keeps the bottom safe area', () => {
    const match = /\.note-menu\[data-presentation='sheet'\]\s*\{([^}]*)\}/.exec(css)
    expect(match?.[1]).toContain(
      'padding-bottom: max(calc(var(--ui-spacing) * 1), env(safe-area-inset-bottom));',
    )
  })

  test('the check rejects a sheet without the safe-area padding', () => {
    expect(sheetRule(".sidebar-menu[data-presentation='sheet'] {\n  padding: 0;\n}")).not.toContain(
      'safe-area-inset-bottom',
    )
  })
})
