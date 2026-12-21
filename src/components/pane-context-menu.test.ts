import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// No DOM test runs in this project, so the pane's source is the evidence that
// an empty pane is not a note body: it renders outside the Menu, so a
// right-click there opens nothing instead of a menu whose entries would all be
// dead.
const panes = readFileSync(new URL('./note-panes.tsx', import.meta.url), 'utf8')
const editor = readFileSync(new URL('./note-editor.tsx', import.meta.url), 'utf8')

describe('the pane context menu', () => {
  test('an empty pane renders no context menu at all', () => {
    const fallback = /fallback=\{\s*<div class="pane-panels">([\s\S]*?)<\/div>\s*\}/.exec(
      panes,
    )

    expect(fallback, 'the empty state is not a plain panel body').not.toBeNull()
    expect(fallback![1]).toContain('data-testid="empty-pane"')
    expect(fallback![1]).not.toContain('Menu')
  })

  test('a pane holding a note opens the editor menu from its own data', () => {
    expect(panes).toContain('items={noteMenuItems()}')
    // The menu renders its own content (for `finalFocus`), so the data items
    // have to be placed inside it; without this line the menu opens empty.
    expect(panes).toContain('<MenuItems items={noteMenuItems()} />')
    expect(panes).toContain('onAction={(value) => runNoteMenuAction(activeEditor(), value)}')
    // The hints are display-only: the editor keymap owns those keys, so the
    // data menu must not register them globally while closed.
    expect(panes).toContain('itemShortcuts={false}')
    expect(panes).toContain('data-testid="note-context"')
    // The items live in one array the ui-sdk renders; a hand-written MenuItem
    // here would be a second, drifting copy of the same actions.
    expect(panes).not.toContain('<MenuItem value="insert-image"')
  })

  test('a tab can float itself from its own menu', () => {
    // The tab is what moves, so a drag is not the only way to detach it: the
    // menu entry goes through the same model operation the drag ends in.
    expect(panes).toContain('<MenuItem value="float">{t(\'note.tabMenuFloat\')}</MenuItem>')
    expect(panes).toContain("else if (action === 'float') floatTab(id)")
    expect(panes).toContain('props.workspace.moveNoteToFloating(props.paneId, id, at)')
    // It lands over the pane it came from, not at a cascade origin elsewhere.
    expect(panes).toMatch(/box\.left \+ 48/)
  })

  test('the menu hands the focus back to the note that owns it', () => {
    expect(panes).toContain(
      'finalFocus={() => activeFile() === null ? activeEditor()?.view.dom : undefined}',
    )
  })

  test('the note body leaves touch selection and the browser context menu alone', () => {
    // On touch the note body must behave like the browser's own editable
    // surface: a long press selects words and opens the system menu, never our
    // hold menu or a caret moved by its own contextmenu handler.
    expect(panes).toContain('touch="native"')
    expect(panes).not.toContain('onContextMenu={(event) => event.preventDefault()}')
    expect(editor).toContain('touchPressAt')
    expect(editor).toContain('performance.now() - touchPressAt < TOUCH_CONTEXT_WINDOW_MS')
    expect(editor).toContain("pointerType === 'touch' ||")
  })

  test('a stacked header button opens the note menu as the mobile way in', () => {
    expect(panes).toContain('data-testid="note-menu-button"')
    expect(panes).toContain("class=\"pane-note-menu\"")
    expect(panes).toContain('<Icon name="ellipsis-vertical" />')
    expect(panes).toContain("aria-label={t('note.menuButton')}")
    expect(panes).toContain("<TooltipContent>{t('note.menuButton')}</TooltipContent>")
    expect(panes).toContain('props.stacked() &&')
    expect(panes).toContain('isActive() &&')
    expect(panes).toContain('notes().length > 0 &&')
    expect(panes).toContain('activeFile() === null')
    expect(panes).toContain('void noteMenu.open({ anchor: noteMenuButton })')
    // The button rests with the header actions after the tab strip, before
    // the focus-exit clearance the switcher keeps as the last control.
    const navEnd = panes.indexOf('</nav>')
    const button = panes.indexOf('data-testid="note-menu-button"')
    const switcher = panes.indexOf('data-testid="pane-switcher"')
    const minimize = panes.indexOf('data-testid="minimize-pane"')
    expect(button).toBeGreaterThan(navEnd)
    expect(button).toBeLessThan(switcher)
    expect(button).toBeLessThan(minimize)
  })

  test('a tab can move to the main pane or open a new pane from its own menu', () => {
    // Two destinations, named for what they do: pin to the workspace's first
    // docked column, or birth a column at the right edge.
    expect(panes).toContain(
      '<MenuItem value="main-pane" disabled={!canMoveToMainPane()}>',
    )
    expect(panes).toContain(
      '<MenuItem value="new-pane" disabled={!canOpenInNewPane()}>',
    )
    expect(panes).toContain("else if (action === 'main-pane') sendToMainPane(id)")
    expect(panes).toContain("else if (action === 'new-pane') openInNewPane(id)")
    expect(panes).toContain('props.workspace.moveNoteToMainPane(props.paneId, id)')
    // The old single "next column" destination is gone.
    expect(panes).not.toContain('Move to the next column')
  })

  test('a tab can close every other tab from its own menu', () => {
    expect(panes).toContain(
      '<MenuItem value="close-others" disabled={!canCloseOtherTabs(id)}>',
    )
    expect(panes).toContain("else if (action === 'close-others')")
    expect(panes).toContain('props.workspace.closeOtherNotes(props.paneId, id)')
    expect(panes).toContain('function canCloseOtherTabs(id: string)')
  })

  test('a floating panel is not offered to float itself', () => {
    // Floating only makes sense from a docked pane, so the item lives behind
    // the same placement check that renders the panel's own chrome.
    expect(panes).toMatch(
      /<Show when=\{placement\(\)\?\.kind !== 'floating'\}>\s*<MenuItem value="float">\{t\('note\.tabMenuFloat'\)\}<\/MenuItem>\s*<\/Show>/,
    )
  })
})
