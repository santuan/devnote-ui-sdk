import { afterEach, describe, expect, test, vi } from 'vitest'
import {
  desktopVaultUrl,
  hasDesktopVault,
  pickDesktopVault,
  restoreDesktopVault,
} from './desktop-vault'

function installBindings(overrides: Record<string, unknown> = {}) {
  const app = {
    PickVaultFolder: vi.fn(async () => 'C:\\Vaults\\Notes'),
    OpenVaultFolder: vi.fn(async () => undefined),
    VaultList: vi.fn(async () => [
      { path: 'a.md', name: 'a.md', kind: 'file', mtime: 10 },
      { path: 'assets', name: 'assets', kind: 'folder' },
    ]),
    VaultReadText: vi.fn(async () => 'hola'),
    VaultWriteText: vi.fn(async () => undefined),
    VaultWriteBytes: vi.fn(async () => undefined),
    VaultRename: vi.fn(async () => undefined),
    VaultDelete: vi.fn(async () => undefined),
    VaultMkdir: vi.fn(async () => undefined),
    ShowVaultItem: vi.fn(async () => undefined),
    ...overrides,
  }
  ;(globalThis as { go?: unknown }).go = { main: { App: app } }
  return app
}

afterEach(() => {
  delete (globalThis as { go?: unknown }).go
})

describe('desktop vault bindings', () => {
  test('is only available when the Go bindings are present', () => {
    expect(hasDesktopVault()).toBe(false)
    installBindings({ VaultList: undefined })
    expect(hasDesktopVault()).toBe(false)
    installBindings({ ShowVaultItem: undefined })
    expect(hasDesktopVault()).toBe(false)
    installBindings({ VaultWriteBytes: undefined })
    expect(hasDesktopVault()).toBe(false)
    installBindings()
    expect(hasDesktopVault()).toBe(true)
  })

  test('picks a folder and exposes the backend over the bindings', async () => {
    const app = installBindings()
    const backend = await pickDesktopVault()

    expect(app.PickVaultFolder).toHaveBeenCalledTimes(1)
    expect(backend).not.toBeNull()
    expect(backend!.kind).toBe('desktop')
    expect(backend!.name).toBe('Notes')
    expect(backend!.path).toBe('C:\\Vaults\\Notes')

    expect(await backend!.list()).toEqual([
      { path: 'a.md', name: 'a.md', kind: 'file', mtime: 10 },
      { path: 'assets', name: 'assets', kind: 'folder' },
    ])
    expect(await backend!.readText('a.md')).toBe('hola')
    await backend!.writeText('notes/b.md', 'content')
    expect(app.VaultWriteText).toHaveBeenCalledWith('notes/b.md', 'content')
    await backend!.writeBytes('assets/photo.png', new Uint8Array([0, 1, 2, 255]))
    expect(app.VaultWriteBytes).toHaveBeenCalledWith('assets/photo.png', 'AAEC/w==')
    await backend!.rename('a.md', 'notes/b.md')
    expect(app.VaultRename).toHaveBeenCalledWith('a.md', 'notes/b.md')
    await backend!.remove('notes/old.md')
    expect(app.VaultDelete).toHaveBeenCalledWith('notes/old.md')
    await backend!.mkdir('notes/sub')
    expect(app.VaultMkdir).toHaveBeenCalledWith('notes/sub')
    await backend!.reveal!('notes/child.md')
    expect(app.ShowVaultItem).toHaveBeenCalledWith('notes/child.md')
  })

  test('reveals only safe vault paths', async () => {
    const app = installBindings()
    const backend = (await pickDesktopVault())!
    await expect(backend.reveal!('../secret.md')).rejects.toThrow(/path/i)
    await expect(backend.reveal!('/abs.md')).rejects.toThrow(/path/i)
    expect(app.ShowVaultItem).not.toHaveBeenCalled()
  })

  test('cancelling the folder dialog returns null', async () => {
    installBindings({ PickVaultFolder: vi.fn(async () => '') })
    expect(await pickDesktopVault()).toBeNull()
  })

  test('allows only the workspaces config file as a hidden path', async () => {
    const app = installBindings()
    const backend = (await pickDesktopVault())!
    await backend.writeText('.devnote/workspaces.json', '{}')
    expect(app.VaultWriteText).toHaveBeenCalledWith('.devnote/workspaces.json', '{}')
    await expect(backend.writeText('.devnote/other.json', '{}')).rejects.toThrow(/path/i)
    await expect(backend.readText('.obsidian/app.json')).rejects.toThrow(/path/i)
    expect(app.VaultWriteText).toHaveBeenCalledTimes(1)
    expect(app.VaultReadText).not.toHaveBeenCalled()
  })

  test('rejects unsafe paths before reaching Go', async () => {
    const app = installBindings()
    const backend = (await pickDesktopVault())!
    await expect(backend.readText('../secret.md')).rejects.toThrow(/path/i)
    await expect(backend.writeText('/etc/passwd', 'x')).rejects.toThrow(/path/i)
    await expect(backend.rename('a.md', 'a/../b.md')).rejects.toThrow(/path/i)
    await expect(backend.remove('.hidden')).rejects.toThrow(/path/i)
    await expect(backend.mkdir('a\\b')).rejects.toThrow(/path/i)
    expect(app.VaultReadText).not.toHaveBeenCalled()
    expect(app.VaultWriteText).not.toHaveBeenCalled()
    expect(app.VaultRename).not.toHaveBeenCalled()
    expect(app.VaultDelete).not.toHaveBeenCalled()
    expect(app.VaultMkdir).not.toHaveBeenCalled()
  })

  test('media urls point at the asset server endpoint', async () => {
    installBindings()
    const backend = (await pickDesktopVault())!
    expect(desktopVaultUrl('clips/a b.mp4')).toBe('/vault-file?path=clips%2Fa%20b.mp4')
    expect(await backend.mediaUrl('clips/a b.mp4')).toBe('/vault-file?path=clips%2Fa%20b.mp4')
    await expect(backend.mediaUrl('../x')).rejects.toThrow(/path/i)
  })

  test('restores a stored folder through OpenVaultFolder', async () => {
    const app = installBindings()
    const restored = await restoreDesktopVault({ kind: 'desktop', name: 'Notes', path: 'C:\\Vaults\\Notes' })
    expect(app.OpenVaultFolder).toHaveBeenCalledWith('C:\\Vaults\\Notes')
    expect(restored.status).toBe('active')
    if (restored.status === 'active') {
      expect(restored.backend.path).toBe('C:\\Vaults\\Notes')
    }
  })

  test('reports a restore failure without throwing', async () => {
    installBindings({
      OpenVaultFolder: vi.fn(async () => {
        throw new Error('folder is gone')
      }),
    })
    const restored = await restoreDesktopVault({ kind: 'desktop', name: 'Notes', path: 'C:\\Gone' })
    expect(restored).toEqual({ status: 'error', name: 'Notes', reason: 'folder is gone' })
  })

  test('reports unavailable bindings on restore', async () => {
    const restored = await restoreDesktopVault({ kind: 'desktop', name: 'Notes', path: 'C:\\Vaults\\Notes' })
    expect(restored.status).toBe('error')
  })
})
