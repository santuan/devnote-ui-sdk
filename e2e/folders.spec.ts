import { expect, test, type Page } from '@playwright/test'
import { createNote } from './notes'

// The folder tree runs against the built preview like the rest of the suite:
// the OPFS store, the live list and the row menus are the parts a unit test
// cannot reach.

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

/** The row menu opens on a pointer right-click that the located element carries. */
async function openRowMenu(page: Page, testId: string, y = 60): Promise<void> {
  await page.getByTestId(testId).first().dispatchEvent('contextmenu', {
    button: 2,
    clientX: 24,
    clientY: y,
  })
}

test('the empty list offers New note and New folder from its context menu', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await expect(page.locator('li.note')).toHaveCount(0)

  const list = await page.locator('.notes-scroll').boundingBox()
  expect(list).not.toBeNull()
  const blank = { x: list!.x + list!.width / 2, y: list!.y + list!.height - 24 }

  await page.mouse.click(blank.x, blank.y, { button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'New note' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'New folder' })).toBeVisible()

  await page.getByRole('menuitem', { name: 'New note' }).click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  await expect(page.locator('li.note')).toHaveCount(1)

  // The blank area below the rows is still a creation area: a folder starts at
  // the root and opens its name inline, the same as the New folder control.
  await page.mouse.click(blank.x, blank.y, { button: 'right' })
  await page.getByRole('menuitem', { name: 'New folder' }).click()
  const field = page.getByTestId('folder-rename')
  await expect(field).toBeFocused()
  await field.fill('Context folder')
  await field.press('Enter')
  await expect(page.getByTestId('folder-title').filter({ hasText: 'Context folder' })).toBeVisible()
})

test('a folder is created, named inline and survives a reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createFolder(page, 'Work')

  // Expansion is view state in the sidebar hint, so the fresh folder survives a
  // reload open, the same way the layout and the panel's own view do.
  await page.waitForTimeout(400)
  await page.reload()
  const folder = page.getByTestId('folder').filter({ hasText: 'Work' })
  await expect(folder).toBeVisible()
  await expect(folder.getByTestId('folder-toggle')).toHaveAttribute('aria-expanded', 'true')
})

test('a note is filed through the row menu and the folder opens whole in a pane', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createFolder(page, 'Work')
  await createNote(page, 'Filed')

  // Filing is the menu path for what a drag does; the note must not be cloned
  // and the destination must open so the filed row stays visible.
  await openRowMenu(page, 'note-context', 120)
  await page.getByRole('menuitem', { name: 'Move to' }).hover()
  await page.getByRole('menuitem', { name: 'Work', exact: true }).click()

  const filed = page.locator('li.note[data-depth="1"]').filter({ hasText: 'Filed' })
  await expect(filed).toBeVisible()

  // Close the tab the note was born in, so opening the folder is what brings it
  // back rather than the tab it already had.
  await page.getByTestId('close-tab').first().click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(0)

  await openRowMenu(page, 'folder-context')
  await page.getByRole('menuitem', { name: 'Open all in this pane' }).click()

  await expect(page.getByTestId('pane-tab').filter({ hasText: 'Filed' })).toBeVisible()
})

test('a folder and its filed note share one row height and one indent line', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createFolder(page, 'Aligned')
  await createNote(page, 'Filed note')
  await openRowMenu(page, 'note-context', 120)
  await page.getByRole('menuitem', { name: 'Move to' }).hover()
  await page.getByRole('menuitem', { name: 'Aligned', exact: true }).click()

  const folderRow = page.locator('.folder-row').filter({ hasText: 'Aligned' })
  const folderTitle = page.getByTestId('folder-title').filter({ hasText: 'Aligned' })
  const note = page.locator('li.note[data-depth="1"]').filter({ hasText: 'Filed note' })
  await expect(note).toBeVisible()
  const noteRow = note.locator('.note-row')
  const noteTitle = note.getByTestId('note-title')

  const [rowF, rowN, titleF, titleN] = await Promise.all([
    folderRow.boundingBox(),
    noteRow.boundingBox(),
    folderTitle.boundingBox(),
    noteTitle.boundingBox(),
  ])
  // The note's tooltip trigger used to leave its title 32px tall while the
  // folder title was its line height; both rows now measure the same.
  expect(rowN!.height).toBe(rowF!.height)
  expect(titleN!.height).toBe(titleF!.height)
  expect(titleN!.height).toBeLessThan(24)
  // The depth step equals the disclosure plus its gap, so the child name starts
  // exactly where its folder's name does.
  expect(titleN!.x).toBe(titleF!.x)

  // Nested rows draw their ancestor guide and carry the selected surface on the
  // active note; the folder row shares the row radius.
  const noteStyle = await note.locator('.note-row').evaluate((element) => {
    const style = getComputedStyle(element)
    const guide = getComputedStyle(element, '::before')
    return {
      background: style.backgroundColor,
      radius: style.borderRadius,
      guideContent: guide.content,
      guideImage: guide.backgroundImage,
    }
  })
  expect(noteStyle.guideContent).not.toBe('none')
  expect(noteStyle.guideImage).toContain('repeating-linear-gradient')
  expect(noteStyle.radius).toBe('6px')
  expect(noteStyle.background).not.toBe('rgba(0, 0, 0, 0)')
  expect((await folderRow.evaluate((element) => getComputedStyle(element).borderRadius))).toBe('6px')
  const expandedGlyph = await page
    .locator('.folder-row')
    .filter({ hasText: 'Aligned' })
    .getByTestId('folder-toggle')
    .locator('svg')
    .innerHTML()
  await page.locator('.folder-row').filter({ hasText: 'Aligned' }).getByTestId('folder-toggle').click()
  const collapsedGlyph = await page
    .locator('.folder-row')
    .filter({ hasText: 'Aligned' })
    .getByTestId('folder-toggle')
    .locator('svg')
    .innerHTML()
  expect(collapsedGlyph).not.toBe(expandedGlyph)
})

test('deleting a folder keeps the notes it held', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createFolder(page, 'Doomed')
  await createNote(page, 'Kept')

  await openRowMenu(page, 'note-context', 120)
  await page.getByRole('menuitem', { name: 'Move to' }).hover()
  await page.getByRole('menuitem', { name: 'Doomed', exact: true }).click()
  await expect(page.locator('li.note[data-depth="1"]').filter({ hasText: 'Kept' })).toBeVisible()

  await openRowMenu(page, 'folder-context')
  await page.getByRole('menuitem', { name: 'Delete' }).click()
  await page.getByRole('button', { name: 'Delete folder' }).click()

  // The folder row is what a delete loses; the note moves up to the root.
  await expect(page.getByTestId('folder')).toHaveCount(0)
  const kept = page.locator('li.note[data-depth="0"]').filter({ hasText: 'Kept' })
  await expect(kept).toBeVisible()
})
