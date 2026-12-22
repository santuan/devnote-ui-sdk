import { expect, test } from '@playwright/test'
import { createNote } from './notes'

// The sidebar row menus use presentation="auto": on a small touch screen they
// open as bottom sheets (with the row's Rename action still focusing the inline
// field), while a desktop window keeps the anchored context menu.

test.describe('phone sidebar menus', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('a row context menu opens as a bottom sheet and its rename focuses the field', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await createNote(page)
    await expect(page.getByTestId('pane-tab')).toHaveCount(1)

    await page.getByTestId('notes-toggle').tap()
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()
    const row = page.locator('li.note').first()
    const context = row.getByTestId('note-context')
    await expect(context).toBeVisible()

    await context.dispatchEvent('contextmenu', {
      button: 2,
      clientX: 24,
      clientY: 120,
    })
    const menu = page.locator('[data-slot="menu-content"]')
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute('data-presentation', 'sheet')
    const rename = page.getByRole('menuitem', { name: 'Rename' })
    await expect(rename).toBeVisible()
    await rename.tap()

    const field = page.getByTestId('note-rename')
    await expect(field).toBeFocused()
    await field.fill('Sheet note')
    await field.press('Enter')
    await expect(page.getByTestId('note-title').filter({ hasText: 'Sheet note' })).toBeVisible()
  })

  test('the saved-workspaces selector keeps the default popover menu on a phone', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await page.getByTestId('notes-toggle').tap()
    await expect(page.locator('[data-slot="drawer-content"]')).toBeVisible()

    await page.getByTestId('workspaces-selector').tap()
    const menu = page.locator('[data-slot="menu-content"]')
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute('data-presentation', 'popover')
    await expect(page.getByRole('menuitem', { name: 'Save current view…' })).toBeVisible()
  })

  test('the note body menu opens from the mobile button as a bottom sheet on a phone', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await createNote(page)
    await expect(page.locator('.ProseMirror')).toBeVisible()

    await page.getByTestId('note-menu-button').tap()
    const menu = page.locator('.note-menu')
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute('data-presentation', 'sheet')
    await expect(page.getByRole('menuitem', { name: 'Format' })).toBeVisible()
  })

  test('a touch long press on the note body keeps the browser context menu', async ({ page }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    await createNote(page)
    const editor = page.locator('.ProseMirror')
    await expect(editor).toBeVisible()

    // A touch press followed by the browser's contextmenu: the editor must
    // leave the event alone so the system selection and its menu stay usable.
    const prevented = await editor.evaluate((element) => {
      const press = new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        clientX: 52,
        clientY: 160,
      })
      element.dispatchEvent(press)
      const context = new MouseEvent('contextmenu', {
        bubbles: true,
        cancelable: true,
        button: 0,
        clientX: 52,
        clientY: 160,
      })
      element.dispatchEvent(context)
      element.dispatchEvent(
        new PointerEvent('pointerup', {
          bubbles: true,
          cancelable: true,
          pointerType: 'touch',
          isPrimary: true,
          button: 0,
          clientX: 52,
          clientY: 160,
        }),
      )
      return context.defaultPrevented
    })

    expect(prevented).toBe(false)
    await expect(page.locator('.note-menu')).toHaveCount(0)
  })

  test('the collapsed logo sheet shows labelled actions instead of icon-only squares', async ({
    page,
  }) => {
    await page.goto('/')
    await expect(page.locator('.pane-empty')).toBeVisible()
    const toggle = page.getByTestId('notes-toggle')
    const box = (await toggle.boundingBox())!
    await toggle.dispatchEvent('contextmenu', {
      clientX: box.x + 8,
      clientY: box.y + 8,
      button: 2,
    })

    const menu = page.locator('.panel-logo-menu')
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute('data-presentation', 'sheet')
    for (const label of ['Search notes', 'Saved workspaces', 'Settings']) {
      await expect(menu.getByText(label, { exact: true })).toBeVisible()
    }
  })
})

test('a desktop note context menu stays an anchored popover', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page)
  const editor = page.locator('.ProseMirror')
  await expect(editor).toBeVisible()
  // The mobile menu button stays out of the desktop header, where right-click
  // already reaches the note menu.
  await expect(page.getByTestId('note-menu-button')).toHaveCount(0)
  await editor.click({ button: 'right' })
  const menu = page.locator('.note-menu')
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute('data-presentation', 'popover')
  await expect(page.getByRole('menuitem', { name: 'Format' })).toBeVisible()
})

test('a desktop row context menu stays an anchored popover', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page)

  const row = page.locator('li.note').first()
  await row.getByTestId('note-context').click({ button: 'right' })
  const menu = page.locator('[data-slot="menu-content"]')
  await expect(menu).toBeVisible()
  await expect(menu).toHaveAttribute('data-presentation', 'popover')
  await expect(page.getByRole('menuitem', { name: 'Rename' })).toBeVisible()
})
