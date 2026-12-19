import { expect, test } from '@playwright/test'
import { createNote, persistedText } from './notes'

// Saved workspaces against the real persisted store: saving the open tabs and a
// floating panel, refusing a duplicate name, and switching back after a reload
// and after the note list changed.

test('a saved workspace restores its tabs and floating panel after a reload', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'First')
  await createNote(page, 'Second')

  // Float the second note: the saved view holds a docked tab and a floating panel.
  await page.getByTestId('pane-tab').filter({ hasText: 'Second' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)

  await page.getByTestId('settings').click()
  const name = page.getByTestId('workspace-name')
  await name.fill('Writing')
  await page.getByTestId('save-workspace').click()
  await expect(page.getByTestId('saved-workspace')).toHaveCount(1)
  await expect(page.getByTestId('saved-workspace')).toContainText('Writing')
  await expect(page.getByTestId('saved-workspace')).toContainText(
    '2 notes in 2 panes · 1 floating',
  )

  // A second save with the same name is refused instead of overwriting.
  await name.fill('writing')
  await page.getByTestId('save-workspace').click()
  await expect(page.getByTestId('workspace-message')).toContainText('already named')
  await expect(page.getByTestId('saved-workspace')).toHaveCount(1)

  // Empty the layout and wait for the save to reach the database files.
  await page.getByTestId('close-all').click()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(0)
  await persistedText(page, 'Writing')
  await page.reload()
  await expect(page.getByTestId('pane-tab')).toHaveCount(0)

  // The saved row survives the reload; switch restores the floating panel.
  await page.getByTestId('settings').click()
  await page.getByTestId('workspace-switch').click()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab').filter({ hasText: 'First' })).toHaveCount(1)
  await expect(page.getByTestId('pane-tab').filter({ hasText: 'Second' })).toHaveCount(1)

  // The switched layout is the persisted workspace and survives a reload too.
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(1)
})

test('switching to a saved view drops notes deleted since it was saved', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'First')
  await createNote(page, 'Second')

  await page.getByTestId('settings').click()
  await page.getByTestId('workspace-name').fill('With both')
  await page.getByTestId('save-workspace').click()
  await expect(page.getByTestId('saved-workspace')).toHaveCount(1)
  await page.getByTestId('settings-close').click()

  // Close the tabs first so the deletion empties the list row's tab too.
  await page.getByTestId('pane-tab').filter({ hasText: 'Second' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Close', exact: true }).click()
  const row = page.locator('li.note').filter({ hasText: 'Second' })
  await row.hover()
  await row.getByRole('button', { name: 'Delete Second' }).click()
  await page.getByRole('button', { name: 'Delete note' }).click()
  await expect(row).toHaveCount(0)

  await page.getByTestId('settings').click()
  await page.getByTestId('workspace-switch').click()
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('pane-tab')).toHaveText(['First'])
  await expect(page.locator('li.note')).toHaveCount(1)
})

test('the panel selector switches saved workspaces and opens Settings to save one', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  // With nothing saved the selector still opens, names the empty list and
  // offers the way to save the current view.
  await page.getByTestId('workspaces-selector').click()
  await expect(page.getByRole('menuitem', { name: 'No saved workspaces yet' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Save current view…' })).toBeVisible()
  await page.keyboard.press('Escape')

  // First saved view: one open note, no floating panel.
  await createNote(page, 'First')
  await page.getByTestId('settings').click()
  await page.getByTestId('workspace-name').fill('One')
  await page.getByTestId('save-workspace').click()
  await expect(page.getByTestId('saved-workspace')).toHaveCount(1)
  await page.getByTestId('settings-close').click()

  // Second view: two open notes, the second floating.
  await createNote(page, 'Second')
  await page.getByTestId('pane-tab').filter({ hasText: 'Second' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(1)
  await page.getByTestId('settings').click()
  await page.getByTestId('workspace-name').fill('Two')
  await page.getByTestId('save-workspace').click()
  await page.getByTestId('settings-close').click()

  await page.getByTestId('workspaces-selector').click()
  await page.getByRole('menuitem', { name: 'One', exact: true }).click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toHaveText('First')
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(0)

  await page.getByTestId('workspaces-selector').click()
  await page.getByRole('menuitem', { name: 'Two', exact: true }).click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(1)

  // Save current view… opens Settings › Workspace, where the name field is.
  await page.getByTestId('workspaces-selector').click()
  await page.getByRole('menuitem', { name: 'Save current view…' }).click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByTestId('workspace-name')).toBeVisible()
})

test('a saved workspace can be deleted and stays gone after a reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await page.getByTestId('settings').click()
  await page.getByTestId('workspace-name').fill('Temporary')
  await page.getByTestId('save-workspace').click()
  await expect(page.getByTestId('saved-workspace')).toHaveCount(1)

  await page.getByTestId('workspace-delete').click()
  await expect(page.getByTestId('saved-workspace')).toHaveCount(0)
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.locator('.pane-empty')).toBeVisible()
  await page.getByTestId('settings').click()
  await expect(page.getByTestId('saved-workspace')).toHaveCount(0)
})
