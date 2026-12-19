import { afterEach, describe, expect, test } from 'vitest'
import { decodeBase64, encodeBase64 } from '../base64'
import {
  hasDesktopImagePick,
  pickDesktopImage,
  pickVaultImage,
} from './image-pick'

const globals = globalThis as { go?: unknown }

function installBindings(pick: () => Promise<unknown>) {
  globals.go = { main: { App: { PickImageFile: pick } } }
}

afterEach(() => {
  delete globals.go
})

describe('the desktop image picker binding', () => {
  test('is absent in a plain browser', () => {
    expect(hasDesktopImagePick()).toBe(false)
  })

  test('is present when Wails exposed PickImageFile', () => {
    installBindings(async () => null)
    expect(hasDesktopImagePick()).toBe(true)
  })

  test('decodes the picked image bytes and reports cancellation or failure', async () => {
    installBindings(async () => ({ name: 'photo.png', data: encodeBase64(new Uint8Array([0, 1, 255])) }))
    await expect(pickDesktopImage()).resolves.toEqual({
      status: 'picked',
      name: 'photo.png',
      bytes: new Uint8Array([0, 1, 255]),
    })

    installBindings(async () => null)
    await expect(pickDesktopImage()).resolves.toEqual({ status: 'cancelled' })

    installBindings(async () => ({ name: 'roto.png', error: 'permission denied' }))
    await expect(pickDesktopImage()).resolves.toEqual({
      status: 'failed',
      reason: 'permission denied',
    })
  })

  test('uses the desktop picker when present and fails cleanly without a DOM', async () => {
    installBindings(async () => ({ name: 'photo.png', data: 'AAEC' }))
    await expect(pickVaultImage()).resolves.toEqual({
      status: 'picked',
      name: 'photo.png',
      bytes: new Uint8Array([0, 1, 2]),
    })
    delete globals.go
    await expect(pickVaultImage()).resolves.toEqual({
      status: 'failed',
      reason: 'The file picker is unavailable',
    })
  })

  test('round-trips base64 through the shared helpers', () => {
    const bytes = new Uint8Array(70_000).map((_, index) => index % 251)
    expect(Array.from(decodeBase64(encodeBase64(bytes)))).toEqual(Array.from(bytes))
    expect(encodeBase64(new Uint8Array())).toBe('')
    expect(Array.from(decodeBase64(''))).toEqual([])
  })
})
