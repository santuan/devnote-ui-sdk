import { expect, test, type Page } from '@playwright/test'
import { createNote } from './notes'

// The wheel is measured, not modelled: only the real strip knows where the
// pointer is, and only the running app writes the tab the model switches to.
// The tabs stay "Untitled" because the rename helper is red on this baseline;
// the strip's own order is what the wheel walks, so their index is the subject.

/** The tab the model holds active, by its place in the strip. */
function currentTab(page: Page, index: number) {
  return expect(page.getByTestId('pane-tab').nth(index)).toHaveAttribute(
    'aria-current',
    'true',
  )
}

test('the wheel over a tab strip walks that pane tabs, wrapping at both ends', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  for (let index = 0; index < 3; index += 1) await createNote(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(3)

  // The third note is open, so the walk starts one step from the first tab.
  const strip = page.getByTestId('pane-tabs')
  await strip.hover()

  // The last tab wraps to the first instead of stopping.
  await page.mouse.wheel(0, 120)
  await currentTab(page, 0)

  await page.mouse.wheel(0, 120)
  await currentTab(page, 1)

  await page.mouse.wheel(0, -120)
  await currentTab(page, 0)

  // One tab per event however big the notch: 400px is one request, not ten.
  await page.mouse.wheel(0, 400)
  await currentTab(page, 1)

  // A sideways gesture belongs to the strip's own scroll, never to the tabs.
  await page.mouse.wheel(-120, 0)
  await page.waitForTimeout(200)
  await currentTab(page, 1)

  // And the wheel keeps working after a gesture that was left alone.
  await page.mouse.wheel(0, -120)
  await currentTab(page, 0)

  // Backwards off the first tab wraps too.
  await page.mouse.wheel(0, -120)
  await currentTab(page, 2)
})
