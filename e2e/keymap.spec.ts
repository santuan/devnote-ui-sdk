import { expect, test, type Page } from '@playwright/test'

// The command menu and the keymap behind it, against the production preview:
// the palette is the discovery surface, the leader is a sequence, and a rebind
// has to be the keys the next press uses — including after a reload.

/** The palette opens from its own chord even while a note has focus. */
async function openPalette(page: Page) {
  await page.keyboard.press('Control+K')
  const search = page.getByRole('combobox', { name: 'Search commands' })
  await expect(search).toBeVisible()
  return search
}

test('the command menu lists the actions and runs one', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')

  const search = await openPalette(page)
  await expect(page.getByRole('option', { name: /Command menu/ })).toBeVisible()
  await expect(page.getByRole('option', { name: /New note/ })).toBeVisible()

  await search.fill('toggle')
  await page.keyboard.press('Enter')

  // The menu closed and the command ran: the notes panel is hidden.
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'false')

  // The menu names the leader it ships, so a leader binding is discoverable.
  await openPalette(page)
  await expect(page.locator('.command-menu-footer')).toContainText('Leader')
})

test('the leader creates a note without typing into the editor', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  // The empty pane is a button: it creates the note the leader will sit over.
  await page.locator('.pane-empty').click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)

  // The editor owns the keyboard: a leader with a modifier has to win over it,
  // and the key that completes the sequence must not land in the text.
  await page.locator('.ProseMirror').first().click()
  await page.keyboard.press('Control+Space')
  await page.keyboard.press('n')

  await expect(page.getByTestId('pane-tab')).toHaveCount(2)
  await expect(page.getByTestId('pane-tab').last()).toHaveText('Untitled')
  await expect(page.locator('.ProseMirror').last()).toHaveText('')
})

test('the pending leader shows its matched keys until the wait expires or a key completes it', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await page.locator('.pane-empty').click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)

  const chip = page.getByTestId('leader-chip')
  await expect(chip).toHaveCount(0)

  // A direct chord is not a leader sequence: it shows no pending state.
  await openPalette(page)
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(chip).toHaveCount(0)

  // The leader step shows the chip naming the mode, and the engine's sequence
  // timeout clears it on its own.
  await page.keyboard.press('Control+Space')
  await expect(chip).toBeVisible()
  await expect(chip.locator('.leader-chip-label')).toHaveText('Prefix mode')
  // Light surface, dark ink, regardless of the color scheme.
  await expect(chip).toHaveCSS('background-color', 'rgb(255, 255, 255)')
  await expect(chip).toHaveCSS('color', 'rgb(26, 26, 26)')
  // It stays for the whole active prefix window, not just a flash: past the
  // engine's old one-second default the chip is still there.
  await page.waitForTimeout(1200)
  await expect(chip).toBeVisible()
  // Any key that is not the command ends the mode at once.
  await page.keyboard.press('Escape')
  await expect(chip).toHaveCount(0)

  // Completing the sequence runs the command and clears the hint at once.
  await page.keyboard.press('Control+Space')
  await expect(chip).toBeVisible()
  await page.keyboard.press('n')
  await expect(page.getByTestId('pane-tab')).toHaveCount(2)
  await expect(chip).toHaveCount(0)
})

test('a rebind applies at once and survives a reload', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('settings').click()
  await page.getByRole('tab', { name: 'Keys' }).click()

  const row = page.locator('.keymap-row').filter({ hasText: 'New note' })
  await expect(row).toContainText('<leader>')
  await row.getByTestId('record-note.new').click()
  await page.keyboard.press('Control+Shift+N')
  await page.keyboard.press('Enter')

  await expect(row).toContainText('Ctrl+Shift+N')
  await page.getByTestId('settings-close').click()

  // The new keys work in the same session... (the app starts with no open tab)
  await page.keyboard.press('Control+Shift+N')
  await expect(page.getByTestId('pane-tab')).toHaveCount(1)

  // ...and after the store is read back: one more press, one more tab.
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.getByTestId('notes-toggle')).toBeVisible()
  const before = await page.getByTestId('pane-tab').count()
  await page.keyboard.press('Control+Shift+N')
  await expect(page.getByTestId('pane-tab')).toHaveCount(before + 1)
})

test('a preset name can be typed with spaces and commits on blur', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('settings').click()
  await page.getByRole('tab', { name: 'Keys' }).click()

  const field = page.getByTestId('preset-name')
  await field.fill('')
  await field.pressSequentially('My work keys')
  await expect(field).toHaveValue('My work keys')
  await field.press('Enter')
  await expect(field).toHaveValue('My work keys')

  await page.reload()
  await expect(page.getByTestId('notes-toggle')).toBeVisible()
  await page.getByTestId('settings').click()
  await page.getByRole('tab', { name: 'Keys' }).click()
  await expect(page.getByTestId('preset-name')).toHaveValue('My work keys')
})

test('two presets keep their own keys and switching brings them back', async ({ page }) => {
  await page.goto('/')
  await page.getByTestId('settings').click()
  await page.getByRole('tab', { name: 'Keys' }).click()

  // A second preset starts as a copy of the first.
  await page.getByTestId('preset-save-as').click()
  const row = page.locator('.keymap-row').filter({ hasText: 'Toggle notes panel' })
  await row.getByTestId('record-notes.toggle').click()
  await page.keyboard.press('Control+Shift+P')
  await page.keyboard.press('Enter')
  await expect(row).toContainText('Ctrl+Shift+P')

  // Back on the shipped keymap, the copy's chord does nothing and the leader does.
  await page.getByRole('radio', { name: 'Default' }).click()
  await expect(row).toContainText('<leader>')
  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')

  await page.keyboard.press('Control+Shift+P')
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')
  await page.keyboard.press('Control+Space')
  await page.keyboard.press('p')
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'false')
})
