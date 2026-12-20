import { afterEach, describe, expect, test } from 'vitest'
import type { VaultBackend } from './vault/backend'
import { parsePasteableHexAnnotation } from './hex-annotation-paste'
import { startVaultSession, stopVaultSession } from './vault/session'

const SAMPLE = `[hex-annotate 0:15 · Brave Browser “Mar Chiquita” · C:\\Users\\stn\\AppData\\Local\\hex\\annotations\\id.hexannotation]
- #1 (0:08) “Hola”`

const globals = globalThis as { go?: unknown }

function fakeBackend(): VaultBackend {
  return {
    kind: 'desktop',
    name: 'Test',
    path: 'C:\\Vault',
    list: async () => [],
    readText: async () => '',
    writeText: async () => undefined,
    writeBytes: async () => undefined,
    rename: async () => undefined,
    remove: async () => undefined,
    mkdir: async () => undefined,
    mediaUrl: async () => '',
    dispose: () => undefined,
  }
}

afterEach(() => {
  stopVaultSession()
  delete globals.go
})

describe('hex annotation paste eligibility', () => {
  test('a plain browser page never handles the paste', () => {
    expect(parsePasteableHexAnnotation(SAMPLE)).toBeNull()
  })

  test('desktop bindings without an active vault leave the paste alone', () => {
    globals.go = { main: { App: { ReadHexAnnotationImage: async () => null } } }
    expect(parsePasteableHexAnnotation(SAMPLE)).toBeNull()
  })

  test('an active desktop vault with the binding parses the summary', () => {
    globals.go = { main: { App: { ReadHexAnnotationImage: async () => null } } }
    startVaultSession(fakeBackend(), { kind: 'desktop', name: 'Test', path: 'C:\\Vault' }, 'test:hex')
    expect(parsePasteableHexAnnotation(SAMPLE)).toMatchObject({
      duration: '0:15',
      app: 'Brave Browser',
      windowTitle: 'Mar Chiquita',
      bundlePath:
        'C:\\Users\\stn\\AppData\\Local\\hex\\annotations\\id.hexannotation',
    })
  })
})
