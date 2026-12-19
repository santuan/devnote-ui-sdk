import { describe, expect, test } from 'vitest'
import { documentToMarkdown, markdownToDocument } from './editor-document'
import { parseMarkdown, slugify, toMarkdown, uniqueFileName } from './markdown'

const note = {
  id: '3f1c2f7a-0000-4000-8000-000000000001',
  title: 'Primera nota: ¿qué? "comillas" \\ y barra',
  body: 'Línea 1\n\nLínea 2 con **negrita**',
  pinned: true,
  updatedAt: 1765000000000,
}

describe('markdown front matter', () => {
  test('round trip preserves every field', () => {
    const parsed = parseMarkdown('archivo.md', toMarkdown(note))
    expect(parsed.id).toBe(note.id)
    expect(parsed.title).toBe(note.title)
    expect(parsed.pinned).toBe(true)
    expect(parsed.updatedAt).toBe(note.updatedAt)
    expect(parsed.body).toBe(note.body)
  })

  test('an unpinned and empty body survive', () => {
    const parsed = parseMarkdown('x.md', toMarkdown({ ...note, pinned: false, body: '' }))
    expect(parsed.pinned).toBe(false)
    expect(parsed.body).toBe('')
  })

  // Regression: an imported file can carry any id, and the export used to write
  // it bare, so a line break in it injected a front matter line on re-import.
  test('an id that looks like front matter survives', () => {
    const parsed = parseMarkdown('x.md', toMarkdown({ ...note, id: 'nota\npinned: false' }))
    expect(parsed.id).toBe('nota\npinned: false')
    expect(parsed.pinned).toBe(note.pinned)
  })

  test('an id with surrounding spaces survives', () => {
    expect(parseMarkdown('x.md', toMarkdown({ ...note, id: ' nota ' })).id).toBe(' nota ')
  })

  // Files exported before the id was quoted stay readable.
  test('an unquoted id from an older export still parses', () => {
    const parsed = parseMarkdown('x.md', '---\nid: 3f1c2f7a\npinned: false\n---\n\ncuerpo')
    expect(parsed.id).toBe('3f1c2f7a')
  })

  // An empty id is not an id: two files carrying `id: ""` used to import with
  // the same key, so the second one collided instead of being a new note.
  test('an empty id means the file has no id', () => {
    expect(parseMarkdown('x.md', '---\nid: ""\n---\n\ncuerpo').id).toBeUndefined()
    expect(parseMarkdown('x.md', '---\nid:\n---\n\ncuerpo').id).toBeUndefined()
  })

  // Documented normalization: a text file cannot tell a carriage return in the
  // body from a line ending, so every line ending becomes \n.
  test('a carriage return inside the body becomes a newline', () => {
    expect(parseMarkdown('x.md', toMarkdown({ ...note, body: 'a\rb' })).body).toBe('a\nb')
  })

  test('a file with no front matter takes its title from the file name', () => {
    const parsed = parseMarkdown('mi-nota.md', 'Hola\n\nmundo')
    expect(parsed.title).toBe('mi-nota')
    expect(parsed.body).toBe('Hola\n\nmundo')
    expect(parsed.pinned).toBe(false)
    expect(parsed.id).toBeUndefined()
  })

  test('a caller-supplied fallback date replaces the clock for a file without an updated field', () => {
    expect(parseMarkdown('mi-nota.md', 'Hola', 1234).updatedAt).toBe(1234)
    const stamped = toMarkdown(note)
    expect(parseMarkdown('x.md', stamped, 1234).updatedAt).toBe(note.updatedAt)
  })

  test('an unclosed front matter opener is treated as body', () => {
    const parsed = parseMarkdown('x.md', '---\ntitle: roto\nsin cierre')
    expect(parsed.body).toBe('---\ntitle: roto\nsin cierre')
  })

  test('CRLF files parse the same', () => {
    const md = toMarkdown(note).replace(/\n/g, '\r\n')
    expect(parseMarkdown('x.md', md)).toEqual(parseMarkdown('x.md', toMarkdown(note)))
  })

  test('a body that starts with a horizontal rule is kept', () => {
    const parsed = parseMarkdown('x.md', toMarkdown({ ...note, body: '---\n\ntexto' }))
    expect(parsed.body).toBe('---\n\ntexto')
  })

  test('a closing delimiter is a whole line, not a prefix', () => {
    const parsed = parseMarkdown('x.md', '---\ntitle: not front matter\n----\nbody')

    expect(parsed.title).toBe('x')
    expect(parsed.body).toBe('---\ntitle: not front matter\n----\nbody')
  })

  test('trailing spaces on the closing delimiter are accepted', () => {
    const parsed = parseMarkdown('x.md', '---\ntitle: Plan\n---   \n\nbody')

    expect(parsed.title).toBe('Plan')
    expect(parsed.body).toBe('body')
  })

  test('an unusable timestamp exports as the epoch instead of throwing', () => {
    const markdown = toMarkdown({ ...note, updatedAt: Number.NaN })

    expect(() => parseMarkdown('x.md', markdown)).not.toThrow()
    expect(parseMarkdown('x.md', markdown).updatedAt).toBe(0)
  })

  test('unknown keys and nested values are ignored, not fatal', () => {
    const md = '---\ntitle: Con props\ntags:\n  - uno\n---\n\ncuerpo'
    const parsed = parseMarkdown('x.md', md)
    expect(parsed.title).toBe('Con props')
    expect(parsed.body).toBe('cuerpo')
  })

  test('an invalid updated date falls back to now', () => {
    const before = Date.now()
    const parsed = parseMarkdown('x.md', '---\nupdated: not-a-date\n---\n\ncuerpo')
    expect(parsed.updatedAt).toBeGreaterThanOrEqual(before)
  })
})

