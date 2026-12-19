import { expect, test } from '@playwright/test'

// The logo toggle names the panel action in a tooltip on hover and keyboard
// focus, in both mounts: the open panel's row and the collapsed pane header.
// Its hover face still swaps the wordmark for the panel icon.

test('the logo tooltip names the panel action while open and after collapsing', async ({
  page,
}) => {
  await page.goto('/')
  const toggle = page.getByTestId('notes-toggle')
  await expect(toggle).toBeVisible()
  const tooltip = page.getByRole('tooltip')

  // Sidebar open: hovering the logo shows the hiding action and the hover face.
  await toggle.hover()
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText('Hide notes panel')
  await expect(toggle.locator('.panel-logo-icon')).toHaveCSS('opacity', '1')
  await expect(toggle.locator('.panel-logo')).toHaveCSS('opacity', '0')

  // Leaving the hover bridge hides it.
  await page.mouse.move(720, 420)
  await expect(tooltip).not.toBeVisible()

  // Keyboard focus opens it as well.
  await page.keyboard.press('Tab')
  await expect(toggle).toBeFocused()
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText('Hide notes panel')

  // Collapse the panel; the one logo moves into the main pane header.
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.sidebar')).toHaveCount(0)
  const headerToggle = page.locator('.pane-header').first().getByTestId('notes-toggle')
  await expect(headerToggle).toBeVisible()

  // Moving off the remounted logo closes its tooltip; hovering it again shows
  // the inverse action and its hover face.
  await page.mouse.move(720, 420)
  await expect(tooltip).not.toBeVisible()
  await headerToggle.hover()
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText('Show notes panel')
  await expect(headerToggle.locator('.panel-logo-icon')).toHaveCSS('opacity', '1')
  await expect(headerToggle.locator('.panel-logo')).toHaveCSS('opacity', '0')

  // Leaving hides it again and the logo returns.
  await page.mouse.move(720, 420)
  await expect(tooltip).not.toBeVisible()
  await expect(headerToggle.locator('.panel-logo-icon')).toHaveCSS('opacity', '0')
  await expect(headerToggle.locator('.panel-logo')).toHaveCSS('opacity', '1')

  // Keyboard focus in the header mount opens the closed-state tooltip too.
  await page.keyboard.press('Tab')
  await expect(headerToggle).toBeFocused()
  await expect(tooltip).toBeVisible()
  await expect(tooltip).toContainText('Show notes panel')
})
