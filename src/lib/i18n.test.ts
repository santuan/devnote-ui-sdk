import { afterEach, describe, expect, test } from 'vitest'
import {
  DEFAULT_LOCALE,
  LOCALE_STORAGE_KEY,
  LOCALES,
  en,
  es,
  formatMessage,
  locale,
  normalizeLocale,
  readLocale,
  setLocale,
  t,
  translate,
  writeLocale,
} from './i18n'

function installStorage(initial: Record<string, string> = {}): {
  store: Map<string, string>
  restore: () => void
} {
  const store = new Map(Object.entries(initial))
  const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
  Object.defineProperty(globalThis, 'localStorage', {
    configurable: true,
    value: {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => {
        store.set(key, value)
      },
      removeItem: (key: string) => {
        store.delete(key)
      },
    },
  })
  return {
    store,
    restore: () => {
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
      else delete (globalThis as { localStorage?: unknown }).localStorage
    },
  }
}

afterEach(() => {
  setLocale('en')
})

describe('locale defaults and persistence', () => {
  test('English is the default when no locale is stored', () => {
    const storage = installStorage()
    try {
      expect(DEFAULT_LOCALE).toBe('en')
      expect(readLocale()).toBe('en')
      expect(t('settings.title')).toBe('Settings')
    } finally {
      storage.restore()
    }
  })

  test('an unknown or hand-edited stored value falls back to English', () => {
    expect(normalizeLocale(undefined)).toBe('en')
    expect(normalizeLocale('')).toBe('en')
    expect(normalizeLocale('fr')).toBe('en')
    expect(normalizeLocale('  ES  ')).toBe('es')
    expect(normalizeLocale('es-AR')).toBe('es')
    expect(normalizeLocale('en-US')).toBe('en')
  })

  test('the chosen locale writes the storage key and applies immediately', () => {
    const storage = installStorage()
    try {
      setLocale('es')
      expect(storage.store.get(LOCALE_STORAGE_KEY)).toBe('es')
      expect(readLocale()).toBe('es')
      expect(locale()).toBe('es')
      expect(t('settings.title')).toBe('Configuración')
      setLocale('en')
      expect(storage.store.get(LOCALE_STORAGE_KEY)).toBe('en')
      expect(t('settings.title')).toBe('Settings')
    } finally {
      storage.restore()
    }
  })

  test('writeLocale normalizes the value it stores', () => {
    const storage = installStorage()
    try {
      writeLocale('es-MX' as never)
      expect(storage.store.get(LOCALE_STORAGE_KEY)).toBe('es')
    } finally {
      storage.restore()
    }
  })

  test('a denied localStorage never throws and keeps the default', () => {
    const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')
    Object.defineProperty(globalThis, 'localStorage', {
      configurable: true,
      get() {
        throw new Error('denied')
      },
    })
    try {
      expect(readLocale()).toBe('en')
      expect(() => writeLocale('es')).not.toThrow()
      expect(t('settings.title')).toBe('Settings')
    } finally {
      if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
      else delete (globalThis as { localStorage?: unknown }).localStorage
    }
  })
})

describe('catalogs', () => {
  test('English and Spanish expose exactly the same keys', () => {
    expect(Object.keys(es).sort()).toEqual(Object.keys(en).sort())
    for (const localeCode of LOCALES) {
      const catalog = localeCode === 'en' ? en : es
      for (const [key, message] of Object.entries(catalog)) {
        expect(message, `${localeCode}:${key} is empty`).not.toBe('')
        expect(
          typeof message === 'string' || typeof message === 'function',
          `${localeCode}:${key} is neither text nor a formatter`,
        ).toBe(true)
      }
    }
  })

  test('interpolated messages fill their placeholders in both locales', () => {
    expect(translate('en', 'folder.renameLabel', { name: 'Work' })).toBe('Rename Work')
    expect(translate('es', 'folder.renameLabel', { name: 'Work' })).toBe('Renombrar Work')
    expect(
      translate('en', 'keymap.bindingConflict', { name: 'New note', keys: 'Mod+N' }),
    ).toBe('Those keys are already used by “New note” (Mod+N).')
    expect(
      translate('es', 'keymap.bindingConflict', { name: 'Nueva nota', keys: 'Mod+N' }),
    ).toBe('Esas teclas ya las usa «Nueva nota» (Mod+N).')
  })

  test('plural forms read naturally in English and Spanish', () => {
    expect(translate('en', 'panel.noteUnit', { count: 1 })).toBe('note')
    expect(translate('en', 'panel.noteUnit', { count: 5 })).toBe('notes')
    expect(translate('es', 'panel.noteUnit', { count: 1 })).toBe('nota')
    expect(translate('es', 'panel.noteUnit', { count: 5 })).toBe('notas')
    expect(translate('en', 'saved.summary', { notes: 1, panes: 1, floating: 0 })).toBe(
      '1 note in 1 pane',
    )
    expect(translate('en', 'saved.summary', { notes: 4, panes: 3, floating: 1 })).toBe(
      '4 notes in 3 panes · 1 floating',
    )
    expect(translate('es', 'saved.summary', { notes: 4, panes: 3, floating: 1 })).toBe(
      '4 notas en 3 paneles · 1 flotante',
    )
    expect(translate('es', 'import.describe.imported', { added: 1, skipped: 2 })).toBe(
      '1 importada, 2 omitidas',
    )
  })

  test('formatMessage supports plain strings and formatter functions', () => {
    expect(formatMessage('Hello {name}', { name: 'Ada' })).toBe('Hello Ada')
    expect(formatMessage('Hello {missing}', { name: 'Ada' })).toBe('Hello {missing}')
    expect(formatMessage((p) => `n=${p.n}`, { n: 2 })).toBe('n=2')
  })

  test('Spanish covers representative surfaces across the app', () => {
    expect(translate('es', 'settings.tab.data')).toBe('Almacenamiento')
    expect(translate('es', 'search.title')).toBe('Buscar notas')
    expect(translate('es', 'note.deleteConfirm')).toBe('Eliminar nota')
    expect(translate('es', 'menu.table')).toBe('Tabla')
    expect(translate('es', 'keymap.unassigned')).toBe('Sin asignar')
    expect(translate('es', 'db.retry')).toBe('Reintentar')
    expect(translate('es', 'import.describe.failedNone', {
      fileName: 'roto.zip',
      reason: 'invalid zip data',
    })).toBe('No se pudo importar roto.zip: invalid zip data. No se agregó nada.')
  })

  test('library errors, reports and generated names follow the active locale', async () => {
    setLocale('es')
    const { folderNameError } = await import('./note-tree')
    const { workspaceNameError, describeSavedLayout } = await import('./saved-workspaces')
    const { describeImport } = await import('./import-notes')
    const { defaultKeymap, leaderError } = await import('./keymap')
    const { createWorkspace } = await import('./workspace')

    expect(folderNameError('')).toBe('Una carpeta necesita un nombre.')
    expect(folderNameError('a/b')).toBe('El nombre de una carpeta no puede contener una barra.')
    expect(workspaceNameError('')).toBe('Primero ponle un nombre al espacio de trabajo.')
    expect(describeSavedLayout(createWorkspace(1000))).toBe('0 notas en 1 panel')
    expect(describeImport({ status: 'imported', added: 1, skipped: 0 }, 'a.zip')).toBe(
      '1 importada, 0 omitidas',
    )
    expect(leaderError('')).toBe('El líder necesita al menos una tecla.')
    expect(defaultKeymap().presets[0]!.name).toBe('Predeterminado')
  })
})
