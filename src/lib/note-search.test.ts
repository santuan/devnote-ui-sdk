import type { JSONContent } from '@tiptap/core'
import { describe, expect, test } from 'vitest'
import type { Folder } from './note-tree'
import { noteText, searchNotes } from './note-search'
import type { Note } from './notes-db'

function doc(...blocks: JSONContent[]): JSONContent {
  return { type: 'doc', content: blocks }
}

function paragraph(text: string): JSONContent {
  return { type: 'paragraph', content: text ? [{ type: 'text', text }] : [] }
}

function note(id: string, title: string, text = '', extra: Partial<Note> = {}): Note {
  return {
    id,
    title,
    body: doc(...(text ? [paragraph(text)] : [])),
    pinned: false,
    updatedAt: 0,
    ...extra,
  }
}

function folder(id: string, name: string, parentId: string | null = null): Folder {
  return { id, name, parentId, order: 0, createdAt: 0 }
}

describe('noteText', () => {
  test('joins block text, contiguous marks and image alt text', () => {
    const body = doc(
      {
        type: 'paragraph',
        content: [
          { type: 'text', text: 'Hello ', marks: [{ type: 'bold' }] },
          { type: 'text', text: 'world' },
        ],
      },
      { type: 'codeBlock', content: [{ type: 'text', text: 'const x = 1' }] },
      { type: 'image', attrs: { alt: 'diagram' } },
    )

    expect(noteText(body)).toBe('Hello world const x = 1 diagram')
  })

  test('reads an empty or missing body as no text', () => {
    expect(noteText(undefined)).toBe('')
    expect(noteText(doc())).toBe('')
    expect(noteText(paragraph(''))).toBe('')
  })
})

describe('searchNotes', () => {
  test('an empty query lists every note in its input order without snippets', () => {
    const notes = [note('b', 'Beta'), note('a', 'Alpha')]

    const matches = searchNotes(notes, [], '   ')

    expect(matches.map((match) => match.id)).toEqual(['b', 'a'])
    expect(matches.every((match) => match.snippet === null)).toBe(true)
  })

  test('a match carries its folder path', () => {
    const folders = [folder('f', 'Projects'), folder('g', 'Archive', 'f')]
    const notes = [note('n', 'Plan', '', { folderId: 'g' })]

    expect(searchNotes(notes, folders, 'plan')).toEqual([
      { id: 'n', title: 'Plan', path: 'Projects / Archive', snippet: null },
    ])
  })

  test('title matches outrank body matches, and a title prefix wins', () => {
    const notes = [
      note('body', 'Unrelated', 'The roadmap for next year'),
      note('contains', 'Next year roadmap'),
      note('prefix', 'Roadmap notes'),
      note('exact', 'Roadmap'),
    ]

    expect(searchNotes(notes, [], 'roadmap').map((match) => match.id)).toEqual([
      'exact',
      'prefix',
      'contains',
      'body',
    ])
  })

  test('a body match is case and accent insensitive and returns a snippet around the phrase', () => {
    const text =
      'Antes de empezar, revisa el Resúmen anual con calma y luego sigue con los pendientes del trimestre.'
    const notes = [note('n', 'Notas', text)]

    const matches = searchNotes(notes, [], 'resumen')

    expect(matches).toHaveLength(1)
    expect(matches[0]!.snippet).toContain('Resúmen anual')
    expect(matches[0]!.snippet).toMatch(/…/)
  })

  test('every query term must appear across the title and body', () => {
    const notes = [
      note('both', 'Project plan', 'Budget for next year'),
      note('title-only', 'Project plan'),
      {
        ...note('body-only', 'Notes', 'Budget plan for next year'),
        body: doc(paragraph('Budget plan for next year')),
      },
      note('none', 'Notes', 'Nothing relevant here'),
    ]

    const matches = searchNotes(notes, [], 'project budget')

    expect(matches.map((match) => match.id)).toEqual(['both'])
    expect(matches[0]!.snippet).toContain('Budget for next year')
  })

  test('a title matches as a fuzzy subsequence when no term matches directly', () => {
    const notes = [note('n', 'Meeting notes'), note('x', 'Other')]

    expect(searchNotes(notes, [], 'mtg').map((match) => match.id)).toEqual(['n'])
  })

  test('returns no matches when a term appears nowhere', () => {
    expect(searchNotes([note('n', 'Notes', 'Plain text')], [], 'zebra')).toEqual([])
  })
})