describe('tables', () => {
  test('a GFM table parses into table nodes and serializes back as GFM', () => {
    const source = '| Nombre | Edad |\n| --- | ---: |\n| Ana | 30 |'
    const document = markdownToDocument(source)
    const table = document.content?.[0]

    expect(table?.type).toBe('table')
    expect(table?.content?.[0]?.content?.map((cell) => cell.type)).toEqual([
      'tableHeader',
      'tableHeader',
    ])
    expect(table?.content?.[0]?.content?.[1]?.attrs).toMatchObject({ align: 'right' })
    expect(table?.content?.[1]?.content?.map((cell) => cell.type)).toEqual([
      'tableCell',
      'tableCell',
    ])
    expect(table?.content?.[1]?.content?.[1]?.attrs).toMatchObject({ align: 'right' })

    const markdown = documentToMarkdown(document)
    expect(markdown.startsWith('|')).toBe(true)
    expect(markdown).toMatch(/\| -{3,} \|/)
    expect(markdown).toContain('---:')
    expect(markdownToDocument(markdown)).toEqual(document)
  })

  test('a table between paragraphs keeps one blank line on each side', () => {
    const source = 'Antes\n\n| A | B |\n| --- | --- |\n| 1 | 2 |\n\nDespués'

    expect(documentToMarkdown(markdownToDocument(source))).toBe(
      'Antes\n\n| A   | B   |\n| --- | --- |\n| 1   | 2   |\n\nDespués',
    )
  })

  test('left, center and right column alignment survive a round trip', () => {
    const source = '| A | B | C |\n| :--- | :---: | ---: |\n| 1 | 2 | 3 |'
    const document = markdownToDocument(source)
    const cells = document.content?.[0]?.content?.[0]?.content ?? []

    expect(cells.map((cell) => cell.attrs?.align)).toEqual(['left', 'center', 'right'])
    expect(markdownToDocument(documentToMarkdown(document))).toEqual(document)
  })
})

describe('code block titles', () => {
  const codeDocument = (attrs: Record<string, unknown>, text = 'const a = 1') => ({
    type: 'doc',
    content: [{ type: 'codeBlock', attrs, content: [{ type: 'text', text }] }],
  })
  const firstAttrs = (markdown: string) =>
    markdownToDocument(markdown).content![0]!.attrs as Record<string, unknown>

  test('a title travels in the fence info string and comes back as the basename', () => {
    const markdown = documentToMarkdown(codeDocument({ language: 'ts', title: 'main' }))

    expect(markdown).toBe('```ts title="main.ts"\nconst a = 1\n```')
    expect(firstAttrs(markdown)).toMatchObject({ language: 'ts', title: 'main' })
  })

  test('a code block without a title serializes exactly as before', () => {
    const markdown = documentToMarkdown(codeDocument({ language: 'ts', title: '' }))

    expect(markdown).toBe('```ts\nconst a = 1\n```')
    expect(firstAttrs('```ts\nconst a = 1\n```')).toMatchObject({
      language: 'ts',
      title: '',
    })
  })

  test('a title with quotes and backslashes survives the round trip', () => {
    const title = 'a"b\\c'
    const markdown = documentToMarkdown(codeDocument({ language: 'ts', title }))

    expect(markdown).toContain('title="')
    expect(markdown.split('\n')).toHaveLength(3)
    expect(firstAttrs(markdown).title).toBe(title)
  })

  test('a title with spaces and non-Latin text stays one quoted token', () => {
    const title = '訊息 名'
    const markdown = documentToMarkdown(codeDocument({ language: 'ts', title }))

    expect(firstAttrs(markdown).title).toBe(title)
  })

  test('the extension of the language is what the stored title strips', () => {
    const markdown = documentToMarkdown(codeDocument({ language: 'python', title: 'app' }))

    expect(markdown).toBe('```python title="app.py"\nconst a = 1\n```')
    expect(firstAttrs(markdown).title).toBe('app')
  })

  test('a language with no natural extension falls back to txt', () => {
    const markdown = documentToMarkdown(codeDocument({ language: 'brainfuck', title: 'main' }))

    expect(markdown).toBe('```brainfuck title="main.txt"\nconst a = 1\n```')
    expect(firstAttrs(markdown).title).toBe('main')
  })

  test('a title on a fence with no language is still carried', () => {
    const markdown = documentToMarkdown(codeDocument({ language: null, title: 'main' }))

    expect(markdown).toBe('```title="main.txt"\nconst a = 1\n```')
    expect(firstAttrs(markdown)).toMatchObject({ language: null, title: 'main' })
  })
})

describe('file names', () => {
  test('slugify strips accents, punctuation and case', () => {
    expect(slugify('¿Qué pasó con la API?')).toBe('que-paso-con-la-api')
  })

  test('slugify never returns an empty name', () => {
    expect(slugify('¿?')).toBe('note')
  })

  test('slugify never returns a Windows reserved device name', () => {
    expect(slugify('CON')).toBe('con-note')
    expect(slugify('nul')).toBe('nul-note')
    expect(slugify('Com1 report')).toBe('com1-report')
    expect(slugify('console')).toBe('console')
  })

  test('unique names do not collide', () => {
    const taken = new Set<string>()
    expect(uniqueFileName('Nota', taken)).toBe('nota.md')
    expect(uniqueFileName('Nota', taken)).toBe('nota-2.md')
    expect(uniqueFileName('nota', taken)).toBe('nota-3.md')
  })
})
