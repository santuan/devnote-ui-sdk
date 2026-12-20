import { expect, test, type Page } from '@playwright/test'
import { readFileSync } from 'node:fs'
import { createNote } from './notes'

// The vault is a desktop (Wails) feature. The tests write files into an OPFS
// directory and expose the Go vault bindings backed by that directory, so the
// app reads and writes through the same desktop path a Wails window uses.

const PNG_1X1_BASE64 =
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII='
const WEBM_BASE64 = readFileSync(
  new URL('./fixtures/vault-sample.webm', import.meta.url),
).toString('base64')
const PDF_BASE64 = readFileSync(
  new URL('./fixtures/vault-sample.pdf', import.meta.url),
).toString('base64')
// Tiny 8x8 WebP standing in for a hex contact sheet.
const HEX_CONTACT_SHEET_BASE64 =
  'UklGRkQAAABXRUJQVlA4IDgAAADwAQCdASoIAAgAAgA0JaQAD4AQke47eAAA/vvVgwlbhQDqZ/T3LLEmdckHCeng2XB7AgRl++2AAA=='
const HEX_ANNOTATION_TEXT = [
  '[hex-annotate 0:15 · Brave Browser “Mar Chiquita | Mar Chiquita - Brave” · C:\\Users\\stn\\AppData\\Local\\hex\\annotations\\1797735625225-b027c096fbd1b32b20540f8229d7ba72.hexannotation]',
  'Open contact-sheet.webp and frames/ in that folder before changing anything: the marks and words only make sense on the images, which can show more than the text does.',
  'Cropped to: Brave Browser',
  '- #1 (0:08) “En mobile, sacarle este fade blanco a transparente.”',
  '  ① circled region x 0.40–0.47, y 0.35–0.84',
].join('\n')

type FileSpec = { path: string; encoding: 'utf8' | 'base64'; content: string }

async function prepareVault(page: Page, files: FileSpec[]): Promise<void> {
  await page.evaluate(async (entries) => {
    const root = await navigator.storage.getDirectory()
    const vault = (await root.getDirectoryHandle('E2E Vault', {
      create: true,
    })) as unknown as {
      getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<unknown>
      getFileHandle(
        name: string,
        options?: { create?: boolean },
      ): Promise<{
        createWritable(): Promise<{ write(data: unknown): Promise<void>; close(): Promise<void> }>
      }>
    }
    const write = async (entry: FileSpec) => {
      const parts = entry.path.split('/')
      const name = parts.pop()!
      let dir = vault
      for (const part of parts) {
        dir = (await dir.getDirectoryHandle(part, { create: true })) as typeof vault
      }
      const handle = await dir.getFileHandle(name, { create: true })
      const writable = await handle.createWritable()
      if (entry.encoding === 'base64') {
        const binary = atob(entry.content)
        const bytes = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) {
          bytes[index] = binary.charCodeAt(index)
        }
        await writable.write(bytes)
      } else {
        await writable.write(entry.content)
      }
      await writable.close()
    }
    for (const entry of entries) await write(entry)
  }, files)
}

