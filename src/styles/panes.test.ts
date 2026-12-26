import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { translate } from '../lib/i18n'

// The floating geometry and the keyboard path of a panel have no DOM test here,
// so the source and the stylesheet are the evidence for these invariants.
const panes = readFileSync(new URL('../components/note-panes.tsx', import.meta.url), 'utf8')
const geometry = readFileSync(new URL('../lib/pane-geometry.ts', import.meta.url), 'utf8')
const css = readFileSync(new URL('./app.css', import.meta.url), 'utf8')

describe('floating panel docking', () => {
  test('a floating panel docks after the pane it is dropped on, or at the end on the edge', () => {
    expect(panes).toContain('props.workspace.dock(props.paneId, drop.columnId)')
    expect(panes).toContain("drop?.kind === 'dock'")
    expect(panes).toContain('props.workspace.dock(props.paneId, null)')
  })

  test('the corner-dock machinery is retired', () => {
    // The notes area always keeps one docked column, so there is no empty area
    // to arm: no corner zone, no marker and no corner in the drop.
    expect(geometry).not.toContain('dockCorner')
    expect(geometry).not.toContain('CORNER_REACH')
    expect(geometry).not.toContain('CornerTarget')
    expect(geometry).not.toContain('corner')
    expect(panes).not.toContain('drop-corner')
    expect(panes).not.toContain('setCorner')
    expect(css).not.toContain('.drop-corner')
  })

  test('the pane header has no control that closes the whole pane', () => {
    expect(panes).not.toContain('data-testid="close-pane"')
    expect(panes).not.toContain('Close pane')
    expect(panes).not.toContain('canClosePane')
  })

  test('a panel whose tabs are its only bar drags as a panel from a tab', () => {
    // The tab of a one-tab floating panel cannot be a tab move: moving it would
    // close the panel, so the grab moves and docks the panel itself.
    expect(panes).toContain('const barIsTabs = () => minimized() || notes().length === 1')
    expect(panes).toContain('if (sourceFloating && barIsTabs())')
    expect(panes).toContain('startDrag(event, true)')
  })

  test('a tab coming from a floating panel returns to the pane under the pointer', () => {
    expect(geometry).toContain('if (sourceFloating) {')
    expect(panes).toContain('props.workspace.moveNoteToPane(props.paneId, noteId, target.paneId)')
  })

  test('a floating pane hides its minimize control in Focus mode and stacked', () => {
    expect(panes).toContain(
      "placement()?.kind === 'floating' && !props.focusMode() && !props.stacked()",
    )
    expect(panes).toContain('data-testid="minimize-pane"')
  })

  test('Focus mode and stacked turn off the invisible floating-header drag', () => {
    expect(panes).toContain('if (props.focusMode()) return')
    expect(panes).toContain('if (props.stacked()) return')
    expect(panes).toContain(
      "placement()?.kind === 'floating' && !props.focusMode() && !props.stacked()",
    )
  })
})

describe('tab reordering', () => {
  test('a drop on the pane’s own strip inserts the tab at the pointer', () => {
    expect(panes).toContain('props.workspace.reorderNote(props.paneId, noteId, boundary)')
    expect(panes).toContain('data-insert-before')
    expect(panes).toContain('data-insert-end')
    expect(css).toMatch(/\.pane-tab\[data-insert-before\]::before/)
    expect(css).toMatch(/\.pane-tabs\[data-insert-end\]::after/)
  })

  test('the keyboard moves a focused tab in its strip', () => {
    // Drag-only reordering is unreachable from the keyboard; the focused tab
    // moves with Ctrl+Shift+Arrow.
    expect(panes).toContain('props.workspace.reorderNote(props.paneId, id, at - 1)')
    expect(panes).toContain('props.workspace.reorderNote(props.paneId, id, at + 2)')
  })
})

