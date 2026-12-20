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

type Point = { x: number; y: number }

async function swipeFromLeftEdge(page: Page, points: Point[]): Promise<boolean[]> {
  return page.evaluate(({ points }) => {
    const target = document.elementFromPoint(points[0]!.x, points[0]!.y)
    if (!target) throw new Error('no element at the left edge')
    const touch = (point: Point, identifier = 1) =>
      new Touch({
        identifier,
        target,
        clientX: point.x,
        clientY: point.y,
        pageX: point.x,
        pageY: point.y,
        screenX: point.x,
        screenY: point.y,
      })
    const first = touch(points[0]!)
    target.dispatchEvent(
      new TouchEvent('touchstart', {
        bubbles: true,
        cancelable: true,
        touches: [first],
        targetTouches: [first],
        changedTouches: [first],
      }),
    )
    const results: boolean[] = []
    let last = first
    for (const point of points.slice(1)) {
      last = touch(point)
      results.push(
        target.dispatchEvent(
          new TouchEvent('touchmove', {
            bubbles: true,
            cancelable: true,
            touches: [last],
            targetTouches: [last],
            changedTouches: [last],
          }),
        ),
      )
    }
    target.dispatchEvent(
      new TouchEvent('touchend', {
        bubbles: true,
        cancelable: true,
        touches: [],
        targetTouches: [],
        changedTouches: [last],
      }),
    )
    return results
  }, { points })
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

test.describe('phone left-edge swipe', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a rightward swipe from the left edge prevents the browser default and opens the drawer', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await expect(page.locator('.pane-skeleton')).toHaveCount(0)
    await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0)

    const results = await swipeFromLeftEdge(page, [
      { x: 8, y: 400 },
      { x: 24, y: 402 },
      { x: 92, y: 404 },
    ])
    expect(results).toEqual([false, false])
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()
    await expect(page.locator('.sidebar')).toBeVisible()
    await expect(page.getByTestId('notes-toggle')).toHaveCount(1)
    await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')
  })

  test('a vertical swipe from the left edge never prevents the scroll or opens the drawer', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await expect(page.locator('.pane-skeleton')).toHaveCount(0)

    const results = await swipeFromLeftEdge(page, [
      { x: 8, y: 300 },
      { x: 12, y: 352 },
      { x: 16, y: 430 },
    ])
    expect(results).toEqual([true, true])
    await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0)
    await expect(page.locator('.sidebar')).toHaveCount(0)
    await expect(page.getByTestId('notes-toggle')).toHaveCount(1)
    await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'false')
  })

  test('a tap at the left edge still presses the pane header toggle', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.pane-skeleton')).toHaveCount(0)
    const toggle = page.getByTestId('notes-toggle')
    const box = (await toggle.boundingBox())!
    expect(box.x + 2).toBeLessThanOrEqual(24)
    await page.touchscreen.tap(box.x + 2, box.y + box.height / 2)
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()
    await expect(page.locator('.sidebar')).toBeVisible()
  })
})
