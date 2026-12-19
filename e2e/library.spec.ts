import { expect, test, type Locator, type Page } from '@playwright/test'
import { createNote, persistedText } from './notes'

// The sidebar's per-row actions, against the real persisted list: the pin
// glyph, the inline rename and the workspace reset of "Close all". They run
// against `pnpm preview` (see playwright.config.ts).

test('pinning and renaming a row survive a reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page, 'Pinned note')

  const row = page.locator('li.note').filter({ hasText: 'Pinned note' })
  await expect(row).not.toHaveAttribute('data-pinned')
  await expect(row.getByRole('button', { name: 'Pin Pinned note' })).toBeVisible()

  await row.getByRole('button', { name: 'Pin Pinned note' }).click()
  // The toggle keeps one name and reports its state through `aria-pressed`; the
  // filled glyph is only the visual face of that.
  await expect(row).toHaveAttribute('data-pinned')
  await expect(row.getByRole('button', { name: 'Pin Pinned note' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  // A rename keeps its draft in the field and commits on blur, so the open tabs
  // retitle once instead of per keystroke. Pinning bumps `updatedAt`, so the row
  // moves to the top: wait for the list to settle before clicking it again.
  await page.waitForTimeout(400)
  await row.getByTestId('note-context').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Rename' }).click()
  const field = page.getByTestId('note-rename')
  await expect(field).toBeFocused()
  await field.fill('Renamed note')
  await field.press('Enter')
  await expect(page.getByTestId('note-title').filter({ hasText: 'Renamed note' })).toBeVisible()

  // The collection is optimistic; give the persistence adapter its turn.
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.getByTestId('note-title').filter({ hasText: 'Renamed note' })).toBeVisible()
  await expect(page.locator('li.note').filter({ hasText: 'Renamed note' })).toHaveAttribute(
    'data-pinned',
  )
})

test('close all leaves one empty pane and keeps the notes', async ({ page }) => {  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  for (const title of ['First', 'Second']) await createNote(page, title)

  // Both notes are open: one pane holding two tabs.
  await page.getByTestId('note-title').filter({ hasText: 'First' }).click()
  await page.getByTestId('note-title').filter({ hasText: 'Second' }).click()
  await expect(page.locator('.pane')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)

  await page.getByTestId('settings').click()
  await page.getByTestId('close-all').click()
  await page.getByTestId('settings-close').click()

  // Closing panes is layout, never deletion: the workspace falls back to its one
  // empty pane and the list keeps both notes.
  await expect(page.locator('.pane')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toHaveCount(0)
  await expect(page.getByTestId('note-title')).toHaveCount(2)

  // The empty pane is the way back: pressing its button creates a note and focuses it.
  await page.getByTestId('empty-pane').click()
  await expect(page.getByTestId('pane-tab')).toHaveText('Untitled')
  await expect(page.locator('.ProseMirror')).toBeVisible()
})

test('text written in the editor survives a reload', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page, 'Written note')

  await expect(page.locator('.ProseMirror')).toBeVisible()
  await page.locator('.ProseMirror').click()
  await page.keyboard.type('Saved words')
  // Wait for the bytes, not for a duration: the editor debounces by 200 ms and
  // the row then waits for the database, which is what a fixed sleep was betting
  // on. An update that never persisted was exactly the production bug.
  await persistedText(page, 'Saved words')

  await page.reload()
  await expect(page.getByTestId('notes-toggle')).toBeVisible()
  // The workspace is persisted too, so the note reopens in its tab.
  await expect(page.getByTestId('pane-tab')).toHaveText('Written note')
  await expect(page.locator('.ProseMirror')).toContainText('Saved words')
})

test('the square Devnote logo toggle opens and closes the notes panel', async ({ page }) => {
  await page.goto('/')
  const sidebar = page.locator('.sidebar')
  const toggle = page.getByTestId('notes-toggle')
  const logo = toggle.locator('.panel-logo')
  const icon = toggle.locator('.panel-logo-icon')

  await expect(page.getByTestId('settings')).toBeVisible()
  await expect(toggle).toHaveCount(1)
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await expect(toggle).toHaveAttribute('aria-label', 'Notes panel')
  await expect(toggle).toHaveCSS('border-top-width', '0px')
  await expect(logo).toHaveAttribute('role', 'img')
  await expect(logo).toHaveAttribute('aria-label', 'Devnote')
  await expect(sidebar.locator('h1')).toHaveCount(0)
  await expect(page.locator('.topbar')).toHaveCount(0)

  // The logo toggle is a square 2rem control like the row's other buttons, and
  // the wordmark itself fills a square box inside it.
  const toggleBox = await toggle.boundingBox()
  const logoBox = await logo.boundingBox()
  const settingsBox = await page.getByTestId('settings').boundingBox()
  expect(toggleBox).not.toBeNull()
  expect(logoBox).not.toBeNull()
  expect(settingsBox).not.toBeNull()
  expect(Math.abs(toggleBox!.width - toggleBox!.height)).toBeLessThan(1)
  expect(Math.abs(toggleBox!.width - settingsBox!.width)).toBeLessThan(1)
  expect(Math.abs(toggleBox!.height - settingsBox!.height)).toBeLessThan(1)
  expect(Math.abs(logoBox!.width - logoBox!.height)).toBeLessThan(1)
  expect(logoBox!.x).toBeGreaterThanOrEqual(toggleBox!.x)
  expect(logoBox!.x + logoBox!.width).toBeLessThanOrEqual(toggleBox!.x + toggleBox!.width + 1)

  // The wordmark is the resting face; the sidebar glyph sits over the same square
  // hidden by opacity. Playwright treats opacity: 0 as visible, so the hover
  // check reads the computed opacity instead.
  await expect(logo).toHaveCSS('opacity', '1')
  await expect(icon).toHaveCSS('opacity', '0')
  await expect(icon).toBeVisible()

  await toggle.hover()
  await expect(icon).toHaveCSS('opacity', '1')
  await expect(logo).toHaveCSS('opacity', '0')
  await page.mouse.move(4, 4)
  await expect(icon).toHaveCSS('opacity', '0')
  await expect(logo).toHaveCSS('opacity', '1')

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(toggle).toHaveCount(1)
  await expect(page.locator('.sidebar')).toHaveCount(0)
  // The canvas takes the whole shell, and the one logo toggle moves into the main
  // pane header with the same square measure.
  await expect(page.getByTestId('settings')).toHaveCount(0)
  const header = page.locator('.pane-header').first()
  const headerToggle = header.getByTestId('notes-toggle')
  await expect(headerToggle).toBeVisible()
  await expect(headerToggle.locator('.panel-logo')).toHaveCount(1)
  const headerBox = await headerToggle.boundingBox()
  expect(headerBox).not.toBeNull()
  expect(Math.abs(headerBox!.width - headerBox!.height)).toBeLessThan(1)
  expect(Math.abs(headerBox!.width - toggleBox!.width)).toBeLessThan(1)
  // The toggle sits on the panel gutter in both mounts; collapsing must not
  // move it by the pixel the pane edge could steal from the header.
  expect(Math.abs(headerBox!.x - toggleBox!.x)).toBeLessThan(0.5)
  expect(Math.abs(headerBox!.y - toggleBox!.y)).toBeLessThan(0.5)

  // The choice outlives the page: the panel stays closed after a reload.
  await page.reload()
  await expect(page.getByTestId('notes-toggle')).toHaveCount(1)
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.locator('.pane-header').first().getByTestId('notes-toggle')).toBeVisible()

  await page.getByTestId('notes-toggle').click()
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')
  await expect(page.getByTestId('settings')).toBeVisible()
  await expect(page.locator('.sidebar').locator('.panel-logo')).toBeVisible()
})

