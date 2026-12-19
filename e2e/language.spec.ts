import { expect, test } from '@playwright/test'

// The locale is a browser view preference: English by default, Spanish when
// picked in Settings › Workspace, kept across reloads, and applied before the
// store opens so the startup shell never swaps languages.

test('defaults to English and switches to Spanish, persisting it across reloads', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByTestId('empty-pane').locator('.pane-empty-label')).toHaveText(
    'New note',
  )
  await expect(page.getByTestId('notes-tab-all')).toHaveAttribute('aria-label', 'All notes')

  await page.getByTestId('settings').click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Language' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'English' })).toBeVisible()
  await expect(page.getByRole('radio', { name: 'Español' })).toBeVisible()

  await page.getByRole('radio', { name: 'Español' }).click()
  await expect(page.getByRole('dialog', { name: 'Configuración' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Espacio de trabajo' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Teclas' })).toBeVisible()
  await expect(page.getByRole('tab', { name: 'Almacenamiento' })).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')

  await page.getByTestId('settings-close').click()
  await expect(page.getByTestId('empty-pane').locator('.pane-empty-label')).toHaveText(
    'Nueva nota',
  )
  await expect(page.getByTestId('empty-search').locator('.pane-empty-label')).toHaveText(
    'Buscar notas',
  )
  await expect(page.getByTestId('empty-settings').locator('.pane-empty-label')).toHaveText(
    'Configuración',
  )
  await expect(page.getByTestId('notes-tab-all')).toHaveAttribute(
    'aria-label',
    'Todas las notas',
  )
  await expect(page.getByTestId('settings')).toHaveAttribute('aria-label', 'Configuración')

  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  await expect(page.getByTestId('empty-pane').locator('.pane-empty-label')).toHaveText(
    'Nueva nota',
  )

  await page.getByTestId('settings').click()
  await page.getByRole('radio', { name: 'English' }).click()
  await expect(page.getByRole('dialog', { name: 'Settings' })).toBeVisible()
  await page.getByTestId('settings-close').click()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByTestId('empty-pane').locator('.pane-empty-label')).toHaveText(
    'New note',
  )
  await page.reload()
  await expect(page.locator('html')).toHaveAttribute('lang', 'en')
  await expect(page.getByTestId('empty-pane').locator('.pane-empty-label')).toHaveText(
    'New note',
  )
})

