import { afterEach, describe, expect, test } from 'vitest'
import type { VaultBackend } from './backend'
import { copyImageIntoVault, importedImageName, uniqueVaultImagePath } from './image-import'
import { startVaultSession, stopVaultSession, vaultWriteError } from './session'

function fakeBackend(options: {
  paths?: string[]
  failWrite?: string
} = {}): {
  backend: VaultBackend
  written: Array<{ path: string; bytes: Uint8Array }>
} {
  const written: Array<{ path: string; bytes: Uint8Array }> = []
  const paths = options.paths ?? []
  const backend: VaultBackend = {
    kind: 'browser',
    name: 'Test',
    path: '',
    list: async () =>
      paths.map((path) => ({ path, name: path.split('/').pop()!, kind: 'file' as const })),
    readText: async () => '',
    writeText: async () => undefined,
    writeBytes: async (path, bytes) => {
      if (options.failWrite) throw new Error(options.failWrite)
      written.push({ path, bytes })
    },
    rename: async () => undefined,
    remove: async () => undefined,
    mkdir: async () => undefined,
    mediaUrl: async () => '',
    dispose: () => undefined,
  }
  return { backend, written }
}

function activate(backend: VaultBackend): void {
  startVaultSession(
    backend,
    { kind: 'browser', name: 'Test', path: '' },
    'test:image-import',
  )
}

afterEach(() => {
  stopVaultSession()
})

describe('imported image names', () => {
  test('keeps a supported image basename and strips unsafe characters', () => {
    expect(importedImageName('photo.png')).toBe('photo.png')
    expect(importedImageName('C:\\Users\\alice\\Pictures\\photo.JPG')).toBe('photo.JPG')
    expect(importedImageName('/tmp/a:b?.webp')).toBe('a-b-.webp')
    expect(importedImageName('.hidden.png')).toBe('hidden.png')
  })

  test('refuses names that are not supported images', () => {
    expect(importedImageName('notes.md')).toBeNull()
    expect(importedImageName('clip.mp4')).toBeNull()
    expect(importedImageName('archive.tar.gz')).toBeNull()
    expect(importedImageName('')).toBeNull()
    expect(importedImageName('...')).toBeNull()
  })

  test('places the image under assets with a unique name', () => {
    expect(uniqueVaultImagePath([], 'photo.png')).toEqual({
      path: 'assets/photo.png',
      name: 'photo.png',
    })
    expect(
      uniqueVaultImagePath(['assets/photo.png', 'assets/photo-2.png'], 'photo.png'),
    ).toEqual({ path: 'assets/photo-3.png', name: 'photo-3.png' })
    expect(uniqueVaultImagePath(['ASSETS/Photo.PNG'], 'photo.png')).toEqual({
      path: 'assets/photo-2.png',
      name: 'photo-2.png',
    })
    expect(uniqueVaultImagePath(['notes/a.md'], 'notes.md')).toBeNull()
  })
})

describe('copying an image into the vault', () => {
  test('writes the bytes at the next free assets path', async () => {
    const { backend, written } = fakeBackend({ paths: ['assets/photo.png'] })
    activate(backend)
    const bytes = new Uint8Array([1, 2, 3])
    const result = await copyImageIntoVault({ name: 'photo.png', bytes })
    expect(result).toEqual({ path: 'assets/photo-2.png', name: 'photo-2.png' })
    expect(written).toEqual([{ path: 'assets/photo-2.png', bytes }])
  })

  test('rejects without a vault and reports a failed disk write', async () => {
    await expect(
      copyImageIntoVault({ name: 'photo.png', bytes: new Uint8Array([1]) }),
    ).rejects.toThrow(/vault/i)

    const { backend } = fakeBackend({ failWrite: 'disk full' })
    activate(backend)
    await expect(
      copyImageIntoVault({ name: 'photo.png', bytes: new Uint8Array([1]) }),
    ).rejects.toThrow('disk full')
    expect(vaultWriteError()).toContain('disk full')
  })
})