test('the hover face stays while the logo toggle moves under the pointer', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  const toggle = page.getByTestId('notes-toggle')
  const logo = toggle.locator('.panel-logo')
  const icon = toggle.locator('.panel-logo-icon')

  await toggle.hover()
  await expect(icon).toHaveCSS('opacity', '1')
  await expect(logo).toHaveCSS('opacity', '0')

  // Record every frame across both toggles. The toggle unmounts and remounts
  // under the pointer: the browser drops :hover from the new element until the
  // pointer moves, so the resting logo must never flash back for a frame.
  await page.evaluate(() => {
    const samples: Array<{ logo: number; icon: number }> = []
    const state = { samples, running: true }
    ;(window as unknown as { __toggleFrames?: typeof state }).__toggleFrames = state
    const frame = () => {
      const current = document.querySelector('[data-testid="notes-toggle"]')
      const mark = current?.querySelector('.panel-logo')
      const glyph = current?.querySelector('.panel-logo-icon')
      if (mark && glyph) {
        samples.push({
          logo: Number(getComputedStyle(mark).opacity),
          icon: Number(getComputedStyle(glyph).opacity),
        })
      }
      if (state.running) requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)
  })

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await page.waitForTimeout(200)
  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(200)

  const frames = await page.evaluate(() => {
    const state = (window as unknown as {
      __toggleFrames?: { samples: Array<{ logo: number; icon: number }>; running: boolean }
    }).__toggleFrames
    if (!state) return []
    state.running = false
    return state.samples
  })
  expect(frames.length).toBeGreaterThan(2)
  for (const frame of frames) {
    expect(frame).toEqual({ logo: 0, icon: 1 })
  }

  // Moving the pointer away restores the resting logo.
  await page.mouse.move(4, 4)
  await expect(icon).toHaveCSS('opacity', '0')
  await expect(logo).toHaveCSS('opacity', '1')
})

test('a remounted toggle away from the pointer keeps the resting logo', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  const toggle = page.getByTestId('notes-toggle')
  await toggle.hover()
  await expect(toggle.locator('.panel-logo-icon')).toHaveCSS('opacity', '1')

  // Close the panel from its top-right control: the pointer stays there while the
  // same toggle remounts in the main pane header at the top-left.
  await page.getByTestId('notes-close').click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')
  await expect(toggle.locator('.panel-logo')).toHaveCSS('opacity', '1')
  await expect(toggle.locator('.panel-logo-icon')).toHaveCSS('opacity', '0')
  await page.waitForTimeout(200)
  await expect(toggle.locator('.panel-logo')).toHaveCSS('opacity', '1')
  await expect(toggle.locator('.panel-logo-icon')).toHaveCSS('opacity', '0')
})

