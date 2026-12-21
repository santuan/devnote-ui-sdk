import { expect, test, type Page } from '@playwright/test'
import { createNote } from './notes'

// Focus mode is the only workspace mode besides the base shell. These tests
// drive the real shell: enter Focus from Settings, measure the centered pane,
// resize it and exit through the top-right close control. They run against
// `pnpm preview` (see playwright.config.ts), where the startup shell reserves
// the same geometry the app paints.

/** Settings › Workspace has one mode control: Focus mode. */
async function chooseFocus(page: Page): Promise<void> {
  await page.getByTestId('settings').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Focus mode', exact: true }).click()
  await page.getByTestId('settings-close').click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
}

test('the base shell keeps the panel before the canvas and a rightward drag', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'left')
  const canvas = (await page.locator('.canvas').boundingBox())!
  const splitter = (await page.getByTestId('sidebar-splitter').boundingBox())!
  const sidebar = (await page.locator('.sidebar').boundingBox())!
  expect(sidebar.x).toBeLessThan(splitter.x)
  expect(splitter.x).toBeLessThan(canvas.x)

  // The handle grows the panel to the right, and so does ArrowRight.
  await page.mouse.move(splitter.x + splitter.width / 2, splitter.y + splitter.height / 2)
  await page.mouse.down()
  await page.mouse.move(splitter.x + splitter.width / 2 + 80, splitter.y + splitter.height / 2, {
    steps: 10,
  })
  await page.mouse.up()
  const dragged = (await page.locator('.sidebar').boundingBox())!
  expect(dragged.width).toBeGreaterThan(sidebar.width + 40)

  await page.getByTestId('sidebar-splitter').focus()
  await page.keyboard.press('ArrowRight')
  const stepped = (await page.locator('.sidebar').boundingBox())!
  expect(stepped.width).toBeGreaterThan(dragged.width)

  // Focus mode is the only workspace layout control, and it rests off.
  await page.getByTestId('settings').click()
  await expect(page.getByTestId('focus-mode')).toHaveAttribute('aria-pressed', 'false')
})

