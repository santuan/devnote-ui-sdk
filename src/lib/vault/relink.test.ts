import type { JSONContent } from '@tiptap/core'
import { describe, expect, test } from 'vitest'
import { relinkVaultReferences, relinkWorkspaceTabs } from './relink'

const body: JSONContent = {
  type: 'doc',
  content: [
    {
      type: 'paragraph',
      content: [
        { type: 'text', text: 'hola ' },
        { type: 'image', attrs: { src: 'assets/old.png', alt: 'old' } },
      ],
    },
    { type: 'vaultFile', attrs: { path: 'clips/old.mp4', kind: 'video' } },
    { type: 'vaultFile', attrs: { path: 'docs/manual.pdf', kind: 'pdf' } },
  ],
}

describe('relinking vault references', () => {
  test('rewrites image src and vaultFile path through the rename map', () => {
    const renames = new Map([
      ['assets/old.png', 'assets/new.png'],
      ['clips/old.mp4', 'media/renamed.mp4'],
    ])
    const result = relinkVaultReferences(body, renames)
    expect(result.changed).toBe(true)
    expect(result.body.content?.[0]?.content?.[1]?.attrs?.src).toBe('assets/new.png')
    expect(result.body.content?.[1]?.attrs?.path).toBe('media/renamed.mp4')
    expect(result.body.content?.[2]?.attrs?.path).toBe('docs/manual.pdf')
    expect(result.body).not.toBe(body)
  })

  test('returns the same document when nothing matches', () => {
    const result = relinkVaultReferences(body, new Map([['other.png', 'x.png']]))
    expect(result.changed).toBe(false)
    expect(result.body).toBe(body)
  })
})

function workspace(notes: string[], activeNoteId: string | null, secondNotes: string[] = []) {
  return {
    id: 'workspace',
    panes: [
      {
        id: 'pane-1',
        notes,
        activeNoteId,
        placement: { kind: 'column' as const, columnId: 'col-1' },
      },
      {
        id: 'pane-2',
        notes: secondNotes,
        activeNoteId: secondNotes[0] ?? null,
        placement: { kind: 'column' as const, columnId: 'col-2' },
      },
    ],
    activePaneId: 'pane-1',
    columns: [
      { id: 'col-1', width: 50 },
      { id: 'col-2', width: 50 },
    ],
    sidebar: 300,
    updatedAt: 10,
  }
}

describe('relinking workspace tabs', () => {
  test('a media tab follows the renamed file and keeps its active place', () => {
    const current = workspace(['note-1', 'vault-file:assets/old.png'], 'vault-file:assets/old.png')
    const next = relinkWorkspaceTabs(
      current,
      new Map([['assets/old.png', 'assets/new.png']]),
      99,
    )
    expect(next).not.toBeNull()
    expect(next!.panes[0]?.notes).toEqual(['note-1', 'vault-file:assets/new.png'])
    expect(next!.panes[0]?.activeNoteId).toBe('vault-file:assets/new.png')
    expect(next!.updatedAt).toBe(99)
  })

  test('nothing matching returns null', () => {
    const current = workspace(['note-1', 'vault-file:assets/old.png'], 'note-1')
    expect(relinkWorkspaceTabs(current, new Map([['other.png', 'x.png']]), 99)).toBeNull()
  })

  test('a tab id collision keeps one tab across panes and repairs the active tab', () => {
    const current = workspace(
      ['vault-file:assets/old.png'],
      'vault-file:assets/old.png',
      ['vault-file:assets/new.png'],
    )
    const next = relinkWorkspaceTabs(
      current,
      new Map([['assets/old.png', 'assets/new.png']]),
      99,
    )
    expect(next!.panes[0]?.notes).toEqual(['vault-file:assets/new.png'])
    expect(next!.panes[1]?.notes).toEqual([])
    expect(next!.panes[1]?.activeNoteId).toBeNull()
  })
})