function installDesktopVault(hexContactSheetBase64: string): void {
  const ROOT = 'E2E Vault'
  const MEDIA = /\.(?:png|jpe?g|gif|webp|avif|bmp|svg|pdf|mp4|webm|mov|m4v|ogv)$/i
  type DirHandle = {
    kind: 'directory'
    name: string
    getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<DirHandle>
    getFileHandle(name: string, options?: { create?: boolean }): Promise<FileHandle>
    entries(): AsyncIterable<[string, DirHandle | FileHandle]>
    removeEntry(name: string, options?: { recursive?: boolean }): Promise<void>
  }
  type FileHandle = {
    kind: 'file'
    name: string
    getFile(): Promise<File>
    createWritable(): Promise<{ write(data: unknown): Promise<void>; close(): Promise<void> }>
  }
  const partsOf = (path: string): string[] =>
    String(path)
      .split('/')
      .filter((part) => part.length > 0)
  async function root(): Promise<DirHandle> {
    const storage = await navigator.storage.getDirectory()
    return storage.getDirectoryHandle(ROOT, { create: true }) as unknown as DirHandle
  }
  async function directory(path: string, create: boolean): Promise<DirHandle> {
    let dir = await root()
    for (const part of partsOf(path)) {
      dir = await dir.getDirectoryHandle(part, create ? { create: true } : undefined)
    }
    return dir
  }
  async function parent(
    path: string,
    create: boolean,
  ): Promise<{ dir: DirHandle; name: string }> {
    const parts = partsOf(path)
    const name = parts.pop()!
    let dir = await root()
    for (const part of parts) {
      dir = await dir.getDirectoryHandle(part, create ? { create: true } : undefined)
    }
    return { dir, name }
  }
  async function readFile(path: string): Promise<File> {
    const { dir, name } = await parent(path, false)
    return (await dir.getFileHandle(name)).getFile()
  }
  async function writeFile(path: string, data: string | Uint8Array): Promise<void> {
    const { dir, name } = await parent(path, true)
    const handle = await dir.getFileHandle(name, { create: true })
    const writable = await handle.createWritable()
    await writable.write(data)
    await writable.close()
  }
  async function walk(dir: DirHandle, prefix: string, entries: Array<Record<string, unknown>>) {
    for await (const [name, child] of dir.entries()) {
      if (name.startsWith('.')) continue
      const path = prefix === '' ? name : `${prefix}/${name}`
      if (child.kind === 'directory') {
        entries.push({ path, name, kind: 'folder' })
        await walk(child, path, entries)
        continue
      }
      if (!name.toLowerCase().endsWith('.md') && !MEDIA.test(name)) continue
      const file = await child.getFile()
      entries.push({ path, name, kind: 'file', mtime: file.lastModified, size: file.size })
    }
  }
  async function copyFile(source: FileHandle, destination: DirHandle, name: string) {
    const file = await source.getFile()
    const handle = await destination.getFileHandle(name, { create: true })
    const writable = await handle.createWritable()
    await writable.write(await file.arrayBuffer())
    await writable.close()
  }
  async function copyDirectory(source: DirHandle, destination: DirHandle) {
    for await (const [name, child] of source.entries()) {
      if (child.kind === 'directory') {
        const next = await destination.getDirectoryHandle(name, { create: true })
        await copyDirectory(child, next)
      } else {
        await copyFile(child, destination, name)
      }
    }
  }
  async function entryAt(path: string): Promise<DirHandle | FileHandle> {
    const { dir, name } = await parent(path, false)
    try {
      return await dir.getFileHandle(name)
    } catch {
      return await dir.getDirectoryHandle(name)
    }
  }
  async function remove(path: string, recursive: boolean): Promise<void> {
    const { dir, name } = await parent(path, false)
    await dir.removeEntry(name, recursive ? { recursive: true } : undefined)
  }
  function decodeBase64(value: string): Uint8Array {
    const binary = atob(value)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index)
    return bytes
  }
  const App = {
    PickVaultFolder: async () => null,
    OpenVaultFolder: async () => undefined,
    VaultList: async () => {
      const entries: Array<Record<string, unknown>> = []
      await walk(await root(), '', entries)
      return entries.sort((left, right) => String(left.path).localeCompare(String(right.path)))
    },
    VaultReadText: async (path: string) => readFile(String(path)).then((file) => file.text()),
    VaultWriteText: async (path: string, content: string) => writeFile(String(path), String(content)),
    VaultWriteBytes: async (path: string, data: string) =>
      writeFile(String(path), decodeBase64(String(data))),
    VaultRename: async (from: string, to: string) => {
      const source = await entryAt(String(from))
      const parts = partsOf(String(to))
      const destinationName = parts.pop()!
      const destinationDir = await directory(parts.join('/'), true)
      if (source.kind === 'file') {
        await copyFile(source, destinationDir, destinationName)
      } else {
        const destination = await destinationDir.getDirectoryHandle(destinationName, {
          create: true,
        })
        await copyDirectory(source, destination)
      }
      await remove(String(from), source.kind === 'directory')
    },
    VaultDelete: async (path: string) => remove(String(path), false),
    VaultMkdir: async (path: string) => {
      await directory(String(path), true)
    },
    ShowVaultItem: async () => undefined,
    ReadHexAnnotationImage: async () => ({
      name: 'contact-sheet.webp',
      data: hexContactSheetBase64,
    }),
  }
  ;(window as unknown as { go?: unknown }).go = { main: { App } }
}

const VAULT_MEDIA_TYPES: Record<string, string> = {
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  bmp: 'image/bmp',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  mp4: 'video/mp4',
  webm: 'video/webm',
  mov: 'video/quicktime',
  m4v: 'video/mp4',
  ogv: 'video/ogg',
}

/** Serves `/vault-file?path=…` from the OPFS folder, as the Go server does. */
async function routeVaultFiles(page: Page): Promise<void> {
  await page.route(/\/vault-file\?path=/, async (route) => {
    const url = new URL(route.request().url())
    const path = url.searchParams.get('path') ?? ''
    const extension = path.slice(path.lastIndexOf('.') + 1).toLowerCase()
    const contentType = VAULT_MEDIA_TYPES[extension] ?? 'application/octet-stream'
    try {
      const data = await page.evaluate(async (target) => {
        const root = await navigator.storage.getDirectory()
        let dir = (await root.getDirectoryHandle('E2E Vault')) as unknown as {
          getDirectoryHandle(name: string): Promise<unknown>
          getFileHandle(name: string): Promise<{ getFile(): Promise<File> }>
        }
        const parts = target.split('/')
        const name = parts.pop()!
        for (const part of parts) {
          dir = (await dir.getDirectoryHandle(part)) as typeof dir
        }
        const file = await (await dir.getFileHandle(name)).getFile()
        const bytes = new Uint8Array(await file.arrayBuffer())
        let binary = ''
        for (let index = 0; index < bytes.length; index += 0x8000) {
          binary += String.fromCharCode(...bytes.subarray(index, index + 0x8000))
        }
        return btoa(binary)
      }, path)
      await route.fulfill({ status: 200, contentType, body: Buffer.from(data, 'base64') })
    } catch {
      await route.fulfill({ status: 404, contentType: 'text/plain', body: 'not found' })
    }
  })
}

async function readVaultFile(page: Page, path: string): Promise<string> {
  return page.evaluate(async (target) => {
    const root = await navigator.storage.getDirectory()
    let dir = (await root.getDirectoryHandle('E2E Vault')) as unknown as {
      getDirectoryHandle(name: string): Promise<unknown>
      getFileHandle(name: string): Promise<{ getFile(): Promise<File> }>
    }
    const parts = target.split('/')
    const name = parts.pop()!
    for (const part of parts) {
      dir = (await dir.getDirectoryHandle(part)) as typeof dir
    }
    const file = await (await dir.getFileHandle(name)).getFile()
    return file.text()
  }, path)
}

