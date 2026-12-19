import { expect, test } from '@playwright/test'
import { createNote } from './notes'

// These tests exercise the real measured DOM, not the pure router: the startup
// shell, the lazy editor, the tab drag across rectangles and the OPFS reload.
// They run against `pnpm preview` (see playwright.config.ts).

test('the shell paints and the lazy editor opens a note', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page)

  await expect(page.locator('.ProseMirror')).toBeVisible()
  await expect(page.getByTestId('pane-tab')).toHaveText('Untitled')
})

test('the empty pane stacks Search notes and Settings below New note', async ({ page }) => {
  await page.goto('/')
  const newNote = page.getByTestId('empty-pane')
  const search = page.getByTestId('empty-search')
  const settings = page.getByTestId('empty-settings')
  await expect(newNote.locator('.pane-empty-label')).toHaveText('New note')
  await expect(search.locator('.pane-empty-label')).toHaveText('Search notes')
  await expect(settings.locator('.pane-empty-label')).toHaveText('Settings')

  const newBox = (await newNote.boundingBox())!
  const searchBox = (await search.boundingBox())!
  const settingsBox = (await settings.boundingBox())!
  expect(searchBox.y).toBeGreaterThan(newBox.y + newBox.height - 1)
  expect(settingsBox.y).toBeGreaterThan(searchBox.y + searchBox.height - 1)
  // The stack stretches every button to the widest label.
  expect(Math.abs(newBox.width - searchBox.width)).toBeLessThan(1)
  expect(Math.abs(settingsBox.width - searchBox.width)).toBeLessThan(1)

  await search.click()
  await expect(page.getByRole('combobox', { name: 'Search notes' })).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('dialog')).toHaveCount(0)

  await settings.click()
  await expect(page.getByTestId('settings-close')).toBeVisible()
})

test('New note paints its tab before the lazy editor chunk arrives', async ({ page }) => {
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(/\/assets\/note-editor-[^/]*\.js$/, async (route) => {
    await gate
    await route.continue()
  })
  await page.goto('/')
  const empty = page.getByTestId('empty-pane')
  await expect(empty).toBeVisible()
  const header = page.locator('.pane-header')
  const emptyHeader = await header.boundingBox()
  expect(emptyHeader).not.toBeNull()
  expect(emptyHeader!.height).toBe(48)
  await empty.click()

  // The empty button is gone at once: the pane shows its tab and reserves the
  // editor's box while the chunk is in flight, so a second press cannot add a
  // duplicate note behind the stuck button. The header was already a tab high.
  await expect(empty).toHaveCount(0)
  await expect(page.getByTestId('pane-tab')).toHaveText('Untitled')
  await expect(page.getByTestId('editor-loading')).toBeVisible()
  await expect(page.getByTestId('note-count')).toHaveText('1')
  const loadingHeader = await header.boundingBox()
  expect(loadingHeader!.height).toBe(emptyHeader!.height)

  release()
  await expect(page.locator('.ProseMirror')).toBeVisible()
  await expect(page.getByTestId('editor-loading')).toHaveCount(0)
  await expect(page.getByTestId('note-count')).toHaveText('1')
})

test('a click anywhere on a note row opens it, except on its controls', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page, 'Row note')
  // Close the tab so the note lives in the list without being open.
  await page.getByTestId('close-tab').first().click()
  await expect(page.getByTestId('pane-tab')).toHaveCount(0)

  const row = page.locator('li.note').filter({ hasText: 'Row note' })
  await expect(row).toBeVisible()
  const box = await row.boundingBox()
  expect(box).not.toBeNull()
  // The row's top padding is outside the title's press: the row itself opens it.
  await page.mouse.click(box!.x + Math.min(24, box!.width / 2), box!.y + 2)

  await expect(page.getByTestId('pane-tab')).toHaveText('Row note')
})

test('hovering a note row starts the lazy editor chunk before the click', async ({
  page,
}) => {
  const editorRequests: string[] = []
  page.on('request', (request) => {
    if (/\/assets\/note-editor-[^/]*\.js$/.test(request.url())) editorRequests.push(request.url())
  })

  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await page.getByTestId('settings').click()
  await page.getByRole('tab', { name: 'Data & Storage' }).click()
  const note = [
    '---',
    'id: "preload-note"',
    'title: "Preload note"',
    'pinned: false',
    'updated: 2026-12-15T00:00:00.000Z',
    '---',
    '',
    'Body',
    '',
  ].join('\n')
  await page.getByTestId('import-input').setInputFiles({
    name: 'preload.md',
    mimeType: 'text/markdown',
    buffer: Buffer.from(note),
  })
  await expect(page.getByTestId('import-result')).toContainText('1 imported')
  await page.getByTestId('settings-close').click()

  const row = page.locator('li.note').filter({ hasText: 'Preload note' })
  await expect(row).toBeVisible()
  expect(editorRequests).toHaveLength(0)

  await row.hover()
  await expect.poll(() => editorRequests.length).toBe(1)

  await row.click()
  await expect(page.locator('.ProseMirror')).toBeVisible()
})

