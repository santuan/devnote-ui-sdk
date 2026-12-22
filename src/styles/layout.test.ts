import { existsSync, readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Guards the full-window shell. The layout has no DOM test, so these are the
// invariants that keep it from silently overflowing or collapsing: every box in
// the height chain must be allowed to shrink, and the two scrollers must be the
// notes list and the editor surface.
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')
const root = readFileSync(new URL('../routes/__root.tsx', import.meta.url), 'utf8')
const panelTabs = readFileSync(new URL('../components/panel-tabs.tsx', import.meta.url), 'utf8')
const logo = readFileSync(new URL('../components/logo.tsx', import.meta.url), 'utf8')
const notesApp = readFileSync(new URL('../components/notes-app.tsx', import.meta.url), 'utf8')
const notePanes = readFileSync(new URL('../components/note-panes.tsx', import.meta.url), 'utf8')
const startup = readFileSync(new URL('../routes/index.tsx', import.meta.url), 'utf8')

/** One selector's own block, wherever the file declares it. */
function block(source: string, selector: string): string {
  const found = maybeBlock(source, selector)
  expect(found, `${selector} has no rule`).not.toBe('')
  return found
}

/** A selector's block, or nothing when the file does not declare it. */
function maybeBlock(source: string, selector: string): string {
  const start = source.indexOf(`\n${selector} {`)
  if (start === -1) return ''
  const end = source.indexOf('\n}', start)
  expect(end, `${selector} is unterminated`).toBeGreaterThan(start)
  return source.slice(start, end)
}

/** The base rule only: a `@media` override is a deliberate deviation. */
function rule(source: string, selector: string): Map<string, string> {
  const found = new Map<string, string>()
  let current = ''
  let depth = 0

  for (const text of source.split('\n')) {
    const trimmed = text.trim()
    if (trimmed.endsWith('{')) {
      if (trimmed.startsWith('@')) {
        depth += 1
        current = ''
      } else {
        current = trimmed.slice(0, -1).trim()
      }
      continue
    }
    if (trimmed === '}') {
      if (current === '') depth -= 1
      current = ''
      continue
    }
    const match = /^([a-z-]+):\s*([^;]+);?$/.exec(trimmed)
    if (match && depth === 0 && current === selector) found.set(match[1]!, match[2]!.trim())
  }

  return found
}

const SHRINKABLE = [
  '.sidebar',
  '.canvas',
  '.workspace-layout',
  '.pane',
  '.editor-shell',
  '.editor-surface',
  '.notes-scroll',
]

describe('shell', () => {
  test('fills the window and never scrolls the page', () => {
    const shell = rule(css, '.shell')
    const base = block(css, '.shell')

    expect(shell.get('height')).toBe('100dvh')
    expect(shell.get('overflow')).toBe('hidden')
    expect(base).toContain('grid-template-rows: minmax(0, 1fr)')
    expect(base).toContain("'sidebar shell-handle canvas'")
    expect(base).not.toContain("'top'")
  })

  test('the top bar and its storage badge are gone', () => {
    expect(existsSync(new URL('../components/top-bar.tsx', import.meta.url))).toBe(false)
    expect(css).not.toContain('.topbar')
    expect(css).not.toContain('.badge')
    expect(notesApp).not.toContain('TopBar')
    expect(startup).not.toContain('TopBar')
  })

  test('the shell check rejects a scrolling page', () => {
    const source = '.shell {\n  height: 100dvh;\n  overflow: auto;\n}'

    expect(rule(source, '.shell').get('overflow')).toBe('auto')
  })

  test('every box in the height chain can shrink', () => {
    for (const selector of SHRINKABLE) {
      expect(rule(css, selector).get('min-height'), `${selector} needs min-height: 0`).toBe('0')
    }
    expect(rule(css, '.canvas').get('min-width'), '.canvas needs min-width: 0').toBe('0')
  })

  test('the note list scrolls in its scroll area, without its own end gutter', () => {
    const notes = rule(css, '.notes')
    expect(notes.get('padding')).toBe('0')
    expect(notes.get('overflow-y')).toBeUndefined()
    expect(rule(css, '.notes-scroll').get('flex')).toBe('1 1 0%')
    expect(rule(css, '.notes-scroll').get('min-height')).toBe('0')
    expect(rule(css, '.notes-scroll').get('margin-inline-start')).toBe('-0.5rem')
    expect(rule(css, '.note-row').get('padding-inline-start')).toContain('0.5rem')
    expect(rule(css, '.folder-row').get('padding-inline-start')).toContain('0.5rem')
    expect(notesApp).toContain('class="notes-scroll"')
    expect(notesApp).toContain('<ScrollAreaScrollbar orientation="vertical">')
    expect(notesApp).toMatch(/ref=\{\(element\) => \{\s*rowsElement = element/)
  })

  test('only the sidebar and the editor scroll natively', () => {
    expect(rule(css, '.sidebar').get('overflow-y')).toBe('auto')
    expect(rule(css, '.editor-surface').get('overflow-y')).toBe('auto')
  })

  test('the editor chain grows into the pane', () => {
    expect(rule(css, '.editor-shell').get('display')).toBe('flex')
    expect(rule(css, '.editor-shell').get('flex')).toBe('1')
    expect(rule(css, '.editor-shell').get('min-height')).toBe('0')
    expect(rule(css, '.editor-surface').get('flex')).toBe('1')
  })
})

describe('markup and styles agree', () => {
  test('the route error surface keeps its own column', () => {
    expect(rule(css, '.page').get('max-width')).toBeTruthy()
  })

  test('every class the root markup uses has a rule', () => {
    const used = [...root.matchAll(/class="([^"]*)"/g)].flatMap((match) =>
      match[1]!.split(/\s+/).filter(Boolean),
    )

    expect(used.length).toBeGreaterThan(0)
    for (const token of used) {
      expect(new RegExp(`\\.${token}\\b`).test(css), `.${token} has no rule`).toBe(true)
    }
  })
})

describe('page gutter', () => {
  test('the header, the panel and the pane share one inset', () => {
    expect(rule(css, ':root').get('--gutter')).toBe('1rem')

    // The panel's label and the pane's text all start on this line; a private
    // padding on any of them is what breaks the column.
    for (const selector of ['.sidebar', '.pane-header', '.editor-surface']) {
      const padding = rule(css, selector).get('padding')
      expect(padding, `${selector} does not use the gutter`).toContain('var(--gutter)')
    }
    // The editor keeps the gutter on the end too, so a framed block does not
    // run into the splitter.
    expect(rule(css, '.editor-surface').get('padding')).toBe('var(--gutter)')
  })

  test('an icon control sits back by its own inset', () => {
    // A 2rem box around a 1rem glyph carries 0.5rem of its own on each side, so
    // the glyph lands on the gutter only when the box is pulled back by it.
    expect(rule(css, '.panel-leading').get('margin-inline-start')).toBe('-0.5rem')
    expect(rule(css, '.pane-panel-toggle').get('margin-inline-start')).toBe('-0.5rem')
    // Collapsed, the logo and the first note tab are separate groups: the end
    // margin plus the header gap minus the strip pull-back lands a 1rem space.
    expect(rule(css, '.pane-panel-toggle').get('margin-inline-end')).toBe('0.75rem')
  })

  test('the tab title starts where the note text does', () => {
    // The pane header no longer adds a step of its own: the name has no start
    // padding, so both texts sit on the pane's inner inset.
    expect(rule(css, '.pane-tab-name').get('padding')).toMatch(/^[\d.]+rem [\d.]+rem [\d.]+rem 0$/)
  })

  test('the pane edge takes no layout space, so collapsing the panel never shifts its toggle', () => {
    // A layout border consumes 1px inside the pane, which offset the header's
    // gutter and moved the collapsed logo toggle a pixel down and right of the
    // sidebar's. The edge is painted inset instead; every state keeps it.
    expect(rule(css, '.pane').has('border'), '.pane uses a layout border').toBe(false)
    for (const selector of [
      '.pane',
      ".pane[data-placement='floating']",
      '.pane[data-dragging]',
      '.pane[data-active]',
    ]) {
      expect(rule(css, selector).get('box-shadow'), `${selector} loses the pane edge`).toContain(
        'inset',
      )
    }
  })
})

describe('sidebar identity', () => {
  test('the name is the wordmark inside the panel toggle, not a text label', () => {
    const toggle = panelTabs.indexOf('data-testid="notes-toggle"')
    const mark = panelTabs.indexOf('<Logo class="panel-logo" />')
    const close = panelTabs.indexOf('</Toggle>', toggle)

    expect(toggle).toBeGreaterThan(-1)
    expect(mark).toBeGreaterThan(toggle)
    expect(mark).toBeLessThan(close)
    expect(panelTabs, 'the text label came back').not.toContain('<h1>Devnote</h1>')
    expect(panelTabs, 'the heading wrapper came back').not.toMatch(
      /<h1[^>]*>\s*<Logo class="panel-logo"/,
    )
  })

  test('the mark carries the name the label used to', () => {
    // The toggle carries the control's accessible name, and the SVG keeps the
    // app's name for a screen reader.
    expect(logo).toContain('role="img"')
    expect(logo).toContain('aria-label="Devnote"')
  })

  test('the mark is a square inside a square toggle, so the identity row has a height it knows', () => {
    expect(rule(css, '.panel-logo').get('width')).toBe('1.75rem')
    expect(rule(css, '.panel-logo').get('height')).toBe('1.75rem')
    expect(rule(css, '.panel-logo-toggle').get('width')).toBe('2rem')
    expect(rule(css, '.panel-logo-toggle').get('height')).toBe('2rem')
  })
})

describe('workspace layouts', () => {
  test('the base shell is Notes left', () => {
    const base = block(css, '.shell')

    expect(base).toContain("'sidebar shell-handle canvas'")
    expect(base).toContain('grid-template-columns: 20rem var(--splitter) minmax(0, 1fr)')
    expect(base).toContain('grid-template-rows: minmax(0, 1fr)')
    // The base rule is the layout itself; a chosen one is an attribute override.
    expect(css.slice(0, css.indexOf('.shell {'))).not.toContain("data-layout='left'")
  })

  test('Focus shares the base shell geometry and centers the active pane with symmetric gutters', () => {
    // The notes panel keeps its side; the focus geometry lives in the canvas.
    expect(maybeBlock(css, ".shell[data-layout='focus']")).toBe('')
    expect(block(css, '.workspace-layout[data-focus] .pane:not([data-active])')).toContain(
      'display: none',
    )
    expect(rule(css, '.focus-gutter').get('flex')).toBe('1 1 0%')
    expect(rule(css, '.focus-gutter').get('min-width')).toBe('0')
    expect(notePanes).toContain('data-focus={focusMode() || undefined}')
    expect(notePanes).toContain('testid="focus-splitter-left"')
    expect(notePanes).toContain('testid="focus-splitter-right"')
    expect(notesApp).toContain("focus={() => layout() === 'focus'}")
  })

  test('Focus mode has an exit control pinned to the top-right corner', () => {
    expect(notesApp).toContain('testid="focus-exit"')
    expect(notesApp).toContain("label={t('panel.exitFocus')}")
    expect(notesApp).toContain("onClick={() => chooseLayout('left')}")
    const exit = rule(css, '.focus-exit')
    expect(exit.get('position')).toBe('fixed')
    expect(exit.get('top')).toBe('0.5rem')
    expect(exit.get('right')).toBe('0.5rem')
    expect(exit.get('z-index')).toBe('100')
  })

  test('Focus mode pins the desktop logo toggle to the top-left corner', () => {
    expect(notesApp).toContain('class="focus-logo"')
    expect(notesApp).toContain('class="panel-logo-spacer"')
    // The sidebar/header mounts step aside in focus so only one toggle exists;
    // stacked Focus uses the bottom-left mobile toggle instead.
    expect(notesApp).toContain("layout() !== 'focus'")
    expect(notesApp).toMatch(/<Show when=\{!stacked\(\)\}>\s*<div class="focus-logo">/)
    const logo = rule(css, '.focus-logo')
    expect(logo.get('position')).toBe('fixed')
    expect(logo.get('top')).toBe('0.5rem')
    expect(logo.get('left')).toBe('0.5rem')
    expect(logo.get('z-index')).toBe('100')
    const spacer = rule(css, '.panel-logo-spacer')
    expect(spacer.get('width')).toBe('2rem')
    expect(spacer.get('height')).toBe('2rem')
  })

  test('stacked pins the single logo toggle to the window bottom-left corner', () => {
    expect(notesApp).toContain('class="mobile-logo">{panelToggle()}</div>')
    expect(notesApp).toContain('stacked() && !mobileSidebarOpen()')
    // Stacked drops the pane-header toggle and uses the bottom-left corner.
    expect(notesApp).not.toContain("(stacked() && !mobileSidebarOpen() && layout() !== 'focus')")
    const mobile = rule(css, '.mobile-logo')
    expect(mobile.get('position')).toBe('fixed')
    expect(mobile.get('left')).toBe('0')
    expect(mobile.get('bottom')).toBe('0')
    expect(mobile.get('z-index')).toBe('100')
    expect(rule(css, '.shell[data-stacked] .mobile-logo').get('display')).toBe('grid')
    // Stacked Focus uses the same bottom-left toggle, not the desktop top-left one.
    expect(rule(css, '.shell[data-stacked] .focus-logo').get('display')).toBe('none')
    expect(notePanes).not.toContain('focus-pane-spacer')
  })

  test('the retired Notes left/right/three/top layout rules are gone', () => {
    expect(css).not.toContain("data-layout='right'")
    expect(css).not.toContain("data-layout='three'")
    expect(css).not.toContain("data-layout='top'")
    expect(notesApp).not.toContain("'top'")
    expect(notesApp).not.toContain('threePanes')
  })

  test('no layout loses the shrinkable boxes', () => {
    for (const selector of SHRINKABLE) {
      expect(rule(css, selector).get('min-height'), `${selector} needs min-height: 0`).toBe('0')
    }
  })

  test('the panel keeps its gutter', () => {
    // The panel's text column starts one gutter inside its own start edge; the
    // focus geometry never touches the panel.
    expect(rule(css, '.sidebar').get('padding')).toBe('var(--gutter) 0 var(--gutter) var(--gutter)')
    expect(maybeBlock(css, ".shell[data-layout='focus'] .sidebar")).not.toContain('padding')
  })

  test('stacked hides any direct sidebar and leaves the canvas the whole shell', () => {
    expect(rule(css, '.shell[data-stacked] > .sidebar').get('display')).toBe('none')
    expect(css).not.toContain('.shell[data-stacked] .notes-scroll')
    expect(css, 'the narrow list floor came back').not.toContain('min-height: 6rem')
    expect(rule(css, '.notes-scroll').get('min-height')).toBe('0')
  })

  test('stacked paints only the active pane, filling the canvas instead of stacking vertically', () => {
    expect(notePanes).toContain('data-stacked={props.stacked() || undefined}')
    expect(rule(css, '.workspace-layout[data-stacked]').size).toBe(0)
    expect(block(css, '.workspace-layout[data-stacked] .pane:not([data-active])')).toContain(
      'display: none',
    )
    expect(block(css, '.workspace-layout[data-focus] .pane:not([data-active])')).toContain(
      'display: none',
    )
    expect(notePanes).toContain('if (props.stacked()) {')
    expect(notePanes).toContain("return 'order:0;flex:1 1 0%;min-width:0'")
    expect(notePanes).toContain('stacked={props.stacked}')
  })

  test('every layout keeps the sidebar splitter', () => {
    expect(notesApp).not.toContain("layout() !== 'top'")
    expect(notesApp).toMatch(/<Show when=\{!stacked\(\) && !collapsed\(\)\}>\s*<Splitter/)
  })

  test('the narrow query wins over a chosen layout and paints the canvas full height', () => {
    // Media queries add no specificity, so the strong base selector has to be
    // repeated inside the query; otherwise a 900px window keeps two columns
    // whenever the chosen layout is right. Stacked, the notes panel is an
    // offcanvas drawer, so the shell keeps only the canvas row.
    const narrow = css.slice(css.indexOf('@media (max-width: 60rem)'))
    expect(narrow).toContain('.shell[data-layout]')
    const shellRule = narrow.slice(0, narrow.indexOf('.shell-splitter'))
    expect(shellRule).toContain('grid-template-columns: minmax(0, 1fr)')
    expect(shellRule).toContain('grid-template-rows: minmax(0, 1fr)')
    expect(shellRule).toContain("grid-template-areas: 'canvas'")
    expect(shellRule).not.toContain("'sidebar'")
    expect(shellRule).not.toContain('border-bottom')
  })

  test('the stacked notes panel opens offcanvas from a transient state', () => {
    expect(notesApp).toContain("from '@ui-sdk/solid/drawer'")
    expect(notesApp).toMatch(
      /<Drawer\s+open=\{mobileSidebarOpen\(\)\}\s+onOpenChange=\{setMobileSidebarOpen\}\s+side="start"\s*>/,
    )
    expect(notesApp).toContain('<DrawerBackdrop />')
    expect(notesApp).toContain('<DrawerContent class="sidebar-drawer">')
    expect(notesApp).toContain(
      "<DrawerTitle class=\"visually-hidden\">{t('app.notesSidebar')}</DrawerTitle>",
    )
    expect(notesApp).toContain('const [mobileSidebarOpen, setMobileSidebarOpen] = createSignal(false')
    expect(notesApp).not.toContain('edge-swipe')
    expect(notesApp).not.toMatch(/addEventListener\('touchstart'/)
    expect(notesApp).not.toContain('preventEdgeSwipe')
    expect(notesApp).toMatch(
      /const sidebarVisible = \(\) =>[\s\S]{0,80}stacked\(\)[\s\S]{0,80}mobileSidebarOpen\(\)[\s\S]{0,80}!collapsed\(\)/,
    )
    expect(notesApp).toContain('pressed={sidebarVisible()}')
    expect(notesApp).toContain('onPressedChange={(pressed) => setSidebarVisible(pressed)}')

    const drawer = rule(css, '.sidebar-drawer')
    expect(drawer.get('padding')).toBe('0')
    expect(drawer.get('gap')).toBe('0')
    // ui-sdk's drawer-content::after sits at right: 100% to cover the gap a
    // swipe past the open edge opens; clipping the content cuts that cover off
    // and exposes the page behind the shifted drawer.
    expect(drawer.get('overflow')).toBe('visible')
    expect(rule(css, '.sidebar-drawer > .sidebar').get('flex')).toBe('1 1 0%')
    expect(rule(css, '.sidebar-drawer > .sidebar').get('min-height')).toBe('0')
  })

  test('the startup shell and the app paint the same layout', () => {
    // The attribute selects the CSS rule; both surfaces carry it, so the first
    // paint already reserves the chosen geometry.
    expect(startup).toContain('data-layout={hint.layout}')
    expect(notesApp).toContain('data-layout={layout()}')
  })
})