test('a tab opens a new pane from its own menu', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  for (const title of ['Left tab', 'Right tab']) await createNote(page, title)
  await expect(page.locator('.pane')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)

  // The action lives on the tab, so it is not a header button any more.
  await expect(page.getByTestId('move-tab')).toHaveCount(0)

  const tabs = () =>
    page
      .locator('.pane')
      .evaluateAll((panes) =>
        panes.map((pane) => [...pane.querySelectorAll('[data-testid="pane-tab"]')].map((tab) => tab.textContent)),
      )

  await page.getByTestId('pane-tab').filter({ hasText: 'Right tab' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()

  await expect(page.locator('.pane')).toHaveCount(2)
  // The tab left its pane and opened the next column; the note was moved, not
  // copied, and the tab it left behind keeps the other note.
  expect(await tabs()).toEqual([['Left tab'], ['Right tab']])
  await expect(page.getByTestId('note-title')).toHaveCount(2)

  // Pinning sends it back: the emptied pane closes and its column goes with it.
  await page.getByTestId('pane-tab').filter({ hasText: 'Right tab' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Move to the main pane' }).click()

  await expect(page.locator('.pane')).toHaveCount(1)
  expect(await tabs()).toEqual([['Left tab', 'Right tab']])
})

test('the + at the end of a tab strip creates a note in that pane', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  // The empty pane offers its own New note button, not a + in the strip.
  await expect(page.getByTestId('new-tab')).toHaveCount(0)

  for (const title of ['Left tab', 'Right tab']) await createNote(page, title)
  await expect(page.getByTestId('new-tab')).toHaveCount(1)
  await page.getByTestId('pane-tab').filter({ hasText: 'Right tab' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()
  await expect(page.locator('.pane')).toHaveCount(2)

  const leftPane = page
    .locator('.pane')
    .filter({ has: page.getByTestId('pane-tab').filter({ hasText: 'Left tab' }) })
  const rightPane = page
    .locator('.pane')
    .filter({ has: page.getByTestId('pane-tab').filter({ hasText: 'Right tab' }) })
  await leftPane.getByTestId('new-tab').click()

  await expect(leftPane.getByTestId('pane-tab')).toHaveText(['Left tab', 'Untitled'])
  await expect(rightPane.getByTestId('pane-tab')).toHaveText(['Right tab'])
  await expect(page.locator('.pane')).toHaveCount(2)
})

test('closing the last tab of a pane closes the pane and its column', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  for (const title of ['Keep', 'Close']) await createNote(page, title)
  await page.getByTestId('pane-tab').filter({ hasText: 'Close' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()
  await expect(page.locator('.pane')).toHaveCount(2)

  const closingPane = page
    .locator('.pane')
    .filter({ has: page.getByTestId('pane-tab').filter({ hasText: 'Close' }) })
  await closingPane.getByTestId('close-tab').click()

  await expect(page.locator('.pane')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toHaveText('Keep')

  // Closing the last tab of the only pane leaves one fresh empty pane.
  await page.getByTestId('close-tab').click()
  await expect(page.locator('.pane')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toHaveCount(0)
  await expect(page.locator('.pane-empty')).toBeVisible()
})

test('a tab floats from its own menu', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page, 'Floating note')
  await page.getByTestId('pane-tab').filter({ hasText: 'Floating note' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()

  // The note left the column for a panel of its own: the docked pane is empty
  // again and still there, and the panel holds the note that was detached.
  const floating = page.locator('.pane[data-placement="floating"]')
  await expect(floating).toHaveCount(1)
  await expect(floating.getByTestId('pane-tab')).toHaveText('Floating note')
  await expect(page.locator('.pane-empty')).toHaveCount(1)

  // It lands on screen, over the pane it came from.
  const box = (await floating.boundingBox())!
  expect(box.x).toBeGreaterThanOrEqual(0)
  expect(box.y).toBeGreaterThanOrEqual(0)
  await expect(page.locator('.ProseMirror')).toBeVisible()

  // A floating panel is already out: it is not offered to float itself, though
  // pinning it back to the main pane still is.
  await floating.getByTestId('pane-tab').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Move to the main pane' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Float this note' })).toHaveCount(0)
  await page.keyboard.press('Escape')
})

test('a collapsed panel reaches the bottom edge and comes back to it', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  // A note of its own, floated from its tab: the name does not matter here.
  await page.locator('.pane-empty').click()
  await expect(page.locator('.ProseMirror')).toBeVisible()
  await page.getByTestId('pane-tab').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()

  const floating = page.locator('.pane[data-placement="floating"]')
  await expect(floating).toHaveCount(1)
  const panel = (await floating.boundingBox())!
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))

  await page.getByTestId('minimize-pane').click()
  const bar = (await floating.boundingBox())!
  expect(Math.round(bar.height)).toBe(48)

  // The bar is what the clamp reserves, so it can be dragged onto the bottom
  // edge even though the panel it stands for is 320px tall.
  // The bar is its tabs now, so the tab is what the pointer grabs: a press on
  // one of a collapsed panel moves the panel instead of floating the note out.
  const title = floating.getByTestId('pane-tab')
  const from = (await title.boundingBox())!
  await page.mouse.move(from.x + from.width / 2, from.y + from.height / 2)
  await page.mouse.down()
  await page.mouse.move(panel.x + 120, view.height - 6, { steps: 10 })
  await page.mouse.up()

  const dropped = (await floating.boundingBox())!
  expect(Math.round(dropped.y + dropped.height)).toBe(view.height)

  // Restoring grows the panel upward from that edge instead of hanging below it.
  await page.getByTestId('minimize-pane').click()
  const restored = (await floating.boundingBox())!
  expect(Math.round(restored.height)).toBe(Math.round(panel.height))
  expect(Math.round(restored.y + restored.height)).toBe(view.height)

  // Collapsing again returns the bar to the place it rested, not to the panel's
  // top edge.
  await page.getByTestId('minimize-pane').click()
  const again = (await floating.boundingBox())!
  expect(Math.round(again.y)).toBe(Math.round(dropped.y))
})

test('a panel resting on the bottom edge collapses onto it', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  // A note of its own, floated from its tab: the name does not matter here.
  await page.locator('.pane-empty').click()
  await expect(page.locator('.ProseMirror')).toBeVisible()
  await page.getByTestId('pane-tab').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()

  const floating = page.locator('.pane[data-placement="floating"]')
  await expect(floating).toHaveCount(1)
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))

  // Drag the panel by its header band until its bottom edge is the viewport's.
  // The drop is the bottom centre: a pane body never asks for a dock, and only a
  // header band or the right edge would. This test measures the collapse, not the
  // drop targets.
  const handle = (await floating.locator('.pane-header').boundingBox())!
  await page.mouse.move(handle.x + 6, handle.y + handle.height / 2)
  await page.mouse.down()
  await page.mouse.move(Math.round(view.width / 2), view.height - 6, { steps: 10 })
  await page.mouse.up()

  const parked = (await floating.boundingBox())!
  expect(Math.round(parked.y + parked.height)).toBe(view.height)

  // Minimizing keeps the edge the panel rests on: the bar lands on the floor,
  // below the header the panel had, and keeps the panel's own right edge.
  await page.getByTestId('minimize-pane').click()
  const bar = (await floating.boundingBox())!
  expect(Math.round(bar.height)).toBe(48)
  expect(Math.round(bar.y + bar.height)).toBe(view.height)
  expect(Math.round(bar.x)).toBe(Math.round(parked.x))
  expect(Math.round(bar.x + bar.width)).toBe(Math.round(parked.x + parked.width))

  // Restoring grows the panel back upward from that edge.
  await page.getByTestId('minimize-pane').click()
  const restored = (await floating.boundingBox())!
  expect(Math.round(restored.height)).toBe(Math.round(parked.height))
  expect(Math.round(restored.y + restored.height)).toBe(view.height)
})

