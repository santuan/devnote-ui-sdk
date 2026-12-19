import { expect, test } from '@playwright/test'

// The editor must never navigate on a link click: a note imported from an
// untrusted bundle is exactly where a link comes from, and StarterKit's Link
// would call window.open by default. This pins the observable contract rather
// than the extension options: no window.open call and an unchanged URL.

test('clicking a link in a note never opens a window or navigates', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await page.getByTestId('settings').click()
  await page.getByRole('tab', { name: 'Data & Storage' }).click()
  const note = [
    '---',
    'id: "link-note"',
    'title: "Link note"',
    'pinned: false',
    'updated: 2026-12-15T00:00:00.000Z',
    '---',
    '',
    '[click me](https://example.com/payload)',
    '',
  ].join('\n')
  await page.getByTestId('import-input').setInputFiles({
    name: 'link.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(note),
  })
  await expect(page.getByTestId('import-result')).toContainText('1 imported')
  await page.getByTestId('settings-close').click()

  const row = page.locator('li.note').filter({ hasText: 'Link note' })
  await expect(row).toBeVisible()
  await row.click()
  const editor = page.locator('.ProseMirror')
  await expect(editor).toBeVisible()
  const link = editor.locator('a[href="https://example.com/payload"]')
  await expect(link).toBeVisible()
  await expect(link).toHaveText('click me')

  await page.evaluate(() => {
    const win = window as unknown as { opened: string[]; open: (...args: unknown[]) => null }
    win.opened = []
    win.open = (...args: unknown[]) => {
      win.opened.push(String(args[0]))
      return null
    }
  })
  const before = page.url()
  await link.click()
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { opened: string[] }).opened.length))
    .toBe(0)
  expect(page.url()).toBe(before)
})
