import { createCollection, localOnlyCollectionOptions } from '@tanstack/db'
import { strToU8, zipSync } from 'fflate'
import { describe, expect, test } from 'vitest'
import type { Folder } from './note-tree'
import { describeImport, importNotesInto, type ImportTarget } from './import-notes'
import type { Note } from './notes-db'

/** A store that already holds the ids it is given and records every insert. */
function store(existing: readonly string[] = []) {
  const notes = createCollection(
    localOnlyCollectionOptions<Note, string>({ id: 'notes', getKey: (note) => note.id }),
  )
  const folders = createCollection(
    localOnlyCollectionOptions<Folder, string>({ id: 'folders', getKey: (folder) => folder.id }),
  )
  for (const id of existing) {
    notes.insert({
      id,
      title: id,
      body: { type: 'doc', content: [] },
      pinned: false,
      updatedAt: 0,
    })
  }

  const inserted: Note[] = []
  const target: ImportTarget = {
    notes: {
      get: (id: string) => notes.get(id),
      insert: (note: Note) => {
        inserted.push(note)
        notes.insert(note)
      },
    },
    folders,
  }
  return { target, inserted, folders: () => folders.toArray }
}

const file = (entries: Record<string, string>, name = 'backup.zip') => ({
  name,
  bytes: zipSync(Object.fromEntries(Object.entries(entries).map(([path, text]) => [path, strToU8(text)]))),
})

const note = (id: string | null, title: string) =>
  `---\n${id ? `id: ${id}\n` : ''}title: ${title}\npinned: true\nupdated: 1765000000000\n---\n\ncuerpo de ${title}`

describe('importing a bundle', () => {
  test('adds every new note and skips an id the store already holds', async () => {
    const db = store(['n-1'])
    const outcome = await importNotesInto(
      db.target,
      file({
        'uno.md': note('n-1', 'Uno'),
        'dos.md': note('n-2', 'Dos'),
      }),
    )

    expect(outcome).toEqual({ status: 'imported', added: 1, skipped: 1 })
    expect(db.inserted.map((added) => added.id)).toEqual(['n-2'])
    // The body is the editor's document, never the Markdown the file carried.
    expect(typeof db.inserted[0]!.body).toBe('object')
    expect(db.inserted[0]!.title).toBe('Dos')
    expect(db.inserted[0]!.pinned).toBe(true)
  })

  test('a note with no id is added, never merged with another id-less one', async () => {
    const db = store()
    const outcome = await importNotesInto(db.target, file({ 'sin-id.md': note(null, 'Suelta') }))

    expect(outcome).toEqual({ status: 'imported', added: 1, skipped: 0 })
    expect(db.inserted[0]!.id).toMatch(/^[0-9a-f-]{36}$/)
  })

  test('a duplicate id inside the same bundle is skipped, not inserted twice', async () => {
    const db = store()
    const outcome = await importNotesInto(
      db.target,
      file({ 'uno.md': note('n-1', 'Uno'), 'copy/uno.md': note('n-1', 'Uno copy') }),
    )

    expect(outcome).toEqual({ status: 'imported', added: 1, skipped: 1 })
    expect(db.inserted.map((added) => added.id)).toEqual(['n-1'])
    // The skipped entry creates no folder either: nothing was written for it.
    expect(db.folders()).toEqual([])
  })

  test("an entry's directory becomes the folder that holds the note", async () => {
    const db = store()
    const outcome = await importNotesInto(db.target, file({ 'Viajes/Roma.md': note('n-1', 'Roma') }))

    expect(outcome).toEqual({ status: 'imported', added: 1, skipped: 0 })
    const folders = db.folders()
    expect(folders.map((folder) => folder.name)).toEqual(['Viajes'])
    expect(db.inserted[0]!.folderId).toBe(folders[0]!.id)
  })

  test('a file that cannot be read fails without touching the store', async () => {
    const db = store()
    const whole = zipSync({ 'uno.md': strToU8(note('n-1', 'Uno')) })
    const truncated = whole.slice(0, 18)

    const outcome = await importNotesInto(db.target, { name: 'roto.zip', bytes: truncated })

    expect(outcome.status).toBe('failed')
    expect(outcome.status === 'failed' && outcome.added).toBe(0)
    expect(outcome.status === 'failed' && outcome.reason.length).toBeGreaterThan(0)
    expect(db.inserted).toHaveLength(0)
    expect(db.folders()).toHaveLength(0)
  })

  test('a write refused mid-way reports what already landed', async () => {
    const db = store()
    db.target.notes.insert = () => {
      throw new Error('the store stopped')
    }
    const outcome = await importNotesInto(
      db.target,
      file({ 'uno.md': note('n-1', 'Uno'), 'dos.md': note('n-2', 'Dos') }),
    )

    expect(outcome).toEqual({ status: 'failed', reason: 'the store stopped', added: 0 })
  })
})

describe('the line an import leaves behind', () => {
  test('an import that landed names both counts', () => {
    expect(describeImport({ status: 'imported', added: 2, skipped: 1 }, 'backup.zip')).toBe(
      '2 imported, 1 skipped',
    )
  })

  test('a failure before the first write promises nothing was added', () => {
    const text = describeImport(
      { status: 'failed', reason: 'invalid zip data', added: 0 },
      'roto.zip',
    )

    expect(text).toContain('roto.zip')
    expect(text).toContain('invalid zip data')
    expect(text).toContain('Nothing was added')
  })

  test('a failure after some writes says how many landed', () => {
    const text = describeImport(
      { status: 'failed', reason: 'the store stopped', added: 2 },
      'backup.zip',
    )

    expect(text).toContain('2 notes')
    expect(text).toContain('the store stopped')
    expect(text).not.toContain('Nothing was added')
  })
})
