import { expect, test, type Locator, type Page } from '@playwright/test'
import { createNote } from './notes'

/** Floats the only note as a panel of its own. */
async function floatNote(page: Page): Promise<Locator> {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page)
  await page.getByTestId('pane-tab').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()
  const floating = page.locator('.pane[data-placement="floating"]')
  await expect(floating).toHaveCount(1)
  return floating
}

async function dragBy(page: Page, handle: Locator, dx: number, dy: number): Promise<void> {
  const box = (await handle.boundingBox())!
  const x = box.x + box.width / 2
  const y = box.y + box.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await page.mouse.move(x + dx, y + dy, { steps: 8 })
  await page.mouse.up()
}

test('a floating panel dragged to the bottom pins there and resizes from top, left or right', async ({
  page,
}) => {
  const floating = await floatNote(page)
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const start = (await floating.boundingBox())!

  // Drag the header to the bottom edge.
  const header = (await floating.locator('.pane-header').boundingBox())!
  await page.mouse.move(header.x + 6, header.y + header.height / 2)
  await page.mouse.down()
  await page.mouse.move(header.x + 6, view.height - 4, { steps: 10 })
  await page.mouse.up()

  await expect(floating).toHaveAttribute('data-pinned', 'bottom')
  await expect(floating).toHaveAttribute('data-placement', 'floating')
  const pinned = (await floating.boundingBox())!
  expect(Math.round(pinned.y + pinned.height)).toBe(view.height)
  expect(Math.round(pinned.x)).toBe(Math.round(start.x))

  // A pinned panel exposes top, left and right handles, never the bottom ones.
  await expect(floating.locator('.pane-resize')).toHaveCount(5)
  await expect(floating.getByTestId('resize-pane-n')).toBeVisible()
  await expect(floating.getByTestId('resize-pane-e')).toBeVisible()
  await expect(floating.getByTestId('resize-pane-w')).toBeVisible()
  await expect(floating.getByTestId('resize-pane-ne')).toBeVisible()
  await expect(floating.getByTestId('resize-pane-nw')).toBeVisible()
  await expect(floating.getByTestId('resize-pane-s')).toHaveCount(0)

  // Top edge: grows upward, bottom edge stays on the viewport bottom.
  await dragBy(page, floating.getByTestId('resize-pane-n'), 0, -60)
  const taller = (await floating.boundingBox())!
  expect(Math.round(taller.y)).toBe(Math.round(pinned.y - 60))
  expect(Math.round(taller.height)).toBe(Math.round(pinned.height + 60))
  expect(Math.round(taller.y + taller.height)).toBe(view.height)

  // Left edge: the left edge moves, the right and bottom edges stay put.
  await dragBy(page, floating.getByTestId('resize-pane-w'), -40, 0)
  const widerLeft = (await floating.boundingBox())!
  expect(Math.round(widerLeft.x)).toBe(Math.round(taller.x - 40))
  expect(Math.round(widerLeft.width)).toBe(Math.round(taller.width + 40))
  expect(Math.round(widerLeft.x + widerLeft.width)).toBe(Math.round(taller.x + taller.width))
  expect(Math.round(widerLeft.y + widerLeft.height)).toBe(view.height)

  // Right edge: only the right edge moves; the bottom stays pinned.
  await dragBy(page, floating.getByTestId('resize-pane-e'), 30, 0)
  const widerRight = (await floating.boundingBox())!
  expect(Math.round(widerRight.x)).toBe(Math.round(widerLeft.x))
  expect(Math.round(widerRight.width)).toBe(Math.round(widerLeft.width + 30))
  expect(Math.round(widerRight.y + widerRight.height)).toBe(view.height)

  // The pin and geometry survive a reload. The collection is optimistic; give
  // the persistence adapter its turn before reading the saved row back.
  await page.waitForTimeout(400)
  await page.reload()
  const reloaded = page.locator('.pane[data-placement="floating"]')
  await expect(reloaded).toHaveAttribute('data-pinned', 'bottom')
  const saved = (await reloaded.boundingBox())!
  expect(Math.round(saved.y + saved.height)).toBe(view.height)
  expect(Math.round(saved.width)).toBe(Math.round(widerRight.width))
})

