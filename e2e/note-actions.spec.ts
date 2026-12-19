import { expect, test } from '@playwright/test'
import { createNote } from './notes'

// The row's pin and delete controls, against the real panel: quiet until the
// row is asked, small and borderless, and still the same controls underneath.
// They run against `pnpm preview` (see playwright.config.ts).

async function leaveRow(page: import('@playwright/test').Page) {
  // Moving the pointer onto the editor and focusing it clears both hover and
  // any focus the row kept from the context menu the setup opened.
  await expect(page.locator('.ProseMirror')).toBeVisible()
  await page.locator('.ProseMirror').click()
}

test('note row actions are hidden at rest and reveal on row hover', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Hover row')
  await leaveRow(page)

  const row = page.locator('li.note').filter({ hasText: 'Hover row' })
  const actions = row.locator('.note-actions')
  const pin = row.getByRole('button', { name: 'Pin Hover row' })
  const trash = row.getByRole('button', { name: 'Delete Hover row' })

  await expect(row).toBeVisible()
  await expect(actions).toHaveCSS('opacity', '0')
  await expect(pin).toHaveAttribute('aria-pressed', 'false')

  await row.hover()
  await expect(actions).toHaveCSS('opacity', '1')
  await expect(pin).toBeVisible()
  await expect(trash).toBeVisible()

  // Smaller than the old 32px boxes, with no border or fill of their own.
  for (const control of [pin, trash]) {
    await expect(control).toHaveCSS('border-top-width', '0px')
    await expect(control).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)')
    const box = await control.boundingBox()
    expect(box).not.toBeNull()
    expect(box!.width).toBeLessThan(32)
    expect(box!.height).toBeLessThan(32)
  }

  // Both tooltips stay with the same copy.
  await pin.hover()
  await expect(page.getByRole('tooltip')).toContainText('Pin note to the top')
  await trash.hover()
  await expect(page.getByRole('tooltip')).toContainText('Delete note')

  // Clicking pin still toggles the pin and keeps its pressed state.
  await row.hover()
  await pin.click()
  await expect(row).toHaveAttribute('data-pinned')
  await expect(pin).toHaveAttribute('aria-pressed', 'true')
  await pin.hover()
  await expect(page.getByRole('tooltip')).toContainText('Unpin note')

  // Clicking delete still asks and removes the row.
  await trash.click()
  await page.getByRole('button', { name: 'Delete note' }).click()
  await expect(page.locator('li.note').filter({ hasText: 'Hover row' })).toHaveCount(0)
})

test('deleting a note offers Undo in a toast with a progress bar', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Undo note')
  await leaveRow(page)

  const row = page.locator('li.note').filter({ hasText: 'Undo note' })
  await row.hover()
  await row.getByRole('button', { name: 'Delete Undo note' }).click()
  await page.getByRole('button', { name: 'Delete note' }).click()
  await expect(row).toHaveCount(0)

  const region = page.getByRole('region', { name: 'Notifications' })
  await expect(region).toContainText('Deleted “Undo note”')
  const toast = region.locator('[data-slot="toast"]')
  await expect(toast.locator('[data-slot="toast-progress"]')).toHaveCount(1)

  await region.getByRole('button', { name: 'Undo' }).click()
  await expect(page.locator('li.note').filter({ hasText: 'Undo note' })).toBeVisible()
  // The note was open before the delete, so Undo brings its tab back too.
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toContainText('Undo note')
})

test('keyboard focus reveals the row actions without a pointer', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Keyboard row')
  await leaveRow(page)

  const row = page.locator('li.note').filter({ hasText: 'Keyboard row' })
  const actions = row.locator('.note-actions')
  const title = row.getByTestId('note-title')
  const pin = row.getByRole('button', { name: 'Pin Keyboard row' })
  const trash = row.getByRole('button', { name: 'Delete Keyboard row' })

  await expect(actions).toHaveCSS('opacity', '0')
  await title.focus()
  await expect(actions).toHaveCSS('opacity', '1')

  // The controls never left the tab order: pin then delete both receive focus
  // and keep the cluster revealed while focus stays inside the row.
  await page.keyboard.press('Tab')
  await expect(pin).toBeFocused()
  await page.keyboard.press('Tab')
  await expect(trash).toBeFocused()
  await expect(actions).toHaveCSS('opacity', '1')
})
