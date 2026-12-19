import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// These units own document listeners, subscriptions or a detached DOM host, and
// no DOM test runs here. Their source is the evidence that each one gives those
// resources back when the component unmounts, so a closed pane cannot keep a
// detached subtree or a stale pointer handler alive.
const source = (path: string) =>
  readFileSync(new URL(`../${path}`, import.meta.url), 'utf8')

const panes = source('components/note-panes.tsx')
const notesApp = source('components/notes-app.tsx')
const splitter = source('components/splitter.tsx')
const editor = source('components/note-editor.tsx')
const liveRows = source('lib/use-live-rows.ts')
const viewport = source('lib/use-viewport.ts')
const image = source('components/image-node-view.tsx')

function cleanupBlock(text: string): string {
  const start = text.indexOf('onCleanup(() => {')
  expect(start, 'no onCleanup block').toBeGreaterThan(-1)
  const end = text.indexOf('})', start)
  expect(end, 'unterminated onCleanup block').toBeGreaterThan(start)
  return text.slice(start, end + 2)
}

describe('pane lifecycle', () => {
  test('a pane stops every drag it owns when it unmounts', () => {
    const cleanup = cleanupBlock(panes)

    expect(cleanup).toContain('stopDrag?.()')
    expect(cleanup).toContain('stopResize?.()')
    expect(cleanup).toContain('stopTabDrag?.()')
  })

  test('a pane drops its element from the shared registry when it unmounts', () => {
    // A Solid 2 ref callback only runs on mount, so the map has to be cleared by
    // the owner; otherwise every closed pane keeps its detached subtree.
    expect(cleanupBlock(panes)).toContain('props.register(props.paneId, undefined)')
    expect(panes).toMatch(/paneElements\.delete\(id\)/)
  })

  test('a pane that unmounts mid-drag leaves no hover mark in the root', () => {
    // The outline, the dock mark and the column ghost are root state, reset only
    // by a drag's end. A pane closed during a gesture must clear them itself.
    const cleanup = cleanupBlock(panes)
    expect(cleanup).toContain('props.onTabHover(null)')
    expect(cleanup).toContain('props.onPanelHover(null)')
  })

  test('a splitter stops its document-level drag when it unmounts', () => {
    expect(cleanupBlock(splitter)).toContain('stop?.()')
  })

  test('a splitter that unmounts mid-drag commits nothing, so no preview pins the columns', () => {
    // The window crossing STACK_BELOW unmounts every splitter while a drag may
    // still be live. `bindDrag`'s stop does not call `onEnd`, so the preview
    // would stay set and `columns()` would stop reading the model.
    expect(cleanupBlock(splitter)).toContain('props.onCommit(null)')
  })
})

describe('editor lifecycle', () => {
  test('the editor flushes its save, unregisters, destroys and detaches its host', () => {
    const cleanup = cleanupBlock(editor)

    expect(cleanup).toContain('flush()')
    expect(cleanup).toContain('props.onReady?.(undefined)')
    expect(cleanup).toContain('editor?.destroy()')
    expect(cleanup).toContain('host.remove()')
  })

  test('the save timer is cleared, so a closed tab cannot write later', () => {
    expect(editor).toContain('clearTimeout(timer)')
  })

  test('the document is serialized at save time, not on every keystroke', () => {
    expect(editor).toContain('const document = editor?.getJSON()')
    expect(editor).toMatch(/function schedule\(\) \{\s*pending = true/)
  })

  test('only the active tab of the active pane takes the focus on mount', () => {
    expect(editor).toContain('const focusOnMount = untrack(')
    expect(editor).toContain('if (focusOnMount)')
    expect(panes).toContain('focus={id === activeNoteId() && isActive()}')
  })
})

describe('data and window lifecycle', () => {
  test('the live query unsubscribes and cleans its collection', () => {
    expect(liveRows).toContain('subscription.unsubscribe()')
    expect(liveRows).toContain('collection.cleanup()')
  })

  test('the viewport hook removes its resize listener', () => {
    expect(viewport).toContain("window.addEventListener('resize', update)")
    expect(viewport).toContain("window.removeEventListener('resize', update)")
  })

  test('the notes area reuses the shell viewport instead of adding a second listener', () => {
    expect(panes).not.toContain('useViewport()')
    expect(notesApp).toContain('viewport={viewport}')
    expect(notesApp).toContain('stacked={stacked}')
  })

  test('an image node view disposes the Solid root it created', () => {
    expect(image).toContain('destroy: () => {')
    expect(image).toContain('dispose()')
  })
})

describe('note row identity', () => {
  test('the sidebar list is keyed by note id, so a write keeps the row and its menu', () => {
    // `useLiveRows` republishes `toArray` with a new object for the changed note
    // on every write, and `For` keys by reference: an object-keyed list destroys
    // and rebuilds the <li> — and the ui-sdk menu open inside it — mid-write.
    // The id survives it, and the row reads the live note so its text still
    // repaints. This guard is textual; the runtime proof is the right-click
    // right after a write probe and e2e/library.spec.ts.
    expect(notesApp).toContain('<For each={rowKeys()}>')
    expect(notesApp).toContain('const rowKeys = createMemo(() => rows().map(rowKey))')
    expect(notesApp).not.toContain('<For each={visibleNotes()}>')
  })
})