test('Spanish translates the sidebar, menus, editor, keymap and data panels', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('devnote:locale', 'es'))
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')

  // The sidebar's tabs, status and saved-workspaces selector.
  await expect(page.getByTestId('notes-tab-pinned')).toHaveAttribute(
    'aria-label',
    'Notas fijadas',
  )
  await expect(page.getByTestId('notes-search')).toHaveAttribute('aria-label', 'Buscar notas')
  await expect(page.getByTestId('workspaces-selector')).toHaveAttribute(
    'aria-label',
    'Espacios de trabajo guardados',
  )
  await page.getByTestId('workspaces-selector').click()
  await expect(
    page.getByRole('menuitem', { name: 'Aún no hay espacios de trabajo guardados' }),
  ).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Guardar vista actual…' })).toBeVisible()
  await page.keyboard.press('Escape')

  // A new note starts "Sin título"; the status line is Spanish.
  await page.getByTestId('empty-pane').click()
  await expect(page.getByTestId('pane-tab')).toHaveText('Sin título')
  await expect(page.locator('.panel-status-word')).toHaveText('listo')
  await expect(page.locator('.panel-status-count')).toContainText('1 nota')
  await expect(page.getByTestId('note-title').filter({ hasText: 'Sin título' })).toBeVisible()

  // The note age tooltip is Spanish.
  await page.getByTestId('note-title').first().hover()
  await expect(page.getByRole('tooltip')).toContainText('Editado ahora mismo')
  await page.mouse.move(4, 4)

  // The command palette and note search are Spanish.
  await page.keyboard.press('Control+K')
  const commands = page.getByRole('combobox', { name: 'Buscar comandos' })
  await expect(commands).toBeVisible()
  await expect(commands).toHaveAttribute('placeholder', 'Escribe un comando…')
  await expect(page.getByRole('option', { name: /Nueva nota/ })).toBeVisible()
  await expect(page.locator('.command-menu-footer')).toContainText('Líder')
  await page.keyboard.press('Escape')

  await page.keyboard.press('Control+P')
  const search = page.getByRole('combobox', { name: 'Buscar notas' })
  await expect(search).toBeVisible()
  await expect(search).toHaveAttribute('placeholder', 'Escribe para encontrar una nota…')
  await expect(page.getByRole('option', { name: /Sin título/ })).toBeVisible()
  await page.keyboard.press('Escape')

  // The editor's context menu, including the table entry.
  const editor = page.locator('.ProseMirror')
  await editor.click()
  await editor.click({ button: 'right' })
  await expect(page.getByRole('menuitem', { name: 'Formato', exact: true })).toBeVisible()
  await expect(page.getByRole('menuitem', { name: 'Párrafo', exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Insertar', exact: true }).click()
  await expect(page.getByRole('menuitem', { name: 'Tabla', exact: true })).toBeVisible()
  await page.getByRole('menuitem', { name: 'Tabla', exact: true }).click()
  await expect(page.locator('.ProseMirror table')).toHaveCount(1)

  // Settings: workspace labels, keymap panel and data panel.
  await page.getByTestId('settings').click()
  await expect(page.getByRole('heading', { name: 'Idioma' })).toBeVisible()
  await expect(page.getByTestId('workspace-name')).toHaveAttribute(
    'placeholder',
    'Nombre del espacio de trabajo',
  )
  await expect(page.getByTestId('save-workspace')).toHaveText('Guardar vista actual')
  await expect(page.getByTestId('no-saved-workspaces')).toHaveText(
    'Aún no hay espacios de trabajo guardados.',
  )

  await page.getByRole('tab', { name: 'Teclas' }).click()
  await expect(
    page.getByRole('region', { name: 'Mapa de teclas', exact: true }),
  ).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Preajuste' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Líder' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Guardar como nuevo' })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Restablecer teclas' })).toBeVisible()

  await page.getByRole('tab', { name: 'Almacenamiento' }).click()
  await expect(page.getByRole('heading', { name: 'Datos' })).toBeVisible()
  await expect(page.getByRole('heading', { name: 'Almacenamiento' })).toBeVisible()
  await expect(page.getByTestId('export')).toHaveText('Exportar .zip')
  await expect(page.getByTestId('import')).toHaveText('Importar .md / .zip')
  await expect(page.getByText('1 nota en este navegador.')).toBeVisible()
  await expect(
    page.getByRole('button', { name: 'Eliminar todas las notas y restablecer la base de datos' }),
  ).toBeVisible()
})

test('a saved Spanish locale paints the startup shell in Spanish before the store opens', async ({
  page,
}) => {
  await page.addInitScript(() => localStorage.setItem('devnote:locale', 'es'))
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(/\/assets\/notes-db-[^/]*\.js$/, async (route) => {
    await gate
    await route.continue()
  })

  await page.goto('/')
  await expect(page.locator('.pane-skeleton')).toBeVisible()
  await expect(page.locator('html')).toHaveAttribute('lang', 'es')
  await expect(page.getByTestId('db-loading')).toHaveText('Cargando notas…')
  await expect(page.locator('.pane-skeleton .pane-empty-label').nth(0)).toHaveText(
    'Nueva nota',
  )
  await expect(page.locator('.pane-skeleton .pane-empty-label').nth(1)).toHaveText(
    'Buscar notas',
  )
  await expect(page.locator('.pane-skeleton .pane-empty-label').nth(2)).toHaveText(
    'Configuración',
  )

  release()
  await expect(page.locator('.pane-skeleton')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.pane-empty-label').first()).toHaveText('Nueva nota')
})
