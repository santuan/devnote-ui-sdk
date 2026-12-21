import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'
import { createNote } from './notes'

// The code block is a node view with a title, a copy control and a language
// control, and the highlighting is a ProseMirror decoration, so only a browser
// proves the attributes, the controls and the painted classes are wired to each
// other.

async function openCodeBlock(page: Page, name?: string) {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, name)

  const editor = page.locator('.ProseMirror')
  await expect(editor).toBeVisible()
  await editor.click()
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Paragraph' }).click()
  await page.getByRole('menuitem', { name: 'Code block' }).click()
  return editor
}

test('a code block takes its title, its language and copies its text', async ({
  page,
  context,
}) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  const editor = await openCodeBlock(page, 'Code note')
  await page.keyboard.type('const answer = 42')

  const block = editor.locator('.code-block')
  await expect(block).toBeVisible()
  const [blockBox, surfaceBox] = await Promise.all([
    block.boundingBox(),
    page.locator('.editor-surface').boundingBox(),
  ])
  expect(blockBox!.x - surfaceBox!.x).toBe(16)
  expect(surfaceBox!.x + surfaceBox!.width - (blockBox!.x + blockBox!.width)).toBe(16)
  const language = block.getByRole('button', { name: 'Code block language' })
  await expect(language).toHaveText('Plain text')

  const title = block.getByRole('textbox', { name: 'Code block file name' })
  const extension = block.locator('.code-block-extension')
  await expect(title).toHaveAttribute('placeholder', 'snippet')
  await expect(extension).toHaveText('.txt')

  await title.click()
  await title.pressSequentially('main')
  await title.press('Enter')
  await expect(title).toHaveValue('main')
  await expect(extension).toHaveText('.txt')
  // The title is a control, never document content.
  await expect(block.locator('pre code')).toHaveText('const answer = 42')

  await language.click()
  const menu = page.locator('.code-block-language-menu')
  await expect(menu).toBeVisible()
  const menuBox = (await menu.boundingBox())!
  expect(menuBox.height).toBeLessThanOrEqual(18 * 16 + 2)
  const search = menu.getByRole('combobox', { name: 'Code block language' })
  await expect(search).toBeVisible()
  await expect(search).toBeFocused()
  await page.getByRole('option', { name: 'TypeScript', exact: true }).click()
  await expect(extension).toHaveText('.ts')
  await expect(title).toHaveValue('main')
  await expect(language).toHaveText('TypeScript')

  await expect(block.locator('.th-keyword').filter({ hasText: 'const' })).toHaveText('const')
  await expect(block.locator('.th-number')).toHaveText('42')

  // The code sits on the block's plane: ui-sdk's `code` chip paints a muted fill
  // and its own padding, and neither may reach inside a block.
  const code = block.locator('pre code')
  await expect
    .poll(() => code.evaluate((element) => getComputedStyle(element).backgroundColor))
    .toBe('rgba(0, 0, 0, 0)')
  await expect
    .poll(() => code.evaluate((element) => getComputedStyle(element).paddingLeft))
    .toBe('0px')

  const copy = block.getByRole('button', { name: 'Copy code' })
  const copyControl = block.locator('.code-block-copy')
  await expect(copyControl.locator('svg path')).toHaveAttribute('d', 'M13 4H4v9')
  await copy.click()
  await expect(copyControl).toHaveAttribute('data-copied', '')
  await expect(copyControl.locator('svg path')).toHaveAttribute('d', 'M20 6 9 17l-5-5')
  await expect
    .poll(() => page.evaluate(() => navigator.clipboard.readText()))
    .toBe('const answer = 42')
  // The press took the focus; the block has it again for the next keystroke.
  await expect(editor).toBeFocused()
})

test('the language control filters as it is typed, and types into itself', async ({ page }) => {
  const editor = await openCodeBlock(page, 'Typed language note')
  await page.keyboard.type('const answer = 42')

  const block = editor.locator('.code-block')
  const language = block.getByRole('button', { name: 'Code block language' })
  const title = block.getByRole('textbox', { name: 'Code block file name' })
  const extension = block.locator('.code-block-extension')

  await title.click()
  await title.pressSequentially('main')
  await title.press('Enter')
  await expect(title).toHaveValue('main')

  await language.click()
  const search = page.getByRole('combobox', { name: 'Code block language' })
  await expect(search).toBeVisible()
  await search.pressSequentially('Type')
  await expect(page.getByRole('option', { name: 'TypeScript', exact: true })).toBeVisible()
  await expect(page.getByRole('option', { name: 'Plain text', exact: true })).toHaveCount(0)

  await search.press('Enter')
  await expect(extension).toHaveText('.ts')
  await expect(language).toHaveText('TypeScript')
  await expect(title).toHaveValue('main')
  // The keystrokes filtered a control inside the header; none of them reached
  // the document.
  await expect(block.locator('pre code')).toHaveText('const answer = 42')
  await expect(editor).toBeFocused()
})