async function readVaultBytes(page: Page, path: string): Promise<number[]> {
  return page.evaluate(async (target) => {
    const root = await navigator.storage.getDirectory()
    let dir = (await root.getDirectoryHandle('E2E Vault')) as unknown as {
      getDirectoryHandle(name: string): Promise<unknown>
      getFileHandle(name: string): Promise<{ getFile(): Promise<File> }>
    }
    const parts = target.split('/')
    const name = parts.pop()!
    for (const part of parts) {
      dir = (await dir.getDirectoryHandle(part)) as typeof dir
    }
    const file = await (await dir.getFileHandle(name)).getFile()
    return Array.from(new Uint8Array(await file.arrayBuffer()))
  }, path)
}

async function writeVaultFile(page: Page, path: string, text: string): Promise<void> {
  await page.evaluate(
    async ({ target, content }) => {
      const root = await navigator.storage.getDirectory()
      let dir = (await root.getDirectoryHandle('E2E Vault')) as unknown as {
        getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<unknown>
        getFileHandle(name: string, options?: { create?: boolean }): Promise<{ createWritable(): Promise<{ write(data: unknown): Promise<void>; close(): Promise<void> }> }>
      }
      const parts = target.split('/')
      const name = parts.pop()!
      for (const part of parts) {
        dir = (await dir.getDirectoryHandle(part, { create: true })) as typeof dir
      }
      const writable = await (await dir.getFileHandle(name, { create: true })).createWritable()
      await writable.write(content)
      await writable.close()
    },
    { target: path, content: text },
  )
}

async function renameVaultFile(page: Page, from: string, to: string): Promise<void> {
  await page.evaluate(
    async ({ source, target }) => {
      const root = await navigator.storage.getDirectory()
      const vault = (await root.getDirectoryHandle('E2E Vault')) as unknown as {
        getDirectoryHandle(name: string, options?: { create?: boolean }): Promise<unknown>
        getFileHandle(
          name: string,
          options?: { create?: boolean },
        ): Promise<{
          getFile(): Promise<File>
          createWritable(): Promise<{ write(data: unknown): Promise<void>; close(): Promise<void> }>
          move?: (name: string, destination?: unknown) => Promise<void>
        }>
        removeEntry(name: string): Promise<void>
      }
      const walk = async (path: string, create: boolean) => {
        const parts = path.split('/')
        const name = parts.pop()!
        let dir = vault
        for (const part of parts) {
          dir = (await dir.getDirectoryHandle(part, { create })) as typeof dir
        }
        return { dir, name }
      }
      const from = await walk(source, false)
      const to = await walk(target, true)
      const handle = await from.dir.getFileHandle(from.name)
      if (typeof handle.move === 'function') {
        try {
          await handle.move(to.name, to.dir)
          return
        } catch {
          // Fall through to copying the bytes, which works on OPFS in every build.
        }
      }
      const file = await handle.getFile()
      const bytes = await file.arrayBuffer()
      const destination = await to.dir.getFileHandle(to.name, { create: true })
      const writable = await destination.createWritable()
      await writable.write(bytes)
      await writable.close()
      await from.dir.removeEntry(from.name)
    },
    { source: from, target: to },
  )
}

async function openSettingsData(page: Page): Promise<void> {
  await page.getByTestId('settings').click()
  await page.getByRole('tab', { name: 'Data & Storage' }).click()
}

async function connectVault(page: Page): Promise<void> {
  await page.addInitScript(installDesktopVault, HEX_CONTACT_SHEET_BASE64)
  await routeVaultFiles(page)
  await page.evaluate(() => {
    localStorage.setItem(
      'devnote:vault',
      JSON.stringify({ kind: 'desktop', name: 'E2E Vault', path: 'C:\\Vaults\\E2E Vault' }),
    )
  })
  await page.reload()
  await expect(page.locator('li.note').first()).toBeVisible({ timeout: 10_000 })
}

async function expandFolder(page: Page, name: string): Promise<void> {
  const title = page.getByTestId('folder-title').filter({ hasText: new RegExp(`^${name}$`) })
  const toggle = title.locator('xpath=preceding-sibling::button[@data-testid="folder-toggle"]')
  if ((await toggle.getAttribute('aria-expanded')) !== 'true') await title.click()
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
}

async function openVaultFileRow(page: Page, folder: string, path: string): Promise<void> {
  await expandFolder(page, folder)
  await page
    .locator(`[data-testid="vault-file"][data-row="file:${path}"] button`)
    .click()
}

async function insertFromVault(page: Page, path: string): Promise<void> {
  const editor = page.locator('.pane-panel:not([data-inactive]) .ProseMirror')
  await editor.click()
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Insert' }).click()
  await page.getByRole('menuitem', { name: 'File from vault…' }).click()
  await expect(page.getByTestId('vault-insert-dialog')).toBeVisible()
  await page.locator(`.vault-insert-item[data-path="${path}"] button`).click()
  await expect(page.getByTestId('vault-insert-dialog')).toHaveCount(0)
}