test('a collapsed panel names every tab it holds', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  // Two untitled notes: their default title is the name the bar has to show, so
  // this measures the bar and not the rename path.
  for (let index = 0; index < 2; index += 1) await createNote(page)
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)

  const floating = page.locator('.pane[data-placement="floating"]')
  const docked = page.locator('.pane[data-placement="column"]').getByTestId('pane-tab')
  const layout = (await page.getByTestId('workspace-layout').boundingBox())!

  // Detaching is a tab drag into the pane body: that is the gesture that births
  // a floating panel, and the drop point sits well below the strip so the tab
  // left behind stays reachable.
  const first = (await page.getByTestId('pane-tab').first().boundingBox())!
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2)
  await page.mouse.down()
  await page.mouse.move(
    layout.x + layout.width * 0.62,
    layout.y + layout.height * 0.7,
    { steps: 12 },
  )
  await page.mouse.up()

  await expect(floating).toHaveCount(1)
  await expect(floating.getByTestId('pane-tab')).toHaveCount(1)

  // The tab still in the docked pane joins the panel: a release on its strip
  // groups, which is how a floating panel comes to hold several tabs.
  const strip = (await floating.getByTestId('pane-tabs').boundingBox())!
  const second = (await docked.boundingBox())!
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2)
  await page.mouse.down()
  await page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2, {
    steps: 12,
  })
  await page.mouse.up()

  await expect(floating.getByTestId('pane-tab')).toHaveCount(2)

  // Collapsed, the bar is the strip: both names are there, and the single title
  // it used to show for a panel of several tabs is gone.
  await page.getByTestId('minimize-pane').click()
  const bar = (await floating.boundingBox())!
  expect(Math.round(bar.height)).toBe(48)
  await expect(floating.getByTestId('pane-tabs')).toBeVisible()
  await expect(floating.getByTestId('pane-tab')).toHaveText(['Untitled', 'Untitled'])
  await expect(page.getByTestId('minimized-title')).toHaveCount(0)

  // A tab in the bar is still a tab: a press activates it without moving the
  // panel, which is what makes the names readable and selectable there.
  await floating.getByTestId('pane-tab').nth(1).click()
  const after = (await floating.boundingBox())!
  expect(Math.round(after.y)).toBe(Math.round(bar.y))
  await expect(floating.getByTestId('pane-tab').nth(1)).toHaveAttribute('aria-current', 'true')

  // Restore brings back the panel it stood for, with both tabs in it.
  await page.getByTestId('minimize-pane').click()
  const restored = (await floating.boundingBox())!
  expect(restored.height).toBeGreaterThan(48)
  await expect(floating.getByTestId('pane-tab')).toHaveCount(2)
})

test('deleting a note that came from the database removes its row at once', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page, 'Doomed row')

  // Reloading is what makes the row come from the database instead of the
  // write that just happened in this session. That row is the one whose delete
  // the live query used to drop, leaving the list stale until the next reload.
  await page.waitForTimeout(400)
  await page.reload()
  const row = page.locator('li.note').filter({ hasText: 'Doomed row' })
  await expect(row).toBeVisible()

  await row.getByRole('button', { name: 'Delete Doomed row' }).click()
  await page.getByRole('button', { name: 'Delete note' }).click()

  await expect(page.locator('li.note').filter({ hasText: 'Doomed row' })).toHaveCount(0)
})

test('a note pins and unpins from its row menu', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Menu pin')

  const row = page.locator('li.note').filter({ hasText: 'Menu pin' })
  await row.getByTestId('note-context').click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Open in a new pane' })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Pin', exact: true }).click()
  await expect(row).toHaveAttribute('data-pinned')
  await expect(row.getByRole('button', { name: 'Pin Menu pin' })).toHaveAttribute(
    'aria-pressed',
    'true',
  )

  await row.getByTestId('note-context').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Unpin', exact: true }).click()
  await expect(row).not.toHaveAttribute('data-pinned')
})

test('the panel tabs filter by pinned and keep their dragged order', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  for (const title of ['Pinned note', 'Plain note']) await createNote(page, title)

  const pinnedRow = page.locator('li.note').filter({ hasText: 'Pinned note' })
  await pinnedRow.getByRole('button', { name: 'Pin Pinned note' }).click()
  await expect(pinnedRow).toHaveAttribute('data-pinned')

  // Both views and the note-search action sit in the group; neither view
  // closes; the pinned one is a filter over the same live list, so the
  // unpinned note disappears without being deleted.
  const tabs = page.locator('.panel-tab-group .panel-tab')
  await expect(tabs).toHaveCount(3)
  await page.getByTestId('notes-tab-pinned').click()
  await expect(page.getByTestId('note-title')).toHaveCount(1)
  await expect(page.getByTestId('note-title').filter({ hasText: 'Pinned note' })).toBeVisible()
  await page.getByTestId('notes-tab-all').click()
  await expect(page.getByTestId('note-title')).toHaveCount(2)

  // Dragging the first tab onto the pinned view reorders the row; the press
  // that ends the drag must not also switch the view.
  const first = tabs.first()
  const box = await first.boundingBox()
  const pinnedBox = await page.getByTestId('notes-tab-pinned').boundingBox()
  expect(box).not.toBeNull()
  expect(pinnedBox).not.toBeNull()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
  await page.mouse.move(
    pinnedBox!.x + pinnedBox!.width / 2,
    box!.y + box!.height / 2,
    { steps: 6 },
  )
  await page.mouse.up()

  await expect(tabs.first()).toHaveAttribute('data-testid', 'notes-tab-pinned')
  await expect(page.getByTestId('notes-tab-all')).toHaveAttribute('aria-pressed', 'true')

  // The order is a view preference: the startup shell paints it in place.
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.locator('.panel-tab-group .panel-tab').first()).toHaveAttribute(
    'data-testid',
    'notes-tab-pinned',
  )
})

