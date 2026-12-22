import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Guards DESIGN.md › Components: the panel's view tabs are 2rem icon squares in
// its own row, their ink lands on the gutter, they share the pane header's line,
// and the startup shell reserves the same boxes. A tab has no close control: the
// views always exist, and the panel's own close is the row's last action.
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')
const component = readFileSync(new URL('../components/panel-tabs.tsx', import.meta.url), 'utf8')
const notesApp = readFileSync(new URL('../components/notes-app.tsx', import.meta.url), 'utf8')
const notePanes = readFileSync(new URL('../components/note-panes.tsx', import.meta.url), 'utf8')
const startup = readFileSync(new URL('../routes/index.tsx', import.meta.url), 'utf8')

/** The body of the first rule whose selector is exactly `selector`. */
function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's').exec(css)
  expect(match, `${selector} is not in src/styles/app.css`).not.toBeNull()
  return match![1]!
}

/** Everything inside the `@media (hover: hover) and (pointer: fine)` blocks. */
function hoverBlocks(source: string): string {
  const header = '@media (hover: hover) and (pointer: fine) {'
  const bodies: string[] = []
  let start = source.indexOf(header)

  while (start !== -1) {
    const open = source.indexOf('{', start)
    let depth = 0
    for (let at = open; at < source.length; at += 1) {
      if (source[at] === '{') depth += 1
      else if (source[at] === '}') {
        depth -= 1
        if (depth === 0) {
          bodies.push(source.slice(open, at + 1))
          break
        }
      }
    }
    start = source.indexOf(header, start + 1)
  }

  return bodies.join('\n')
}