test('a vault folder becomes the library, writes edits to disk and returns to local notes on disconnect', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await createNote(page, 'Local note')
  await expect(page.getByTestId('note-title').filter({ hasText: 'Local note' })).toBeVisible()

  await prepareVault(page, [
    {
      path: 'welcome.md',
      encoding: 'utf8',
      content:
        '---\ntitle: "Welcome"\npinned: true\nupdated: 2026-01-02T03:04:05.000Z\n---\n\nHello from disk',
    },
  ])
  await connectVault(page)

  // The vault replaces the library: only its note is listed.
  await expect(page.getByTestId('note-title')).toHaveCount(1)
  await expect(page.getByTestId('note-title')).toHaveText('Welcome')
  await expect(page.locator('li.note').filter({ hasText: 'Local note' })).toHaveCount(0)
  await expect(page.locator('li.note').first()).toHaveAttribute('data-pinned', '')

  await page.getByTestId('note-title').filter({ hasText: 'Welcome' }).click()
  const editor = page.locator('.pane-panel:not([data-inactive]) .ProseMirror')
  await expect(editor).toContainText('Hello from disk')

  // Autosave writes the note back as Markdown with the front matter contract.
  await editor.click()
  await page.keyboard.press('End')
  await page.keyboard.type(' editado')
  await expect
    .poll(() => readVaultFile(page, 'welcome.md'), { timeout: 10_000 })
    .toContain('editado')
  const saved = await readVaultFile(page, 'welcome.md')
  expect(saved).toMatch(/^---\n/)
  expect(saved).toContain('title: "Welcome"')
  expect(saved).toContain('pinned: true')

  // A new note becomes a new .md file in the folder; renaming keeps the file
  // name and updates the front matter title.
  await createNote(page, 'Vault note')
  await expect
    .poll(() => readVaultFile(page, 'untitled.md'), { timeout: 10_000 })
    .toContain('title: "Vault note"')

  // External edits are picked up by Refresh (which reloads from the folder).
  await writeVaultFile(
    page,
    'welcome.md',
    '---\ntitle: "From disk"\npinned: false\nupdated: 2026-02-03T04:05:06.000Z\n---\n\nChanged outside',
  )
  await openSettingsData(page)
  const reloaded = page.waitForEvent('load')
  await page.getByTestId('vault-refresh').click()
  await reloaded
  await expect(page.getByTestId('note-title').filter({ hasText: 'From disk' })).toBeVisible()
  await expect(page.getByTestId('note-title').filter({ hasText: 'Welcome' })).toHaveCount(0)
  await page.getByTestId('note-title').filter({ hasText: 'From disk' }).click()
  await expect(page.locator('.pane-panel:not([data-inactive]) .ProseMirror')).toContainText('Changed outside')

  // Disconnecting returns to the local library and leaves the vault files alone.
  await openSettingsData(page)
  await expect(page.getByTestId('vault-status')).toContainText('E2E Vault')
  const disconnected = page.waitForEvent('load')
  await page.getByTestId('vault-disconnect').click()
  await disconnected
  await expect(page.getByTestId('note-title').filter({ hasText: 'Local note' })).toBeVisible()
  await expect(page.getByTestId('note-title').filter({ hasText: 'From disk' })).toHaveCount(0)
  await expect(page.getByTestId('vault-file')).toHaveCount(0)
  expect(await readVaultFile(page, 'welcome.md')).toContain('Changed outside')
})