test('the saved-workspaces selector sits beside Settings in the top row', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  const group = page.locator('.panel-tab-group .panel-tab')
  await expect(group).toHaveCount(3)
  await expect(page.locator('.panel-tab-actions [data-testid="workspaces-selector"]')).toHaveCount(1)
  const selector = await page.getByTestId('workspaces-selector').boundingBox()
  const settings = await page.getByTestId('settings').boundingBox()
  expect(selector).not.toBeNull()
  expect(settings).not.toBeNull()
  expect(Math.abs(selector!.y - settings!.y)).toBeLessThan(1)
  expect(settings!.x).toBeGreaterThan(selector!.x + selector!.width - 1)

  await page.getByTestId('workspaces-selector').click()
  await expect(page.getByRole('menuitem', { name: 'Save current view…' })).toBeVisible()
})

test('the note search action opens the palette and drags like the pinned tab', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  const search = page.getByTestId('notes-search')
  const group = page.locator('.panel-tab-group .panel-tab')
  await expect(group).toHaveCount(3)
  await expect(search).toHaveAttribute('aria-label', 'Search notes')

  await search.click()
  await expect(page.getByRole('combobox', { name: 'Search notes' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  const searchBox = await search.boundingBox()
  const all = await page.getByTestId('notes-tab-all').boundingBox()
  expect(searchBox).not.toBeNull()
  expect(all).not.toBeNull()
  await page.mouse.move(searchBox!.x + searchBox!.width / 2, searchBox!.y + searchBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(all!.x + all!.width / 2, all!.y + all!.height / 2, { steps: 8 })
  await page.mouse.up()

  await expect(group.first()).toHaveAttribute('data-testid', 'notes-search')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByTestId('notes-tab-all')).toHaveAttribute('aria-pressed', 'true')
  await page.waitForTimeout(350)
  await page.reload()
  await expect(page.locator('.panel-tab-group .panel-tab').first()).toHaveAttribute(
    'data-testid',
    'notes-search',
  )
})

test('right-clicking or hovering the collapsed logo opens a vertical action column aligned to it', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  const toggle = page.getByTestId('notes-toggle')

  // While the panel is open, the icons already live in its rows and the logo
  // keeps the browser's own context menu (no action column is rendered), and
  // hovering it leaves the column closed too.
  await toggle.dispatchEvent('contextmenu', { clientX: 20, clientY: 20, button: 2 })
  await expect(page.locator('.panel-logo-menu')).toHaveCount(0)
  await toggle.hover()
  await expect(page.locator('.panel-logo-menu')).toHaveCount(0)

  await toggle.click()
  await expect(toggle).toHaveAttribute('aria-pressed', 'false')

  // Hovering the collapsed logo opens the same column without moving focus,
  // and moving the pointer from the logo into the column keeps it open.
  await toggle.hover()
  const row = page.locator('.panel-logo-menu')
  await expect(row).toBeVisible()
  await row.hover()
  await expect(row).toBeVisible()
  await page.mouse.move(720, 420)
  await expect(row).toHaveCount(0)

  // Right-clicking the logo opens it anchored under the logo as well.
  await toggle.dispatchEvent('contextmenu', { clientX: 20, clientY: 20, button: 2 })
  await expect(row).toBeVisible()
  const toggleBox = await toggle.boundingBox()
  const menuBox = await row.boundingBox()
  expect(toggleBox).not.toBeNull()
  expect(menuBox).not.toBeNull()
  expect(Math.abs(menuBox!.x - toggleBox!.x)).toBeLessThan(2)
  expect(menuBox!.y).toBeGreaterThan(toggleBox!.y + toggleBox!.height - 1)
  const search = page.getByRole('menuitem', { name: 'Search notes' })
  const workspaces = page.getByRole('menuitem', { name: 'Saved workspaces' })
  const settings = page.getByRole('menuitem', { name: 'Settings' })
  await expect(search).toBeVisible()
  await expect(workspaces).toBeVisible()
  await expect(settings).toBeVisible()

  const searchBox = await search.boundingBox()
  const workspacesBox = await workspaces.boundingBox()
  const settingsBox = await settings.boundingBox()
  expect(searchBox).not.toBeNull()
  expect(workspacesBox).not.toBeNull()
  expect(settingsBox).not.toBeNull()
  expect(Math.abs(searchBox!.x - workspacesBox!.x)).toBeLessThan(2)
  expect(Math.abs(workspacesBox!.x - settingsBox!.x)).toBeLessThan(2)
  expect(workspacesBox!.y).toBeGreaterThan(searchBox!.y + searchBox!.height - 1)
  expect(settingsBox!.y).toBeGreaterThan(workspacesBox!.y + workspacesBox!.height - 1)

  await settings.click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await page.getByTestId('settings-close').click()

  await toggle.dispatchEvent('contextmenu', { clientX: 20, clientY: 20, button: 2 })
  await expect(row).toBeVisible()
  await search.click()
  await expect(page.getByRole('combobox', { name: 'Search notes' })).toBeVisible()
  await page.keyboard.press('Escape')

  await toggle.dispatchEvent('contextmenu', { clientX: 20, clientY: 20, button: 2 })
  await expect(row).toBeVisible()
  await workspaces.click()
  await expect(page.getByRole('menuitem', { name: 'No saved workspaces yet' })).toBeVisible()
})

test('the panel chrome shares the pane header line and the list row holds the status', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Aligned note')
  await page.getByTestId('note-title').filter({ hasText: 'Aligned note' }).click()
  await expect(page.getByTestId('pane-tab')).toHaveText('Aligned note')

  // A second pane shares the header line and has no close-pane control.
  await page
    .locator('li.note')
    .filter({ hasText: 'Aligned note' })
    .getByTestId('note-context')
    .click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()
  await expect(page.locator('.pane-header')).toHaveCount(2)
  await expect(page.getByTestId('close-pane')).toHaveCount(0)

  const box = async (testid: string) => {
    const found = await page.getByTestId(testid).first().boundingBox()
    expect(found, `${testid} has no box`).not.toBeNull()
    return found!
  }
  const centre = (b: { y: number; height: number }) => b.y + b.height / 2
  const paneHeader = await page.locator('.pane-header').first().boundingBox()
  expect(paneHeader, 'pane header has no box').not.toBeNull()

  const panelTab = await box('notes-tab-all')
  const workspacesSelector = await box('workspaces-selector')
  const panelClose = await box('notes-close')
  const settings = await box('settings')
  const status = await box('status')

  // The panel's chrome keeps the pane header line: the close sits on the header's
  // band, which carries the pane's edge in between.
  expect(Math.abs(centre(panelClose) - centre(paneHeader!))).toBeLessThan(2)
  // The list controls share the second row, with the status text pushed to its
  // right end; the saved-workspaces selector, Settings and the close share the
  // top row, with workspaces directly beside Settings.
  expect(Math.abs(centre(status) - centre(panelTab))).toBeLessThan(2)
  expect(Math.abs(centre(workspacesSelector) - centre(settings))).toBeLessThan(1)
  expect(Math.abs(centre(settings) - centre(panelClose))).toBeLessThan(1)
  expect(workspacesSelector.y).toBeLessThan(status.y)
  expect(settings.x).toBeGreaterThan(workspacesSelector.x + workspacesSelector.width - 1)
  expect(panelClose.x).toBeGreaterThan(settings.x + settings.width - 1)
  expect(status.y).toBeGreaterThan(panelClose.y + panelClose.height - 1)
})

