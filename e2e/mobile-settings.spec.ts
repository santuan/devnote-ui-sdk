import { expect, test, type Page } from '@playwright/test'

// On a small touch screen the settings dialog is a bottom sheet: its tabs sit
// above the panel, the panels scroll inside the sheet, every action stays
// inside its box, and a downward swipe dismisses it. Desktop keeps the
// centered, two-column dialog (covered by app.spec.ts).
test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

async function openSettings(page: Page) {
  await page.goto('/')
  await expect(page.locator('.pane-skeleton')).toHaveCount(0)
  await page.getByTestId('empty-settings').tap()
  const content = page.locator('[data-slot="dialog-content"]')
  await expect(content).toBeVisible()
  return content
}

test('settings is a bottom sheet with horizontal tabs and scrolling panels', async ({ page }) => {
  const content = await openSettings(page)
  await expect(content).toHaveAttribute('data-presentation', 'sheet')
  const box = (await content.boundingBox())!
  expect(box.width).toBeGreaterThan(380)
  const innerHeight = await page.evaluate(() => window.innerHeight)
  expect(Math.round(box.y + box.height)).toBeGreaterThanOrEqual(innerHeight - 4)
  await expect(page.locator('[data-slot="tabs"]')).toHaveAttribute('data-orientation', 'horizontal')

  await page.locator('[data-slot="tabs-tab"]').nth(2).tap()
  for (const testid of ['export', 'import', 'reset-db']) {
    const button = (await page.getByTestId(testid).boundingBox())!
    expect(button.x).toBeGreaterThanOrEqual(box.x - 0.5)
    expect(button.x + button.width).toBeLessThanOrEqual(box.x + box.width + 0.5)
  }

  await page.locator('[data-slot="tabs-tab"]').nth(1).tap()
  const keymap = page.locator('.keymap-scroll [data-slot="scroll-area-viewport"]')
  expect(await keymap.evaluate((el) => el.scrollHeight)).toBeGreaterThan(
    await keymap.evaluate((el) => el.clientHeight),
  )
  await page.evaluate(() => {
    const view = document.querySelector('.keymap-scroll [data-slot="scroll-area-viewport"]')
    if (view) view.scrollTop = view.scrollHeight
  })
  const record = (await page.getByTestId('record-settings.open').boundingBox())!
  expect(record.x + record.width).toBeLessThanOrEqual(box.x + box.width + 0.5)
  const reset = (await page.getByTestId('reset-settings.open').boundingBox())!
  expect(reset.x + reset.width).toBeLessThanOrEqual(box.x + box.width + 0.5)

  // Dragging the sheet down dismisses it.
  const client = await page.context().newCDPSession(page)
  const x = Math.round(box.x + box.width / 2)
  const from = Math.round(box.y + 24)
  await client.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x, y: from }] })
  for (let step = 1; step <= 6; step++) {
    await client.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x, y: from + step * 60 }],
    })
    await page.waitForTimeout(20)
  }
  await client.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(content).toHaveCount(0)
})

test('the Spanish labels wrap and scroll without leaving the narrow sheet', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 })
  await page.addInitScript(() => localStorage.setItem('devnote:locale', 'es'))
  const content = await openSettings(page)
  const box = (await content.boundingBox())!
  await page.locator('[data-slot="tabs-tab"]').nth(2).tap()

  const reset = page.getByTestId('reset-db')
  await reset.scrollIntoViewIfNeeded()
  const resetBox = (await reset.boundingBox())!
  expect(resetBox.x).toBeGreaterThanOrEqual(box.x - 0.5)
  expect(resetBox.x + resetBox.width).toBeLessThanOrEqual(box.x + box.width + 0.5)

  // Tab labels never wrap and clip: the row scrolls sideways instead.
  const tabs = page.locator('[data-slot="tabs-list"]')
  const tabMetrics = await tabs.evaluate((el) => ({
    scrollWidth: el.scrollWidth,
    clientWidth: el.clientWidth,
    heights: [...el.querySelectorAll('[data-slot="tabs-tab"]')].map((tab) => tab.clientHeight),
  }))
  expect(Math.max(...tabMetrics.heights)).toBeLessThanOrEqual(32)
  expect(tabMetrics.scrollWidth).toBeGreaterThanOrEqual(tabMetrics.clientWidth)
})

test('the sheet shrinks above the on-screen keyboard', async ({ page }) => {
  const content = await openSettings(page)
  await page.locator('[data-testid="workspace-name"]').scrollIntoViewIfNeeded()
  await page.getByTestId('workspace-name').tap()
  await page.setViewportSize({ width: 390, height: 360 })
  const box = (await content.boundingBox())!
  expect(Math.round(box.y + box.height)).toBeLessThanOrEqual(361)
  await expect(page.getByTestId('settings-close')).toBeVisible()
  await expect(page.locator('.settings-panel:not([hidden]) [data-slot="scroll-area-viewport"]')).toBeVisible()
})