test('pasting a hex annotation imports its contact sheet and formats the note', async ({
  page,
  context,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await prepareVault(page, [
    {
      path: 'welcome.md',
      encoding: 'utf8',
      content:
        '---\ntitle: "Welcome"\nupdated: 2026-03-01T00:00:00.000Z\n---\n\nBody',
    },
  ])
  await connectVault(page)
  await page.getByTestId('note-title').filter({ hasText: 'Welcome' }).click()
  const editor = page.locator('.pane-panel:not([data-inactive]) .ProseMirror')
  await expect(editor).toContainText('Body')

  await context.grantPermissions(['clipboard-read', 'clipboard-write'])
  await page.evaluate((text) => navigator.clipboard.writeText(text), HEX_ANNOTATION_TEXT)
  await editor.click()
  await page.keyboard.press('Control+v')

  await expect(editor).toContainText('Hex annotation · 0:15')
  await expect(editor).toContainText('Cropped to: Brave Browser')
  await expect(editor).toContainText('#1 (0:08) “En mobile, sacarle este fade blanco a transparente.”')
  await expect(editor).toContainText('① circled region x 0.40–0.47, y 0.35–0.84')
  await expect(editor).not.toContainText('Open contact-sheet.webp')
  await expect(editor.locator('.image-node img')).toHaveAttribute(
    'src',
    '/vault-file?path=assets%2Fcontact-sheet.webp',
  )
  await expect
    .poll(() =>
      editor
        .locator('.image-node img')
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0)

  const expectedBytes = Array.from(Buffer.from(HEX_CONTACT_SHEET_BASE64, 'base64'))
  await expect
    .poll(() => readVaultBytes(page, 'assets/contact-sheet.webp'), { timeout: 10_000 })
    .toEqual(expectedBytes)
  await expect
    .poll(() => readVaultFile(page, 'welcome.md'), { timeout: 10_000 })
    .toContain('![Hex annotation · 0:15](assets/contact-sheet.webp)')
  await expect(page.getByTestId('folder-title').filter({ hasText: 'assets' })).toBeVisible()
})

test('vault images, PDFs and video open in their own tabs and are inserted into notes from Tiptap', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await prepareVault(page, [
    {
      path: 'references.md',
      encoding: 'utf8',
      content: '---\ntitle: "References"\nupdated: 2026-03-01T00:00:00.000Z\n---\n\nEmbed here',
    },
    { path: 'assets/photo.png', encoding: 'base64', content: PNG_1X1_BASE64 },
    { path: 'docs/manual.pdf', encoding: 'base64', content: PDF_BASE64 },
    { path: 'clips/demo.webm', encoding: 'base64', content: WEBM_BASE64 },
  ])
  await connectVault(page)

  await expandFolder(page, 'assets')
  await expect(page.locator('[data-testid="vault-file"][data-row="file:assets/photo.png"]')).toBeVisible()
  await expandFolder(page, 'docs')
  await expandFolder(page, 'clips')
  await expect(page.getByTestId('vault-file')).toHaveCount(3)

  // Each file opens in its own tab and renders as its kind.
  await openVaultFileRow(page, 'assets', 'assets/photo.png')
  await expect(page.getByTestId('vault-media-image')).toBeVisible()
  await expect
    .poll(() =>
      page.getByTestId('vault-media-image').evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0)

  await openVaultFileRow(page, 'clips', 'clips/demo.webm')
  const video = page.getByTestId('vault-media-video')
  await expect(video).toBeVisible()
  const playback = await video.evaluate(async (element: HTMLVideoElement) => {
    element.muted = true
    const metadata = await new Promise<boolean>((resolve) => {
      if (element.readyState >= 1) {
        resolve(true)
        return
      }
      element.addEventListener('loadedmetadata', () => resolve(true), { once: true })
      element.addEventListener('error', () => resolve(false), { once: true })
      setTimeout(() => resolve(element.readyState >= 1), 5000)
    })
    let time = 0
    try {
      await element.play()
      await new Promise((resolve) => setTimeout(resolve, 400))
      time = element.currentTime
      element.pause()
    } catch {
      // Playback outside the gesture is blocked; the metadata/width still proves
      // the file loaded into a real <video>.
    }
    return { metadata, width: element.videoWidth, time }
  })
  expect(playback.metadata).toBe(true)
  expect(playback.width).toBeGreaterThan(0)

  await openVaultFileRow(page, 'docs', 'docs/manual.pdf')
  const pdf = page.getByTestId('vault-media-pdf')
  await expect(pdf).toBeVisible()
  const pdfSource = await pdf.getAttribute('src')
  expect(pdfSource).toBe('/vault-file?path=docs%2Fmanual.pdf')
  const pdfHeader = await page.evaluate(async (src) => {
    const response = await fetch(String(src))
    const bytes = new Uint8Array(await response.arrayBuffer())
    return new TextDecoder().decode(bytes.slice(0, 5))
  }, pdfSource)
  expect(pdfHeader).toBe('%PDF-')

  await expect(page.getByTestId('pane-tab')).toHaveCount(3)
  await expect(page.getByTestId('pane-tab')).toHaveText(['photo.png', 'demo.webm', 'manual.pdf'])

  // Open the note and insert each vault media kind from the editor menu.
  await page.getByTestId('note-title').filter({ hasText: 'References' }).click()
  const editor = page.locator('.pane-panel:not([data-inactive]) .ProseMirror')
  await expect(editor).toContainText('Embed here')

  await insertFromVault(page, 'assets/photo.png')
  await expect(editor.locator('img')).toBeVisible()
  await expect
    .poll(() => editor.locator('img').evaluate((image: HTMLImageElement) => image.naturalWidth))
    .toBeGreaterThan(0)

  await insertFromVault(page, 'clips/demo.webm')
  await expect(editor.getByTestId('vault-file-embed-video')).toBeVisible()

  await insertFromVault(page, 'docs/manual.pdf')
  await expect(editor.getByTestId('vault-file-embed-pdf')).toBeVisible()

  // References are saved as standard Markdown and Obsidian-style embeds.
  await expect
    .poll(() => readVaultFile(page, 'references.md'), { timeout: 10_000 })
    .toContain('![photo.png](assets/photo.png)')
  const markdown = await readVaultFile(page, 'references.md')
  expect(markdown).toContain('![[clips/demo.webm]]')
  expect(markdown).toContain('![[docs/manual.pdf]]')

  // The embed reopens from the Markdown round trip and its header opens the
  // file in its own tab rather than adding a duplicate.
  await page.reload()
  await expect(page.locator('.pane-panel:not([data-inactive]) .ProseMirror')).toContainText('Embed here')
  await expect(page.locator('.pane-panel:not([data-inactive]) .ProseMirror').getByTestId('vault-file-embed-video')).toBeVisible()
  await expect(page.locator('.pane-panel:not([data-inactive]) .ProseMirror').getByTestId('vault-file-embed-pdf')).toBeVisible()
  await expect
    .poll(() =>
      page
        .locator('.pane-panel:not([data-inactive]) .ProseMirror img')
        .first()
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0)
  await expect(page.getByTestId('vault-file-embed-loading')).toHaveCount(0)
  await page
    .locator('.pane-panel:not([data-inactive]) .ProseMirror')
    .getByTestId('vault-file-open')
    .first()
    .evaluate((node) => (node as HTMLElement).click())
  await expect(page.getByTestId('pane-tab').filter({ hasText: 'demo.webm' })).toHaveAttribute(
    'aria-current',
    'true',
  )
  await expect(page.getByTestId('pane-tab')).toHaveCount(4)
})