test('a wheel press on a tab is not a command', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  // Untitled tabs are enough: this case is about the press, not the name.
  for (let index = 0; index < 2; index += 1) await createNote(page)
  const tabs = page.getByTestId('pane-tab')
  await expect(tabs).toHaveCount(2)
  // The newest note is the active one, so the tab under the press is the other.
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'true')

  async function middleClickOn(locator: Locator) {
    const box = await locator.boundingBox()
    expect(box).not.toBeNull()
    await page.mouse.click(box!.x + box!.width / 2, box!.y + box!.height / 2, {
      button: 'middle',
    })
  }

  // Chrome answers a wheel press with `auxclick` and never with `click`, so the
  // tab, its note and the active tab must all stand exactly as they were, over
  // the name and over the close control alike.
  await middleClickOn(tabs.first())
  await middleClickOn(page.getByTestId('close-tab').first())
  await expect(tabs).toHaveCount(2)
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'true')
  await expect(page.locator('li.note')).toHaveCount(2)
  await expect(page.locator('.pane-panel')).toHaveCount(2)

  // Safari hands the same press over as a `click` carrying `button: 1`, and a
  // driver that maps the wheel to a click can do it too. That event must find no
  // handler willing to act: it neither activates the tab under it nor closes the
  // note from its control.
  await tabs.first().dispatchEvent('click', { button: 1, bubbles: true })
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'true')
  await page.getByTestId('close-tab').first().dispatchEvent('click', { button: 1, bubbles: true })
  await expect(tabs).toHaveCount(2)
  await expect(page.locator('.pane-panel')).toHaveCount(2)

  // An engine or driver can go further and report that same click as `button: 0`
  // after a middle press. The click's own button then looks primary; the press
  // that preceded it does not, so the close control and the tab must read the
  // press, not the click.
  const close = page.getByTestId('close-tab').first()
  await close.dispatchEvent('pointerdown', { button: 1, bubbles: true })
  await close.dispatchEvent('mousedown', { button: 1, bubbles: true })
  await close.dispatchEvent('click', { button: 0, bubbles: true })
  await expect(tabs).toHaveCount(2)
  await expect(page.locator('.pane-panel')).toHaveCount(2)

  const tab = tabs.first()
  await tab.dispatchEvent('pointerdown', { button: 1, bubbles: true })
  await tab.dispatchEvent('mousedown', { button: 1, bubbles: true })
  await tab.dispatchEvent('click', { button: 0, bubbles: true })
  await expect(tabs.nth(1)).toHaveAttribute('aria-current', 'true')
})

// ---------------------------------------------------------------------------
// Tab drags, against the real layout: the destination is geometry, so only the
// running page can say where a release lands.
// ---------------------------------------------------------------------------

/** The open tabs of every pane, in mount order, by the note each one shows. */
function tabOrder(page: Page) {
  return page
    .locator('.pane')
    .evaluateAll((panes) =>
      panes.map((pane) =>
        [...pane.querySelectorAll<HTMLElement>('.pane-tab')].map((tab) => tab.dataset.noteId),
      ),
    )
}

/** Presses a tab and holds it, returning nothing until the caller releases. */
async function holdTab(page: Page, locator: Locator) {
  const box = await locator.boundingBox()
  expect(box, 'the tab has no box').not.toBeNull()
  await page.mouse.move(box!.x + box!.width / 2, box!.y + box!.height / 2)
  await page.mouse.down()
}

test('a tab dragged to the right edge leaves an empty card to drop back on', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page)

  const layout = (await page.getByTestId('workspace-layout').boundingBox())!
  await holdTab(page, page.locator('.pane-tab').first())
  // The right edge opens a column; the column it left behind stays as an empty
  // card, which is the target the next drop aims at.
  await page.mouse.move(layout.x + layout.width - 6, layout.y + layout.height * 0.8, { steps: 12 })
  await page.mouse.up()

  await expect(page.locator('.pane')).toHaveCount(2)
  const empty = page.locator('.pane').filter({ has: page.locator('.pane-empty') })
  await expect(empty).toHaveCount(1)

  // A tab released on the card's top band joins that pane: the card stands in
  // for the strip the empty pane no longer has.
  const card = (await empty.boundingBox())!
  await holdTab(page, page.locator('.pane-tab').first())
  await page.mouse.move(card.x + card.width / 2, card.y + 10, { steps: 12 })
  await page.mouse.up()

  await expect(page.locator('.pane')).toHaveCount(1)
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)
  await expect(page.locator('li.note')).toHaveCount(1)
  expect(await tabOrder(page)).toHaveLength(1)
  expect((await tabOrder(page))[0]).toHaveLength(1)
})

