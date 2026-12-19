import { afterEach, describe, expect, test } from 'vitest'
import {
  decodeBase64,
  hasDesktopImport,
  pickDesktopImport,
} from './desktop-import'

const globals = globalThis as { go?: unknown }

function installBindings(pick: () => Promise<unknown>) {
  globals.go = { main: { App: { PickImportFile: pick } } }
}

afterEach(() => {
  delete globals.go
})

describe('the desktop import binding', () => {
  test('is absent in a plain browser', () => {
    expect(hasDesktopImport()).toBe(false)
  })

  test('is present when Wails exposed the Go picker', () => {
    installBindings(async () => null)
    expect(hasDesktopImport()).toBe(true)
  })

  test('decodes a base64 Go byte slice', () => {
    expect(Array.from(decodeBase64('AAEC/w=='))).toEqual([0, 1, 2, 255])
    expect(Array.from(decodeBase64(''))).toEqual([])
  })

  test('treats a cancelled dialog as no selection', async () => {
    installBindings(async () => null)
    await expect(pickDesktopImport()).resolves.toBeNull()
  })

  test('returns the picked file name and bytes', async () => {
    installBindings(async () => ({ name: 'notas.zip', data: 'AAEC' }))
    await expect(pickDesktopImport()).resolves.toEqual({
      status: 'picked',
      name: 'notas.zip',
      bytes: new Uint8Array([0, 1, 2]),
    })
  })

  test('reports a Go read failure with the file name', async () => {
    installBindings(async () => ({ name: 'roto.md', error: 'permission denied' }))
    await expect(pickDesktopImport()).resolves.toEqual({
      status: 'failed',
      name: 'roto.md',
      reason: 'permission denied',
    })
  })
})
