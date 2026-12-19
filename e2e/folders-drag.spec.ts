import { expect, test, type Locator, type Page } from '@playwright/test'
import { createNote } from './notes'

// The gesture the row menus already model, proven in the built preview: the
// press travels past the threshold, the target is what the pointer is over when
// it is released, and the write happens once, on release.

async function createFolder(page: Page, name: string): Promise<void> {
  // A root folder comes from the blank list's context menu; the list row's
  // square now opens the saved-workspaces selector.
  const list = await page.locator('.notes-scroll').boundingBox()
  expect(list).not.toBeNull()
  await page.mouse.click(list!.x + list!.width / 2, list!.y + list!.height - 24, {
    button: 'right',
  })
  await page.getByRole('menuitem', { name: 'New folder' }).click()
  const field = page.getByTestId('folder-rename')
  await expect(field).toBeFocused()
  await field.fill(name)
  await field.press('Enter')
  await expect(page.getByTestId('folder-title').filter({ hasText: name })).toBeVisible()
}

/**
 * A press starts at the row's own left edge, past the title's press, and travels
 * more than the drag threshold before it reaches the target: a press that stays
 * put is the row's click, which opens the note.
 */
async function dragRow(page: Page, row: Locator, to: { x: number; y: number }): Promise<void> {
  const box = await row.boundingBox()
  expect(box).not.toBeNull()
  const startX = box!.x + 6
  const startY = box!.y + box!.height / 2

  await page.mouse.move(startX, startY)
  await page.mouse.down()
  await page.mouse.move(startX + 14, startY + 14, { steps: 4 })
  await page.mouse.move(to.x, to.y, { steps: 12 })
  await page.mouse.up()
}

test('dragging a note onto a folder files it there', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createFolder(page, 'Work')
  await createNote(page, 'Dragged')

  const note = page.locator('li.note').filter({ hasText: 'Dragged' })
  const folder = page.getByTestId('folder').filter({ hasText: 'Work' })
  const box = await folder.boundingBox()
  expect(box).not.toBeNull()

  // The folder's body is `inside`; only its outer edges are before/after.
  await dragRow(page, note, { x: box!.x + box!.width / 2, y: box!.y + box!.height / 2 })

  await expect(page.locator('li.note[data-depth="1"]').filter({ hasText: 'Dragged' })).toBeVisible()
})

test('dragging a filed note past the last row moves it back to the root', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createFolder(page, 'Work')
  await createNote(page, 'Back out')
  const note = page.locator('li.note').filter({ hasText: 'Back out' })

  const folder = page.getByTestId('folder').filter({ hasText: 'Work' })
  const folderBox = await folder.boundingBox()
  expect(folderBox).not.toBeNull()
  await dragRow(page, note, {
    x: folderBox!.x + folderBox!.width / 2,
    y: folderBox!.y + folderBox!.height / 2,
  })
  await expect(page.locator('li.note[data-depth="1"]').filter({ hasText: 'Back out' })).toBeVisible()

  // The band past the last row is the root: the scroll area fills the panel,
  // so it is the space under the rows.
  const list = await page.locator('.notes-scroll').boundingBox()
  expect(list).not.toBeNull()
  await dragRow(page, page.locator('li.note').filter({ hasText: 'Back out' }), {
    x: list!.x + list!.width / 2,
    y: list!.y + list!.height - 12,
  })

  await expect(page.locator('li.note[data-depth="0"]').filter({ hasText: 'Back out' })).toBeVisible()
})

test('dragging a filed note onto a root note takes it out of the folder', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createFolder(page, 'Work')
  await createNote(page, 'Filed')
  await createNote(page, 'Root note')
  const filed = page.locator('li.note').filter({ hasText: 'Filed' })
  const folder = page.getByTestId('folder').filter({ hasText: 'Work' })
  const folderBox = await folder.boundingBox()
  expect(folderBox).not.toBeNull()
  await dragRow(page, filed, {
    x: folderBox!.x + folderBox!.width / 2,
    y: folderBox!.y + folderBox!.height / 2,
  })
  const inside = page.locator('li.note[data-depth="1"]').filter({ hasText: 'Filed' })
  await expect(inside).toBeVisible()

  // The root note's upper half is the gap before it: dropping there leaves the
  // folder and lands the note above it, not inside the folder it came from.
  const rootNote = page.locator('li.note').filter({ hasText: 'Root note' })
  const rootBox = await rootNote.boundingBox()
  expect(rootBox).not.toBeNull()
  await dragRow(page, inside, {
    x: rootBox!.x + rootBox!.width / 2,
    y: rootBox!.y + 3,
  })

  await expect(page.locator('li.note[data-depth="0"]').filter({ hasText: 'Filed' })).toBeVisible()
  const titles = page.locator('li.note[data-depth="0"]').getByTestId('note-title')
  await expect(titles.first()).toHaveText('Filed')
})

test('dragging one note above another reorders them and the order survives a reload', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page, 'Alpha')
  await createNote(page, 'Beta')
  const titles = page.locator('li.note').getByTestId('note-title')
  await expect(titles.first()).toHaveText('Beta')

  const beta = page.locator('li.note').filter({ hasText: 'Beta' })
  const box = await beta.boundingBox()
  expect(box).not.toBeNull()

  // Dragging Beta above Alpha would be its own position, a no-op the model
  // refuses; the change is Alpha going above Beta. The row's top quarter is
  // "insert before" it.
  await dragRow(page, page.locator('li.note').filter({ hasText: 'Alpha' }), {
    x: box!.x + box!.width / 2,
    y: box!.y + 3,
  })

  await expect(titles.first()).toHaveText('Alpha')

  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.locator('li.note').getByTestId('note-title').first()).toHaveText('Alpha')
})