test('a tab dragged past its neighbour reorders and returns to the front', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  for (let index = 0; index < 2; index += 1) await createNote(page)
  await expect(page.locator('.pane-tab')).toHaveCount(2)

  const before = (await tabOrder(page))[0]!
  expect(before).toHaveLength(2)

  const tabs = page.locator('.pane-tab')
  const second = (await tabs.nth(1).boundingBox())!

  // Past the second tab's midpoint, so the boundary is the end of the strip.
  await holdTab(page, tabs.nth(0))
  await page.mouse.move(second.x + second.width * 0.75, second.y + second.height / 2, { steps: 10 })
  await page.mouse.up()
  await expect.poll(async () => (await tabOrder(page))[0]).toEqual([before[1], before[0]])

  // Back before the first tab's midpoint, which is the front of the strip.
  const front = (await tabs.nth(0).boundingBox())!
  await holdTab(page, tabs.nth(1))
  await page.mouse.move(front.x + front.width * 0.25, front.y + front.height / 2, { steps: 10 })
  await page.mouse.up()
  await expect.poll(async () => (await tabOrder(page))[0]).toEqual(before)
})

test('Escape mid-drag over another strip cancels the drop and its preview', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  for (const title of ['Left tab', 'Right tab']) await createNote(page, title)
  await page.getByTestId('pane-tab').filter({ hasText: 'Right tab' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()
  await expect(page.locator('.pane')).toHaveCount(2)

  const before = await tabOrder(page)
  expect(before).toHaveLength(2)

  const left = page
    .locator('.pane')
    .filter({ has: page.getByTestId('pane-tab').filter({ hasText: 'Left tab' }) })
  const right = page
    .locator('.pane')
    .filter({ has: page.getByTestId('pane-tab').filter({ hasText: 'Right tab' }) })
  const target = (await right.getByTestId('pane-tabs').boundingBox())!

  await holdTab(page, left.getByTestId('pane-tab'))
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 })
  // The copy is in the hand, armed to group: Escape must take it back before the
  // pointer is released, and the release must then do nothing at all.
  await expect(page.locator('[data-tab-preview]')).toHaveCount(1)
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-tab-preview]')).toHaveCount(0)
  await page.mouse.up()

  await expect(page.locator('.pane')).toHaveCount(2)
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)
  expect(await tabOrder(page)).toEqual(before)
})

test('the dragged copy names the drop under the pointer', async ({ page }) => {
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
  const ownStrip = (await left.getByTestId('pane-tabs').boundingBox())!
  const otherStrip = (await right.getByTestId('pane-tabs').boundingBox())!
  const layout = (await page.getByTestId('workspace-layout').boundingBox())!
  const otherBox = (await right.boundingBox())!
  const preview = page.locator('[data-tab-preview]')

  await holdTab(page, left.getByTestId('pane-tab'))
  await page.mouse.move(ownStrip.x + ownStrip.width - 2, ownStrip.y + ownStrip.height / 2, {
    steps: 8,
  })
  await expect(preview).toHaveCount(1)
  await expect(preview).toHaveAttribute('data-drop', 'reorder')

  // Another pane's strip would take the tab as a new one.
  await page.mouse.move(otherStrip.x + otherStrip.width / 2, otherStrip.y + otherStrip.height / 2, {
    steps: 8,
  })
  await expect(preview).toHaveAttribute('data-drop', 'group')

  // The right edge would open a column of its own.
  await page.mouse.move(layout.x + layout.width - 6, layout.y + layout.height * 0.8, { steps: 8 })
  await expect(preview).toHaveAttribute('data-drop', 'column')

  // A pane body captures nothing: the tab would leave its pane and float.
  await page.mouse.move(otherBox.x + otherBox.width / 2, otherBox.y + otherBox.height * 0.6, {
    steps: 8,
  })
  await expect(preview).toHaveAttribute('data-drop', 'float')

  await page.keyboard.press('Escape')
  await page.mouse.up()
})

test('pressing a tab in the inactive pane activates it before the drag', async ({ page }) => {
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

  // Opening the new column left it active, so the tab about to be dragged belongs
  // to the pane that is not.
  await expect(page.locator('.pane[data-active]')).toHaveCount(1)
  await expect(page.locator('.pane[data-active]').getByTestId('pane-tab')).toHaveText('Right tab')

  const target = (await right.getByTestId('pane-tabs').boundingBox())!
  await holdTab(page, left.getByTestId('pane-tab'))
  // The press is what makes the pane active, before the drag decides anything.
  await expect(page.locator('.pane[data-active]').getByTestId('pane-tab')).toHaveText('Left tab')

  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 })
  await page.mouse.up()

  // The tab joined the other pane, which appends it; the pane it emptied closed
  // and its column went with it.
  await expect(page.locator('.pane')).toHaveCount(1)
  await expect(page.getByTestId('splitter-0')).toHaveCount(0)
  await expect(page.getByTestId('pane-tab')).toHaveText(['Right tab', 'Left tab'])
})