test('an external media rename relinks notes and open tabs live, without reloading', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await prepareVault(page, [
    {
      path: 'refs.md',
      encoding: 'utf8',
      content:
        '---\ntitle: "Refs"\nupdated: 2026-03-01T00:00:00.000Z\n---\n\n![foto](assets/photo.png)\n\n![[clips/movie.webm]]',
    },
    { path: 'assets/photo.png', encoding: 'base64', content: PNG_1X1_BASE64 },
    { path: 'clips/movie.webm', encoding: 'base64', content: WEBM_BASE64 },
  ])
  await connectVault(page)
  await page.evaluate(() => {
    ;(window as unknown as { __watchMarker?: string }).__watchMarker = 'same-page'
  })

  // Open both media tabs and the note that references them.
  await openVaultFileRow(page, 'assets', 'assets/photo.png')
  await expect(page.getByTestId('vault-media-image')).toBeVisible()
  await openVaultFileRow(page, 'clips', 'clips/movie.webm')
  await expect(page.getByTestId('vault-media-video')).toBeVisible()
  await page.getByTestId('note-title').filter({ hasText: 'Refs' }).click()
  const editor = page.locator('.pane-panel:not([data-inactive]) .ProseMirror')
  await expect(editor).toBeVisible()
  await expect
    .poll(() =>
      editor
        .locator('img')
        .first()
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0)
  await expect(editor.getByTestId('vault-file-embed-video')).toBeVisible()

  // Rename both files outside devnote. The live watcher notices without a
  // reload, rewrites the note and the `.md` file, and retitles the open tabs.
  await renameVaultFile(page, 'assets/photo.png', 'assets/renamed.png')
  await renameVaultFile(page, 'clips/movie.webm', 'clips/renamed.webm')

  await expect(
    page.locator('[data-testid="vault-file"][data-row="file:assets/renamed.png"]'),
  ).toBeVisible({ timeout: 15_000 })
  await expect(
    page.locator('[data-testid="vault-file"][data-row="file:assets/photo.png"]'),
  ).toHaveCount(0)
  await expect(
    page.locator('[data-testid="vault-file"][data-row="file:clips/renamed.webm"]'),
  ).toBeVisible()
  await expect(page.getByTestId('pane-tab')).toHaveText([
    'renamed.png',
    'renamed.webm',
    'Refs',
  ])

  await expect
    .poll(() => readVaultFile(page, 'refs.md'), { timeout: 15_000 })
    .toContain('![foto](assets/renamed.png)')
  expect(await readVaultFile(page, 'refs.md')).toContain('![[clips/renamed.webm]]')

  // The already-open editor adopted the fresh body and still renders both.
  await expect
    .poll(
      () =>
        editor
          .locator('img')
          .first()
          .evaluate((image: HTMLImageElement) => image.naturalWidth),
      { timeout: 15_000 },
    )
    .toBeGreaterThan(0)
  await expect(editor.getByTestId('vault-file-embed-video')).toBeVisible()

  // The relinked media tabs resolve the renamed files too.
  await page.getByTestId('pane-tab').filter({ hasText: 'renamed.png' }).click()
  await expect
    .poll(() =>
      page
        .getByTestId('vault-media-image')
        .evaluate((image: HTMLImageElement) => image.naturalWidth),
    )
    .toBeGreaterThan(0)
  await page.getByTestId('pane-tab').filter({ hasText: 'renamed.webm' }).click()
  await expect(page.getByTestId('vault-media-video')).toBeVisible()
  await expect
    .poll(() =>
      page.getByTestId('vault-media-video').evaluate((video: HTMLVideoElement) => video.videoWidth),
    )
    .toBeGreaterThan(0)

  // The page never reloaded: the watcher updated it in place.
  expect(
    await page.evaluate(() => (window as unknown as { __watchMarker?: string }).__watchMarker),
  ).toBe('same-page')
  await expect(page.getByTestId('pane-tab')).toHaveCount(3)
})

test('saved workspaces live in the vault config folder and stay out of the local library', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  // A local saved view belongs to the local library, not to any vault.
  await createNote(page, 'Local note')
  await page.getByTestId('settings').click()
  await page.getByTestId('workspace-name').fill('Local view')
  await page.getByTestId('save-workspace').click()
  await expect(page.getByTestId('saved-workspace')).toHaveCount(1)
  await page.getByTestId('settings-close').click()

  await prepareVault(page, [
    {
      path: 'vault.md',
      encoding: 'utf8',
      content:
        '---\ntitle: "Vault note"\nupdated: 2026-03-01T00:00:00.000Z\n---\n\nVault body',
    },
  ])
  await connectVault(page)
  await page.getByTestId('note-title').filter({ hasText: 'Vault note' }).click()

  // The vault starts with its own (empty) list; saving writes one JSON file.
  await page.getByTestId('settings').click()
  await expect(page.getByTestId('saved-workspace')).toHaveCount(0)
  await page.getByTestId('workspace-name').fill('Vault view')
  await page.getByTestId('save-workspace').click()
  await expect(page.getByTestId('saved-workspace')).toContainText('Vault view')
  await expect
    .poll(() => readVaultFile(page, '.devnote/workspaces.json'), { timeout: 10_000 })
    .toContain('Vault view')
  const file = JSON.parse(await readVaultFile(page, '.devnote/workspaces.json')) as {
    version: number
    workspaces: Array<{ name: string }>
  }
  expect(file.version).toBe(1)
  expect(file.workspaces.map((entry) => entry.name)).toEqual(['Vault view'])
  await page.getByTestId('settings-close').click()

  // The saved view comes back from the vault file after a reload.
  await page.reload()
  await expect(page.getByTestId('note-title').filter({ hasText: 'Vault note' })).toBeVisible()
  await page.getByTestId('settings').click()
  await expect(page.getByTestId('saved-workspace')).toContainText('Vault view')

  // Deleting it rewrites the file, and disconnecting returns to the local view.
  await page.getByTestId('workspace-delete').click()
  await expect(page.getByTestId('saved-workspace')).toHaveCount(0)
  await expect
    .poll(async () => JSON.parse(await readVaultFile(page, '.devnote/workspaces.json')).workspaces, {
      timeout: 10_000,
    })
    .toEqual([])
  await page.getByTestId('settings-close').click()

  await openSettingsData(page)
  const disconnected = page.waitForEvent('load')
  await page.getByTestId('vault-disconnect').click()
  await disconnected
  await page.getByTestId('settings').click()
  await expect(page.getByTestId('saved-workspace')).toContainText('Local view')
})

