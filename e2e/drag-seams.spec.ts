import { expect, test } from '@playwright/test'
import { createNote } from './notes'

// The three drag seams no pure law can see: the DOM measurement that supplies
// the rectangles, and the arithmetic that reads it. `pane-geometry.routing`
// judges the drop once it has a box; `workspace.new-column-width` judges the
// share once it has the columns. These tests measure the real elements.
// A tab dragged on an empty pane's card is already held by library.spec.ts.

/** The point under the pointer, in layout pixels, from a pane's own box. */
function inside(
  box: { x: number; y: number; width: number; height: number },
  dx: number,
  dy: number,
) {
  return { x: box.x + box.width * dx, y: box.y + box.height * dy }
}

test('a floating panel dropped on a pane header joins that pane tabs', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Stays docked')
  await createNote(page, 'Floats away')

  // The tab menu is the shortest path to a floating panel with one tab.
  await page.getByTestId('pane-tab').filter({ hasText: 'Floats away' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()

  const floating = page.locator('.pane[data-placement="floating"]')
  await expect(floating).toHaveCount(1)
  const docked = page.locator('.pane[data-placement="column"]')
  await expect(docked).toHaveCount(1)

  // The whole header band is the tab target: the band's own padding is outside
  // the strip, yet releasing there still joins the pane's tabs. It paints the
  // one strip outline, never the separate header dock outline.
  const header = docked.locator('.pane-header')
  const band = (await header.boundingBox())!
  const strip = await docked.getByTestId('pane-tabs').boundingBox()
  const onBand = { x: band.x + band.width / 2, y: band.y + 3 }
  expect(strip).not.toBeNull()
  expect(onBand.y).toBeLessThan(strip!.y)
  // The panel has no grip: its header is the drag surface, so the press lands on
  // the band's own left padding, outside the strip the panel's tab sits in.
  const handle = (await floating.locator('.pane-header').boundingBox())!

  await page.mouse.move(handle.x + 6, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(onBand.x, onBand.y, { steps: 12 })
  await expect(header).toHaveAttribute('data-drop-target', '')
  await expect(header).not.toHaveAttribute('data-dock-target', '')

  await page.mouse.up()

  // One docked column holding both notes; the floating panel closed.
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(0)
  await expect(page.locator('.pane[data-placement="column"]')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab').filter({ hasText: 'Stays docked' })).toHaveCount(1)
  await expect(page.getByTestId('pane-tab').filter({ hasText: 'Floats away' })).toHaveCount(1)
})

test('a tab dragged over a pane header joins it from outside the strip', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  for (const title of ['Left tab', 'Right tab']) await createNote(page, title)
  await page.getByTestId('pane-tab').filter({ hasText: 'Right tab' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()
  await expect(page.locator('.pane')).toHaveCount(2)

  const left = page
    .locator('.pane')
    .filter({ has: page.getByTestId('pane-tab').filter({ hasText: 'Left tab' }) })
  const right = page
    .locator('.pane')
    .filter({ has: page.getByTestId('pane-tab').filter({ hasText: 'Right tab' }) })

  const header = right.locator('.pane-header')
  const band = (await header.boundingBox())!
  const strip = (await right.getByTestId('pane-tabs').boundingBox())!
  const onBand = { x: band.x + band.width / 2, y: band.y + 3 }
  expect(onBand.y).toBeLessThan(strip.y)

  const tab = (await left.getByTestId('pane-tab').boundingBox())!
  await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2)
  await page.mouse.down()
  await page.mouse.move(onBand.x, onBand.y, { steps: 12 })
  await expect(header).toHaveAttribute('data-drop-target', '')

  await page.mouse.up()
  await expect(right.getByTestId('pane-tab')).toHaveText(['Right tab', 'Left tab'])
})

test('a floating panel dropped on an empty pane header fills that pane', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Only')

  await page.getByTestId('pane-tab').filter({ hasText: 'Only' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()
  const floating = page.locator('.pane[data-placement="floating"]')
  const docked = page.locator('.pane[data-placement="column"]')
  await expect(floating).toHaveCount(1)
  await expect(docked).toHaveCount(1)
  await expect(docked.locator('.pane-empty')).toBeVisible()

  const header = docked.locator('.pane-header')
  const band = (await header.boundingBox())!
  const handle = (await floating.locator('.pane-header').boundingBox())!
  await page.mouse.move(handle.x + 6, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(band.x + band.width / 2, band.y + 3, { steps: 12 })
  await expect(header).toHaveAttribute('data-dock-target', '')

  await page.mouse.up()
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(0)
  await expect(page.locator('.pane[data-placement="column"]')).toHaveCount(1)
  await expect(docked.getByTestId('pane-tab')).toHaveText('Only')
})

test('the drop ghost previews the exact width of the column the drop creates', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'One')
  await createNote(page, 'Two')

  const layout = (await page.getByTestId('workspace-layout').boundingBox())!
  const tab = (await page.locator('.pane-tab').filter({ hasText: 'One' }).boundingBox())!

  await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2)
  await page.mouse.down()
  await page.mouse.move(layout.x + layout.width - 6, tab.y + tab.height / 2, { steps: 12 })

  // The preview is a share of the same layout the column will take.
  const ghost = page.getByTestId('drop-ghost')
  await expect(ghost).toBeVisible()
  const preview = (await ghost.boundingBox())!
  await page.mouse.up()

  const created = page
    .locator('.pane[data-placement="column"]')
    .filter({ has: page.getByTestId('pane-tab').filter({ hasText: 'One' }) })
  await expect(created).toHaveCount(1)
  const width = (await created.boundingBox())!.width

  // The ghost is a share of the whole layout; a column is a share of the layout
  // minus the splitters between columns. Both must name the same percentage,
  // which is the promise `newColumnWidth` makes and `workspace.new-column-width`
  // judges.
  const splitter = (await page.getByTestId('splitter-0').boundingBox())!.width
  const previewed = Math.round((preview.width / layout.width) * 100)
  const actual = Math.round((width / (layout.width - splitter)) * 100)
  expect(actual).toBe(previewed)
  // In pixels that is the ghost, minus its share of the splitter's gap.
  expect(Math.abs(width - preview.width)).toBeLessThanOrEqual(splitter)
})

test('a tab released over the notes panel floats where it landed', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Sidebar landing')

  // The sidebar is inside the window but outside the notes area. The surface is
  // the window, so this release is a destination: the tab floats there instead
  // of the release silently doing nothing.
  const sidebar = (await page.locator('.sidebar').boundingBox())!
  const landing = { x: sidebar.x + sidebar.width / 2, y: sidebar.y + 240 }
  const tab = (await page.getByTestId('pane-tab').boundingBox())!

  await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2)
  await page.mouse.down()
  await page.mouse.move(landing.x, landing.y, { steps: 12 })
  await expect(page.locator('[data-tab-preview]')).toHaveAttribute('data-drop', 'float')
  await page.mouse.up()

  const floating = page.locator('.pane[data-placement="floating"]')
  await expect(floating).toHaveCount(1)
  await expect(floating.getByTestId('pane-tab')).toHaveText(['Sidebar landing'])

  // The panel hangs from the pointer with the same 24/16 offset every detach
  // uses, and the clamp leaves it alone this far from the right edge.
  const box = (await floating.boundingBox())!
  expect(Math.abs(box.x - (landing.x - 24))).toBeLessThanOrEqual(2)
  expect(Math.abs(box.y - (landing.y - 16))).toBeLessThanOrEqual(2)

  // The column it left comes back as the one docked empty pane.
  await expect(page.locator('.pane')).toHaveCount(2)
  await expect(page.locator('.pane-empty')).toHaveCount(1)
})

