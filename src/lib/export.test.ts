import { describe, expect, test } from 'vitest'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { markdownToDocument } from './editor-document'
import { exportNotes, importNotes } from './export'
import { t } from './i18n'
import type { Note } from './notes-db'

const now = new Date('2026-12-08T12:00:00.000Z')

const notes = [
  {
    id: 'a-1',
    title: 'Nota repetida',
    body: markdownToDocument('cuerpo **A**'),
    pinned: true,
    updatedAt: 1765000000000,
  },
  {
    id: 'a-2',
    title: 'Nota repetida',
    body: markdownToDocument('cuerpo B'),
    pinned: false,
    updatedAt: 1765000001000,
  },
]

/** Work > Projects, the chain an Obsidian directory becomes. */
const folders = [
  { id: 'f-work', name: 'Work', parentId: null, order: 0, createdAt: 0 },
  { id: 'f-projects', name: 'Projects', parentId: 'f-work', order: 0, createdAt: 0 },
]

function noteAt(folderId: string | null, id: string, title = 'Plan'): Note {
  return {
    id,
    title,
    body: markdownToDocument('cuerpo'),
    pinned: false,
    updatedAt: 1765000000000,
    folderId,
  }
}

function encoded(source: string): Uint8Array {
  return new TextEncoder().encode(source)
}

describe('zip export', () => {
  test('writes one markdown file per note plus a manifest', () => {
    const { bytes, fileName } = exportNotes(notes, [], now)
    expect(fileName).toBe('devnote-2026-12-08.zip')

    const entries = Object.keys(unzipSync(bytes)).sort()
    expect(entries).toEqual(['devnote.json', 'nota-repetida-2.md', 'nota-repetida.md'])
  })

  test('writes each note under the folders that hold it', () => {
    const { bytes } = exportNotes(
      [noteAt('f-projects', 'deep', 'Plan'), noteAt(null, 'root', 'Inbox')],
      folders,
      now,
    )

    const entries = Object.keys(unzipSync(bytes)).sort()
    expect(entries).toEqual(['Work/Projects/plan.md', 'devnote.json', 'inbox.md'])
  })

  test('two notes with the same title in different folders keep their own name', () => {
    const { bytes } = exportNotes([noteAt('f-work', 'w'), noteAt(null, 'r')], folders, now)

    const entries = Object.keys(unzipSync(bytes)).sort()
    expect(entries).toEqual(['Work/plan.md', 'devnote.json', 'plan.md'])
  })

  test('two notes with the same title in one folder still take a suffix', () => {
    const { bytes } = exportNotes([noteAt('f-work', 'a'), noteAt('f-work', 'b')], folders, now)

    const entries = Object.keys(unzipSync(bytes)).sort()
    expect(entries).toEqual(['Work/plan-2.md', 'Work/plan.md', 'devnote.json'])
  })

  test('an empty vault still produces a valid zip', () => {
    const { bytes } = exportNotes([], [], now)
    expect(Object.keys(unzipSync(bytes))).toEqual(['devnote.json'])
    expect(importNotes(bytes)).toEqual([])
  })

  test('manifest version is written', () => {
    const { bytes } = exportNotes(notes, folders, now)
    const manifest = JSON.parse(strFromU8(unzipSync(bytes)['devnote.json']))
    expect(manifest).toMatchObject({ format: 'devnote', version: 1, notes: 2 })
  })
})

