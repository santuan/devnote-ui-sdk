import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// No DOM test runs in this project, so the source is the evidence for the one
// thing a unit test cannot reach: what the file input does when the import
// throws. The merge itself is covered in `src/lib/import-notes.test.ts`.
const app = readFileSync(new URL('../components/notes-app.tsx', import.meta.url), 'utf8')
const dialog = readFileSync(new URL('../components/settings-dialog.tsx', import.meta.url), 'utf8')

/** The body of `importFile`, from its declaration to the component's return. */
function importFile(): string {
  const start = app.indexOf('async function importFile')
  expect(start, 'importFile is not in notes-app.tsx').toBeGreaterThan(-1)
  return app.slice(start, app.indexOf('\n  return (', start))
}

function importFromDesktop(): string {
  const start = app.indexOf('async function importFromDesktop')
  expect(start, 'importFromDesktop is not in notes-app.tsx').toBeGreaterThan(-1)
  return app.slice(start, app.indexOf('\n  function requestImport', start))
}

function mergeImport(): string {
  const start = app.indexOf('async function mergeImport')
  expect(start, 'mergeImport is not in notes-app.tsx').toBeGreaterThan(-1)
  return app.slice(start, app.indexOf('\n  async function importFile', start))
}

function importReadFailure(): string {
  const start = app.indexOf('function importReadFailure')
  expect(start, 'importReadFailure is not in notes-app.tsx').toBeGreaterThan(-1)
  return app.slice(start, app.indexOf('\n}', start))
}

describe('the import input survives its own failures', () => {
  test('the field is cleared in a finally, not only after a successful merge', () => {
    const body = importFile()
    const finallyAt = body.indexOf('} finally {')
    expect(finallyAt, 'importFile has no finally block').toBeGreaterThan(-1)

    const cleanup = body.slice(finallyAt)
    expect(cleanup).toContain("input.value = ''")
    expect(cleanup).toContain('setImporting(false)')
    // A cleared input is what lets the same file be picked again: without it a
    // second attempt on the same path never fires `change`.
    expect(body.indexOf("input.value = ''")).toBeGreaterThan(finallyAt)
  })

  test('a failure is reported instead of rejecting out of the handler', () => {
    for (const body of [importFile(), importFromDesktop()]) {
      expect(body).toContain('catch (error)')
      expect(body).toContain('importReadFailure(')
    }
    const failure = importReadFailure()
    expect(failure).toContain("tone: 'alert'")
    expect(failure).toContain("kind: 'read-failed'")
  })

  test('the merge is the tested one, not a loop built here', () => {
    const body = mergeImport()
    expect(body).toContain('importNotesInto(')
    expect(body).toContain("kind: 'outcome'")
    expect(body).not.toContain('markdownToDocument(')
    expect(body).not.toContain('notes.insert(')
  })

  test('the desktop shell picks through Go and merges the same way', () => {
    const body = importFromDesktop()
    expect(body).toContain('pickDesktopImport()')
    expect(body).toContain('mergeImport(')
    expect(body).not.toContain('importNotesInto(')
    expect(body).not.toContain('fileInput')
    // The browser input is only for a page without the Wails binding.
    const request = app.slice(app.indexOf('function requestImport'), app.indexOf('\n  }\n', app.indexOf('function requestImport')))
    expect(request).toContain('hasDesktopImport()')
    expect(request).toContain('fileInput?.click()')
  })
})

describe('the Data & Storage tab says what happened', () => {
  test('the import cannot be pressed twice while a file is being merged', () => {
    const button = dialog.slice(dialog.indexOf('data-testid="import"'))
    expect(button.slice(0, 200)).toContain('disabled={props.importing}')
  })

  test('a failed import is painted as a warning, not as ordinary text', () => {
    expect(dialog).toContain("message().tone === 'alert'")
    expect(dialog).toContain('data-tone=')
  })
})