test('Focus centers the active pane, resizes both sides, survives reload and exits by its close control', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await chooseFocus(page)
  const shell = page.locator('main.shell')
  await expect(shell).toHaveAttribute('data-layout', 'focus')
  // Entering Focus closes the notes panel, so the canvas takes the window.
  await expect(page.locator('.sidebar')).toHaveCount(0)

  const canvas = (await page.locator('.canvas').boundingBox())!
  const pane = page.locator('.pane[data-active]')
  const before = (await pane.boundingBox())!
  // The pane sits in the middle of the canvas with equal gutters on both sides.
  const beforeGap = (box: { x: number; width: number }) =>
    Math.abs(box.x - canvas.x - (canvas.x + canvas.width - (box.x + box.width)))
  expect(beforeGap(before)).toBeLessThan(3)
  await expect(page.getByTestId('focus-splitter-left')).toBeVisible()
  await expect(page.getByTestId('focus-splitter-right')).toBeVisible()

  // The exit control is pinned to the window's top-right corner, and the logo
  // toggle to the top-left, both above everything else.
  const exit = page.getByTestId('focus-exit')
  await expect(exit).toBeVisible()
  const exitBox = (await exit.boundingBox())!
  const viewport = page.viewportSize()!
  expect(exitBox.y).toBeLessThan(24)
  expect(exitBox.x + exitBox.width).toBeGreaterThan(viewport.width - 24)
  await expect(page.getByTestId('notes-toggle')).toHaveCount(1)
  const logoBox = (await page.getByTestId('notes-toggle').boundingBox())!
  expect(logoBox.x).toBeLessThan(24)
  expect(logoBox.y).toBeLessThan(24)

  // Dragging the left handle left grows the pane by twice the travel, so both
  // sides move by the same amount and the pane stays centered.
  const handle = (await page.getByTestId('focus-splitter-left').boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(handle.x + handle.width / 2 - 50, handle.y + handle.height / 2, {
    steps: 10,
  })
  await page.mouse.up()
  const grown = (await pane.boundingBox())!
  expect(grown.width).toBeGreaterThan(before.width + 80)
  // Twice the 50px travel plus the 10px handle offset from the pane's edge.
  expect(Math.abs(grown.width - (before.width + 110))).toBeLessThan(6)
  expect(beforeGap(grown)).toBeLessThan(3)

  // ArrowLeft on the left handle grows the pane, mirrored like the pointer.
  await page.getByTestId('focus-splitter-left').focus()
  await page.keyboard.press('ArrowLeft')
  const stepped = (await pane.boundingBox())!
  expect(stepped.width).toBeGreaterThan(grown.width)

  // The width and the closed panel are hint fields, so a reload paints the same centered box.
  await page.reload()
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')
  await expect(page.locator('.sidebar')).toHaveCount(0)
  const reloadedCanvas = (await page.locator('.canvas').boundingBox())!
  const reloaded = (await page.locator('.pane[data-active]').boundingBox())!
  expect(Math.abs(reloaded.width - stepped.width)).toBeLessThan(3)
  expect(
    Math.abs(
      reloaded.x -
        reloadedCanvas.x -
        (reloadedCanvas.x + reloadedCanvas.width - (reloaded.x + reloaded.width)),
    ),
  ).toBeLessThan(3)

  // The pinned logo toggles the notes panel yet stays in the top-left corner.
  const pinnedLogo = page.getByTestId('notes-toggle')
  await pinnedLogo.click()
  await expect(page.locator('.sidebar')).toBeVisible()
  const openedLogo = (await pinnedLogo.boundingBox())!
  expect(openedLogo.x).toBeLessThan(24)
  expect(openedLogo.y).toBeLessThan(24)
  await pinnedLogo.click()
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.getByTestId('notes-toggle')).toHaveCount(1)
  const collapsedLogo = (await page.getByTestId('notes-toggle').boundingBox())!
  expect(collapsedLogo.x).toBeLessThan(24)
  expect(collapsedLogo.y).toBeLessThan(24)

  // The top-right close control leaves Focus mode and brings the normal shell back.
  await page.getByTestId('focus-exit').click()
  await expect(shell).toHaveAttribute('data-layout', 'left')
  expect(await page.locator('.workspace-layout').getAttribute('data-focus')).toBeNull()
  await expect(page.getByTestId('focus-exit')).toHaveCount(0)
  await expect(page.getByTestId('focus-splitter-left')).toHaveCount(0)
  const restored = (await page.locator('.pane[data-active]').boundingBox())!
  expect(Math.abs(restored.width - reloadedCanvas.width)).toBeLessThan(3)
})

test('leaving Focus restores the notes panel to how it was before Focus', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.locator('.sidebar')).toBeVisible()

  await chooseFocus(page)
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')
  await expect(page.locator('.sidebar')).toHaveCount(0)

  // Exiting returns to the open sidebar it had before Focus.
  await page.getByTestId('focus-exit').click()
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'left')
  await expect(page.locator('.sidebar')).toBeVisible()
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')

  // The remembered state is in the hint: a reload while focused still reopens
  // the sidebar on exit.
  await chooseFocus(page)
  await page.reload()
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await page.getByTestId('focus-exit').click()
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'left')
  await expect(page.locator('.sidebar')).toBeVisible()
})

test('leaving Focus keeps the notes panel closed when it was closed before', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')
  await page.getByTestId('notes-toggle').click()
  await expect(page.locator('.sidebar')).toHaveCount(0)

  // Settings is hidden with the panel closed; the leader toggles Focus.
  await page.keyboard.press('Control+Space')
  await page.keyboard.press('f')
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')
  await expect(page.locator('.sidebar')).toHaveCount(0)

  await page.getByTestId('focus-exit').click()
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'left')
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'false')
})

test('the Focus mode leader toggles focus mode on and off', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('settings')).toBeVisible()

  await page.keyboard.press('Control+Space')
  await page.keyboard.press('f')
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.getByTestId('focus-exit')).toBeVisible()

  await page.keyboard.press('Control+Space')
  await page.keyboard.press('f')
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'left')
  await expect(page.getByTestId('focus-exit')).toHaveCount(0)
})

