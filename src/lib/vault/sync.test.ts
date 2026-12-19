import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import type { JSONContent } from '@tiptap/core'
import { describe, expect, test } from 'vitest'
import type { Folder } from '../note-tree'
import type { Note } from '../notes-db'
import type { VaultIdMap, VaultIdStore } from './ids'
import type { VaultMediaRecord } from './media-map'
import type { VaultEntry } from './paths'
import { syncVault } from './sync'

const body: JSONContent = { type: 'doc', content: [] }

function memoryStore(key: string): VaultIdStore {
  let stored: VaultIdMap = { key, notes: {}, folders: {} }
  return {
    read: () => stored,
    write: (map) => {
      stored = map
    },
  }
}

function makeDb() {
  const noteRows = createCollection(
    localOnlyCollectionOptions<Note, string>({ id: 'vault-notes', getKey: (note) => note.id }),
  )
  const folderRows = createCollection(
    localOnlyCollectionOptions<Folder, string>({
      id: 'vault-folders',
      getKey: (folder) => folder.id,
    }),
  )
  return {
    collections: { notes: noteRows, folders: folderRows },
    notes: () => noteRows.toArray,
    folders: () => folderRows.toArray,
  }
}

type FakeVault = {
  files: Map<string, { text: string; mtime?: number; size?: number }>
  folders?: string[]
  unreadable?: Set<string>
}

function fakeBackend(vault: FakeVault) {
  return {
    async list(): Promise<VaultEntry[]> {
      const entries: VaultEntry[] = []
      for (const folder of vault.folders ?? []) {
        entries.push({ path: folder, name: folder.split('/').at(-1)!, kind: 'folder' })
      }
      for (const [path, file] of vault.files) {
        entries.push({
          path,
          name: path.split('/').at(-1)!,
          kind: 'file',
          mtime: file.mtime,
          size: file.size,
        })
      }
      return entries
    },
    async readText(path: string): Promise<string> {
      if (vault.unreadable?.has(path)) throw new Error('denied')
      const file = vault.files.get(path)
      if (!file) throw new Error('missing')
      return file.text
    },
    async writeText(path: string, text: string): Promise<void> {
      const previous = vault.files.get(path)
      vault.files.set(path, { ...previous, text, mtime: (previous?.mtime ?? 0) + 1 })
    },
  }
}

function mediaStore(initial: VaultMediaRecord[]) {
  let stored = initial
  return {
    store: {
      read: () => stored,
      write: (_key: string, files: VaultMediaRecord[]) => {
        stored = files
      },
    },
    files: () => stored,
  }
}

const textOf = (note: Note | undefined): string => {
  if (!note) return ''
  return (note.body.content ?? [])
    .map((block) => (block.content ?? []).map((node) => node.text ?? '').join(''))
    .join('\n')
}

