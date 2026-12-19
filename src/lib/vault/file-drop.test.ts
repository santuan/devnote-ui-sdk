import { afterEach, describe, expect, test } from 'vitest'
import type { VaultBackend } from './backend'
import { hasFileDrag, importDroppedImages, type DroppedImageFile } from './file-drop'
import { startVaultSession, stopVaultSession } from './session'

function fakeBackend(options: { paths?: string[]; failWrite?: string } = {}): {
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
      [...paths, ...written.map((entry) => entry.path)].map((path) => ({
        path,
        name: path.split('/').pop()!,
        kind: 'file' as const,
      })),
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
  startVaultSession(backend, { kind: 'browser', name: 'Test', path: '' }, 'test:file-drop')
}

function imageFile(name: string, bytes: number[]): DroppedImageFile {
  return {
    name,
    arrayBuffer: async () => new Uint8Array(bytes).buffer as ArrayBuffer,
  }
}

afterEach(() => {
  stopVaultSession()
})

describe('recognizing external file drags', () => {
  test('accepts only a drag that carries files', () => {
    expect(hasFileDrag(['Files'])).toBe(true)
    expect(hasFileDrag({ 0: 'text/plain', 1: 'Files', length: 2 })).toBe(true)
    expect(hasFileDrag(['text/plain', 'text/html'])).toBe(false)
    expect(hasFileDrag([])).toBe(false)
    expect(hasFileDrag(null)).toBe(false)
    expect(hasFileDrag(undefined)).toBe(false)
  })
})

describe('importing dropped images', () => {
  test('copies every supported image into assets with unique names', async () => {
    const { backend, written } = fakeBackend()
    activate(backend)

    const result = await importDroppedImages([
      imageFile('photo.png', [1, 2]),
      imageFile('notes.md', [9]),
      imageFile('photo.png', [3, 4]),
    ])

    expect(result).toEqual({
      status: 'imported',
      paths: ['assets/photo.png', 'assets/photo-2.png'],
      skipped: 1,
    })
    expect(written).toEqual([
      { path: 'assets/photo.png', bytes: new Uint8Array([1, 2]) },
      { path: 'assets/photo-2.png', bytes: new Uint8Array([3, 4]) },
    ])
  })

  test('needs an active vault and refuses drops with no supported image', async () => {
    await expect(importDroppedImages([imageFile('photo.png', [1])])).resolves.toEqual({
      status: 'needs-vault',
    })

    const { backend, written } = fakeBackend()
    activate(backend)
    await expect(importDroppedImages([])).resolves.toEqual({ status: 'unsupported' })
    await expect(importDroppedImages([imageFile('notes.md', [1])])).resolves.toEqual({
      status: 'unsupported',
    })
    expect(written).toEqual([])
  })

  test('reports a failed read or write with the reason and keeps earlier files', async () => {
    const { backend, written } = fakeBackend({ failWrite: 'disk full' })
    activate(backend)
    await expect(importDroppedImages([imageFile('photo.png', [1])])).resolves.toEqual({
      status: 'failed',
      reason: 'disk full',
    })
    expect(written).toEqual([])

    const ok = fakeBackend()
    activate(ok.backend)
    const broken: DroppedImageFile = {
      name: 'broken.png',
      arrayBuffer: async () => {
        throw new Error('read failed')
      },
    }
    await expect(importDroppedImages([broken])).resolves.toEqual({
      status: 'failed',
      reason: 'read failed',
    })
  })
})
