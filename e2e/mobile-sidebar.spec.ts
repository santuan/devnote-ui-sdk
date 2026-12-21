import { expect, test, type Page } from '@playwright/test'
import { createNote } from './notes'

// The stacked shell has no sidebar column: the notes panel opens as an
// offcanvas ui-sdk Drawer from the inline start and closes when a note is
// chosen, when the backdrop is pressed, on Escape, and when the viewport
// crosses the stacked breakpoint.

const HINT = JSON.stringify({
  width: 320,
  collapsed: false,
  tabs: ['all', 'pinned', 'search'],
  view: 'all',
  layout: 'left',
  expandedFolders: [],
  focusWidth: 720,
  focusSidebarOpen: true,
})

test.beforeEach(async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.addInitScript((hint) => {
    if (!localStorage.getItem('devnote:sidebar')) localStorage.setItem('devnote:sidebar', hint)
  }, HINT)
})

async function openDrawer(page: Page): Promise<void> {
  const toggle = page.getByTestId('notes-toggle')
  await expect(toggle).toHaveCount(1)
  await expect(toggle).toBeVisible()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await toggle.click()
  await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()
  await expect(page.locator('.sidebar')).toBeVisible()
  await expect(page.locator('[data-slot="drawer-backdrop"]')).toBeVisible()
  await expect(page.getByTestId('notes-toggle')).toHaveCount(1)
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')
}

async function expectDrawerClosed(page: Page): Promise<void> {
  await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0)
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.getByTestId('notes-toggle')).toHaveCount(1)
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'false')
}

test('a phone starts without a sidebar column and opens the drawer from the pane header', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await expect(page.locator('main.shell')).toHaveAttribute('data-stacked', '')
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.getByTestId('sidebar-splitter')).toHaveCount(0)

  await createNote(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)

  await openDrawer(page)
  const note = page.locator('li.note').first()
  await expect(note).toBeVisible()
  await note.getByTestId('note-title').click()
  await expectDrawerClosed(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
})

test('the backdrop and Escape close the drawer without writing the desktop preference', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  const before = await page.evaluate(() => localStorage.getItem('devnote:sidebar'))

  await openDrawer(page)
  const backdrop = (await page.locator('[data-slot="drawer-backdrop"]').boundingBox())!
  await page.mouse.click(backdrop.x + backdrop.width - 8, backdrop.y + backdrop.height / 2)
  await expectDrawerClosed(page)

  await openDrawer(page)
  await page.keyboard.press('Escape')
  await expectDrawerClosed(page)

  const after = await page.evaluate(() => localStorage.getItem('devnote:sidebar'))
  expect(after).toBe(before)
  expect(JSON.parse(after!).collapsed).toBe(false)
})

test('crossing the stacked breakpoint closes the drawer and restores the desktop sidebar', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await openDrawer(page)

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0)
  await expect(page.locator('.sidebar')).toBeVisible()
  await expect(page.getByTestId('sidebar-splitter')).toBeVisible()

  await page.setViewportSize({ width: 390, height: 844 })
  await expectDrawerClosed(page)
  await expect(page.locator('main.shell')).toHaveAttribute('data-stacked', '')
})