describe('vault scan into the library', () => {
  test('reads nested .md notes and directories into folders and notes', async () => {
    const db = makeDb()
    const backend = fakeBackend({
      folders: ['projects'],
      files: new Map([
        ['root.md', { text: '---\ntitle: "Root"\npinned: true\nupdated: 2025-01-01T00:00:00.000Z\n---\n\nhola', mtime: 5 }],
        ['projects/plan.md', { text: 'plan body', mtime: 777 }],
        ['projects/diagram.png', { text: 'png', mtime: 10 }],
        ['.hidden/secret.md', { text: 'secret', mtime: 1 }],
        ['projects/other.txt', { text: 'ignored', mtime: 1 }],
        ['projects/clip.mp4', { text: 'mp4', mtime: 1 }],
        ['manual.pdf', { text: 'pdf', mtime: 1 }],
      ]),
    })

    const result = await syncVault(backend, db.collections, {
      key: 'browser:test',
      idStore: memoryStore('browser:test'),
    })

    expect(result.failures).toEqual([])
    expect(result.noteCount).toBe(2)
    expect(result.folderCount).toBe(1)
    expect(result.files.map((file) => `${file.kind}:${file.path}`)).toEqual([
      'pdf:manual.pdf',
      'video:projects/clip.mp4',
      'image:projects/diagram.png',
    ])

    const folders = db.folders()
    expect(folders).toHaveLength(1)
    expect(folders[0]).toMatchObject({ name: 'projects', parentId: null, vaultPath: 'projects' })

    const root = db.notes().find((note) => note.vaultPath === 'root.md')
    expect(root).toMatchObject({
      title: 'Root',
      pinned: true,
      updatedAt: Date.parse('2025-01-01T00:00:00.000Z'),
      vaultPath: 'root.md',
      folderId: null,
    })
    expect(textOf(root)).toBe('hola')

    const plan = db.notes().find((note) => note.vaultPath === 'projects/plan.md')
    expect(plan).toMatchObject({
      title: 'plan',
      pinned: false,
      updatedAt: 777,
      folderId: folders[0]!.id,
      vaultPath: 'projects/plan.md',
    })
    expect(textOf(plan)).toBe('plan body')
  })

  test('infers missing folder entries from nested paths', async () => {
    const db = makeDb()
    const backend = fakeBackend({
      files: new Map([['a/b/c.md', { text: 'deep' }]]),
    })

    await syncVault(backend, db.collections, {
      key: 'browser:test',
      idStore: memoryStore('browser:test'),
    })

    const byPath = new Map(db.folders().map((folder) => [folder.vaultPath, folder]))
    expect([...byPath.keys()].sort()).toEqual(['a', 'a/b'])
    expect(byPath.get('a/b')!.parentId).toBe(byPath.get('a')!.id)
    expect(db.notes()[0]!.folderId).toBe(byPath.get('a/b')!.id)
  })

  test('keeps ids stable across rescans and keeps front matter ids on external rename', async () => {
    const db = makeDb()
    const store = memoryStore('browser:test')
    const vault: FakeVault = {
      files: new Map([
        ['a.md', { text: 'no front matter', mtime: 1 }],
        ['b.md', { text: '---\nid: kept-id\ntitle: "B"\n---\n\nb', mtime: 2 }],
      ]),
    }
    const backend = fakeBackend(vault)
    const first = await syncVault(backend, db.collections, { key: 'browser:test', idStore: store })
    const firstId = db.notes().find((note) => note.vaultPath === 'a.md')!.id
    expect(db.notes().find((note) => note.vaultPath === 'b.md')!.id).toBe('kept-id')
    expect(store.read().notes['a.md']).toBe(firstId)

    // Second scan with unchanged files changes nothing.
    await syncVault(backend, db.collections, { key: 'browser:test', idStore: store })
    expect(db.notes().find((note) => note.vaultPath === 'a.md')!.id).toBe(firstId)
    expect(db.notes()).toHaveLength(2)

    // External rename of the front-matter note keeps its id.
    vault.files.delete('b.md')
    vault.files.set('renamed/b.md', {
      text: '---\nid: kept-id\ntitle: "B"\n---\n\nchanged',
      mtime: 3,
    })
    await syncVault(backend, db.collections, { key: 'browser:test', idStore: store })
    expect(db.notes().find((note) => note.id === 'kept-id')?.vaultPath).toBe('renamed/b.md')
    expect(textOf(db.notes().find((note) => note.id === 'kept-id'))).toBe('changed')
    expect(db.notes().find((note) => note.vaultPath === 'a.md')!.id).toBe(firstId)
    expect(db.folders().map((folder) => folder.vaultPath)).toEqual(['renamed'])
  })

  test('removes rows whose files disappeared and reports unreadable files without keeping stale rows', async () => {
    const db = makeDb()
    const store = memoryStore('browser:test')
    const vault: FakeVault = {
      files: new Map([
        ['keep.md', { text: 'keep' }],
        ['gone.md', { text: 'gone' }],
        ['locked.md', { text: 'locked' }],
      ]),
      unreadable: new Set(['locked.md']),
    }
    const backend = fakeBackend(vault)
    await syncVault(backend, db.collections, { key: 'browser:test', idStore: store })
    expect(db.notes().map((note) => note.vaultPath).sort()).toEqual(['gone.md', 'keep.md'])

    vault.files.delete('gone.md')
    vault.unreadable = new Set(['locked.md'])
    const result = await syncVault(backend, db.collections, { key: 'browser:test', idStore: store })
    expect(result.failures).toEqual([{ path: 'locked.md', reason: 'denied' }])
    expect(db.notes().map((note) => note.vaultPath)).toEqual(['keep.md'])
  })

  test('a second file claiming the same front matter id falls back to its own path id', async () => {
    const db = makeDb()
    const store = memoryStore('browser:test')
    const backend = fakeBackend({
      files: new Map([
        ['one.md', { text: '---\nid: same\n---\n\none' }],
        ['two.md', { text: '---\nid: same\n---\n\ntwo' }],
      ]),
    })
    await syncVault(backend, db.collections, { key: 'browser:test', idStore: store })
    const ids = new Map(db.notes().map((note) => [note.vaultPath, note.id]))
    expect(ids.get('one.md')).toBe('same')
    expect(ids.get('two.md')).not.toBe('same')
    expect(ids.get('two.md')).toMatch(/^vault-note-/)
  })

  test('a different vault key starts its own id map', async () => {
    const db = makeDb()
    const store = memoryStore('browser:first')
    const vault: FakeVault = { files: new Map([['a.md', { text: 'one' }]]) }
    const backend = fakeBackend(vault)
    await syncVault(backend, db.collections, { key: 'browser:first', idStore: store })
    const firstId = db.notes()[0]!.id

    vault.files.set('a.md', { text: 'two' })
    await syncVault(backend, db.collections, { key: 'browser:second', idStore: store })
    expect(db.notes()).toHaveLength(1)
    expect(textOf(db.notes()[0])).toBe('two')
    // Reusing another vault's cached path id is not allowed.
    expect(store.read().key).toBe('browser:second')
    expect(store.read().notes['a.md']).toBe(db.notes()[0]!.id)
    expect(typeof firstId).toBe('string')
  })

  test('folder ids stay stable across rescans', async () => {
    const db = makeDb()
    const store = memoryStore('browser:test')
    const vault: FakeVault = { files: new Map([['dir/a.md', { text: 'a' }]]) }
    const backend = fakeBackend(vault)
    await syncVault(backend, db.collections, { key: 'browser:test', idStore: store })
    const firstId = db.folders()[0]!.id
    await syncVault(backend, db.collections, { key: 'browser:test', idStore: store })
    expect(db.folders()[0]!.id).toBe(firstId)
  })

  test('an external media rename rewrites note references on disk and reports the rename', async () => {
    const db = makeDb()
    const store = memoryStore('browser:test')
    const inventory = mediaStore([
      { path: 'assets/old.png', kind: 'image', mtime: 123, size: 8 },
      { path: 'clips/old.mp4', kind: 'video', mtime: 456, size: 6 },
      { path: 'docs/manual.pdf', kind: 'pdf', mtime: 789, size: 7 },
    ])
    const vault: FakeVault = {
      files: new Map([
        [
          'note.md',
          {
            text: '---\ntitle: "Refs"\n---\n\n![foto](assets/old.png)\n\n![[clips/old.mp4]]\n\n![[docs/manual.pdf]]',
            mtime: 50,
            size: 100,
          },
        ],
        ['assets/new.png', { text: 'pngbytes', mtime: 9, size: 8 }],
        ['clips/new.mp4', { text: 'mp4v01', mtime: 9, size: 6 }],
        ['docs/manual.pdf', { text: 'pdfdata', mtime: 789, size: 7 }],
      ]),
    }
    const backend = fakeBackend(vault)

    const result = await syncVault(backend, db.collections, {
      key: 'browser:test',
      idStore: store,
      mediaStore: inventory.store,
    })

    expect(result.renamed).toEqual([
      { from: 'assets/old.png', to: 'assets/new.png' },
      { from: 'clips/old.mp4', to: 'clips/new.mp4' },
    ])
    expect(result.failures).toEqual([])
    const note = db.notes().find((row) => row.vaultPath === 'note.md')!
    expect(JSON.stringify(note.body)).toContain('assets/new.png')
    expect(JSON.stringify(note.body)).toContain('clips/new.mp4')
    expect(JSON.stringify(note.body)).toContain('docs/manual.pdf')
    const written = vault.files.get('note.md')!.text
    expect(written).toContain('![foto](assets/new.png)')
    expect(written).toContain('![[clips/new.mp4]]')
    expect(written).toContain('![[docs/manual.pdf]]')
    expect(inventory.files().map((file) => file.path)).toEqual([
      'assets/new.png',
      'clips/new.mp4',
      'docs/manual.pdf',
    ])

    // A second scan with the updated inventory rewrites nothing.
    const mtimeAfter = vault.files.get('note.md')!.mtime
    const second = await syncVault(backend, db.collections, {
      key: 'browser:test',
      idStore: store,
      mediaStore: inventory.store,
    })
    expect(second.renamed).toEqual([])
    expect(vault.files.get('note.md')!.mtime).toBe(mtimeAfter)
  })

  test('a file matching the row Markdown keeps the richer stored body on rescan', async () => {
    const db = makeDb()
    const store = memoryStore('browser:test')
    const vault: FakeVault = {
      files: new Map([['note.md', { text: '![foto](a.png)', mtime: 10 }]]),
    }
    const backend = fakeBackend(vault)
    await syncVault(backend, db.collections, { key: 'browser:test', idStore: store })
    const id = db.notes()[0]!.id
    db.collections.notes.update(id, (draft) => {
      const note = draft as Note
      note.body = {
        type: 'doc',
        content: [{ type: 'image', attrs: { src: 'a.png', alt: 'foto', width: 50, align: 'right' } }],
      }
      note.updatedAt = 10
    })

    await syncVault(backend, db.collections, { key: 'browser:test', idStore: store })

    const image = db.notes()[0]!.body.content?.[0]
    expect(image?.attrs).toMatchObject({ src: 'a.png', width: 50, align: 'right' })
  })

  test('a failed rewrite leaves the old reference and keeps the old inventory to retry', async () => {
    const db = makeDb()
    const store = memoryStore('browser:test')
    const inventory = mediaStore([
      { path: 'old.png', kind: 'image', mtime: 1, size: 5 },
    ])
    const vault: FakeVault = {
      files: new Map([
        ['note.md', { text: '![x](old.png)', mtime: 1, size: 20 }],
        ['new.png', { text: 'bytes', mtime: 2, size: 5 }],
      ]),
    }
    const backend = fakeBackend(vault)
    backend.writeText = async () => {
      throw new Error('disk full')
    }

    const result = await syncVault(backend, db.collections, {
      key: 'browser:test',
      idStore: store,
      mediaStore: inventory.store,
    })
    expect(result.renamed).toEqual([{ from: 'old.png', to: 'new.png' }])
    expect(result.failures).toEqual([{ path: 'note.md', reason: 'disk full' }])
    expect(JSON.stringify(db.notes()[0]!.body)).toContain('old.png')
    expect(inventory.files().map((file) => file.path)).toEqual(['old.png'])
  })
})