test('a single-tab float moves with its tab instead of detaching it', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Floated note')
  await page.getByTestId('pane-tab').filter({ hasText: 'Floated note' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Float this note' }).click()

  const floating = page.locator('.pane[data-placement="floating"]')
  await expect(floating).toHaveCount(1)
  await expect(page.locator('.pane')).toHaveCount(2)
  const before = (await floating.boundingBox())!

  // An expanded panel of one tab is its own title bar: the press grabs the panel,
  // not the note, so no copy of the tab is ever carried.
  const tab = (await floating.getByTestId('pane-tab').boundingBox())!
  await page.mouse.move(tab.x + tab.width / 2, tab.y + tab.height / 2)
  await page.mouse.down()
  await page.mouse.move(tab.x + tab.width / 2 + 120, tab.y + tab.height / 2 + 120, {
    steps: 10,
  })
  await expect(page.locator('[data-tab-preview]')).toHaveCount(0)
  await page.mouse.up()

  // The panel followed the pointer as a panel: one floating pane still, the same
  // note in it, and no second panel where the pointer let go.
  const after = (await floating.boundingBox())!
  expect(Math.round(after.x)).toBe(Math.round(before.x + 120))
  expect(Math.round(after.y)).toBe(Math.round(before.y + 120))
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(1)
  await expect(page.locator('.pane')).toHaveCount(2)
  await expect(floating.getByTestId('pane-tab')).toHaveText('Floated note')
})

test('a minimized bar with two tabs selects and moves its panel', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  for (const title of ['Front note', 'Back note']) await createNote(page, title)
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)

  const floating = page.locator('.pane[data-placement="floating"]')
  const dockedTabs = page.locator('.pane[data-placement="column"]').getByTestId('pane-tab')
  const layout = (await page.getByTestId('workspace-layout').boundingBox())!

  // A tab dragged into the pane body births the floating panel.
  const first = (await page.getByTestId('pane-tab').first().boundingBox())!
  await page.mouse.move(first.x + first.width / 2, first.y + first.height / 2)
  await page.mouse.down()
  await page.mouse.move(layout.x + layout.width * 0.62, layout.y + layout.height * 0.7, {
    steps: 12,
  })
  await page.mouse.up()
  await expect(floating).toHaveCount(1)
  await expect(floating.getByTestId('pane-tab')).toHaveText(['Front note'])

  // The other tab joins it on its strip, so the panel holds two.
  const strip = (await floating.getByTestId('pane-tabs').boundingBox())!
  const second = (await dockedTabs.boundingBox())!
  await page.mouse.move(second.x + second.width / 2, second.y + second.height / 2)
  await page.mouse.down()
  await page.mouse.move(strip.x + strip.width / 2, strip.y + strip.height / 2, { steps: 12 })
  await page.mouse.up()
  await expect(floating.getByTestId('pane-tab')).toHaveText(['Front note', 'Back note'])

  await page.getByTestId('minimize-pane').click()
  const bar = (await floating.boundingBox())!
  expect(Math.round(bar.height)).toBe(48)

  // A tab in the bar is still a tab: a press selects it and leaves the bar where
  // it rests.
  const inactive = floating.locator('[data-testid="pane-tab"]:not([aria-current])')
  await expect(inactive).toHaveCount(1)
  const name = (await inactive.textContent())!.trim()
  await inactive.click()
  await expect(floating.getByTestId('pane-tab').filter({ hasText: name })).toHaveAttribute(
    'aria-current',
    'true',
  )
  const selected = (await floating.boundingBox())!
  expect(Math.round(selected.x)).toBe(Math.round(bar.x))
  expect(Math.round(selected.y)).toBe(Math.round(bar.y))
  expect(Math.round(selected.height)).toBe(48)

  // The bar is also the panel's grip: the press moves the whole panel and never
  // floats the note out of a 48px bar. Leftward, because the panel rests on the
  // right edge and the clamp would swallow the whole gesture.
  const grab = (await floating.getByTestId('pane-tab').filter({ hasText: name }).boundingBox())!
  await page.mouse.move(grab.x + grab.width / 2, grab.y + grab.height / 2)
  await page.mouse.down()
  await page.mouse.move(grab.x + grab.width / 2 - 100, grab.y + grab.height / 2, { steps: 8 })
  await expect(page.locator('[data-tab-preview]')).toHaveCount(0)
  await page.mouse.up()

  const moved = (await floating.boundingBox())!
  expect(Math.round(moved.x)).toBe(Math.round(selected.x - 100))
  expect(Math.round(moved.y)).toBe(Math.round(selected.y))
  expect(Math.round(moved.height)).toBe(48)
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(1)
  await expect(page.locator('.pane')).toHaveCount(2)
  await expect(floating.getByTestId('pane-tab')).toHaveText(['Front note', 'Back note'])
})

test('a tab released outside the window changes nothing', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  for (const title of ['Left tab', 'Right tab']) await createNote(page, title)
  await page.getByTestId('pane-tab').filter({ hasText: 'Right tab' }).click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Open in a new pane' }).click()
  await expect(page.locator('.pane')).toHaveCount(2)

  const before = await tabOrder(page)
  expect(before).toHaveLength(2)
  const view = await page.evaluate(() => ({ width: innerWidth, height: innerHeight }))

  const left = page
    .locator('.pane')
    .filter({ has: page.getByTestId('pane-tab').filter({ hasText: 'Left tab' }) })
  const right = page
    .locator('.pane')
    .filter({ has: page.getByTestId('pane-tab').filter({ hasText: 'Right tab' }) })
  const target = (await right.getByTestId('pane-tabs').boundingBox())!

  await holdTab(page, left.getByTestId('pane-tab'))
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 })
  await expect(page.locator('[data-tab-preview]')).toHaveCount(1)
  await expect(page.locator('[data-tab-preview]')).toHaveAttribute('data-drop', 'group')

  // Past the edge of the window there is no pane to aim at: the release takes the
  // copy back and leaves every pane, tab and column as it was.
  await page.mouse.move(view.width + 200, view.height + 200)
  await page.mouse.up()

  await expect(page.locator('[data-tab-preview]')).toHaveCount(0)
  await expect(page.locator('.pane')).toHaveCount(2)
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(0)
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)
  expect(await tabOrder(page)).toEqual(before)

  // The other side of the window is outside the layout as well: a negative
  // coordinate is no drop either, and the tab is still in its strip.
  await holdTab(page, left.getByTestId('pane-tab'))
  await page.mouse.move(target.x + target.width / 2, target.y + target.height / 2, { steps: 10 })
  await expect(page.locator('[data-tab-preview]')).toHaveAttribute('data-drop', 'group')
  await page.mouse.move(-200, 400)
  await page.mouse.up()

  await expect(page.locator('[data-tab-preview]')).toHaveCount(0)
  await expect(page.locator('.pane')).toHaveCount(2)
  await expect(page.locator('.pane[data-placement="floating"]')).toHaveCount(0)
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)
  expect(await tabOrder(page)).toEqual(before)
})