test('a floating panel snaps to the bottom when dragged near it, before touching the edge', async ({
  page,
}) => {
  const floating = await floatNote(page)
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const panel = (await floating.boundingBox())!
  const header = (await floating.locator('.pane-header').boundingBox())!
  const grabY = header.y + header.height / 2 - panel.y

  // Stop the panel's bottom 16px above the viewport floor: inside the snap zone.
  const pointerY = view.height - 16 - panel.height + grabY
  await page.mouse.move(header.x + 6, header.y + header.height / 2)
  await page.mouse.down()
  await page.mouse.move(header.x + 6, pointerY, { steps: 8 })

  // The panel is already resting on the floor before the release.
  const snapping = (await floating.boundingBox())!
  expect(Math.round(snapping.y + snapping.height)).toBe(view.height)
  await page.mouse.up()

  await expect(floating).toHaveAttribute('data-pinned', 'bottom')
  const pinned = (await floating.boundingBox())!
  expect(Math.round(pinned.y + pinned.height)).toBe(view.height)

  // Releasing farther away than the snap zone stays a free floating panel.
  const pinnedHeader = (await floating.locator('.pane-header').boundingBox())!
  await page.mouse.move(pinnedHeader.x + 6, pinnedHeader.y + pinnedHeader.height / 2)
  await page.mouse.down()
  const freePointerY = view.height - 120 - panel.height + grabY
  await page.mouse.move(pinnedHeader.x + 6, freePointerY, { steps: 8 })
  await page.mouse.up()
  await expect(floating).not.toHaveAttribute('data-pinned', 'bottom')
  const free = (await floating.boundingBox())!
  expect(Math.round(free.y + free.height)).toBe(view.height - 120)
})

test('a floating panel resizes from all four sides and corners, and dragging it up unpins', async ({
  page,
}) => {
  const floating = await floatNote(page)
  await expect(floating).not.toHaveAttribute('data-pinned', 'bottom')
  await expect(floating.locator('.pane-resize')).toHaveCount(8)

  const start = (await floating.boundingBox())!

  // North edge: moves top, keeps bottom.
  await dragBy(page, floating.getByTestId('resize-pane-n'), 0, -40)
  const north = (await floating.boundingBox())!
  expect(Math.round(north.y)).toBe(Math.round(start.y - 40))
  expect(Math.round(north.height)).toBe(Math.round(start.height + 40))
  expect(Math.round(north.y + north.height)).toBe(Math.round(start.y + start.height))

  // West edge: moves left, keeps right.
  await dragBy(page, floating.getByTestId('resize-pane-w'), -30, 0)
  const west = (await floating.boundingBox())!
  expect(Math.round(west.x)).toBe(Math.round(north.x - 30))
  expect(Math.round(west.width)).toBe(Math.round(north.width + 30))
  expect(Math.round(west.x + west.width)).toBe(Math.round(north.x + north.width))

  // East and south edges.
  await dragBy(page, floating.getByTestId('resize-pane-e'), 20, 0)
  const east = (await floating.boundingBox())!
  expect(Math.round(east.width)).toBe(Math.round(west.width + 20))
  await dragBy(page, floating.getByTestId('resize-pane-s'), 0, 25)
  const south = (await floating.boundingBox())!
  expect(Math.round(south.height)).toBe(Math.round(east.height + 25))
  expect(Math.round(south.y)).toBe(Math.round(east.y))

  // North-west corner: moves both the left and top edges.
  await dragBy(page, floating.getByTestId('resize-pane-nw'), -15, 20)
  const corner = (await floating.boundingBox())!
  expect(Math.round(corner.x)).toBe(Math.round(south.x - 15))
  expect(Math.round(corner.y)).toBe(Math.round(south.y + 20))
  expect(Math.round(corner.width)).toBe(Math.round(south.width + 15))
  expect(Math.round(corner.height)).toBe(Math.round(south.height - 20))

  // Dragging the header away from the bottom releases the pin when it lands there.
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))
  const header = (await floating.locator('.pane-header').boundingBox())!
  await page.mouse.move(header.x + 6, header.y + header.height / 2)
  await page.mouse.down()
  await page.mouse.move(header.x + 6, view.height - 4, { steps: 10 })
  await page.mouse.up()
  await expect(floating).toHaveAttribute('data-pinned', 'bottom')

  const pinnedHeader = (await floating.locator('.pane-header').boundingBox())!
  await page.mouse.move(pinnedHeader.x + 6, pinnedHeader.y + pinnedHeader.height / 2)
  await page.mouse.down()
  await page.mouse.move(pinnedHeader.x + 6, 160, { steps: 10 })
  await page.mouse.up()
  await expect(floating).not.toHaveAttribute('data-pinned', 'bottom')
  await expect(floating.locator('.pane-resize')).toHaveCount(8)
})

test('Focus mode hides a floating active pane’s resize corners', async ({ page }) => {
  const floating = await floatNote(page)
  await expect(floating.locator('.pane-resize')).toHaveCount(8)

  await page.getByTestId('settings').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByRole('button', { name: 'Focus mode', exact: true }).click()
  await page.getByTestId('settings-close').click()
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')

  await expect(floating).toHaveAttribute('data-placement', 'floating')
  await expect(floating.locator('.pane-resize')).toHaveCount(0)
  await expect(page.getByTestId('focus-splitter-left')).toBeVisible()
})
