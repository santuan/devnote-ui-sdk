import { describe, expect, test } from 'vitest'
import type { VaultEntry } from './paths'
import { mediaRecordsOf, renamedMedia, type VaultMediaRecord } from './media-map'

const record = (
  path: string,
  mtime: number | undefined,
  size: number | undefined,
  kind: VaultMediaRecord['kind'] = 'image',
): VaultMediaRecord => ({ path, kind, mtime, size })

describe('vault media inventory and external renames', () => {
  test('only safe, visible media files become records, sorted by path', () => {
    const entries: VaultEntry[] = [
      { path: 'z.png', name: 'z.png', kind: 'file', mtime: 2, size: 20 },
      { path: 'note.md', name: 'note.md', kind: 'file', mtime: 1, size: 10 },
      { path: '.hidden.png', name: '.hidden.png', kind: 'file', mtime: 1, size: 5 },
      { path: 'a/clip.mp4', name: 'clip.mp4', kind: 'file', mtime: 3, size: 30 },
      { path: 'a', name: 'a', kind: 'folder' },
      { path: 'docs/manual.pdf', name: 'manual.pdf', kind: 'file', mtime: 4, size: 40 },
    ]

    expect(mediaRecordsOf(entries)).toEqual([
      { path: 'a/clip.mp4', kind: 'video', mtime: 3, size: 30 },
      { path: 'docs/manual.pdf', kind: 'pdf', mtime: 4, size: 40 },
      { path: 'z.png', kind: 'image', mtime: 2, size: 20 },
    ])
  })

  test('an exact kind, mtime and size match is an external rename', () => {
    const renames = renamedMedia(
      [record('assets/old.png', 123, 50)],
      [record('assets/new.png', 123, 50)],
    )
    expect([...renames]).toEqual([['assets/old.png', 'assets/new.png']])
  })

  test('unique metadata with a changed mtime still pairs by kind and size', () => {
    const renames = renamedMedia(
      [record('assets/old.png', 123, 50)],
      [record('assets/new.png', 999, 50)],
    )
    expect([...renames]).toEqual([['assets/old.png', 'assets/new.png']])
  })

  test('unchanged files, deletions and pure additions are not renames', () => {
    const previous = [
      record('a.png', 1, 10),
      record('deleted.png', 2, 20),
      record('same.png', 3, 30),
    ]
    const current = [
      record('same.png', 3, 30),
      record('added.png', 4, 40),
    ]
    expect([...renamedMedia(previous, current)]).toEqual([])
  })

  test('ambiguous candidates and kind changes are not paired', () => {
    const previous = [record('a.png', 1, 10), record('b.png', 1, 10)]
    const current = [record('c.png', 1, 10)]
    expect([...renamedMedia(previous, current)]).toEqual([])

    expect(
      [...renamedMedia([record('a.png', 1, 10, 'image')], [record('a.pdf', 1, 10, 'pdf')])],
    ).toEqual([])
  })
})
