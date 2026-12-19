import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// Bugs whose cause is a runtime, layout or build constraint cannot be judged by
// a pure property; their invariant is held where it is declared. Each block
// names the fix commit whose regression it pins.
const root = new URL('../../', import.meta.url)
const source = (path: string) => readFileSync(new URL(`src/${path}`, root), 'utf8')

const notesApp = source('components/notes-app.tsx')
const noteEditor = source('components/note-editor.tsx')
const notePanes = source('components/note-panes.tsx')
const splitter = source('components/splitter.tsx')
const route = source('routes/index.tsx')
const keymapSettings = source('components/keymap-settings.tsx')
const settings = source('components/settings-dialog.tsx')
const viewport = source('lib/use-viewport.ts')
const viteConfig = readFileSync(new URL('vite.config.ts', root), 'utf8')
const packageJson = JSON.parse(readFileSync(new URL('package.json', root), 'utf8')) as {
  dependencies: Record<string, string>
}
const persisted = JSON.parse(
  readFileSync(
    new URL('node_modules/@tanstack/browser-db-sqlite-persistence/package.json', root),
    'utf8',
  ),
) as { version: string }

function between(text: string, start: string, end: string): string {
  const at = text.indexOf(start)
  expect(at, `${start} is missing`).toBeGreaterThan(-1)
  const stop = text.indexOf(end, at + start.length)
  expect(stop, `${end} is missing after ${start}`).toBeGreaterThan(at)
  return text.slice(at, stop)
}

describe('840a600: a note age opens beside the row, past its controls', () => {
  test('the age tooltip is anchored to the row signal on the right', () => {
    expect(notesApp).toContain('const [row, setRow] = createSignal<HTMLElement>()')
    expect(notesApp).toContain('ref={(element) => setRow(element)}')
    expect(notesApp).toContain('<TooltipContent anchor={row()} side="right">')
    expect(notesApp).not.toContain('finalFocus={() => (renaming() === note().id ? field : row)}')
  })
})

describe('0b1a52f: an editor registers in the mount phase, not during render', () => {
  test('the parent map is written from onSettled, never directly in the body', () => {
    expect(noteEditor).toContain('onSettled(() => props.onReady?.(editor))')
    expect(noteEditor.match(/props\.onReady\?\.\(editor\)/g)).toHaveLength(1)
    const beforeSettled = noteEditor.slice(0, noteEditor.indexOf('onSettled'))
    expect(beforeSettled).not.toContain('props.onReady?.')
  })
})

describe('a lazy editor cannot hold the empty pane update', () => {
  test('the editor is deferred behind its own Loading boundary with a measured fallback', () => {
    const block = between(notePanes, '<Loading', '</Loading>')
    expect(block).toContain('fallback={')
    expect(block).toContain('<NoteEditor')
    expect(notePanes).toContain('function EditorLoading')
    expect(notePanes).toContain('data-testid="editor-loading"')
    expect(notePanes).toContain('class="editor-shell"')
    expect(notePanes).toContain('class="editor-surface"')
    expect(notePanes).toContain('function DeferredNoteEditor')
    expect(notePanes).toContain('requestAnimationFrame')
    expect(notePanes).toContain('NoteEditor.preload()')
  })

  test('note rows and the blank-list New note menu preload the editor chunk', () => {
    expect(notesApp).toContain('onPointerEnter={() => preloadNoteEditor()}')
    expect(notesApp).toContain('onFocusIn={() => preloadNoteEditor()}')
    expect(notesApp).toContain('preloadNoteEditor()\n    void listMenu.open')
  })
})

describe('d3650a8: the app reads the storage answer in its own scope', () => {
  test('the loaded app receives a durability getter, not a frozen value', () => {
    expect(route).toContain('get durability() {')
    expect(route).toContain('return durability()')
    expect(route).not.toContain('durability: durability(),')
  })
})

describe('db24b14: listener-driven shell writes opt out of the owned scope', () => {
  test('the palette, settings and keymap messages declare ownedWrite', () => {
    expect(notesApp).toContain('createSignal(false, { ownedWrite: true })')
    expect(notesApp.match(/createSignal\(false, \{ ownedWrite: true \}\)/g)?.length).toBeGreaterThanOrEqual(2)
    expect(notesApp).toContain("createSignal('workspace', { ownedWrite: true })")
    expect(keymapSettings.match(/createSignal<string \| null>\(null, \{ ownedWrite: true \}\)/g)).toHaveLength(2)
  })
})

describe('82d4664: @tanstack/db is one identity in the production build', () => {
  test('the direct dependency matches the persistence package and stays deduped', () => {
    expect(packageJson.dependencies['@tanstack/db']).toBe(persisted.version)
    expect(viteConfig).toMatch(/dedupe:\s*\[[\s\S]*'@tanstack\/db'/)
  })
})

describe('3541d87: a floating panel is capped to the window and its size is guarded', () => {
  test('the painted geometry passes through floatingBox and clampFloating', () => {
    expect(notePanes).toContain('floatingBox(current, bounds)')
    expect(notePanes).toContain('clampFloating(floatingBox(current, bounds), bounds)')
  })
})

describe('5808eae + dcd4b74: a click is not a drag', () => {
  test('the splitter and every pane drag only commit after a real move', () => {
    expect(splitter).toContain('let moved = false')
    expect(splitter).toContain('if (canceled || !moved) {')
    for (const block of [
      between(notePanes, 'function startDrag', 'function toggleMinimized'),
      between(notePanes, 'function startTabDrag', 'function startResize'),
      between(notePanes, 'function startResize', '\n  return (\n    <section'),
    ]) {
      expect(block).toContain('let moved = false')
      expect(block).toContain('moved = true')
      expect(block).toMatch(/if \(canceled \|\| !moved/)
    }
  })
})

describe('55f294c: the eviction warning is visible outside the ready state', () => {
  test('Settings › Data & Storage carries the best-effort warning copy', () => {
    const english = source('lib/i18n/en.ts')
    expect(settings).toContain("case 'best-effort':")
    expect(settings).toContain("t('settings.storage.bestEffort')")
    expect(english).toContain('The browser may evict this data')
    expect(english).toContain('Export a backup you can import again.')
  })
})

describe('997cce5: the window client box is the clamp and the grab point is kept', () => {
  test('the viewport reads the client box, not the inner window', () => {
    expect(viewport).toContain('const root = document.documentElement')
    expect(viewport).toContain('root.clientWidth')
    expect(viewport).toContain('root.clientHeight')
    expect(viewport).not.toMatch(/return \{ width: window\.innerWidth/)
  })

  test('a panel drag subtracts the grab offset instead of the start pointer', () => {
    expect(notePanes).toContain('const grab = { x: startX - own.left, y: startY - own.top }')
    expect(notePanes).toContain('x: endEvent.clientX - grab.x')
    expect(notePanes).toContain('y: endEvent.clientY - grab.y')
  })
})

describe('4f7e876 + 5da8a7f: a tab click is judged by its press', () => {
  test('the strip records the press button and every click handler asks the guard', () => {
    expect(notePanes).toContain('pressButton = event.button')
    expect(notePanes).toContain('return primaryPress(event, press)')
    // The tab, its close control and the strip's new-tab +.
    expect(notePanes.match(/if \(!clickIsPrimary\(event\)\) return/g)).toHaveLength(3)
  })
})
