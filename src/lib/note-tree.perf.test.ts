import { describe, expect, test } from 'vitest'
import { buildTreeRows, notesInFolder, type Folder } from './note-tree'
import type { Note } from './notes-db'

/**
 * The sidebar's tree is pure data, so its cost is the model's cost: a deep
 * folder chain used to walk each folder's parent chain with a linear `find`,
 * which made a 1000-folder tree take about two seconds per call. The model now
 * indexes parents once; this guard keeps the linear shape with a wide margin
 * (the fixed code runs in a few milliseconds).
 */
const CHAIN = 1000
const BUDGET_MS = 100

function chain(count: number): Folder[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `f${index}`,
    name: `Folder ${index}`,
    parentId: index === 0 ? null : `f${index - 1}`,
    order: index,
    createdAt: index,
  }))
}

function notes(count: number): Note[] {
  return Array.from({ length: count }, (_, index) => ({
    id: `n${index}`,
    title: `Note ${index}`,
    body: { type: 'doc', content: [] },
    pinned: false,
    updatedAt: index,
    folderId: `f${index % 50}`,
  }))
}

describe('note-tree cost on a deep chain', () => {
  const folders = chain(CHAIN)
  const rowsNotes = notes(CHAIN)
  const expanded = new Set(folders.map((folder) => folder.id))

  test('buildTreeRows stays linear on a 1000-folder chain', () => {
    const started = performance.now()
    const rows = buildTreeRows(folders, rowsNotes, expanded)
    const elapsed = performance.now() - started

    expect(rows).toHaveLength(CHAIN * 2)
    expect(elapsed).toBeLessThan(BUDGET_MS)
  })

  test('notesInFolder stays linear on a 1000-folder chain', () => {
    const started = performance.now()
    const inside = notesInFolder(folders, rowsNotes, 'f0')
    const elapsed = performance.now() - started

    expect(inside).toHaveLength(CHAIN)
    expect(elapsed).toBeLessThan(BUDGET_MS)
  })
})