describe('tab measure', () => {
  test('a tab has no minimum width, stays centred and keeps air after its close', () => {
    const strip = /(^|\n)\.pane-tabs \{([\s\S]*?)\n\}/.exec(css)!
    const tab = /(^|\n)\.pane-tab \{([\s\S]*?)\n\}/.exec(css)!

    expect(tab).not.toBeNull()
    expect(tab![2]).not.toContain('min-width')
    expect(tab![2]).toContain('align-items: center')
    expect(tab![2]).toContain('padding-inline: 0.25rem')
    expect(tab![2]).toContain('gap: 0.5rem')
    // Tabs are separate controls, so the strip takes the pair gap between them.
    expect(strip[2]).toContain('gap: 0.5rem')
    // The strip pulls back by the tab's own inset, so the first name stays on
    // the gutter while the surface gains its left air.
    expect(strip[2]).toContain('margin-inline-start: -0.25rem')
  })

  test('the close mark is smaller than its hit box', () => {
    // The mark shrinks for looks only: the button keeps its 1.25rem target.
    const close = /(^|\n)\.pane-tab-close \{([\s\S]*?)\n\}/.exec(css)!
    const mark = /(^|\n)\.pane-tab-close svg \{([\s\S]*?)\n\}/.exec(css)!

    expect(close[2]).toContain('width: 1.25rem')
    expect(close[2]).toContain('height: 1.25rem')
    expect(mark[2]).toContain('width: 0.875rem')
    expect(mark[2]).toContain('height: 0.875rem')
  })

  test('the close control shows only on the active, hovered or focused tab', () => {
    // Hidden from rest and from the hit test, but still measured: revealing it
    // must never shift the strip.
    const close = /(^|\n)\.pane-tab-close \{([\s\S]*?)\n\}/.exec(css)!
    const reveal =
      /\.pane-tab\[data-active\] \.pane-tab-close,\n\.pane-tab:focus-within \.pane-tab-close \{([\s\S]*?)\n\}/.exec(
        css,
      )
    const hoverReveal =
      /@media \(hover: hover\) and \(pointer: fine\) \{\n  \.pane-tab:hover \.pane-tab-close \{([\s\S]*?)\n  \}/.exec(
        css,
      )

    expect(close[2]).toContain('opacity: 0')
    expect(close[2]).toContain('pointer-events: none')
    expect(reveal).not.toBeNull()
    expect(reveal![1]).toContain('opacity: 1')
    expect(reveal![1]).toContain('pointer-events: auto')
    expect(hoverReveal).not.toBeNull()
    expect(hoverReveal![1]).toContain('opacity: 1')
    expect(hoverReveal![1]).toContain('pointer-events: auto')
  })
})

describe('the new tab control', () => {
  test('a + at the end of a strip creates a note in that pane', () => {
    const tab = panes.indexOf('class="pane-tabs"')
    const plus = panes.indexOf('data-testid="new-tab"')
    const stripEnd = panes.indexOf('</nav>')

    expect(plus).toBeGreaterThan(tab)
    expect(plus).toBeLessThan(stripEnd)
    expect(panes).toContain('props.onCreateNote(props.paneId)')
    expect(panes).toContain('aria-label={t(\'app.newNote\')}')
    expect(panes).toContain('<TooltipContent>{t(\'note.newInPane\')}</TooltipContent>')
    // An empty pane offers its centered New note button instead.
    expect(panes.slice(tab, stripEnd)).toContain('when={notes().length > 0}')
  })

  test('the + is a quiet icon button that stays before the end insertion line', () => {
    const plus = /(^|\n)\.pane-new-tab \{([\s\S]*?)\n\}/.exec(css)!
    const mark = /(^|\n)\.pane-new-tab svg \{([\s\S]*?)\n\}/.exec(css)!

    expect(plus).not.toBeNull()
    expect(plus[2]).toContain('border: 0')
    expect(plus[2]).toContain('background: none')
    expect(plus[2]).toContain('order: 1')
    expect(plus[2]).toContain('width: 1.25rem')
    expect(plus[2]).toContain('height: 1.25rem')
    expect(mark[2]).toContain('width: 0.875rem')
    expect(mark[2]).toContain('height: 0.875rem')
  })
})

describe('tab rename and tooltips', () => {
  test('a double press on the name opens the rename field with its focus', () => {
    expect(panes).toContain('onDblClick={(event) => {')
    expect(panes).toContain('startTabRename(id, true)')
    expect(panes).toContain('if (!focusTabRename) return')
  })

  test('the rename field wears no border or focus ring', () => {
    const field = /(^|\n)\.pane-tab-rename \{([\s\S]*?)\n\}/.exec(css)!

    expect(field[2]).not.toContain('outline')
    expect(field[2]).toContain('border: 0')
  })

  test('the rename field is as wide as its text, never the input’s default size', () => {
    // An input without content sizing carries its default size=20 minimum, so
    // opening the field jumped the tab to a much wider box than the name.
    const field = /(^|\n)\.pane-tab-rename \{([\s\S]*?)\n\}/.exec(css)!

    expect(field[2]).toContain('field-sizing: content')
    expect(field[2]).toContain('flex: 0 1 auto')
  })

  test('the name and the resize handles describe themselves, with no native title', () => {
    expect(panes).toContain('<TooltipContent>{tabHint(id)}</TooltipContent>')
    expect(panes).toContain('<TooltipContent>{t(RESIZE_HINT_KEYS[edge])}</TooltipContent>')
    expect(panes).not.toContain('title="Drag the corner, or press the arrow keys"')
  })
})

describe('grouping a floating panel', () => {
  test('a floating panel dropped on another strip joins its tabs', () => {
    // The panel follows the pointer, so its own strip is skipped before the strip
    // behind it is tested.
    expect(panes).toContain('panelDropAt(')
    expect(geometry).toContain(
      'stripAt(geometry.strips, point.x, point.y, sourcePaneId)',
    )
    expect(panes).toContain('props.workspace.groupPane(props.paneId, drop.paneId)')
    expect(panes).toContain("setOverPane(drop?.kind === 'group' ? drop.paneId : null)")
  })
})

describe('grouping a dragged tab', () => {
  test('another pane takes the tab from its whole header, not only the strip', () => {
    const tabs = panes.slice(
      panes.indexOf('const tabTargets'),
      panes.indexOf('const panelTargets'),
    )
    const header = panes.slice(panes.indexOf('class="pane-header"'), panes.indexOf('</header>'))
    const strip = panes.slice(panes.indexOf('class="pane-tabs"'), panes.indexOf('</nav>'))

    expect(tabs).toContain("querySelector<HTMLElement>('.pane-header')")
    expect(header).toContain('data-drop-target={')
    expect(strip).not.toContain('data-drop-target')
    expect(css).toMatch(/\.pane-header\[data-drop-target\]/)
    expect(css).not.toMatch(/\.pane-tabs\[data-drop-target\]/)
  })
})

describe('the empty pane', () => {
  test('a tab answers over the whole card, a panel over the header band', () => {
    // Its strip has no children and no min-height, so the card stands in for a
    // tab: the hit box comes from the pure resolver and the outline moves with
    // it. A floating panel aims at a docked header band instead, never the body:
    // with tabs the band joins them; an empty pane leaves the header dock target.
    expect(panes).toContain('const tabTargets = (sourcePaneId: string): StripTarget[] =>')
    expect(panes).toContain('const panelTargets = (): StripTarget[] =>')
    expect(panes).toContain('pane && pane.notes.length === 0 ? element.getBoundingClientRect() : null')
    expect(panes).toContain("pane.placement.kind === 'column'")
    expect(panes).toContain("element.querySelector<HTMLElement>('.pane-header')")
    expect(panes).toContain('if (!pane || pane.notes.length === 0) continue')
    expect(panes).toContain('strips: tabTargets(sourcePaneId)')
    expect(panes).toContain('strips: panelTargets()')
    expect(geometry).toContain('target.card ?? target.rect')
    expect(css).toMatch(/\.pane\[data-drop-target\]/)
  })

  // Stretched over the whole pane body, the controls read as a region of the
  // pane instead of the actions there are.
  test('the empty pane buttons are centred as a stack, not a box filling it', () => {
    const stack = /(^|\n)\.pane-empty-actions \{([\s\S]*?)\n\}/.exec(css)
    const empty = /(^|\n)\.pane-empty \{([\s\S]*?)\n\}/.exec(css)

    expect(stack).not.toBeNull()
    expect(stack![2]).toContain('display: flex')
    expect(stack![2]).toContain('flex-direction: column')
    expect(stack![2]).toContain('align-items: stretch')
    expect(stack![2]).toContain('margin: auto')
    expect(empty).not.toBeNull()
    expect(empty![2]).toContain('flex: none')
    expect(empty![2]).not.toContain('flex: 1')
  })

  // The empty pane is the app's common buttons, so it adds no chrome of its own:
  // a local frame or colour would be a second copy of what ui-sdk already draws.
  test('the pane adds no chrome to the buttons it offers', () => {
    const empty = /(^|\n)\.pane-empty \{([\s\S]*?)\n\}/.exec(css)

    expect(empty).not.toBeNull()
    expect(empty![2]).not.toContain('border')
    expect(empty![2]).not.toContain('background')
    expect(empty![2]).not.toContain('font')
    // They say only the action's name, with its shortcut quiet beside it.
    expect(panes).toMatch(
      /<Button\s+class="pane-empty"[\s\S]*?<span class="pane-empty-label">(?:\{t\('app\.newNote'\)\}|New note)<\/span>[\s\S]*?<\/Button>/,
    )
    expect(panes).toMatch(
      /<Button\s+class="pane-empty-action"[\s\S]*?<span class="pane-empty-label">(?:\{t\('app\.searchNotes'\)\}|Search notes)<\/span>[\s\S]*?<\/Button>/,
    )
    expect(panes).toMatch(
      /<Button\s+class="pane-empty-action"[\s\S]*?<span class="pane-empty-label">(?:\{t\('app\.settings'\)\}|Settings)<\/span>[\s\S]*?<\/Button>/,
    )
    expect(panes).not.toContain('Pick a note, or click to create one.')
  })

  test('the empty pane buttons fade, and their live shortcuts fade further', () => {
    const buttons = /(^|\n)\.pane-empty-actions \.pane-empty,\n\.pane-empty-actions \.pane-empty-action \{([\s\S]*?)\n\}/.exec(
      css,
    )
    const shortcut = /(^|\n)\.pane-empty-shortcut \{([\s\S]*?)\n\}/.exec(css)

    expect(buttons).not.toBeNull()
    expect(buttons![2]).toMatch(/opacity:\s*0?\.\d+/)
    expect(shortcut).not.toBeNull()
    expect(shortcut![2]).toMatch(/opacity:\s*0?\.\d+/)
    expect(panes).toContain(
      '<BindingHint preset={props.preset()} id="note.new" class="pane-empty-shortcut" />',
    )
    expect(panes).toContain(
      '<BindingHint preset={props.preset()} id="note.find" class="pane-empty-shortcut" />',
    )
    expect(panes).toContain(
      '<BindingHint preset={props.preset()} id="settings.open" class="pane-empty-shortcut" />',
    )
  })
})

describe('the collapsed bar', () => {
  // A minimized panel used to name only its active tab: the bar hid the strip,
  // so a panel holding several tabs still named one of them.
  test('the bar keeps the strip, so it names every tab the panel holds', () => {
    const bare = css.replace(/\/\*[\s\S]*?\*\//g, '')
    const rules = [...bare.matchAll(/([^{}]+)\{([^}]*)\}/g)]
    const minimized = rules.filter(([, selector]) => selector.includes('[data-minimized]'))
    const hidden = minimized
      .filter(([, , body]) => /display:\s*none/.test(body))
      .map(([, selector]) => selector)
      .join(' ')

    // Only the body and the corner leave a collapsed panel: the strip stays and
    // is what the bar shows, with its own horizontal scroll for many tabs.
    expect(hidden).toContain('.pane-panels')
    expect(hidden).not.toContain('.pane-tabs')
    expect(css).toMatch(/\.pane-tabs \{[^}]*overflow-x: auto/)
  })

  test('the title is only the fallback for a bar with no tabs', () => {
    expect(panes).toContain('when={minimized() && notes().length === 0}')

    const title = panes.indexOf('data-testid="minimized-title"')
    const strip = panes.indexOf('data-testid="pane-tabs"')

    expect(title).toBeGreaterThan(-1)
    expect(strip).toBeGreaterThan(title)
  })

  test('a press on a minimized tab moves the panel, never floats the note', () => {
    expect(panes).toContain('const barIsTabs = () => minimized() || notes().length === 1')
    expect(panes).toContain('if (sourceFloating && barIsTabs())')
    // The header listens too, so the press the tab hands over must not bind the
    // same drag a second time when it bubbles.
    expect(panes).toContain("if (!allowButton && target?.closest('.pane-tab')) return")
  })
})

describe('the tab strip wheel', () => {
  test('the wheel over the strip walks the pane tabs and reveals the one it lands on', () => {
    expect(panes).toContain('onWheel={onTabWheel}')
    expect(panes).toContain('wheelStep(wheelTravel, event.deltaY * scale)')
    expect(panes).toContain('stepTab(notes(), activeNoteId(), step)')
    expect(panes).toContain("scrollIntoView({ inline: 'nearest', block: 'nearest' })")
  })
})

describe('pointer geometry', () => {
  test('the view measures and delegates; the router stays pure', () => {
    expect(panes).toContain('tabDropAt(')
    expect(panes).toContain('panelDropAt(')
    expect(panes).toContain('getBoundingClientRect()')
    expect(geometry).not.toContain('document')
    expect(geometry).not.toContain('querySelector')
  })
})

describe('the pane header', () => {
  test('the header is the drag affordance: no grip, no dots, no Move button', () => {
    // The grip was a second press for the same gesture. The header already
    // drags a floating panel, so it is the only handle the pane has.
    expect(panes).not.toContain('pane-grip')
    expect(panes).not.toContain('data-testid="drag-pane"')
    expect(panes).not.toContain('nudge(')
    expect(panes).not.toContain('cycle-placement')
    expect(panes).not.toContain('Move panel to the next slot')
  })

  test('a docked panel does not drag; only a floating one does', () => {
    // The header always listens, and the handler returns unless the pane floats.
    expect(panes).toContain('onPointerDown={startDrag}')
    expect(panes).toContain("t('pane.floatDragTitle')")
    expect(panes).toContain("if (!current || current.kind !== 'floating') return")
  })
})

describe('the stacked one-pane layout', () => {
  test('stacked hides inactive panes instead of stacking them vertically', () => {
    expect(css).toMatch(
      /\.workspace-layout\[data-stacked\] \.pane:not\(\[data-active\]\) \{[^}]*display:\s*none/,
    )
    expect(css).not.toMatch(/\.workspace-layout\[data-stacked\] \{[^}]*flex-direction:\s*column/)
    expect(css).not.toMatch(/\.workspace-layout\[data-stacked\] \{[^}]*row-gap/)
  })

  test('the active stacked pane fills the canvas and inactive panes keep no inline geometry', () => {
    expect(panes).toContain('if (props.stacked()) {')
    expect(panes).toContain("if (!isActive()) return ''")
    expect(panes).toContain("return 'order:0;flex:1 1 0%;min-width:0'")
    expect(panes).toContain('stacked={props.stacked}')
  })

  test('stacked disables pane drag, pane resize and tab drag gestures', () => {
    const drag = panes.slice(panes.indexOf('function startDrag'), panes.indexOf('function toggleMinimized'))
    const tabDrag = panes.slice(panes.indexOf('function startTabDrag'), panes.indexOf('function startResize'))
    const resize = panes.slice(panes.indexOf('function startResize'), panes.indexOf('function resizeFromKeyboard'))

    expect(drag).toContain('if (props.stacked()) return')
    expect(tabDrag).toContain('if (props.stacked()) return')
    expect(resize).toContain('if (props.stacked()) return')
  })

  test('floating panes paint as normal panes while stacked, without drag, resize or minimize', () => {
    expect(css).toMatch(
      /\.workspace-layout\[data-stacked\] \.pane\[data-placement='floating'\] \.pane-header \{[^}]*cursor:\s*default/,
    )
    expect(panes).toContain(
      "placement()?.kind === 'floating' && !props.focusMode() && !props.stacked()",
    )
    expect(panes).toContain('<Show when={!props.stacked()}>')
    const minimized = panes.slice(
      panes.indexOf('const minimized = () =>'),
      panes.indexOf('const pinnedBottom = () =>'),
    )
    expect(minimized).toContain('if (props.stacked()) return false')
  })
})

describe('the stacked pane toggle', () => {
  test('the closed drawer drops the header toggle while collapsed desktop keeps it on the main pane', () => {
    const toggle = panes.slice(panes.indexOf('const panelToggleFor'), panes.indexOf('const handles'))

    expect(toggle).not.toContain('props.stacked()')
    expect(toggle).not.toContain('activePaneId')
    expect(toggle).toContain('paneId === mainPaneId() ? props.panelToggle : undefined')
    expect(panes).toContain('panelToggle={panelToggleFor(paneId)}')
    expect(panes, 'only one pane may receive the toggle').not.toContain(
      'panelToggle={paneId === mainPaneId() ? props.panelToggle : undefined}',
    )
  })
})

describe('the stacked pane switcher', () => {
  test('the active stacked header carries the switcher between the tabs and minimize', () => {
    expect(panes).toContain('props.stacked() && isActive()')
    expect(panes).toContain('data-testid="pane-switcher"')
    expect(panes).toContain('<Icon name="workspaces" />')
    expect(panes).toContain("aria-label={t('pane.switch')}")
    expect(panes).toContain("<TooltipContent>{t('pane.switch')}</TooltipContent>")

    const navEnd = panes.indexOf('</nav>')
    const switcher = panes.indexOf('data-testid="pane-switcher"')
    const minimize = panes.indexOf('data-testid="minimize-pane"')
    expect(switcher).toBeGreaterThan(navEnd)
    expect(switcher).toBeLessThan(minimize)
  })

  test('the switcher menu is an anchored popover radio group that marks the active pane', () => {
    expect(panes).toContain('createMenuController()')
    expect(panes).not.toMatch(/controller=\{switcherMenu\}[\s\S]{0,120}presentation="sheet"/)
    expect(panes).toContain('class="pane-switcher-menu"')
    expect(panes).toContain("aria-label={t('pane.switch')}")
    expect(panes).toContain('<MenuRadioGroup')
    expect(panes).toContain('value={props.workspace.current()?.activePaneId')
    expect(panes).toContain('props.workspace.activate(paneId)')
    expect(panes).toContain('<MenuRadioItem value={entry.id} closeOnSelect>')
    expect(panes).toContain('<MenuItemIndicator />')
    expect(panes).toContain("t('pane.switchItem'")
    expect(panes).toContain('workspace.columns.flatMap')
    expect(panes).toContain("candidate.placement.kind === 'floating'")
  })

  test('the switcher is a quiet square with gated hover and no sheet presentation', () => {
    const control = /(^|\n)\.pane-switcher \{([\s\S]*?)\n\}/.exec(css)!
    expect(control).not.toBeNull()
    expect(control[2]).toContain('width: 2rem')
    expect(control[2]).toContain('height: 2rem')
    expect(control[2]).toContain('border: 0')
    expect(control[2]).toContain('background: none')
    expect(control[2]).toContain('color: var(--muted)')
    expect(css).toContain(
      '@media (hover: hover) and (pointer: fine) {\n  .pane-switcher:hover {\n    color: var(--ink);\n  }\n}',
    )
    expect(css).toMatch(/\.pane-switcher:focus-visible \{[^}]*outline:/)
    expect(css).not.toContain(".pane-switcher-menu[data-presentation='sheet']")
    expect(css).not.toMatch(/\.pane-switcher-menu[^{]*\{[^}]*translate/)
  })

  test('the switcher labels exist in both catalogs through t()', () => {
    expect(translate('en', 'pane.switch')).toBe('Switch pane')
    expect(translate('es', 'pane.switch')).toBe('Cambiar de panel')
    expect(translate('en', 'pane.switchItem', { index: 2, title: 'Notes' })).toBe(
      'Pane 2: Notes',
    )
    expect(translate('es', 'pane.switchItem', { index: 2, title: 'Notas' })).toBe(
      'Panel 2: Notas',
    )
  })
})

describe('the stacked note menu button', () => {
  test('the button is a quiet square with gated hover and a focus ring', () => {
    const control = /(^|\n)\.pane-note-menu \{([\s\S]*?)\n\}/.exec(css)!
    expect(control).not.toBeNull()
    expect(control[2]).toContain('width: 2rem')
    expect(control[2]).toContain('height: 2rem')
    expect(control[2]).toContain('border: 0')
    expect(control[2]).toContain('background: none')
    expect(control[2]).toContain('color: var(--muted)')
    expect(css).toContain(
      '@media (hover: hover) and (pointer: fine) {\n  .pane-note-menu:hover {\n    color: var(--ink);\n  }\n}',
    )
    expect(css).toMatch(/\.pane-note-menu:focus-visible \{[^}]*outline:/)
  })

  test('the button labels exist in both catalogs through t()', () => {
    expect(translate('en', 'note.menuButton')).toBe('Note actions')
    expect(translate('es', 'note.menuButton')).toBe('Acciones de la nota')
  })
})

describe('floating geometry', () => {
  test('the view holds no size constant of its own', () => {
    expect(panes).not.toContain('FLOAT_SIZE')
  })

  test('the resize handles only exist for a floating pane outside Focus mode and stacked', () => {
    const floating = panes.indexOf(
      "when={placement()?.kind === 'floating' && !props.focusMode() && !props.stacked()}",
    )
    const handle = panes.indexOf('class="pane-resize"')

    expect(floating).toBeGreaterThan(-1)
    expect(handle).toBeGreaterThan(floating)
    expect(panes).toContain('pinnedBottom() ? PINNED_RESIZE_EDGES : FLOAT_RESIZE_EDGES')
    expect(panes).toContain('resizeFloatingBox(')
  })

  // A container-type on the pane would make it the containing block for the
  // fixed geometry and every floating panel would be positioned inside it. The
  // header wraps with flex-wrap instead of declaring a containment context that
  // no container query consumes.
  test('no pane declares a container-type context', () => {
    const base = /(^|\n)\.pane \{([\s\S]*?)\n\}/.exec(css)
    const code = css.replace(/\/\*[\s\S]*?\*\//g, '')

    expect(base).not.toBeNull()
    expect(base![2]).not.toContain('container-type')
    expect(base![2]).toContain('box-sizing: border-box')
    expect(code).not.toContain('container-type')
  })
})