describe('zip import', () => {
  test('round trip preserves every field, including duplicates by title', () => {
    const imported = importNotes(exportNotes(notes, [], now).bytes)

    expect(imported).toHaveLength(2)
    expect(imported.map((entry) => entry.note.id).sort()).toEqual(['a-1', 'a-2'])
    expect(imported.map((entry) => entry.note.body).sort()).toEqual(['cuerpo **A**', 'cuerpo B'])
    expect(imported.find((entry) => entry.note.id === 'a-1')?.note.pinned).toBe(true)
    expect(imported.find((entry) => entry.note.id === 'a-1')?.note.updatedAt).toBe(1765000000000)
    expect(imported.every((entry) => entry.note.title === 'Nota repetida')).toBe(true)
    expect(imported.every((entry) => entry.path.length === 0)).toBe(true)
  })

  test('round trip keeps the folder path of every note', () => {
    const imported = importNotes(
      exportNotes([noteAt('f-projects', 'deep'), noteAt(null, 'root')], folders, now).bytes,
    )

    const byId = new Map(imported.map((entry) => [entry.note.id, entry.path]))
    expect(byId.get('deep')).toEqual(['Work', 'Projects'])
    expect(byId.get('root')).toEqual([])
  })

  test('a nested vault imports the directory of each entry as its path', () => {
    const source = '---\nid: "p1"\nupdated: "2026-12-12T00:00:00.000Z"\n---\n\ncuerpo'
    const bytes = zipSync(
      {
        'Work/Projects/Plan.md': encoded(source),
        'Work/Notes.md': encoded(source.replace('p1', 'p2')),
        'Loose.md': encoded(source.replace('p1', 'p3')),
      },
      { level: 6 },
    )

    const imported = importNotes(bytes)
    const byId = new Map(imported.map((entry) => [entry.note.id, entry.path]))
    expect(byId.get('p1')).toEqual(['Work', 'Projects'])
    expect(byId.get('p2')).toEqual(['Work'])
    expect(byId.get('p3')).toEqual([])
  })

  test('imports a bare markdown file', () => {
    const bytes = encoded('# Hola\n\ncuerpo')
    const imported = importNotes(bytes, 'suelta.md')
    expect(imported).toHaveLength(1)
    expect(imported[0]?.note.title).toBe('suelta')
    expect(imported[0]?.note.body).toBe('# Hola\n\ncuerpo')
    expect(imported[0]?.path).toEqual([])
  })

  test('ignores non-markdown entries and hidden folders', () => {
    const { bytes } = exportNotes(notes, [], now)
    const imported = importNotes(bytes)
    expect(imported.every((entry) => entry.note.title !== 'devnote')).toBe(true)
  })

  // Regression: two files carrying `id: ""` used to import with the same key,
  // so the second one collided instead of becoming a new note. An empty id is
  // not an id, so the importer mints one for each.
  test('two files with an empty id import as two independent notes', () => {
    const { bytes } = exportNotes(notes, [], now)
    const entries = unzipSync(bytes)
    const emptied: Record<string, Uint8Array> = {}
    for (const [path, data] of Object.entries(entries)) {
      emptied[path] = path.endsWith('.md')
        ? encoded(strFromU8(data).replace(/^id: .*$/m, 'id: ""'))
        : data
    }

    const imported = importNotes(zipSync(emptied, { level: 6 }))
    expect(imported).toHaveLength(2)
    expect(imported.every((entry) => entry.note.id === undefined)).toBe(true)
  })
})

describe('zip import limits', () => {
  const limits = { maxEntries: 2, maxEntryBytes: 1000, maxTotalBytes: 1000 }

  test('refuses an archive with more entries than allowed', () => {
    const archive = zipSync({
      'a.md': strToU8('# A'),
      'b.md': strToU8('# B'),
      'c.md': strToU8('# C'),
    })
    expect(() => importNotes(archive, 'big.zip', limits)).toThrow(t('import.error.tooManyEntries'))
  })

  test('refuses an entry larger than allowed', () => {
    const archive = zipSync({ 'a.md': strToU8('x'.repeat(20)) })
    expect(() =>
      importNotes(archive, 'big.zip', { maxEntries: 10, maxEntryBytes: 10, maxTotalBytes: 1000 }),
    ).toThrow(t('import.error.entryTooLarge'))
  })

  test('refuses an archive that expands beyond the total limit', () => {
    const archive = zipSync({ 'a.md': strToU8('x'.repeat(10)), 'b.md': strToU8('y'.repeat(10)) })
    expect(() =>
      importNotes(archive, 'big.zip', { maxEntries: 10, maxEntryBytes: 100, maxTotalBytes: 15 }),
    ).toThrow(t('import.error.totalTooLarge'))
  })

  test('an archive at the limits still imports', () => {
    const archive = zipSync({ 'a.md': strToU8('x'.repeat(10)) })
    expect(importNotes(archive, 'ok.zip', { maxEntries: 1, maxEntryBytes: 10, maxTotalBytes: 10 })).toHaveLength(1)
  })
})
