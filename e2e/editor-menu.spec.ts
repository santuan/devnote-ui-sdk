import { expect, test } from '@playwright/test'
import { createNote } from './notes'

// The note body's context menu and the code block language control, against the
// real editor: the menu is data the ui-sdk renders, and the highlighting is a
// ProseMirror decoration, so only a browser proves either one is wired.

async function openNote(page: import('@playwright/test').Page, title: string) {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, title)
  const editor = page.locator('.ProseMirror')
  await expect(editor).toBeVisible()
  return editor
}

test('the note body opens the editor menu with its submenus', async ({ page }) => {
  const editor = await openNote(page, 'Menu note')

  await editor.click()
  await editor.click({ button: 'right' })

  await expect(page.getByRole('menuitem', { name: 'Format' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Paragraph' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Insert' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Paste', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Copy', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Paste as plain text' })).toBeVisible()
})

test('the note menu shows the editor shortcuts on its items', async ({ page }) => {
  const editor = await openNote(page, 'Shortcut note')

  await editor.click()
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Format' }).click()
  const bold = page.getByRole('menuitem', { name: 'Bold' })
  await expect(bold).toBeVisible()
  await expect(bold).toContainText(/Ctrl\+B|⌘B/)
  await expect(bold).toHaveAttribute('aria-keyshortcuts', /B/)
})

test('Paragraph sets a heading and the editor keeps the focus', async ({ page }) => {
  const editor = await openNote(page, 'Heading note')

  await editor.click()
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Paragraph' }).click()
  await page.getByRole('menuitem', { name: 'Heading 1' }).click()

  // The menu closes back into the note, so the next keystroke lands there.
  await page.keyboard.type('Heading')
  await expect(editor.locator('h1')).toHaveText('Heading')
})

const TINY_PNG_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg=='

async function openImportedNote(
  page: import('@playwright/test').Page,
  title: string,
  markdown: string,
) {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await page.getByTestId('settings').click()
  await page.getByRole('tab', { name: 'Data & Storage' }).click()
  const note = [
    '---',
    `id: "${title.toLowerCase().replaceAll(/\s+/g, '-')}-id"`,
    `title: "${title}"`,
    'pinned: false',
    'updated: 2026-12-15T00:00:00.000Z',
    '---',
    '',
    markdown,
    '',
  ].join('\n')
  await page.getByTestId('import-input').setInputFiles({
    name: `${title}.md`,
    mimeType: 'text/markdown',
    buffer: Buffer.from(note),
  })
  await expect(page.getByTestId('import-result')).toContainText('1 imported')
  await page.getByTestId('settings-close').click()
  await page.locator('li.note').filter({ hasText: title }).click()
  const editor = page.locator('.ProseMirror')
  await expect(editor).toBeVisible()
  return editor
}

test('remote image URLs are not offered and never requested', async ({ page }) => {
  const requested: string[] = []
  page.on('request', (request) => {
    if (request.url().startsWith('https://example.com/')) requested.push(request.url())
  })
  const editor = await openImportedNote(
    page,
    'Remote image note',
    '![Remote](https://example.com/photo.png)',
  )

  await expect(editor.getByTestId('image-remote-blocked')).toBeVisible()
  await expect(editor.locator('.image-node img')).toHaveCount(0)
  await editor.click()
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Insert' }).click()
  await expect(page.getByRole('menuitem', { name: 'Image from file…' })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Image', exact: true })).toHaveCount(0)
  expect(requested).toEqual([])
})

test('an image resizes from its caption bar and opens in a viewer modal', async ({ page }) => {
  const editor = await openImportedNote(
    page,
    'Viewer note',
    `![Photo](data:image/png;base64,${TINY_PNG_BASE64})`,
  )

  await editor.getByTestId('image-caption').fill('A caption')
  const slider = editor.getByRole('slider', { name: 'Image width' })
  await slider.focus()
  await page.keyboard.press('ArrowLeft')
  await expect(editor.locator('.image-frame')).toHaveAttribute('style', /width:\s*95%/)
  await page.keyboard.press('Home')
  await expect(editor.locator('.image-frame')).toHaveAttribute('style', /width:\s*25%/)

  const frame = editor.locator('.image-frame')
  const caption = editor.locator('.image-header')
  const widthControl = editor.locator('.image-width')
  const align = editor.locator('.image-align')
  await expect(editor.locator('.image-node')).toHaveCSS('border-top-width', '1px')
  await expect(editor.locator('.image-content')).toHaveCSS('padding-top', '16px')
  await expect(caption).toHaveCSS('position', 'sticky')
  const captionBefore = (await caption.boundingBox())!
  const sliderBefore = (await widthControl.boundingBox())!
  const alignBefore = (await align.boundingBox())!
  await slider.focus()
  await page.keyboard.press('End')
  await expect(frame).toHaveAttribute('style', /width:\s*100%/)
  expect(Math.abs((await caption.boundingBox())!.y - captionBefore.y)).toBeLessThan(1)
  expect(Math.abs((await widthControl.boundingBox())!.x - sliderBefore.x)).toBeLessThan(1)
  expect(Math.abs((await widthControl.boundingBox())!.y - sliderBefore.y)).toBeLessThan(1)
  expect(Math.abs((await align.boundingBox())!.x - alignBefore.x)).toBeLessThan(1)
  expect(Math.abs((await align.boundingBox())!.y - alignBefore.y)).toBeLessThan(1)
  await page.keyboard.press('Home')
  await expect(frame).toHaveAttribute('style', /width:\s*25%/)
  const center = editor.getByRole('radio', { name: 'Align center' })
  await center.hover()
  await expect(page.getByRole('tooltip').filter({ hasText: 'Align center' })).toBeVisible()
  await center.click()
  await expect(editor.locator('.image-node')).toHaveAttribute('data-align', 'center')
  await expect
    .poll(() => frame.evaluate((element) => getComputedStyle(element).marginLeft))
    .not.toBe('0px')
  await editor.getByRole('radio', { name: 'Align right' }).click()
  await expect(editor.locator('.image-node')).toHaveAttribute('data-align', 'right')
  await expect
    .poll(() => frame.evaluate((element) => getComputedStyle(element).marginRight))
    .toBe('0px')
  await editor.getByRole('radio', { name: 'Align left' }).click()
  await expect(editor.locator('.image-node')).toHaveAttribute('data-align', 'left')
  await expect
    .poll(() => frame.evaluate((element) => getComputedStyle(element).marginLeft))
    .toBe('0px')

  const expand = editor.getByRole('button', { name: 'Expand image' })
  await expect(caption).toHaveCSS('position', 'sticky')
  await expand.click()
  const viewer = page.getByRole('dialog', { name: 'Image' })
  await expect(viewer).toBeVisible()
  await expect(viewer.locator('.image-lightbox-image')).toHaveAttribute(
    'src',
    `data:image/png;base64,${TINY_PNG_BASE64}`,
  )
  await expect(viewer.getByText('A caption')).toBeVisible()

  const close = viewer.getByRole('button', { name: 'Close image' })
  const viewport = page.viewportSize()!
  const closeBox = (await close.boundingBox())!
  expect(viewport.width - (closeBox.x + closeBox.width)).toBeLessThanOrEqual(16)
  expect(closeBox.y).toBeLessThanOrEqual(16)

  await page.keyboard.press('Escape')
  await expect(viewer).toBeHidden()
})

test('Insert adds a table with a header row', async ({ page }) => {
  const editor = await openNote(page, 'Table note')

  await editor.click()
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Insert' }).click()
  await page.getByRole('menuitem', { name: 'Table' }).click()

  await expect(editor.locator('table')).toBeVisible()
  await expect(editor.locator('table th')).toHaveCount(3)
  await expect(editor.locator('table td')).toHaveCount(6)
})

test('dragging a table column edge resizes that column', async ({ page }) => {
  const editor = await openNote(page, 'Resize table note')

  await editor.click()
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Insert' }).click()
  await page.getByRole('menuitem', { name: 'Table' }).click()

  const cell = editor.locator('table th').first()
  await expect(cell).toBeVisible()
  const before = (await cell.boundingBox())!
  await page.mouse.move(before.x + before.width - 2, before.y + before.height / 2)
  await expect(page.locator('.column-resize-handle').first()).toBeVisible()
  await page.mouse.down()
  await page.mouse.move(before.x + before.width + 80, before.y + before.height / 2, {
    steps: 10,
  })
  await page.mouse.up()

  await expect
    .poll(async () => Math.round((await cell.boundingBox())!.width - before.width))
    .toBeGreaterThan(40)
})

test('Paste as plain text inserts the clipboard one paragraph per line', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const editor = await openNote(page, 'Paste note')

  await page.evaluate(() => navigator.clipboard.writeText('first line\nsecond line'))

  await editor.click()
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Paste as plain text' }).click()

  await expect(editor.locator('p')).toHaveText(['first line', 'second line'])
})