test('sidebar context menus reveal vault files and folders in the desktop explorer', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'devnote:vault',
      JSON.stringify({ kind: 'desktop', name: 'Notes', path: 'C:\\Vaults\\Notes' }),
    )
    const files: Record<string, string> = {
      'welcome.md':
        '---\nid: vault-note-1\ntitle: "Hello"\npinned: false\nupdated: 2026-12-16T00:00:00.000Z\n---\n\nBody from the vault',
    }
    const entries = [
      { path: 'assets', name: 'assets', kind: 'folder' },
      { path: 'assets/photo.png', name: 'photo.png', kind: 'file', mtime: 10, size: 50 },
      {
        path: 'welcome.md',
        name: 'welcome.md',
        kind: 'file',
        mtime: 10,
        size: files['welcome.md'].length,
      },
    ]
    const revealed: string[] = []
    const host = window as unknown as {
      __revealed?: string[]
      go?: { main: { App: Record<string, (...args: unknown[]) => Promise<unknown>> } }
    }
    host.__revealed = revealed
    host.go = {
      main: {
        App: {
          PickVaultFolder: async () => null,
          OpenVaultFolder: async () => undefined,
          VaultList: async () => entries,
          VaultReadText: async (path) => files[String(path)] ?? '',
          VaultWriteText: async () => undefined,
          VaultWriteBytes: async () => undefined,
          VaultRename: async () => undefined,
          VaultDelete: async () => undefined,
          VaultMkdir: async () => undefined,
          ShowVaultItem: async (path) => {
            revealed.push(String(path))
          },
        },
      },
    }
  })

  await page.goto('/')
  await expect(page.getByTestId('note-title').filter({ hasText: 'Hello' })).toBeVisible()

  await page.getByTestId('note-context').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Show in File Explorer' }).click()

  await page.getByTestId('folder-context').click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Show in File Explorer' }).click()
  await page.getByTestId('folder-title').filter({ hasText: 'assets' }).click()
  await page.getByTestId('vault-file-context').click({ button: 'right' })
  // The media row's own menu never stacks the blank list's New note/New folder menu.
  await expect(page.getByRole('menuitem', { name: 'New folder' })).toHaveCount(0)
  await page.getByRole('menuitem', { name: 'Show in File Explorer' }).click()

  await expect
    .poll(() =>
      page.evaluate(() => (window as unknown as { __revealed?: string[] }).__revealed ?? []),
    )
    .toEqual(['welcome.md', 'assets', 'assets/photo.png'])
})

test('Insert > Image from file copies the image into the vault assets folder', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await prepareVault(page, [
    {
      path: 'welcome.md',
      encoding: 'utf8',
      content:
        '---\ntitle: "Assets"\nupdated: 2026-03-01T00:00:00.000Z\n---\n\nBody',
    },
  ])
  await connectVault(page)
  await page.getByTestId('note-title').filter({ hasText: 'Assets' }).click()
  const editor = page.locator('.pane-panel:not([data-inactive]) .ProseMirror')
  await expect(editor).toContainText('Body')

  const insertFromFile = async () => {
    await editor.click()
    await editor.click({ button: 'right' })
    await page.getByRole('menuitem', { name: 'Insert' }).click()
    const chooserPromise = page.waitForEvent('filechooser')
    await page.getByRole('menuitem', { name: 'Image from file…' }).click()
    const chooser = await chooserPromise
    await chooser.setFiles({
      name: 'photo.png',
      mimeType: 'image/png',
      buffer: Buffer.from(PNG_1X1_BASE64, 'base64'),
    })
  }

  await insertFromFile()
  await expect(editor.locator('.image-node img')).toHaveCount(1)
  await expect(editor.locator('.image-node img')).toHaveAttribute(
    'src',
    /^\/vault-file\?path=assets%2Fphoto\.png$/,
  )
  await expect
    .poll(() => readVaultFile(page, 'welcome.md'), { timeout: 10_000 })
    .toContain('![](assets/photo.png)')
  expect(await readVaultBytes(page, 'assets/photo.png')).toEqual(
    Array.from(Buffer.from(PNG_1X1_BASE64, 'base64')),
  )
  await expect(page.getByTestId('folder-title').filter({ hasText: 'assets' })).toBeVisible()

  // A second image with the same name lands beside the first with a suffix.
  await insertFromFile()
  await expect(editor.locator('.image-node img')).toHaveCount(2)
  await expect
    .poll(() => readVaultFile(page, 'welcome.md'), { timeout: 10_000 })
    .toContain('![](assets/photo-2.png)')
  expect(await readVaultBytes(page, 'assets/photo-2.png')).toEqual(
    Array.from(Buffer.from(PNG_1X1_BASE64, 'base64')),
  )
})

test('dropping images on the sidebar copies them into the vault assets folder', async ({
  page,
}) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()

  await prepareVault(page, [
    {
      path: 'welcome.md',
      encoding: 'utf8',
      content:
        '---\ntitle: "Drop"\nupdated: 2026-03-01T00:00:00.000Z\n---\n\nBody',
    },
  ])
  await connectVault(page)

  const dropImage = (name: string) =>
    page.evaluate(
      ({ fileName, base64 }) => {
        const binary = atob(base64)
        const bytes = new Uint8Array(binary.length)
        for (let index = 0; index < binary.length; index += 1) {
          bytes[index] = binary.charCodeAt(index)
        }
        const transfer = new DataTransfer()
        transfer.items.add(new File([bytes], fileName, { type: 'image/png' }))
        const sidebar = document.querySelector('.sidebar')
        if (!sidebar) throw new Error('missing sidebar')
        const over = new DragEvent('dragover', {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        })
        sidebar.dispatchEvent(over)
        const dropped = new DragEvent('drop', {
          bubbles: true,
          cancelable: true,
          dataTransfer: transfer,
        })
        sidebar.dispatchEvent(dropped)
        return { over: over.defaultPrevented, dropped: dropped.defaultPrevented }
      },
      { fileName: name, base64: PNG_1X1_BASE64 },
    )

  // The browser default (navigating to the dropped image) is stopped, and the
  // image lands in the vault with the same naming rules as the picker.
  expect(await dropImage('photo.png')).toEqual({ over: true, dropped: true })
  await expect
    .poll(() => readVaultBytes(page, 'assets/photo.png'), { timeout: 10_000 })
    .toEqual(Array.from(Buffer.from(PNG_1X1_BASE64, 'base64')))
  await expect(page.getByTestId('folder-title').filter({ hasText: 'assets' })).toBeVisible()

  expect(await dropImage('photo.png')).toEqual({ over: true, dropped: true })
  await expect
    .poll(() => readVaultBytes(page, 'assets/photo-2.png'), { timeout: 10_000 })
    .toEqual(Array.from(Buffer.from(PNG_1X1_BASE64, 'base64')))

  await expandFolder(page, 'assets')
  await expect(
    page.locator('[data-testid="vault-file"][data-row="file:assets/photo.png"]'),
  ).toBeVisible()
  await expect(
    page.locator('[data-testid="vault-file"][data-row="file:assets/photo-2.png"]'),
  ).toBeVisible()
})