test('a floating active pane hides its minimize control in Focus mode', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('settings')).toBeVisible()

  await page.locator('.pane-empty').click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  await page.getByTestId('pane-tab').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(1)
  await expect(page.getByTestId('minimize-pane')).toHaveCount(1)

  await page.keyboard.press('Control+Space')
  await page.keyboard.press('f')
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')
  await expect(page.getByTestId('minimize-pane')).toHaveCount(0)

  await page.keyboard.press('Control+Space')
  await page.keyboard.press('f')
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'left')
  await expect(page.getByTestId('minimize-pane')).toHaveCount(1)
})

test('Focus mode does not let a floating pane drag invisibly', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await page.locator('.pane-empty').click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  await page.getByTestId('pane-tab').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()
  const floating = page.locator('.pane[data-placement="floating"]')
  await expect(floating).toHaveCount(1)
  const before = (await floating.boundingBox())!

  await page.keyboard.press('Control+Space')
  await page.keyboard.press('f')
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')

  const header = (await floating.locator('.pane-header').boundingBox())!
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2)
  await page.mouse.down()
  await page.mouse.move(header.x + header.width / 2 + 120, header.y + header.height / 2 + 90, {
    steps: 8,
  })
  await page.mouse.up()

  await page.keyboard.press('Control+Space')
  await page.keyboard.press('f')
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'left')
  const after = (await floating.boundingBox())!
  expect(Math.round(after.x)).toBe(Math.round(before.x))
  expect(Math.round(after.y)).toBe(Math.round(before.y))
})

test('dragging a tab to float it in Focus mode exits Focus mode', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Stays')
  await createNote(page, 'Floats')

  await page.keyboard.press('Control+Space')
  await page.keyboard.press('f')
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')

  const tab = page.getByTestId('pane-tab').filter({ hasText: 'Floats' })
  const box = (await tab.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2)
  await page.mouse.down()
  await page.mouse.move(640, 420, { steps: 12 })
  await page.mouse.up()

  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'left')
  await expect(page.getByTestId('focus-exit')).toHaveCount(0)
  await expect(page.getByTestId('focus-splitter-left')).toHaveCount(0)
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(1)
  await expect(
    page.locator('.pane[data-placement="floating"]').getByTestId('pane-tab'),
  ).toHaveText('Floats')
  await expect(page.locator('.sidebar')).toBeVisible()
})

test('Focus keeps the centered pane clear of the top-right close control', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await chooseFocus(page)
  const exitBox = (await page.getByTestId('focus-exit').boundingBox())!
  const canvas = (await page.locator('.canvas').boundingBox())!
  const pane = page.locator('.pane[data-active]')

  // Ask for more width than the canvas can give: the pane stops before the
  // exit control instead of slipping underneath it.
  const handle = (await page.getByTestId('focus-splitter-left').boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 1, handle.y + handle.height / 2, { steps: 10 })
  await page.mouse.up()

  const box = (await pane.boundingBox())!
  expect(box.x + box.width).toBeLessThanOrEqual(exitBox.x - 4)
  expect(
    Math.abs(box.x - canvas.x - (canvas.x + canvas.width - (box.x + box.width))),
  ).toBeLessThan(3)
})

