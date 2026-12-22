import { expect, test } from '@playwright/test'
import { createNote } from './notes'

// At stacked width only the active pane paints, as the whole canvas. A pane
// switcher in the active header opens an anchored menu on a phone and
// activates the chosen pane; a desktop window keeps its columns and never
// shows the switcher.

test.describe('phone one-pane workspace', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('only the active pane paints and the header switcher switches panes through an anchored menu', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await createNote(page)
    await expect(page.getByTestId('pane-tab')).toHaveCount(1)

    // Open the row context menu in the offcanvas drawer and send the note to a
    // new pane: the source pane keeps its column empty and the new one is active.
    await page.getByTestId('notes-toggle').tap()
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()
    const row = page.locator('li.note').first()
    await row.getByTestId('note-context').dispatchEvent('contextmenu', {
      button: 2,
      clientX: 24,
      clientY: 120,
    })
    const rowMenu = page.locator('[data-slot="menu-content"]').filter({
      has: page.getByRole('menuitem', { name: 'Open in a new pane' }),
    })
    await expect(rowMenu).toBeVisible()
    await rowMenu.getByRole('menuitem', { name: 'Open in a new pane' }).tap()
    await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0)

    // Both panes stay mounted, but only the active one paints and it fills the canvas.
    await expect(page.locator('.pane')).toHaveCount(2)
    await expect(page.locator('.pane:visible')).toHaveCount(1)
    await expect(page.locator('.pane[data-active]')).toBeVisible()
    const canvas = (await page.locator('.canvas').boundingBox())!
    const active = (await page.locator('.pane[data-active]').boundingBox())!
    expect(Math.abs(active.x - canvas.x)).toBeLessThan(3)
    expect(Math.abs(active.width - canvas.width)).toBeLessThan(3)
    expect(Math.abs(active.height - canvas.height)).toBeLessThan(3)
    await expect(page.locator('.pane[data-active] .pane-empty')).toHaveCount(0)

    const switcher = page.getByTestId('pane-switcher')
    await expect(switcher).toHaveCount(1)
    await expect(switcher).toBeVisible()
    await switcher.tap()

    const menu = page.locator('.pane-switcher-menu')
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute('data-presentation', 'popover')
    const items = menu.getByRole('menuitemradio')
    await expect(items).toHaveCount(2)
    await expect(items.nth(0)).toHaveText('Pane 1: Empty panel')
    await expect(items.nth(1)).toHaveText('Pane 2: Untitled')
    await expect(items.nth(0)).toHaveAttribute('aria-checked', 'false')
    await expect(items.nth(1)).toHaveAttribute('aria-checked', 'true')
    await items.nth(0).tap()

    await expect(page.locator('.pane:visible')).toHaveCount(1)
    await expect(page.locator('.pane[data-active] .pane-empty')).toBeVisible()
    await expect(switcher).toBeVisible()
  })

  test('stacked Focus keeps the bottom-left logo and the switcher clear of the exit', async ({
    page,
  }) => {
    await page.addInitScript(() => {
      localStorage.setItem(
        'devnote:sidebar',
        JSON.stringify({
          width: 320,
          collapsed: true,
          tabs: ['all', 'pinned', 'search'],
          view: 'all',
          layout: 'focus',
          expandedFolders: [],
          focusWidth: 720,
          focusSidebarOpen: true,
        }),
      )
    })
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')
    await createNote(page)
    const tab = page.getByTestId('pane-tab').first()
    const box = (await tab.boundingBox())!
    await tab.dispatchEvent('contextmenu', {
      button: 2,
      clientX: box.x + 10,
      clientY: box.y + 10,
    })
    await page.getByRole('menuitem', { name: 'Open in a new pane' }).tap()
    await expect(page.locator('.pane')).toHaveCount(2)

    const logo = page.getByTestId('notes-toggle')
    await expect(logo).toHaveCount(1)
    await expect(logo).toBeVisible()
    const logoBox = (await logo.boundingBox())!
    const viewport = page.viewportSize()!
    expect(logoBox.x).toBeLessThan(1)
    expect(Math.abs(logoBox.y + logoBox.height - viewport.height)).toBeLessThan(1)
    // The stacked Focus header no longer reserves a top-left logo box.
    await expect(page.locator('.focus-pane-spacer')).toHaveCount(0)
    await expect(page.locator('.pane[data-active] [data-testid="pane-tab"]').first()).toBeVisible()

    const exitBox = (await page.getByTestId('focus-exit').boundingBox())!
    const switcher = page.getByTestId('pane-switcher')
    const switcherBox = (await switcher.boundingBox())!
    expect(switcherBox.x + switcherBox.width).toBeLessThanOrEqual(exitBox.x - 3)
    await switcher.tap()
    await expect(page.locator('.pane-switcher-menu')).toHaveAttribute('data-presentation', 'popover')
  })

  test('the closed drawer keeps the single logo toggle fixed at the bottom-left after a note opens in a new pane', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await createNote(page)
    await page.getByTestId('notes-toggle').tap()
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()

    const row = page.locator('li.note').first()
    await row.getByTestId('note-context').dispatchEvent('contextmenu', {
      button: 2,
      clientX: 24,
      clientY: 120,
    })
    const rowMenu = page
      .locator('[data-slot="menu-content"]')
      .filter({ has: page.getByRole('menuitem', { name: 'Open in a new pane' }) })
    await rowMenu.getByRole('menuitem', { name: 'Open in a new pane' }).tap()
    await expect(page.locator('[data-slot="drawer-content"]')).toHaveCount(0)

    await expect(page.locator('.pane')).toHaveCount(2)
    await expect(page.locator('.pane:visible')).toHaveCount(1)
    await expect(page.getByTestId('notes-toggle')).toHaveCount(1)
    const toggle = page.getByTestId('notes-toggle')
    await expect(toggle).toBeVisible()
    await expect(page.locator('.pane-header').getByTestId('notes-toggle')).toHaveCount(0)
    await expect(page.locator('.mobile-logo').getByTestId('notes-toggle')).toBeVisible()
    const toggleBox = (await toggle.boundingBox())!
    const viewport = page.viewportSize()!
    expect(toggleBox.x).toBeLessThan(1)
    expect(Math.abs(toggleBox.y + toggleBox.height - viewport.height)).toBeLessThan(1)
  })
})

test('a narrow window with a mouse also opens the pane switcher as an anchored popover', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page)
  await page.getByTestId('pane-tab').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()

  await expect(page.locator('.pane')).toHaveCount(2)
  const switcher = page.getByTestId('pane-switcher')
  await expect(switcher).toBeVisible()
  await switcher.click()
  const menu = page.locator('.pane-switcher-menu')
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute('data-presentation', 'popover')
})

test('a desktop window keeps its columns and shows no pane switcher', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)

  await page.getByTestId('pane-tab').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()

  await expect(page.locator('.pane[data-placement="column"]')).toHaveCount(2)
  await expect(page.locator('.pane:visible')).toHaveCount(2)
  await expect(page.getByTestId('pane-switcher')).toHaveCount(0)
  const boxes = await page.locator('.pane').evaluateAll((nodes) =>
    nodes.map((node) => {
      const box = node.getBoundingClientRect()
      return { x: box.x, y: box.y }
    }),
  )
  expect(boxes[0]!.x).toBeLessThan(boxes[1]!.x)
  expect(Math.abs(boxes[0]!.y - boxes[1]!.y)).toBeLessThan(3)
})