test('dropping an image without a vault warns instead of leaving the app', async ({ page }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  // The startup shell paints its own aside before the app mounts; drop once the
  // real sidebar (and its window listeners) are on screen.
  await expect(page.locator('.sidebar[aria-busy]')).toHaveCount(0)

  const prevented = await page.evaluate((base64) => {
    const binary = atob(base64)
    const bytes = new Uint8Array(binary.length)
    for (let index = 0; index < binary.length; index += 1) {
      bytes[index] = binary.charCodeAt(index)
    }
    const transfer = new DataTransfer()
    transfer.items.add(new File([bytes], 'photo.png', { type: 'image/png' }))
    const sidebar = document.querySelector('.sidebar')
    if (!sidebar) throw new Error('missing sidebar')
    const over = new DragEvent('dragover', {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
    })
    sidebar.dispatchEvent(over)
    const dropped = new DragEvent('drop', {
      bubbles: true,
      cancelable: true,
      dataTransfer: transfer,
    })
    sidebar.dispatchEvent(dropped)
    return { over: over.defaultPrevented, dropped: dropped.defaultPrevented }
  }, PNG_1X1_BASE64)

  expect(prevented).toEqual({ over: true, dropped: true })
  await expect(
    page.getByRole('region', { name: 'Notifications' }).getByText(/Connect a vault folder/),
  ).toBeVisible()
})

test('the desktop build picks an image through Go and writes its bytes into the vault', async ({
  page,
}) => {
  await page.addInitScript(() => {
    localStorage.setItem(
      'devnote:vault',
      JSON.stringify({ kind: 'desktop', name: 'Notes', path: 'C:\\Vaults\\Notes' }),
    )
    const note =
      '---\nid: vault-note-1\ntitle: "Desktop"\npinned: false\nupdated: 2026-12-16T00:00:00.000Z\n---\n\nBody'
    const files: Record<string, string> = { 'welcome.md': note }
    const entries: Array<Record<string, unknown>> = [
      { path: 'welcome.md', name: 'welcome.md', kind: 'file', mtime: 10, size: note.length },
    ]
    const written: Array<{ path: string; data: string }> = []
    const texts: Array<{ path: string; content: string }> = []
    const host = window as unknown as {
      __written?: Array<{ path: string; data: string }>
      __texts?: Array<{ path: string; content: string }>
      go?: { main: { App: Record<string, (...args: unknown[]) => Promise<unknown>> } }
    }
    host.__written = written
    host.__texts = texts
    host.go = {
      main: {
        App: {
          PickVaultFolder: async () => null,
          OpenVaultFolder: async () => undefined,
          VaultList: async () => entries,
          VaultReadText: async (path) => files[String(path)] ?? '',
          VaultWriteText: async (path, content) => {
            files[String(path)] = String(content)
            texts.push({ path: String(path), content: String(content) })
          },
          VaultWriteBytes: async (path, data) => {
            written.push({ path: String(path), data: String(data) })
            entries.push({
              path: String(path),
              name: String(path).split('/').pop(),
              kind: 'file',
              mtime: 20,
              size: 1,
            })
          },
          VaultRename: async () => undefined,
          VaultDelete: async () => undefined,
          VaultMkdir: async () => undefined,
          ShowVaultItem: async () => undefined,
          PickImageFile: async () => ({
            name: 'photo.png',
            data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
          }),
        },
      },
    }
  })

  await page.goto('/')
  await expect(page.getByTestId('note-title').filter({ hasText: 'Desktop' })).toBeVisible()
  await page.getByTestId('note-title').filter({ hasText: 'Desktop' }).click()
  const editor = page.locator('.pane-panel:not([data-inactive]) .ProseMirror')
  await expect(editor).toContainText('Body')

  await editor.click()
  await editor.click({ button: 'right' })
  await page.getByRole('menuitem', { name: 'Insert' }).click()
  await page.getByRole('menuitem', { name: 'Image from file…' }).click()

  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __written?: unknown[] }).__written ?? []))
    .toEqual([
      {
        path: 'assets/photo.png',
        data: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
      },
    ])
  await expect(editor.locator('.image-node img')).toHaveAttribute(
    'src',
    '/vault-file?path=assets%2Fphoto.png',
  )
  await expect
    .poll(() => page.evaluate(() => (window as unknown as { __texts?: unknown[] }).__texts ?? []), {
      timeout: 10_000,
    })
    .toEqual(
      expect.arrayContaining([
        expect.objectContaining({ content: expect.stringContaining('assets/photo.png') }),
      ]),
    )
})