test('Focus has no 1200px cap and only keeps the exit control clear', async ({ page }) => {
  await page.setViewportSize({ width: 1600, height: 800 })
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await chooseFocus(page)
  const canvas = (await page.locator('.canvas').boundingBox())!
  const exitBox = (await page.getByTestId('focus-exit').boundingBox())!
  const pane = page.locator('.pane[data-active]')
  const handle = (await page.getByTestId('focus-splitter-left').boundingBox())!
  await page.mouse.move(handle.x + handle.width / 2, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(canvas.x + 1, handle.y + handle.height / 2, { steps: 10 })
  await page.mouse.up()

  const box = (await pane.boundingBox())!
  expect(box.width).toBeGreaterThan(1200)
  expect(Math.abs(box.width - (canvas.width - 96))).toBeLessThan(4)
  expect(box.x + box.width).toBeLessThanOrEqual(exitBox.x - 4)
  expect(
    Math.abs(box.x - canvas.x - (canvas.x + canvas.width - (box.x + box.width))),
  ).toBeLessThan(3)
})

test('stacked paints one active pane with the switcher, and desktop restores the columns', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await page.locator('.pane-empty').click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  await page.getByTestId('pane-tab').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()

  await expect(page.locator('.pane[data-placement="column"]')).toHaveCount(2)
  await expect(page.locator('.pane:visible')).toHaveCount(2)
  await expect(page.getByTestId('pane-switcher')).toHaveCount(0)

  await page.setViewportSize({ width: 900, height: 720 })
  await expect(page.getByTestId('workspace-layout')).toHaveAttribute('data-stacked', '')
  await expect(page.locator('.pane')).toHaveCount(2)
  await expect(page.locator('.pane:visible')).toHaveCount(1)
  await expect(page.getByTestId('pane-switcher')).toBeVisible()
  const canvas = (await page.locator('.canvas').boundingBox())!
  const active = (await page.locator('.pane[data-active]').boundingBox())!
  expect(Math.abs(active.x - canvas.x)).toBeLessThan(3)
  expect(Math.abs(active.width - canvas.width)).toBeLessThan(3)
  expect(Math.abs(active.height - canvas.height)).toBeLessThan(3)

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(page.getByTestId('pane-switcher')).toHaveCount(0)
  await expect(page.locator('.pane:visible')).toHaveCount(2)
})

test('a floating pane paints as the full canvas pane while stacked and keeps its desktop box', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await page.locator('.pane-empty').click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  await page.getByTestId('pane-tab').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()

  const floating = page.locator('.pane[data-placement="floating"]')
  await expect(floating).toHaveCount(1)
  const before = (await floating.boundingBox())!
  await expect(page.getByTestId('minimize-pane')).toHaveCount(1)
  await expect(page.getByTestId('resize-pane')).toHaveCount(1)

  await page.setViewportSize({ width: 900, height: 720 })
  await expect(page.getByTestId('workspace-layout')).toHaveAttribute('data-stacked', '')
  const canvas = (await page.locator('.canvas').boundingBox())!
  const stacked = (await floating.boundingBox())!
  expect(Math.abs(stacked.x - canvas.x)).toBeLessThan(3)
  expect(Math.abs(stacked.width - canvas.width)).toBeLessThan(3)
  expect(Math.abs(stacked.height - canvas.height)).toBeLessThan(3)
  await expect(page.getByTestId('minimize-pane')).toHaveCount(0)
  await expect(page.locator('.pane-resize')).toHaveCount(0)
  await expect(floating.locator('.pane-header')).not.toHaveAttribute('title')

  // The header is no drag surface while stacked: the stored floating box stays put.
  const header = (await floating.locator('.pane-header').boundingBox())!
  await page.mouse.move(header.x + header.width / 2, header.y + header.height / 2)
  await page.mouse.down()
  await page.mouse.move(header.x + header.width / 2 + 90, header.y + header.height / 2 + 60, {
    steps: 8,
  })
  await page.mouse.up()

  await page.setViewportSize({ width: 1280, height: 900 })
  await expect(floating).toHaveCount(1)
  const after = (await floating.boundingBox())!
  expect(Math.round(after.x)).toBe(Math.round(before.x))
  expect(Math.round(after.y)).toBe(Math.round(before.y))
  await expect(page.getByTestId('minimize-pane')).toHaveCount(1)
})

test('a narrow window wins over Focus mode, and keeps it for the wide one', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await chooseFocus(page)
  await expect(page.getByTestId('focus-splitter-left')).toBeVisible()

  await page.setViewportSize({ width: 900, height: 720 })
  // Below 960px there is one column, whatever the hint says. Solid paints a bare
  // boolean data attribute as an empty value.
  await expect(page.getByTestId('workspace-layout')).toHaveAttribute('data-stacked', '')
  await expect(page.getByTestId('focus-splitter-left')).toHaveCount(0)
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.getByTestId('sidebar-splitter')).toHaveCount(0)
  // The way out is still there while narrow.
  await expect(page.getByTestId('focus-exit')).toBeVisible()

  // Widening applies Focus mode again instead of erasing it.
  await page.setViewportSize({ width: 1280, height: 720 })
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')
  await expect(page.getByTestId('focus-splitter-left')).toBeVisible()

  await page.reload()
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.getByTestId('focus-splitter-left')).toBeVisible()
})
