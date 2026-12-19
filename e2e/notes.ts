import { expect, type Page } from '@playwright/test'

/**
 * Notes are created the way the app creates them now: the empty pane is a button,
 * and after the first one the leader's `n` is the one-key path to another. A test
 * that needs a title renames the new row, which is the same commit-on-blur path a
 * user takes — there is no "new note" field to type into any more.
 */
export async function createNote(page: Page, title?: string): Promise<void> {
  const before = await page.getByTestId('pane-tab').count()
  const empty = page.locator('.pane-empty')

  if (await empty.count()) {
    await empty.first().click()
  } else {
    await page.keyboard.press('Control+Space')
    await page.keyboard.press('n')
  }

  await expect(page.getByTestId('pane-tab')).toHaveCount(before + 1, { timeout: 10_000 })
  if (title) await renameNewestNote(page, title)
}

/**
 * The newest note is the active row: creating a note opens it and makes its pane
 * active, so the row carries `data-state="active"` from the same write. The list
 * order also follows `updatedAt`, but it can lag a frame behind that write, and
 * renaming "the first row" then lands on the note before it.
 */
export async function renameNewestNote(page: Page, title: string): Promise<void> {
  const active = page.locator('li.note[data-state="active"]')
  const row = (await active.count()) > 0 ? active.first() : page.locator('li.note').first()
  await expect(row).toBeVisible()
  // A pointer right-click can land on a row the live list is replacing a frame
  // later; dispatching on the located element re-resolves it, so the menu opens
  // on whatever row the list ended with.
  await row.getByTestId('note-context').dispatchEvent('contextmenu', {
    button: 2,
    clientX: 24,
    clientY: 120,
  })
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const field = page.getByTestId('note-rename')
  await expect(field).toBeFocused()
  await field.fill(title)
  await field.press('Enter')
  await expect(page.getByTestId('note-title').filter({ hasText: title })).toBeVisible()
}

/** The files SQLite keeps the notes in, beside the database itself. */
const PERSISTED_FILES = [
  'devnote.sqlite',
  'devnote.sqlite-wal',
  'devnote.sqlite-shm',
  'devnote.sqlite-journal',
] as const

/**
 * Waits until `text` is really in the database files, instead of sleeping for a
 * time that is only usually long enough.
 *
 * The collection is optimistic: a write lands in memory at once and reaches OPFS
 * later, so a fixed wait is a bet on how busy the machine is — the bet lost once
 * in `library.spec.ts` while the whole suite ran. The files are the only place
 * the persisted bytes become observable, and they are the same set a reset
 * deletes (`DATABASE_FILES`), scanned together because SQLite may still hold a
 * commit in its journal or WAL.
 */
export async function persistedText(page: Page, text: string): Promise<void> {
  await expect
    .poll(
      () =>
        page.evaluate(
          async ({ files, needle }) => {
            const root = await navigator.storage.getDirectory()
            for (const name of files) {
              try {
                const handle = await root.getFileHandle(name)
                const bytes = await (await handle.getFile()).arrayBuffer()
                if (new TextDecoder('utf-8').decode(bytes).includes(needle)) return true
              } catch {
                // Not written yet, or not a file this build creates.
              }
            }
            return false
          },
          { files: [...PERSISTED_FILES], needle: text },
        ),
      { timeout: 15_000, intervals: [100, 250, 500] },
    )
    .toBe(true)
}
