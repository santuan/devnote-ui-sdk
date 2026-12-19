import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'

// No DOM test runs in this project, so the route's source is the evidence that
// a delete is asked about first, that both entry points ask the same way, and
// that the delete lands in the confirming press instead of after an `await`.
const route = readFileSync(new URL('../components/notes-app.tsx', import.meta.url), 'utf8')
const css = readFileSync(new URL('../styles/app.css', import.meta.url), 'utf8')

/** The body of the first rule whose selector is exactly `selector`. */
function block(selector: string): string {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  const match = new RegExp(`${escaped}\\s*\\{([^}]*)\\}`, 's').exec(css)
  expect(match, `${selector} is not in src/styles/app.css`).not.toBeNull()
  return match![1]!
}

describe('deleting a note asks first', () => {
  test('there is one call site, and it sits behind the confirmation', () => {
    const calls = route.match(/deleteNote\(/g) ?? []

    // A second call site is a second way to delete without being asked.
    expect(calls).toHaveLength(1)
    expect(route).toContain('const removeConfirmed = createConfirm<')
    expect(route).toMatch(/void deleteNote\(props\.ready, note\.id\)\?\.catch\(/)
  })

  test('the row button and the menu item both ask, then delete in the press', () => {
    expect(route).toContain('onClick={() => void requestDelete(note())}')
    expect(route).toMatch(/action === 'delete'\) requestDelete\(note\)/)
    // The delete runs in the Close part's action, not in the promise the
    // dialog returns: after an `await`, the collection can drop the
    // publication and the row stays on screen until the next change. Only the
    // settlement waits, and it reports: a refused write rolls back on its own.
    expect(route).not.toContain('await removeConfirmed(')
    expect(route).toContain('action={() => {')
    expect(route).toContain('setDeleteFailure(note.title)')
    expect(route).toContain('data-testid="delete-failure"')
  })

  test('the question names the note and offers the least destructive answer first', () => {
    expect(route).toContain("t('note.deleteTitle', { title: state.payload?.title ?? '' })")
    expect(route).toContain("<AlertDialogClose>{t('action.cancel')}</AlertDialogClose>")
    expect(route).toContain('value="confirm"')
  })

  test('the dialog shares the settings dialog surface and asks for less room', () => {
    expect(block("[data-slot='alert-dialog-content']")).toContain('width: min(26rem')
  })

  test('the delete shows a toast whose Undo restores the note and whose bar runs with the timer', () => {
    expect(route).toContain('createToaster()')
    expect(route).toContain("label: t('action.undo')")
    expect(route).toContain("t('note.deletedToast'")
    expect(route).toContain('restoreNote(props.ready')
    expect(route).toContain('<ToastRegion')
    expect(route).toContain('<ToastAction')
    expect(route).toContain('<ToastProgress />')
  })
})
