import { expect, test } from '@playwright/test'
import { createNote, persistedText } from './notes'

// The notes palette against the production preview: its chord works from the
// focused editor, title and body searches rank the live notes, and Enter opens
// the chosen note in the active pane.

test('Control+P finds a note by title or body text and opens it', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page, 'Alpha plan')
  await createNote(page, 'Beta recipe')

  const editor = page.locator('.pane-panel:not([data-inactive]) .ProseMirror')
  await expect(editor).toBeVisible()
  await editor.click()
  await page.keyboard.type('Simmer the tomatoes slowly')
  await persistedText(page, 'Simmer the tomatoes')

  // Closed notes are searchable too: close both tabs so the palette is what
  // brings one back into a pane. The inactive tab reveals its close on hover.
  await page.getByTestId('pane-tab').first().hover()
  await page.getByTestId('close-tab').first().click()
  await page.getByTestId('close-tab').first().click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(0)

  await page.keyboard.press('Control+P')
  const search = page.getByRole('combobox', { name: 'Search notes' })
  await expect(search).toBeVisible()
  await search.fill('alpha')
  await expect(page.getByRole('option', { name: /Alpha plan/ })).toBeVisible()
  await expect(page.getByRole('option', { name: /Beta recipe/ })).toHaveCount(0)
  await page.keyboard.press('Enter')

  await expect(page.getByRole('dialog')).toHaveCount(0)
  const alphaTab = page.getByTestId('pane-tab').filter({ hasText: 'Alpha plan' })
  await expect(alphaTab).toHaveAttribute('aria-current', 'true')

  // The next open starts with an empty query and finds the body phrase.
  await page.keyboard.press('Control+P')
  const nextSearch = page.getByRole('combobox', { name: 'Search notes' })
  await expect(nextSearch).toBeVisible()
  await expect(nextSearch).toHaveValue('')
  await nextSearch.fill('tomatoes')
  await expect(page.getByRole('option', { name: /Beta recipe/ })).toBeVisible()
  await expect(page.locator('.note-search-snippet')).toContainText('Simmer the tomatoes')
  await page.keyboard.press('Enter')

  await expect(page.getByRole('dialog')).toHaveCount(0)
  const betaTab = page.getByTestId('pane-tab').filter({ hasText: 'Beta recipe' })
  await expect(betaTab).toHaveAttribute('aria-current', 'true')
})

test('the command menu lists Search notes and runs it', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Control+K')
  const commands = page.getByRole('combobox', { name: 'Search commands' })
  await expect(commands).toBeVisible()
  await commands.fill('search notes')
  await expect(page.getByRole('option', { name: /Search notes/ })).toBeVisible()
  await page.keyboard.press('Enter')

  await expect(page.getByRole('dialog')).toHaveCount(1)
  await expect(page.getByRole('combobox', { name: 'Search notes' })).toBeVisible()
})