test('the age opens beside the row, past its controls', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page, 'Aged')
  // Close the tab so the note lives in the list without being open.
  await page.getByTestId('close-tab').first().click()

  const row = page.locator('li.note').filter({ hasText: 'Aged' })
  await expect(row).toBeVisible()
  await page.getByTestId('note-title').filter({ hasText: 'Aged' }).hover()

  const tooltip = page.getByRole('tooltip')
  await expect(tooltip).toContainText('Edited')

  // The hint hangs off the row's trailing edge, so it never covers the name it
  // belongs to and no control sits under it.
  const box = await row.boundingBox()
  const tip = await tooltip.boundingBox()
  expect(box).not.toBeNull()
  expect(tip).not.toBeNull()
  expect(tip!.x).toBeGreaterThanOrEqual(box!.x + box!.width - 1)
})

test('dragging a tab to the right edge opens a column', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  for (const title of ['One', 'Two']) await createNote(page, title)

  const tab = page.locator('.pane-tab').filter({ hasText: 'One' })
  const tabBox = await tab.boundingBox()
  const layout = await page.getByTestId('workspace-layout').boundingBox()
  expect(tabBox).not.toBeNull()
  expect(layout).not.toBeNull()

  await page.mouse.move(tabBox!.x + tabBox!.width / 2, tabBox!.y + tabBox!.height / 2)
  await page.mouse.down()
  await page.mouse.move(layout!.x + layout!.width - 8, tabBox!.y + tabBox!.height / 2, {
    steps: 12,
  })
  await page.mouse.up()

  await expect(page.locator('.pane')).toHaveCount(2)
  await expect(page.locator('.pane-tab').filter({ hasText: 'One' })).toHaveCount(1)
})

test('a note survives a reload through OPFS', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page, 'Persisted')
  // The collection is optimistic; give the persistence adapter its turn.
  await page.waitForTimeout(400)

  await page.reload()
  await expect(page.locator('.pane-empty, .pane-tab')).toHaveCount(1)
  await expect(page.getByTestId('note-title').filter({ hasText: 'Persisted' })).toBeVisible()
})

test('a file the importer cannot read says why, adds nothing, and can be picked again', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByTestId('notes-toggle')).toBeVisible()
  await page.getByTestId('settings').click()
  await page.getByRole('tab', { name: 'Data & Storage' }).click()

  const rows = page.getByTestId('note-title')
  const before = await rows.count()
  // The four bytes of a local-file signature with nothing behind them: the file
  // passes for a zip, and unpacking it is what fails.
  const broken = {
    name: 'roto.zip',
    mimeType: 'application/zip',
    buffer: Buffer.from([0x50, 0x4b, 0x03, 0x04, 1, 2, 3, 4]),
  }

  await page.getByTestId('import-input').setInputFiles(broken)

  const result = page.getByTestId('import-result')
  await expect(result).toContainText('Could not import roto.zip')
  await expect(result).toContainText('Nothing was added')
  await expect(result).toHaveAttribute('data-tone', 'alert')
  await expect(rows).toHaveCount(before)
  // The cleared field is what lets the same file be chosen again: a read that
  // rejected used to leave the name in place, so the next pick fired no `change`.
  await expect(page.getByTestId('import-input')).toHaveJSProperty('value', '')

  await page.getByTestId('import-input').setInputFiles(broken)
  await expect(result).toContainText('Could not import roto.zip')
})

test('settings opens its sections and closes', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('notes-toggle')).toBeVisible()

  await page.getByTestId('settings').click()
  await expect(page.getByRole('dialog')).toBeVisible()
  await expect(page.getByRole('tab')).toHaveCount(3)
  await expect(page.getByRole('tab', { name: 'Workspace' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Keys' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Data & Storage' })).toBeVisible()

  await page.getByTestId('settings-close').click()
  await expect(page.getByRole('dialog')).not.toBeVisible()
})

test('settings opens from the command menu while the notes panel is collapsed', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'true')

  // Collapsed, the panel still owns the settings dialog: its icon is gone with
  // the panel, so the command menu is the only way in and it has to work.
  await page.getByTestId('notes-toggle').click()
  await expect(page.getByTestId('notes-toggle')).toHaveAttribute('aria-pressed', 'false')
  await expect(page.getByTestId('settings')).toHaveCount(0)

  await page.keyboard.press('Control+K')
  await page.getByRole('combobox', { name: 'Search commands' }).fill('settings')
  await page.keyboard.press('Enter')

  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Workspace' })).toBeVisible()
})

test('settings deletes the database and restarts it empty', async ({ page }) => {
  await page.goto('/')
  await expect(page.getByTestId('notes-toggle')).toBeVisible()

  await createNote(page, 'Doomed')
  // The collection is optimistic; give the persistence adapter its turn.
  await page.waitForTimeout(400)

  await page.getByTestId('settings').click()
  await page.getByRole('tab', { name: 'Data & Storage' }).click()
  await page.getByTestId('reset-db').click()
  await expect(page.getByTestId('reset-confirm')).toBeVisible()

  // The reset closes the connection, removes the files and reloads, so the
  // assertion runs against the database the next page opens.
  await Promise.all([
    page.waitForEvent('framenavigated'),
    page.getByTestId('reset-confirm').click(),
  ])
  await expect(page.getByTestId('notes-toggle')).toBeVisible()
  await expect(page.getByTestId('note-title').filter({ hasText: 'Doomed' })).toHaveCount(0)
  await expect(page.getByTestId('note-count')).toHaveText('0')

  // The database is not just emptied: it still works after the restart.
  await createNote(page, 'Fresh')
  await page.waitForTimeout(400)
  await page.reload()
  await expect(page.getByTestId('notes-toggle')).toBeVisible()
  await expect(page.getByTestId('note-title').filter({ hasText: 'Fresh' })).toBeVisible()
})