describe('panel tabs', () => {
  test('a tab is the 2rem square the startup shell reserves', () => {
    expect(block('.panel-tab')).toMatch(/width:\s*2rem;/)
    expect(block('.panel-tab')).toMatch(/height:\s*2rem;/)
    // The startup shell paints the same element, so the swap cannot resize it.
    expect(startup).toContain('panel-tab panel-tab-ghost')
  })

  test('the glyph, not the box, lands on the panel gutter', () => {
    expect(block('.panel-leading')).toMatch(/margin-inline-start:\s*-0\.5rem;/)
    expect(block('.panel-list-row')).toMatch(/margin-inline-start:\s*-0\.5rem;/)
    expect(block('.panel-tab-group')).not.toContain('margin-inline-start')
  })

  test('the identity and panel actions own the top row, the list controls and status the next', () => {
    const panelTabs = component.slice(component.indexOf('export function PanelTabs'))
    const topStart = panelTabs.indexOf('class="panel-tabs"')
    const listStart = panelTabs.indexOf('class="panel-list-row"')
    const top = panelTabs.slice(topStart, listStart)
    const list = panelTabs.slice(listStart)
    const views = list.indexOf('class="panel-views"')
    const tabs = list.indexOf('class="panel-tab-group"')
    const status = list.indexOf('props.status')

    expect(topStart).toBeGreaterThan(-1)
    expect(listStart).toBeGreaterThan(topStart)
    expect(top).toContain('props.leading')
    expect(top).toContain('class="panel-tab-actions"')
    expect(top).not.toContain('class="panel-views"')
    expect(panelTabs).not.toContain('props.workspaces')
    expect(views).toBeGreaterThan(-1)
    expect(tabs).toBeGreaterThan(views)
    expect(status).toBeGreaterThan(tabs)
    expect(panelTabs, 'the hardcoded logo came back').not.toContain('<Logo')
    expect(block('.panel-list-row')).toMatch(/justify-content:\s*space-between;/)
    // Both chrome rows own the same inline-end inset: the close and the status
    // end on one line instead of the close touching the panel or drawer edge.
    expect(block('.panel-tabs')).toMatch(/padding-inline-end:\s*0\.5rem;/)
    expect(block('.panel-list-row')).toMatch(/padding-inline-end:\s*0\.5rem;/)
    expect(block('.panel-views')).toMatch(/gap:\s*0\.5rem;/)
    expect(block('.panel-tab-actions')).toMatch(/margin-inline-start:\s*auto;/)
  })

  test('the logo toggle is a 2rem square around a square logo, and hover/focus swaps in the panel icon', () => {
    const toggle = block('.panel-logo-toggle')
    expect(toggle).toMatch(/width:\s*2rem;/)
    expect(toggle).toMatch(/height:\s*2rem;/)
    expect(toggle).toMatch(/border:\s*0;/)

    expect(block('.panel-logo')).toMatch(/width:\s*1\.75rem;/)
    expect(block('.panel-logo')).toMatch(/height:\s*1\.75rem;/)
    expect(block('.panel-logo')).toMatch(/opacity:\s*1;/)
    expect(block('.panel-logo')).toMatch(
      /transition:\s*opacity var\(--duration-quick\) var\(--ease\);/,
    )
    expect(block('.panel-logo-icon')).toMatch(/opacity:\s*0;/)
    expect(block('.panel-logo-icon')).toMatch(
      /transition:\s*opacity var\(--duration-quick\) var\(--ease\);/,
    )

    expect(css).toMatch(/\.panel-logo-toggle:focus-visible\s+\.panel-logo-icon\s*\{[^}]*opacity:\s*1/)
    expect(css).toMatch(/\.panel-logo-toggle:focus-visible\s+\.panel-logo\s*\{[^}]*opacity:\s*0/)

    const hover = hoverBlocks(css)
    expect(hover).toMatch(/\.panel-logo-toggle:hover\s+\.panel-logo-icon\s*\{[^}]*opacity:\s*1/)
    expect(hover).toMatch(/\.panel-logo-toggle:hover\s+\.panel-logo\s*\{[^}]*opacity:\s*0/)
    // The remounted toggle carries the hover face only while the pointer is
    // still on it, and that hook is gated behind the same fine-pointer media.
    expect(hover).toMatch(
      /\.panel-logo-toggle\[data-hover\]\s+\.panel-logo-icon\s*\{[^}]*opacity:\s*1/,
    )
    expect(hover).toMatch(
      /\.panel-logo-toggle\[data-hover\]\s+\.panel-logo\s*\{[^}]*opacity:\s*0/,
    )
    expect(hover).not.toMatch(/\.panel-logo-toggle(?::hover|\[data-hover\])\s*\{[^}]*border-color/)
    expect(hover).toMatch(/\.panel-logo-toggle\[data-hover\]\s+\.panel-logo\s*\{[^}]*transition:\s*none/)
    expect(hover).toMatch(
      /\.panel-logo-toggle\[data-hover\]\s+\.panel-logo-icon\s*\{[^}]*transition:\s*none/,
    )

    expect(component).toContain("setAttribute('data-hover'")
    expect(component).toContain("removeAttribute('data-hover')")
    expect(component).toContain("(hover: hover) and (pointer: fine)")

    expect(component).toContain('<Logo class="panel-logo" />')
    expect(component).toContain('<Icon name="panel-left" class="panel-logo-icon" />')
  })

  test("the logo's pointer handlers compose with the tooltip trigger part", () => {
    const panelToggle = component.slice(
      component.indexOf('export function PanelToggle'),
      component.indexOf('type PanelTabsProps'),
    )
    const trigger = panelToggle.slice(
      panelToggle.indexOf('<TooltipTrigger'),
      panelToggle.indexOf('render={(part)'),
    )
    const toggle = panelToggle.slice(
      panelToggle.indexOf('<Toggle'),
      panelToggle.indexOf('</Toggle>'),
    )

    expect(trigger).not.toContain('onPointerEnter=')
    expect(trigger).toContain('ref={(element) => {')
    expect(toggle).not.toContain('ref={')
    expect(toggle).toContain('{...part}')
    for (const event of ['Enter', 'Move', 'Down', 'Leave']) {
      expect(panelToggle).toContain(`trigger.onPointer${event}?.(event)`)
      expect(toggle).toContain(`onPointer${event}={(event) => {`)
    }
    expect(toggle.match(/samplePointer\(event\)/g)).toHaveLength(3)
    expect(toggle).toContain("removeAttribute('data-hover')")
    expect(panelToggle).toContain("props.pressed ? t('panel.hide') : t('panel.show')")
  })

  test('one panel toggle is mounted at a time', () => {
    expect(component.match(/data-testid="notes-toggle"/g)).toHaveLength(1)
    expect(component).toContain("aria-label={t('panel.identity')}")
    expect(component).toContain("t('panel.hide')")
    expect(component).toContain("t('panel.show')")
    expect(component.match(/name="panel-left"/g) ?? []).toHaveLength(1)
    // Focus mode pins the only toggle at the top-left on desktop; stacked pins
    // it to the window's bottom-left corner while the drawer is closed. The
    // sidebar keeps a spacer in Focus, and the pane header drops its toggle.
    expect(notesApp).toContain('class="focus-logo">{panelToggle()}</div>')
    expect(notesApp).toContain('class="mobile-logo">{panelToggle()}</div>')
    expect(notesApp).toContain('class="panel-logo-spacer"')
    expect(notesApp).toContain('leading={')
    expect(notesApp).toContain("collapsed() && layout() !== 'focus'")
    expect(notesApp).toContain("panelToggle('pane-panel-toggle')")
    expect(notesApp).not.toContain("(stacked() && !mobileSidebarOpen() && layout() !== 'focus')")
    expect(notePanes).toContain('panelToggle={panelToggleFor(paneId)}')
    const toggleFor = notePanes.slice(
      notePanes.indexOf('const panelToggleFor'),
      notePanes.indexOf('const handles'),
    )
    expect(toggleFor).not.toContain('props.stacked()')
    expect(toggleFor).not.toContain('activePaneId')
    expect(notePanes).toContain('{props.panelToggle}')
    expect(block('.pane-panel-toggle')).toMatch(/margin-inline-start:\s*-0\.5rem;/)
    // The collapsed logo keeps a group gap before the note tabs, never a
    // quarter-rem that glued them to the identity switch.
    expect(block('.pane-panel-toggle')).toMatch(/margin-inline-end:\s*0\.75rem;/)
  })

  test('the row sits on the pane header line', () => {
    // The pane header starts its content at 0.5rem while the sidebar insets by
    // the gutter; the strip closes that difference so the icons and the note
    // tabs share one line.
    expect(block('.panel-tabs')).toMatch(/margin-block-start:\s*-0\.5rem;/)
  })

  test('the current view keeps the border the pane tab uses', () => {
    expect(block(".panel-tab[aria-pressed='true']")).toContain('border-color: var(--ink)')
  })

  test('a tab has no close control', () => {
    expect(component).not.toContain('aria-label={`Close')
    expect(component).not.toContain('name="x"')
    expect(component).toContain('aria-pressed=')
  })

  test('the saved workspaces selector sits beside Settings in the top row, and the close is its last action', () => {
    const panel = notesApp.slice(notesApp.indexOf('<PanelTabs'))
    const workspaces = panel.indexOf('workspaces={')
    const actions = panel.indexOf('actions={')
    const selector = panel.indexOf('<SavedWorkspacesControl')
    const newFolder = panel.indexOf('testid="new-folder"')
    const settings = panel.indexOf("label={t('app.settings')}")
    const close = panel.indexOf("label={t('panel.close')}")

    expect(workspaces).toBe(-1)
    expect(selector).toBeGreaterThan(actions)
    expect(selector).toBeLessThan(settings)
    expect(newFolder).toBe(-1)
    expect(settings).toBeGreaterThan(actions)
    expect(close).toBeGreaterThan(settings)
    // The controls keep the same 2rem box, so the row does not change height.
    expect(block('.panel-tab-actions')).toMatch(/gap:\s*0\.5rem;/)
  })

  test('the startup reserves the two rows, their actions and the status slot', () => {
    const top = startup.slice(
      startup.indexOf('class="panel-tabs"'),
      startup.indexOf('class="panel-list-row"'),
    )
    const topActions = top.slice(top.indexOf('class="panel-tab-actions"'))
    expect(topActions.slice(0, topActions.indexOf('</div>')).match(/panel-tab panel-tab-ghost/g))
      .toHaveLength(3)

    const listRow = startup.slice(startup.indexOf('class="panel-list-row"'))
    const views = listRow.slice(
      listRow.indexOf('class="panel-views"'),
      listRow.indexOf('data-testid="db-loading"'),
    )
    const groupStart = views.indexOf('class="panel-tab-group"')
    const groupEnd = views.indexOf('</div>', groupStart)
    const group = views.slice(groupStart, groupEnd)
    expect(group).toContain('<For each={hint.tabs}>')
    expect(group.match(/panel-tab panel-tab-ghost/g)).toHaveLength(1)
    // The selector is one of the hint.tabs ghosts, so no extra ghost sits
    // beside the group.
    expect(views.slice(groupEnd)).not.toContain('panel-tab-ghost')
    expect(listRow.indexOf('class="hint panel-status"')).toBeGreaterThan(
      listRow.indexOf('class="panel-views"'),
    )
    expect(listRow).toContain('data-testid="db-loading"')
  })

  test('the startup reserves the square logo control with its logo before the saved tabs', () => {
    const leading = startup.slice(
      startup.indexOf('panel-leading'),
      startup.indexOf('panel-tab-actions'),
    )
    expect(leading.match(/panel-tab-ghost/g)).toHaveLength(1)
    expect(leading).toContain('panel-logo-toggle')
    expect(leading, 'a separate toggle ghost came back').not.toMatch(/panel-tab panel-tab-ghost/)
    expect(leading).toContain('<Logo class="panel-logo" />')
  })

  test('the order is a drag on the tab, not a button of its own', () => {
    expect(component).toContain('onPointerDown')
    expect(component).toContain('setPointerCapture')
  })
})