test('a tab from a floating panel released on a pane body joins that pane', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  for (const title of ['Alpha', 'Beta', 'Gamma']) await createNote(page, title)

  // A column of its own for Gamma, so it can float out of it.
  await page
    .locator('li.note')
    .filter({ hasText: 'Gamma' })
    .getByTestId('note-context')
    .click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()

  const first = page.locator('.pane[data-placement="column"]').first()
  const firstBox = (await first.boundingBox())!
  const gamma = (await page.locator('.pane-tab').filter({ hasText: 'Gamma' }).boundingBox())!
  await page.mouse.move(gamma.x + gamma.width / 2, gamma.y + gamma.height / 2)
  await page.mouse.down()
  const drop = inside(firstBox, 0.5, 0.65)
  await page.mouse.move(drop.x, drop.y, { steps: 12 })
  await page.mouse.up()

  const floating = page.locator('.pane[data-placement="floating"]')
  await expect(floating).toHaveCount(1)
  await expect(floating.getByTestId('pane-tab')).toHaveText(['Gamma'])

  // The docked pane keeps a strip, so its tabs are real tabs: a second one makes
  // the floating panel a real strip too, instead of a one-tab title bar.
  const docked = page.locator('.pane[data-placement="column"]')
  const alpha = (await docked.getByTestId('pane-tab').filter({ hasText: 'Alpha' }).boundingBox())!
  const strip = (await floating.getByTestId('pane-tabs').boundingBox())!
  await page.mouse.move(alpha.x + alpha.width / 2, alpha.y + alpha.height / 2)
  await page.mouse.down()
  await page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2, { steps: 12 })
  await page.mouse.up()
  await expect(floating.getByTestId('pane-tab')).toHaveText(['Gamma', 'Alpha'])

  // Released on the docked pane's body, a tab coming from a panel returns to
  // that pane: no third panel, and the tab is not left floating on its own.
  const panel = (await floating.boundingBox())!
  const dockedBox = (await docked.boundingBox())!
  const back = { x: dockedBox.x + 48, y: dockedBox.y + Math.min(140, dockedBox.height / 2) }
  // The point must not fall inside the panel the tab comes from.
  expect(panel.x > back.x + 8 || panel.y > back.y + 8).toBe(true)

  const gammaTab = (await floating.getByTestId('pane-tab').filter({ hasText: 'Gamma' }).boundingBox())!
  await page.mouse.move(gammaTab.x + gammaTab.width / 2, gammaTab.y + gammaTab.height / 2)
  await page.mouse.down()
  await page.mouse.move(back.x, back.y, { steps: 12 })
  await page.mouse.up()

  await expect(docked.getByTestId('pane-tab')).toHaveText(['Beta', 'Gamma'])
  await expect(floating.getByTestId('pane-tab')).toHaveText(['Alpha'])
  await expect(page.locator('.pane')).toHaveCount(2)
})
