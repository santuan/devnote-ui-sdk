import { afterEach, describe, expect, test } from 'vitest'
import type { VaultBackend } from './backend'
import {
  allowedImageSrc,
  classifyAssetSrc,
  isExternalAssetSrc,
  resolveVaultAssetSrc,
  resolveVaultMediaUrl,
} from './media'
import { startVaultSession, stopVaultSession } from './session'

function fakeBackend(mediaUrl: (path: string) => Promise<string>): VaultBackend {
  return {
    kind: 'browser',
    name: 'Test',
    path: '',
    list: async () => [],
    readText: async () => '',
    writeText: async () => undefined,
    writeBytes: async () => undefined,
    rename: async () => undefined,
    remove: async () => undefined,
    mkdir: async () => undefined,
    mediaUrl,
    dispose: () => undefined,
  }
}

afterEach(() => {
  stopVaultSession()
})

describe('image source classification', () => {
  test('classifies each scheme family', () => {
    expect(classifyAssetSrc('assets/photo.png')).toBe('vault')
    expect(classifyAssetSrc('https://example.com/a.png')).toBe('remote')
    expect(classifyAssetSrc('http://example.com/a.png')).toBe('remote')
    expect(classifyAssetSrc('//example.com/a.png')).toBe('remote')
    expect(classifyAssetSrc('blob:http://localhost/abc')).toBe('blob')
    expect(classifyAssetSrc('data:image/png;base64,xx')).toBe('data')
  })

  test('blocks script-capable and non-image schemes', () => {
    expect(classifyAssetSrc('javascript:alert(1)')).toBe('blocked')
    expect(classifyAssetSrc('file:///etc/passwd')).toBe('blocked')
    expect(classifyAssetSrc('data:text/html,<script>alert(1)</script>')).toBe('blocked')
    expect(classifyAssetSrc('data:image/svg+xml,<svg/>')).toBe('blocked')
    expect(classifyAssetSrc('vbscript:msgbox(1)')).toBe('blocked')
  })

  test('allowedImageSrc never returns blocked, remote or vault sources as a URL', () => {
    expect(allowedImageSrc('javascript:alert(1)')).toBeNull()
    expect(allowedImageSrc('file:///etc/passwd')).toBeNull()
    expect(allowedImageSrc('data:text/html,<script>')).toBeNull()
    expect(allowedImageSrc('assets/photo.png')).toBeNull()
    expect(allowedImageSrc('https://example.com/a.png')).toBeNull()
    expect(allowedImageSrc('http://example.com/a.png')).toBeNull()
    expect(allowedImageSrc('//example.com/a.png')).toBeNull()
    expect(allowedImageSrc('data:image/png;base64,xx')).toBe('data:image/png;base64,xx')
    expect(allowedImageSrc('blob:http://localhost/abc')).toBe('blob:http://localhost/abc')
  })
})

describe('vault asset resolution', () => {
  test('absolute URLs and data/blob sources are external and passed through', async () => {
    expect(isExternalAssetSrc('https://placehold.co/640x360.png')).toBe(true)
    expect(isExternalAssetSrc('data:image/png;base64,xx')).toBe(true)
    expect(isExternalAssetSrc('blob:http://localhost/abc')).toBe(true)
    expect(isExternalAssetSrc('assets/photo.png')).toBe(false)
    expect(await resolveVaultAssetSrc('https://example.com/a.png')).toBe('https://example.com/a.png')
  })

  test('a relative source resolves against the active vault', async () => {
    const paths: string[] = []
    startVaultSession(
      fakeBackend(async (path) => {
        paths.push(path)
        return `/vault-file?path=${encodeURIComponent(path)}`
      }),
      { kind: 'browser', name: 'Test', path: '' },
      'test:media',
    )
    expect(await resolveVaultAssetSrc('assets/photo.png')).toBe(
      '/vault-file?path=assets%2Fphoto.png',
    )
    expect(await resolveVaultMediaUrl('clips/a.mp4')).toBe('/vault-file?path=clips%2Fa.mp4')
    expect(paths).toEqual(['assets/photo.png', 'clips/a.mp4'])
  })

  test('without a vault a relative source rejects', async () => {
    await expect(resolveVaultAssetSrc('assets/photo.png')).rejects.toThrow(/vault/i)
    await expect(resolveVaultMediaUrl('assets/photo.png')).rejects.toThrow(/vault/i)
  })
})
