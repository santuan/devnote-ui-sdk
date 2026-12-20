import { afterEach, describe, expect, test, vi } from 'vitest'
import { encodeBase64 } from '../base64'
import {
  hasDesktopHexAnnotationImage,
  readDesktopHexAnnotationImage,
} from './hex-annotation-image'

const globals = globalThis as { go?: unknown }

function installBindings(
  read: (bundle: string) => Promise<unknown>,
): ReturnType<typeof vi.fn> {
  const fn = vi.fn(read)
  globals.go = { main: { App: { ReadHexAnnotationImage: fn } } }
  return fn
}

afterEach(() => {
  delete globals.go
})

describe('desktop hex annotation image binding', () => {
  test('is absent in a plain browser', () => {
    expect(hasDesktopHexAnnotationImage()).toBe(false)
    return expect(readDesktopHexAnnotationImage('C:\\x\\a.hexannotation')).rejects.toThrow(
      /binding/i,
    )
  })

  test('answers only when Wails exposed ReadHexAnnotationImage', () => {
    installBindings(async () => null)
    expect(hasDesktopHexAnnotationImage()).toBe(true)
  })

  test('decodes the contact sheet bytes and reports binding errors', async () => {
    const fn = installBindings(async () => ({
      name: 'contact-sheet.webp',
      data: encodeBase64(new Uint8Array([0, 1, 255])),
    }))
    await expect(readDesktopHexAnnotationImage('C:\\a.hexannotation')).resolves.toEqual({
      name: 'contact-sheet.webp',
      bytes: new Uint8Array([0, 1, 255]),
    })
    expect(fn).toHaveBeenCalledWith('C:\\a.hexannotation')

    installBindings(async () => ({ name: 'contact-sheet.webp', error: 'not found' }))
    await expect(readDesktopHexAnnotationImage('C:\\a.hexannotation')).rejects.toThrow(
      'not found',
    )
    installBindings(async () => null)
    await expect(readDesktopHexAnnotationImage('C:\\a.hexannotation')).rejects.toThrow(
      /not returned/i,
    )
  })
})
