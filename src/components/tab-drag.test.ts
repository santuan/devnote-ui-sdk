import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// No DOM test runs in this project, so the component source and the stylesheet
// are the evidence for the drag feedback: a floating copy from the first
// movement, a placeholder in the strip, a live drop hint, and every exit.
const panes = readFileSync(new URL('../components/note-panes.tsx', import.meta.url), 'utf8')
const helper = readFileSync(new URL('../lib/tab-drag.ts', import.meta.url), 'utf8')
const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8')

/** The body of the first rule whose selector is exactly `selector`. */
function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's').exec(css)
  expect(match, `${selector} is not in src/styles/app.css`).not.toBeNull()
  return match![1]!
}

describe('a tab drag carries a floating copy', () => {
  test('the copy is made only past the threshold and follows the pointer', () => {
    const start = panes.indexOf('function startTabDrag')
    const end = panes.indexOf('function startResize')
    const drag = panes.slice(start, end)

    expect(drag).toContain('bindDragPreview(')
    expect(drag).toContain('onStart')
    expect(drag).toContain('tabPreview?.move(x, y)')
    expect(drag).toContain('threshold: dragThreshold')
  })

  test('the copy reads as a floating panel, not a bare tab', () => {
    const preview = block('[data-drag-preview][data-tab-preview]')

    expect(preview).toContain('background: var(--surface)')
    expect(preview).toContain('border: 1px solid')
    expect(preview).toContain('box-shadow')
    expect(preview).toContain('width: max-content')
    expect(css).toMatch(/\[data-drag-preview\]\[data-tab-preview\] \.pane-tab-close/)
  })

  test('the copy has no grip icon, only the tab it carries', () => {
    expect(css).not.toMatch(/\[data-drag-preview\]\[data-tab-preview\]::before/)
  })

  test('the original tab becomes a placeholder for the length of the drag', () => {
    expect(panes).toContain('data-dragging={draggingTab() === id')
    const placeholder = block('.pane-tab[data-dragging]:not([data-drag-preview])')
    expect(placeholder).toContain('opacity')
  })
})

describe('the copy shows the drop outcome live', () => {
  test('the hint comes from the pure mapping, not from the component', () => {
    expect(panes).toContain("from '~/lib/tab-drag'")
    expect(panes).toContain('tabDropHint(')
    expect(panes).toContain("setAttribute('data-drop'")
    expect(helper).toContain("export type TabDropHint = 'reorder' | 'group' | 'column' | 'float'")
  })

  test('the stylesheet tints the copy for every target it can land on', () => {
    expect(css).toMatch(/\[data-tab-preview\]\[data-drop='group'\]/)
    expect(css).toMatch(/\[data-tab-preview\]\[data-drop='column'\]/)
    expect(css).toMatch(/\[data-tab-preview\]\[data-drop='reorder'\]/)
  })
})

describe('the whole tab is the drag handle', () => {
  test('the press starts on the tab, not only on its name', () => {
    const span = panes.slice(
      panes.indexOf('class="pane-tab"'),
      panes.indexOf('class="pane-tab-name"'),
    )
    const name = panes.slice(
      panes.indexOf('class="pane-tab-name"'),
      panes.indexOf('class="pane-tab-close"'),
    )

    expect(span).toContain('onPointerDown={(event) => startTabDrag(event, id)}')
    expect(span).toContain('props.workspace.activateNote')
    expect(name).not.toContain('startTabDrag')
  })

  test('a press on the close control never starts a drag', () => {
    expect(panes).toContain("closest('.pane-tab-close')")
  })
})

describe('the copy sits in the pointer’s hand', () => {
  test('the copy is anchored at its center and hangs below the pointer', () => {
    const drag = panes.slice(
      panes.indexOf('function startTabDrag'),
      panes.indexOf('function startResize'),
    )

    expect(drag).toContain('previewGrip(box, PREVIEW_OFFSET)')
    expect(drag).toContain('previewCenterShift(box.width, copy.width)')
    expect(drag).toContain('marginLeft')
  })
})

describe('only a primary press starts a drag', () => {
  test('every drag in the notes area asks the shared guard before binding', () => {
    // The three gestures of a pane and the splitter: a missing call would let a
    // second finger run a drag of its own over the same hover state.
    expect(panes.match(/mayStartDrag\(event\)/g)).toHaveLength(3)
    const splitter = readFileSync(new URL('../components/splitter.tsx', import.meta.url), 'utf8')
    expect(splitter.match(/mayStartDrag\(event\)/g)).toHaveLength(1)
  })
})

describe('every exit removes the copy', () => {
  test('the drag cleanup owns both the listener and the copy', () => {
    expect(panes).toContain('tabPreview?.remove()')
    expect(panes).toContain('setDraggingTab(null)')
    const cleanup = panes.slice(panes.indexOf('stopTabDrag = () => {'), panes.indexOf('function startResize'))
    expect(cleanup).toContain('release()')
    expect(cleanup).toContain('tabPreview?.remove()')
  })

  test('a release ends through the same cleanup, so cancel and unmount share it', () => {
    const start = panes.indexOf('function startTabDrag')
    const end = panes.indexOf('function startResize')
    const drag = panes.slice(start, end)

    expect(drag).toContain('onEnd')
    expect(drag).toContain('stopTabDrag?.()')
  })
})