test('holding the language control opens its list without the note menu', async ({ page }) => {
  const editor = await openCodeBlock(page, 'Language hold note')
  const block = editor.locator('.code-block')
  const language = block.getByRole('button', { name: 'Code block language' })
  const box = (await language.boundingBox())!

  await language.evaluate((element, point) => {
    element.dispatchEvent(
      new PointerEvent('pointerdown', {
        bubbles: true,
        cancelable: true,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        clientX: point.x,
        clientY: point.y,
        pointerId: 1,
      }),
    )
  }, { x: box.x + 8, y: box.y + 8 })

  // Past the context area's 500ms hold delay the note menu stays closed.
  await page.waitForTimeout(650)
  await expect(page.getByRole('menuitem', { name: 'Format' })).toHaveCount(0)
  await language.click()
  await expect(page.getByRole('option', { name: 'TypeScript', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Format' })).toHaveCount(0)
  await expect(block.locator('.code-block-language')).toBeVisible()
})

test('right-clicking a header control does not open the note menu', async ({ page }) => {
  const editor = await openCodeBlock(page, 'Language context note')
  const language = editor
    .locator('.code-block')
    .getByRole('button', { name: 'Code block language' })
  await language.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Format' })).toHaveCount(0)
})

test.describe('phone language picker', () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })

  test('opens as a bounded bottom sheet with the search in its header', async ({ page }) => {
    const editor = await openCodeBlock(page)
    const block = editor.locator('.code-block')
    const trigger = block.getByRole('button', { name: 'Code block language' })
    await expect(trigger).toHaveText('Plain text')

    await trigger.tap()
    const menu = page.locator('.code-block-language-menu')
    await expect(menu).toBeVisible()
    await expect(menu).toHaveAttribute('data-presentation', 'sheet')
    const search = menu.getByRole('combobox', { name: 'Code block language' })
    await expect(search).toBeVisible()
    await expect(menu.getByRole('option', { name: 'TypeScript', exact: true })).toBeVisible()
    const box = (await menu.boundingBox())!
    expect(box.height).toBeLessThanOrEqual(844 * 0.7 + 2)

    await search.fill('Type')
    await expect(menu.getByRole('option', { name: 'TypeScript', exact: true })).toBeVisible()
    await expect(menu.getByRole('option', { name: 'Plain text', exact: true })).toHaveCount(0)
    await menu.getByRole('option', { name: 'TypeScript', exact: true }).tap()
    await expect(menu).toHaveCount(0)
    await expect(trigger).toHaveText('TypeScript')
  })
})

test('a long code block keeps its header in view while it scrolls', async ({ page }) => {
  const editor = await openCodeBlock(page, 'Long code note')
  for (let line = 0; line < 40; line += 1) {
    await page.keyboard.type(`line ${line}`)
    await page.keyboard.press('Enter')
  }

  const block = editor.locator('.code-block')
  const header = block.locator('.code-block-header')
  await expect(block).toBeVisible()

  // Scroll until the block's own top is well above the editor's viewport, so the
  // header is no longer where it was laid out.
  const surface = page.locator('.editor-surface')
  await surface.evaluate((element) => {
    const top = element.querySelector('.code-block')?.getBoundingClientRect().top ?? 0
    element.scrollTop += top - element.getBoundingClientRect().top + 200
  })

  // The header stays pinned to the top of the editor's scrollport instead of
  // leaving the view with the code under it.
  await expect
    .poll(async () => {
      const box = await header.boundingBox()
      const view = await surface.boundingBox()
      if (!box || !view) return null
      return Math.round(box.y - view.y)
    })
    .toBe(0)
  await expect
    .poll(() => surface.evaluate((element) => element.scrollTop))
    .toBeGreaterThan(200)
})
