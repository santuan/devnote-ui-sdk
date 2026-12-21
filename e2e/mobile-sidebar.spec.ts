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

/**
 * A real touch stream through Chromium's input pipeline, not a synthetic
 * TouchEvent: hit testing, touch-action and the non-passive listener all run
 * the way a phone drives them.
 */
async function swipeWithDeviceEvents(page: Page, points: Point[]): Promise<void> {
  const session = await page.context().newCDPSession(page)
  const at = (point: Point) => [{ x: point.x, y: point.y, id: 1 }]
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: at(points[0]!),
  })
  for (const point of points.slice(1)) {
    await page.waitForTimeout(16)
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: at(point),
    })
  }
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await session.detach()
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

  test('a rightward swipe from the left edge works over an open note editor', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await expect(page.locator('.pane-skeleton')).toHaveCount(0)
    await createNote(page)
    await expect(page.locator('.ProseMirror')).toBeVisible()
    await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0)

    // The swipe starts on the editable note body, which fills the canvas.
    const start = await page.locator('.ProseMirror').evaluate((element) => {
      const box = element.getBoundingClientRect()
      return { x: Math.min(20, box.left + 2), y: box.top + 60 }
    })
    const target = await page.evaluate(({ x, y }) => {
      const element = document.elementFromPoint(x, y)
      return {
        tag: element?.tagName ?? null,
        editable: element?.closest('[contenteditable]') !== null,
      }
    }, start)
    expect(target.editable).toBe(true)

    await swipeFromLeftEdge(page, [
      start,
      { x: start.x + 16, y: start.y + 2 },
      { x: start.x + 84, y: start.y + 4 },
    ])
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()
    await expect(page.locator('.sidebar')).toBeVisible()
  })

  test('real browser touch events from the left border open the drawer over the note', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await expect(page.locator('.pane-skeleton')).toHaveCount(0)
    await createNote(page)
    await expect(page.locator('.ProseMirror')).toBeVisible()

    const box = await page.locator('.ProseMirror').boundingBox()
    expect(box).not.toBeNull()
    const y = box!.y + 60
    // Both the editor surface's left gutter (the border itself) and the editable
    // body just inside the 24px edge zone must open the drawer with real touch.
    for (const x of [8, 20]) {
      await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0)
      await swipeWithDeviceEvents(page, [
        { x, y },
        { x: x + 16, y: y + 2 },
        { x: x + 48, y: y + 3 },
        { x: x + 90, y: y + 4 },
      ])
      await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()
      await expect(page.locator('.sidebar')).toBeVisible()
      await page.getByTestId('notes-close').tap()
      await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0)
    }
  })

  test('a rightward swipe that starts on the logo toggle opens the drawer', async ({ page }) => {
    await page.goto('/')
    await expect(page.getByTestId('empty-pane')).toBeVisible()
    const toggle = page.getByTestId('notes-toggle')
    await expect(toggle).toBeVisible()
    await expect.poll(async () => (await toggle.boundingBox())?.width ?? 0).toBeGreaterThan(0)
    const box = (await toggle.boundingBox())!
    // The toggle reaches past the 24px edge zone, so a swipe from its right side
    // must still belong to the drawer rather than being ignored by the zone.
    const startX = box.x + box.width - 2
    expect(startX).toBeGreaterThan(24)
    await swipeWithDeviceEvents(page, [
      { x: startX, y: box.y + box.height / 2 },
      { x: startX + 18, y: box.y + box.height / 2 + 2 },
      { x: startX + 56, y: box.y + box.height / 2 + 3 },
      { x: startX + 92, y: box.y + box.height / 2 + 4 },
    ])
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()
    await expect(page.locator('.sidebar')).toBeVisible()
  })

  test('a horizontal scroller at its left edge does not swallow the drawer swipe', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await expect(page.locator('.pane-skeleton')).toHaveCount(0)
    await createNote(page)
    await expect(page.locator('.ProseMirror')).toBeVisible()
    // Make the editor surface horizontally scrollable while it rests at scrollLeft
    // 0: there is no content further left to reveal, so a rightward edge swipe
    // must still open the drawer instead of being dropped by the scroller guard.
    await page.evaluate(() => {
      const prose = document.querySelector('.ProseMirror') as HTMLElement | null
      if (prose) {
        prose.style.minWidth = '700px'
        prose.textContent = 'Wide note content'
      }
    })
    const metrics = await page.evaluate(() => {
      const surface = document.querySelector('.editor-surface')
      return surface
        ? { scrollWidth: surface.scrollWidth, clientWidth: surface.clientWidth, scrollLeft: surface.scrollLeft }
        : null
    })
    expect(metrics).not.toBeNull()
    expect(metrics!.scrollWidth).toBeGreaterThan(metrics!.clientWidth + 1)
    expect(metrics!.scrollLeft).toBe(0)

    await swipeWithDeviceEvents(page, [
      { x: 8, y: 260 },
      { x: 24, y: 262 },
      { x: 60, y: 263 },
      { x: 96, y: 264 },
    ])
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()
    await expect(page.locator('.sidebar')).toBeVisible()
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
    await expect(page.locator('.pane-empty')).toBeVisible()
    await expect(page.locator('.pane-skeleton')).toHaveCount(0)
    const toggle = page.getByTestId('notes-toggle')
    const box = (await toggle.boundingBox())!
    expect(box.x + 2).toBeLessThanOrEqual(24)
    await page.touchscreen.tap(box.x + 2, box.y + box.height / 2)
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()
    await expect(page.locator('.sidebar')).toBeVisible()
  })
})
