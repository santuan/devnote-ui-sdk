import { expect, test, type Page } from '@playwright/test'
import { createNote } from './notes'

// The tab's own menu closes the note it was opened on, and the run of tabs to
// that tab's right. The tabs stay "Untitled", because the strip's order is the
// subject: the first tab is the one at index 0.

/** The tab at `index`, right-clicked so its own menu opens. */
async function openTabMenu(page: Page, index: number) {
  await page.getByTestId('pane-tab').nth(index).click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
}

test('the tab menu closes the note it was opened on', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  for (let index = 0; index < 3; index += 1) await createNote(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(3)

  await openTabMenu(page, 1)
  await page.getByRole('menuitem', { name: 'Close', exact: true }).click()

  await expect(page.getByTestId('pane-tab')).toHaveCount(2)
  // Closing a tab keeps the pane: no column comes or goes with it.
  await expect(page.locator('.pane[data-placement="column"]')).toHaveCount(1)
})

test('the tab menu closes every tab to the right of the one it was opened on', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  for (let index = 0; index < 4; index += 1) await createNote(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(4)

  await openTabMenu(page, 1)
  await page.getByRole('menuitem', { name: 'Close tabs to the right' }).click()

  // The anchor and the tab before it survive; the two after it are gone.
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)
  await expect(page.locator('.pane[data-placement="column"]')).toHaveCount(1)
  // The closing took the tab that was open, so the anchor is what the strip ends
  // on and the pane keeps an active tab.
  await expect(page.getByTestId('pane-tab').nth(1)).toHaveAttribute('aria-current', 'true')
})

test('a tab with nothing to its right cannot close the run', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  for (let index = 0; index < 2; index += 1) await createNote(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)

  await openTabMenu(page, 1)
  await expect(page.getByRole('menuitem', { name: 'Close tabs to the right' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
})

test('the tab menu closes every other tab and keeps the anchor active', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  for (const title of ['One', 'Two', 'Three', 'Four']) await createNote(page, title)
  await expect(page.getByTestId('pane-tab')).toHaveCount(4)

  const anchor = page.getByTestId('pane-tab').filter({ hasText: 'Two' })
  await anchor.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Close all other tabs' }).click()

  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toHaveText('Two')
  await expect(page.getByTestId('pane-tab')).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('.pane[data-placement="column"]')).toHaveCount(1)
})

test('a single-tab strip cannot close other tabs', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)

  await openTabMenu(page, 0)
  await expect(page.getByRole('menuitem', { name: 'Close all other tabs' })).toHaveAttribute(
    'aria-disabled',
    'true',
  )
})
