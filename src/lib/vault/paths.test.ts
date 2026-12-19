import { describe, expect, test } from 'vitest'
import {
  VAULT_WORKSPACES_PATH,
  baseVaultName,
  isAllowedVaultPath,
  isHiddenVaultPath,
  isSafeVaultPath,
  isVaultConfigPath,
  isVaultFileTabId,
  isVaultNotePath,
  joinVaultPath,
  mediaFilesOf,
  mediaKindOf,
  parentVaultPath,
  vaultFileTabId,
  vaultFileTabPath,
  vaultIdFor,
} from './paths'

describe('vault path rules', () => {
  test('classifies images, pdfs and videos by extension, case-insensitively', () => {
    expect(mediaKindOf('assets/Photo.PNG')).toBe('image')
    expect(mediaKindOf('doc/manual.pdf')).toBe('pdf')
    expect(mediaKindOf('clips/demo.mp4')).toBe('video')
    expect(mediaKindOf('notes.md')).toBeNull()
    expect(mediaKindOf('archive.zip')).toBeNull()
    expect(mediaKindOf('noextension')).toBeNull()
  })

  test('only .md files are notes', () => {
    expect(isVaultNotePath('note.md')).toBe(true)
    expect(isVaultNotePath('folder/n.md')).toBe(true)
    expect(isVaultNotePath('note.MD')).toBe(true)
    expect(isVaultNotePath('note.markdown')).toBe(false)
    expect(isVaultNotePath('note.md.txt')).toBe(false)
  })

  test('hidden paths are any path with a dot-prefixed segment', () => {
    expect(isHiddenVaultPath('.obsidian/app.json')).toBe(true)
    expect(isHiddenVaultPath('notes/.git/config')).toBe(true)
    expect(isHiddenVaultPath('.hidden.md')).toBe(true)
    expect(isHiddenVaultPath('notes/readme.md')).toBe(false)
  })

  test('safe paths reject traversal, absolute, hidden, backslash and control characters', () => {
    expect(isSafeVaultPath('notes/a.md')).toBe(true)
    expect(isSafeVaultPath('a b/c.png')).toBe(true)
    expect(isSafeVaultPath('')).toBe(false)
    expect(isSafeVaultPath('/etc/passwd')).toBe(false)
    expect(isSafeVaultPath('../secret.md')).toBe(false)
    expect(isSafeVaultPath('a/../b.md')).toBe(false)
    expect(isSafeVaultPath('a/./b.md')).toBe(false)
    expect(isSafeVaultPath('a//b.md')).toBe(false)
    expect(isSafeVaultPath('a\\b.md')).toBe(false)
    expect(isSafeVaultPath('a/\u0000b.md')).toBe(false)
    expect(isSafeVaultPath('.obsidian/app.json')).toBe(false)
    expect(isSafeVaultPath('a/.hidden/file.md')).toBe(false)
  })

  test('only the exact workspaces config file is an allowed hidden path', () => {
    expect(isVaultConfigPath(VAULT_WORKSPACES_PATH)).toBe(true)
    expect(isVaultConfigPath('.devnote/other.json')).toBe(false)
    expect(isVaultConfigPath('.obsidian/app.json')).toBe(false)
    expect(isAllowedVaultPath('notes/a.md')).toBe(true)
    expect(isAllowedVaultPath(VAULT_WORKSPACES_PATH)).toBe(true)
    expect(isAllowedVaultPath('.devnote/other.json')).toBe(false)
    expect(isAllowedVaultPath('.obsidian/app.json')).toBe(false)
    expect(isAllowedVaultPath('../.devnote/workspaces.json')).toBe(false)
  })

  test('path helpers agree on parent, name and join', () => {
    expect(parentVaultPath('a.md')).toBe('')
    expect(parentVaultPath('notes/a.md')).toBe('notes')
    expect(parentVaultPath('a/b/c.md')).toBe('a/b')
    expect(baseVaultName('a/b/c.md')).toBe('c.md')
    expect(baseVaultName('a.md')).toBe('a.md')
    expect(joinVaultPath('', 'a.md')).toBe('a.md')
    expect(joinVaultPath('notes', 'a.md')).toBe('notes/a.md')
  })

  test('media files are sorted and carry their parent directory', () => {
    const files = mediaFilesOf([
      { path: 'z.png', name: 'z.png', kind: 'file' },
      { path: 'notes/a.md', name: 'a.md', kind: 'file' },
      { path: 'a/video.mp4', name: 'video.mp4', kind: 'file' },
      { path: 'a', name: 'a', kind: 'folder' },
      { path: 'doc.pdf', name: 'doc.pdf', kind: 'file' },
    ])
    expect(files).toEqual([
      { path: 'a/video.mp4', name: 'video.mp4', dir: 'a', kind: 'video' },
      { path: 'doc.pdf', name: 'doc.pdf', dir: '', kind: 'pdf' },
      { path: 'z.png', name: 'z.png', dir: '', kind: 'image' },
    ])
  })

  test('media tab ids round-trip paths with colons, spaces and unicode', () => {
    const path = 'clips/a:b ñ.mp4'
    const tabId = vaultFileTabId(path)
    expect(isVaultFileTabId(tabId)).toBe(true)
    expect(vaultFileTabPath(tabId)).toBe(path)
    expect(isVaultFileTabId('note-id')).toBe(false)
    expect(vaultFileTabPath('note-id')).toBeNull()
    expect(vaultFileTabPath(vaultFileTabId(''))).toBeNull()
  })

  test('synthetic ids are deterministic and distinct per kind and path', () => {
    expect(vaultIdFor('note', 'a.md')).toBe(vaultIdFor('note', 'a.md'))
    expect(vaultIdFor('note', 'a.md')).not.toBe(vaultIdFor('note', 'b.md'))
    expect(vaultIdFor('note', 'a.md')).not.toBe(vaultIdFor('folder', 'a.md'))
    expect(vaultIdFor('note', 'a.md')).toMatch(/^vault-note-[0-9a-f]+$/)
    expect(vaultIdFor('folder', 'a')).toMatch(/^vault-folder-[0-9a-f]+$/)
  })
})
