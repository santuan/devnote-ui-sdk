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

// Wait until the drawer stops moving instead of sleeping for its animation:
// the pointer driver settles with a spring, so a fixed delay could still press
// mid-flight.
async function settleDrawer(page: Page): Promise<void> {
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        const content = document.querySelector('[data-slot="drawer-content"]')
        if (!content) throw new Error('missing drawer content')
        let stable = 0
        let last = content.getBoundingClientRect().left
        const tick = () => {
          const left = content.getBoundingClientRect().left
          stable = Math.abs(left - last) < 0.5 ? stable + 1 : 0
          last = left
          if (stable >= 3) resolve()
          else requestAnimationFrame(tick)
        }
        requestAnimationFrame(tick)
      }),
  )
}

test('a phone starts without a sidebar column and opens the drawer from the fixed bottom-left logo', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await expect(page.locator('main.shell')).toHaveAttribute('data-stacked', '')
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.getByTestId('sidebar-splitter')).toHaveCount(0)

  await createNote(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)

  const closedToggle = (await page.getByTestId('notes-toggle').boundingBox())!
  const viewport = page.viewportSize()!
  expect(closedToggle.x).toBeLessThan(1)
  expect(Math.abs(closedToggle.y + closedToggle.height - viewport.height)).toBeLessThan(1)
  await expect(page.locator('.pane-header').getByTestId('notes-toggle')).toHaveCount(0)

  await openDrawer(page)
  // Read the three rects in one frame: the drawer slides in, so separate
  // boundingBox calls would sample the animation at different offsets.
  const rightEdges = await page.evaluate(() => {
    const right = (selector: string) => {
      const element = document.querySelector(selector)
      if (!element) throw new Error(`missing ${selector}`)
      return element.getBoundingClientRect().right
    }
    return {
      drawer: right('[data-slot="drawer-content"]'),
      close: right('[data-testid="notes-close"]'),
      status: right('[data-testid="status"]'),
    }
  })
  // The top row's close keeps the same 0.5rem end inset as the list row's
  // status, so its frame never merges with the drawer's right edge.
  expect(Math.abs(rightEdges.close - rightEdges.status)).toBeLessThanOrEqual(1)
  expect(rightEdges.drawer - rightEdges.close).toBeGreaterThanOrEqual(6)

  const note = page.locator('li.note').first()
  await expect(note).toBeVisible()
  await note.getByTestId('note-title').click()
  await expectDrawerClosed(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  const reopenedToggle = (await page.getByTestId('notes-toggle').boundingBox())!
  expect(reopenedToggle.x).toBeLessThan(1)
  expect(Math.abs(reopenedToggle.y + reopenedToggle.height - viewport.height)).toBeLessThan(1)
})

test('a rightward drag keeps the drawer cover over the gap and a leftward swipe still closes it', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await openDrawer(page)
  await settleDrawer(page)

  const sidebar = (await page.locator('.sidebar').boundingBox())!
  // The sidebar's bottom padding is empty space, so the press is a drag
  // surface and never lands on a control.
  const pressY = sidebar.y + sidebar.height - 8
  await page.mouse.move(sidebar.x + sidebar.width / 2, pressY)
  await page.mouse.down()
  await page.mouse.move(sidebar.x + sidebar.width / 2 + 160, pressY, { steps: 6 })
  await expect(page.locator('[data-slot="drawer-content"]')).toHaveAttribute(
    'data-dragging',
    '',
  )

  // Sample the exposed strip while the pointer is still down: ui-sdk's
  // drawer-content::after paints there at right: 100%, so its own element must
  // be the hit target and its background must match the drawer's.
  const gap = await page.evaluate(async () => {
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)))
    const content = document.querySelector('[data-slot="drawer-content"]')
    if (!(content instanceof HTMLElement)) throw new Error('missing drawer content')
    const rect = content.getBoundingClientRect()
    const hit = document.elementFromPoint(rect.left - 8, rect.top + rect.height / 2)
    return {
      left: rect.left,
      hitIsDrawer: hit === content,
      after: getComputedStyle(content, '::after').backgroundColor,
      background: getComputedStyle(content).backgroundColor,
    }
  })
  expect(gap.left).toBeGreaterThan(16)
  expect(gap.hitIsDrawer).toBe(true)
  expect(gap.after).toBe(gap.background)

  await page.mouse.up()
  await settleDrawer(page)

  // The same drawer still closes on a swipe toward its closed edge.
  await page.mouse.move(sidebar.x + sidebar.width - 16, pressY)
  await page.mouse.down()
  await page.mouse.move(sidebar.x + 8, pressY, { steps: 6 })
  await page.mouse.up()
  await expectDrawerClosed(page)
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

