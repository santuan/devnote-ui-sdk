import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Guards the startup skeleton's measured boxes: the empty pane, its centred
// "New note" control and the status line are sized to the loaded UIs they are
// replaced by, and the hint script applies the saved layout before first paint.
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')
const startup = readFileSync(new URL('../routes/index.tsx', import.meta.url), 'utf8')

function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's').exec(css)
  expect(match, `${selector} is not in src/styles/app.css`).not.toBeNull()
  return match![1]!
}

describe('startup skeleton', () => {
  test('it paints the same active empty pane the loaded app starts with', () => {
    expect(startup).toContain('class="workspace-layout"')
    expect(startup).toContain('class="pane pane-skeleton"')
    expect(startup).toContain('data-active=""')
    expect(startup).toContain('data-placement="column"')
    expect(startup).toContain('class="pane-header startup-pane-header"')
    expect(startup).toContain('class="panel-logo-toggle panel-tab-ghost pane-panel-toggle"')
    expect(startup).toContain('class="pane-panels"')
    expect(startup).toContain('class="pane-empty-actions"')
    expect(startup).toContain('class="pane-empty pane-empty-ghost"')
    expect(startup).toContain('class="pane-empty-action pane-empty-ghost"')
    expect(startup).toContain('class="pane-empty-label"')
    expect(startup).toContain("t('app.searchNotes')")
    expect(startup).toContain("t('app.settings')")
    // Same data-slot as the loaded Button so the shared ui-sdk button CSS
    // measures the ghost box, without importing the ui-sdk kernel first paint.
    expect(startup).toContain('data-slot="button"')
    expect(startup).not.toContain("@ui-sdk/solid/button")
    // The old canvas hint had no pane box to replace and jumped on the swap.
    expect(startup).not.toContain('<p class="hint">Opening your notes…</p>')
  })

  test('the skeleton pane grows to the canvas and keeps the loaded empty button measure', () => {
    expect(block('.pane-skeleton')).toMatch(/flex:\s*1 1 0%;/)
    expect(block('.pane-empty-ghost')).toMatch(/pointer-events:\s*none;/)
    expect(block('.pane-empty-ghost')).toMatch(/cursor:\s*default;/)
    expect(block('.pane-empty-ghost .pane-empty-label')).toMatch(/visibility:\s*hidden;/)
  })

  test('the pane header reserves its tab height from the start and collapses to the toggle', () => {
    expect(block('.pane-header')).toMatch(/box-sizing:\s*border-box;/)
    expect(block('.pane-header')).toMatch(/min-height:\s*3rem;/)
    expect(block('.startup-pane-header .pane-panel-toggle')).toMatch(/display:\s*none;/)
    expect(block('.shell[data-startup-collapsed] > .sidebar')).toMatch(/display:\s*none;/)
    expect(block('.shell[data-stacked] > .sidebar')).toMatch(/display:\s*none;/)
    expect(
      block(
        '.shell[data-startup-collapsed]:not([data-stacked]) .startup-pane-header .pane-panel-toggle',
      ),
    ).toMatch(/display:\s*inline-grid;/)
    expect(startup.indexOf('class="panel-logo-toggle panel-tab-ghost pane-panel-toggle"')).toBeGreaterThan(-1)
  })

  test('the stacked startup shell reserves the fixed bottom-left mobile toggle', () => {
    expect(startup).toContain('class="mobile-logo"')
    const mobile = block('.mobile-logo')
    expect(mobile).toMatch(/display:\s*none;/)
    expect(mobile).toMatch(/position:\s*fixed;/)
    expect(mobile).toMatch(/left:\s*0;/)
    expect(mobile).toMatch(/bottom:\s*0;/)
    expect(mobile).toMatch(/z-index:\s*100;/)
    expect(block('.shell[data-stacked] .mobile-logo')).toMatch(/display:\s*grid;/)
    expect(block('.shell[data-stacked] .focus-logo')).toMatch(/display:\s*none;/)
  })

  test('the status line uses the loaded status width and the view tabs carry their hint identity', () => {
    expect(startup).toContain("t('app.loadingNotes')")
    expect(startup).toContain('data-tab={tab}')
    // "Loading notes…" measures 112.5px at the app's 0.875rem hint size, the
    // same width as "ready · 0 notes".
    expect(block('.panel-status')).toMatch(/display:\s*flex;/)
  })

  test('the stacked startup shell paints the full canvas with the fixed bottom-left toggle and no sidebar track', () => {
    expect(startup).toContain('viewport > 0 && viewport <= STACK_BELOW')
    expect(startup).toContain('stacked || hint.collapsed')
    expect(startup).toContain("data-startup-collapsed={stacked || hint.collapsed ? '' : undefined}")
    expect(startup).toContain('data-stacked={stacked || undefined}')
    expect(startup).toContain('{!stacked && !hint.collapsed ? (')
    // Stacked, the panel is an offcanvas drawer in the loaded app, so the startup
    // shell never reserves a sidebar box (which would jump on the swap).
    expect(startup).not.toContain('@ui-sdk/solid/drawer')
  })

  test('the hint script applies layout, width, collapse, stacking and tab order before the app loads', () => {
    expect(startup).toContain("shell.setAttribute('data-layout', layout)")
    expect(startup).toContain("shell.setAttribute('data-startup-collapsed', '')")
    expect(startup).toContain("shell.setAttribute('data-stacked', '')")
    expect(startup).toContain('shell.style.gridTemplateColumns')
    expect(startup).toContain('shell.style.gridTemplateRows = \'minmax(0,1fr)\'')
    expect(startup).toContain("shell.style.gridTemplateAreas = \"'canvas'\"")
    expect(startup).toContain('viewport <= 960')
    expect(startup).toContain("hint.layout === 'focus'")
    expect(startup).toContain('hint.focusWidth')
    expect(startup).toContain("workspace.setAttribute('data-focus', '')")
    expect(startup).toContain("group.querySelectorAll('[data-tab]')")
    expect(startup).toContain("button.setAttribute('aria-pressed', tab === view ? 'true' : 'false')")
  })
})
