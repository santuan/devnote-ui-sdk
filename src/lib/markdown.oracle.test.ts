/**
 * Oracle: a Markdown file is the only shape a note leaves the app in, and the
 * front matter is the only place its identity lives. Two things must hold, or
 * an export/import cycle silently changes the user's notes:
 *
 * - A note written to Markdown and read back is the same note: same id, same
 *   title, same pinned flag, same updated timestamp. The body only loses what
 *   the format documents it loses (leading blank lines, trailing whitespace).
 * - Markdown is a fixpoint after one pass through the editor: serializing,
 *   parsing and serializing again returns the same bytes. The first import may
 *   normalize an arbitrary file; the second must not touch it.
 *
 * Histories stay reconstructible by the arbitrary: only records, arrays,
 * strings, numbers and booleans, no `.map` and no `fc.uuid()` (both fail to
 * take a fixed value back, and a history that cannot shrink cannot be read).
 */
import type { Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import type { AnyExtension } from '@tiptap/core'
import { documentToMarkdown, editorExtensions, markdownToDocument, normalizeBody, withNodeViews } from './editor-document'
import { parseMarkdown, toMarkdown } from './markdown'

const LAW_SAME_NOTE = 'a note read back from Markdown is the same note'
const LAW_FIXPOINT = 'a second pass through Markdown changes nothing'

/** A production call that threw: the law judges the error, never a driver gap. */
type Thrown = { threw: string }

function thrown(error: unknown): Thrown {
  return { threw: error instanceof Error ? error.message : String(error) }
}

function isThrown(value: unknown): value is Thrown {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { threw?: unknown }).threw === 'string'
  )
}

/** JSON with sorted keys, so two structurally equal values compare equal. */
function canon(value: unknown): string {
  return JSON.stringify(value, (_key, inner: unknown) => {
    if (inner && typeof inner === 'object' && !Array.isArray(inner)) {
      const entries = Object.entries(inner as Record<string, unknown>).sort(([a], [b]) =>
        a < b ? -1 : a > b ? 1 : 0,
      )
      return Object.fromEntries(entries)
    }
    return inner
  })
}

// ---------------------------------------------------------------------------
// 1. A note survives the front matter
// ---------------------------------------------------------------------------

type NoteInput = {
  id: string
  title: string
  body: string
  pinned: boolean
  updatedAt: number
}

type ObservedNote = {
  id: string | undefined
  title: string
  body: string
  pinned: boolean
  updatedAt: number
}

/**
 * The format's own promise is normalization, not byte identity: `toMarkdown`
 * trims the end of the body, `parseMarkdown` drops the blank lines that
 * separate it from the front matter, and a text file cannot tell a carriage
 * return in the body from a line ending, so every line ending becomes `\n`.
 */
function expectedBody(body: string): string {
  return body.replace(/\r\n?/g, '\n').trimEnd().replace(/^\n+/, '')
}

function observeNote(source: string): ObservedNote {
  const parsed = parseMarkdown('archivo.md', source)
  return {
    id: parsed.id,
    title: parsed.title,
    body: parsed.body,
    pinned: parsed.pinned,
    updatedAt: parsed.updatedAt,
  }
}

function compareNote(expected: NoteInput, observed: ObservedNote): Verdict | undefined {
  // An empty id is not an id: the parser drops it so the importer mints one.
  const expectedId = expected.id || undefined
  if (observed.id !== expectedId)
    return violation('parsed', 'the note came back with a different id', LAW_SAME_NOTE, {
      actual: observed.id,
      expected: expectedId,
    })
  if (observed.title !== expected.title)
    return violation('parsed', 'the note came back with a different title', LAW_SAME_NOTE, {
      actual: observed.title,
      expected: expected.title,
    })
  if (observed.pinned !== expected.pinned)
    return violation('parsed', 'the note came back unpinned', LAW_SAME_NOTE, {
      actual: observed.pinned,
      expected: expected.pinned,
    })
  if (observed.updatedAt !== expected.updatedAt)
    return violation(
      'parsed',
      'the note came back with a different updated timestamp',
      LAW_SAME_NOTE,
      { actual: observed.updatedAt, expected: expected.updatedAt },
    )
  const body = expectedBody(expected.body)
  if (observed.body !== body)
    return violation(
      'parsed',
      'the body changed beyond the documented normalization',
      LAW_SAME_NOTE,
      { actual: observed.body, expected: body },
    )
  return undefined
}

oracleProperty<NoteInput, true, NoteInput>({
  id: 'markdown.frontMatter',
  law: {
    statement:
      'For every note, writing it to Markdown and reading that same text back returns the same id (an empty id is not an id), the same title, the same pinned flag and the same updated timestamp, and a body identical to the original after the format normalizes it: every line ending becomes \\n, leading blank lines are dropped and trailing whitespace is trimmed.',
    authority:
      'AGENTS.md pins the front matter contract (id, title, pinned, updated) as stable. Decision by santuan (GitHub santuan), 2026-12-10: the exported file is the interchange format, so a note must survive export and import without anybody editing it.',
    limits:
      'The oracle judges parseMarkdown and toMarkdown only. It does not judge the Tiptap serializer (markdown.stability) nor what the persistence layer stored. It does not promise byte identity: a text file cannot tell a carriage return in the body from a line ending, so the format folds every line ending into \\n. Timestamps are whole milliseconds, the only form Date.now and Date.parse produce.',
  },
  owns: ['src/lib/markdown.ts'],
  histories: {
    arbitrary: fc.record({
      id: fc.string({ unit: 'binary', maxLength: 80 }),
      title: fc.string({ unit: 'binary', maxLength: 60 }),
      body: fc.string({ unit: 'binary', maxLength: 120 }),
      pinned: fc.boolean(),
      updatedAt: fc.integer({ min: 0, max: 4_102_444_800_000 }),
    }),
    runs: 60,
    fixedSeeds: [3, 17],
    states: ['empty-id', 'id-with-spaces', 'body-starts-with-a-rule', 'crlf-body'],
    bases: 1,
    constructed: [
      {
        name: 'no-id',
        enters: ['empty-id'],
        build: () => ({
          id: '',
          title: 'Sin id',
          body: 'cuerpo',
          pinned: false,
          updatedAt: 1765000000000,
        }),
      },
      {
        name: 'spaces-around-the-id',
        enters: ['id-with-spaces'],
        build: () => ({
          id: ' nota-con-espacios ',
          title: 'Espacios',
          body: 'cuerpo',
          pinned: false,
          updatedAt: 1765000000000,
        }),
      },
      {
        name: 'body-starts-with-a-rule',
        enters: ['body-starts-with-a-rule'],
        build: () => ({
          id: 'nota-3',
          title: 'Regla',
          body: '---\n\ntexto',
          pinned: false,
          updatedAt: 1765000000000,
        }),
      },
      {
        name: 'carriage-returns',
        enters: ['crlf-body'],
        build: () => ({
          id: 'nota-4',
          title: 'CRLF',
          body: 'linea uno\r\nlinea dos',
          pinned: false,
          updatedAt: 1765000000000,
        }),
      },
    ],
    fixed: [
      {
        name: 'plain',
        history: {
          id: '3f1c2f7a-0000-4000-8000-000000000001',
          title: 'Primera nota',
          body: 'Línea 1\n\nLínea 2 con **negrita**',
          pinned: true,
          updatedAt: 1765000000000,
        },
      },
      {
        name: 'title-with-newline-and-quotes',
        history: {
          id: 'nota-1',
          title: 'linea uno\nlinea dos "x" \\',
          body: 'cuerpo',
          pinned: false,
          updatedAt: 1,
        },
      },
      {
        name: 'title-with-leading-spaces',
        history: {
          id: 'nota-2',
          title: '  espacios alrededor  ',
          body: 'cuerpo',
          pinned: true,
          updatedAt: 1765000000000,
        },
      },
      {
        name: 'id-that-looks-like-front-matter',
        history: {
          id: 'nota\npinned: true',
          title: 'Inyección',
          body: 'cuerpo',
          pinned: false,
          updatedAt: 1765000000000,
        },
      },
      {
        name: 'empty-id-is-not-an-id',
        history: {
          id: '',
          title: 'Sin id',
          body: 'cuerpo',
          pinned: false,
          updatedAt: 1765000000000,
        },
      },
      {
        name: 'id-with-surrounding-spaces',
        history: {
          id: ' nota-con-espacios ',
          title: 'Espacios',
          body: 'cuerpo',
          pinned: false,
          updatedAt: 1765000000000,
        },
      },
      {
        name: 'body-starts-with-a-rule',
        history: {
          id: 'nota-3',
          title: 'Regla',
          body: '---\n\ntexto',
          pinned: false,
          updatedAt: 1765000000000,
        },
      },
    ],
  },
  resolve: (note) => note,
  model: () => true,
  reached: (note) => {
    const states: string[] = []
    if (note.id === '') states.push('empty-id')
    if (note.id !== note.id.trim() && note.id.trim() !== '') states.push('id-with-spaces')
    if (note.body.replace(/\r\n?/g, '\n').replace(/^\n+/, '').startsWith('---')) {
      states.push('body-starts-with-a-rule')
    }
    if (note.body.includes('\r')) states.push('crlf-body')
    return states
  },
  driver: (note, observe) => {
    try {
      observe('parsed', observeNote(toMarkdown(note)))
    } catch (error) {
      observe('parsed', thrown(error))
    }
  },
  check: (note, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(
        observations[0]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW_SAME_NOTE,
      )
    return compareNote(note, observed as ObservedNote) ?? pass
  },
  calibrations: [
    {
      name: 'the title comes back lowercased',
      law: LAW_SAME_NOTE,
      difference: 'a different title',
      history: { fixed: 'plain' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const note = observation.value as ObservedNote
          return {
            checkpoint: observation.checkpoint,
            value: { ...note, title: note.title.toLowerCase() },
          }
        }),
    },
    {
      name: 'the pin is dropped',
      law: LAW_SAME_NOTE,
      difference: 'unpinned',
      history: { fixed: 'plain' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const note = observation.value as ObservedNote
          return { checkpoint: observation.checkpoint, value: { ...note, pinned: false } }
        }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 2. Markdown is a fixpoint after one pass through the editor
// ---------------------------------------------------------------------------

type Passes = { first: string; second: string; document: unknown }

/**
 * A history is the list of blocks that get joined with a blank line. Keeping it
 * a list of plain strings (instead of one joined string) keeps every fixed
 * history reconstructible by the arbitrary, so a failure can shrink.
 */
const STRUCTURED_BLOCKS = [
  '# Título',
  '## Subtítulo',
  '### Tercer nivel',
  '- uno\n- dos',
  '1. uno\n2. dos',
  '- [ ] tarea',
  '> cita',
  '> cita\n> en dos líneas',
  '**negrita** y *cursiva*',
  '`código` en línea',
  '```ts\nconst a = 1\n```',
  '~~~\nsin lenguaje\n~~~',
  '![alt](https://example.com/a.png)',
  '[enlace](https://example.com)',
  'linea uno  \nlinea dos',
  '| A | B |\n| --- | ---: |\n| 1 | 2 |',
  '---',
  '***',
  '',
]

const blockArbitrary = fc.oneof(
  fc.string({ unit: 'binary', maxLength: 120 }),
  fc.constantFrom(...STRUCTURED_BLOCKS),
)

function passes(source: string): Passes {
  const first = documentToMarkdown(markdownToDocument(source))
  const second = documentToMarkdown(markdownToDocument(first))
  return { first, second, document: markdownToDocument(first) }
}

/** The document the format promises for an empty source, stated literally. */
const EMPTY_DOCUMENT = { type: 'doc', content: [{ type: 'paragraph' }] }

oracleProperty<string[], true, string>({
  id: 'markdown.stability',
  law: {
    statement:
      'For every Markdown source, serializing it through the editor, parsing the result and serializing again returns the same bytes, and the parsed document is the same both times.',
    authority:
      'Decision by santuan (GitHub santuan), 2026-12-10: an import writes the note once, so the first pass may normalize an arbitrary file, but a second export/import must not change a byte. Otherwise every import/export cycle drifts the note.',
    limits:
      'The oracle judges the shared editorExtensions list only. It does not judge the SQLite row. It does not claim the first pass is lossless: Markdown the extension list cannot express, a hand-written table for example, is dropped on the first pass, which this law counts as normalization. It only forbids a second pass from changing anything.',
  },
  owns: ['src/lib/editor-document.ts', 'src/lib/editor-extensions.ts'],
  histories: {
    arbitrary: fc.array(blockArbitrary, { minLength: 1, maxLength: 8 }),
    runs: 60,
    fixedSeeds: [2, 9],
    states: ['empty-source', 'fence-inside-fence', 'hard-break'],
    bases: 1,
    constructed: [
      {
        name: 'empty',
        enters: ['empty-source'],
        build: () => [''],
      },
      {
        name: 'fence-inside-a-fence',
        enters: ['fence-inside-fence'],
        build: () => ['```ts\nconst a = 1\n```', '```\notro\n```'],
      },
      {
        name: 'hard-break',
        enters: ['hard-break'],
        build: () => ['linea uno  \nlinea dos'],
      },
    ],
    fixed: [
      { name: 'empty', history: [''] },
      { name: 'paragraph', history: ['Hola', 'mundo'] },
      { name: 'heading-then-list', history: ['# Título', '- uno\n- dos'] },
      {
        name: 'fence-with-fence-inside',
        history: ['```ts\nconst a = 1\n```', '```\notro\n```'],
      },
      { name: 'image', history: ['![alt](https://example.com/a.png)'] },
      { name: 'image-with-title', history: ['![alt](https://example.com/a.png "el título")'] },
      { name: 'nested-list', history: ['- uno\n  - uno bis\n- dos'] },
      { name: 'ordered-inside-bullet', history: ['- uno\n  1. uno bis\n  2. dos bis'] },
      { name: 'hard-break', history: ['linea uno  \nlinea dos'] },
      { name: 'rule', history: ['---'] },
    ],
  },
  resolve: (blocks) => blocks.join('\n\n'),
  model: () => true,
  reached: (source) => {
    const states: string[] = []
    if (source.trim() === '') states.push('empty-source')
    if (source.includes('```') && source.split('```').length > 3) states.push('fence-inside-fence')
    if (source.includes('  \n')) states.push('hard-break')
    return states
  },
  driver: (source, observe) => {
    try {
      observe('first pass', passes(source))
    } catch (error) {
      observe('first pass', thrown(error))
    }
  },
  check: (_source, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(
        observations[0]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW_FIXPOINT,
      )
    const { first, second, document } = observed as Passes
    const documentCanon = canon(document)
    if (_source.trim() === '') {
      const expected = canon(EMPTY_DOCUMENT)
      if (documentCanon !== expected)
        return violation(
          'first pass',
          'an empty source did not parse to the empty document',
          LAW_FIXPOINT,
          { actual: documentCanon, expected },
        )
    } else if (
      typeof document !== 'object' ||
      document === null ||
      (document as { type?: unknown }).type !== 'doc'
    ) {
      return violation(
        'first pass',
        'a non-empty source did not parse to a document',
        LAW_FIXPOINT,
        { actual: documentCanon },
      )
    }
    if (second !== first)
      return violation('second pass', 'the second pass changed the Markdown', LAW_FIXPOINT, {
        actual: second,
        expected: first,
      })
    const again = canon(markdownToDocument(second))
    if (again !== documentCanon)
      return violation('second pass', 'the second pass parsed to a different document', LAW_FIXPOINT)
    return pass
  },
  calibrations: [
    {
      name: 'the second pass appends a paragraph',
      law: LAW_FIXPOINT,
      difference: 'changed the Markdown',
      history: { fixed: 'paragraph' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const result = observation.value as Passes
          return {
            checkpoint: observation.checkpoint,
            value: { ...result, second: `${result.second}\n\nsobra` },
          }
        }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 3. A legacy body becomes a document, and garbage costs only the body
// ---------------------------------------------------------------------------

const LAW_LEGACY = 'a legacy body becomes a document and garbage costs only the body'

type BodyInput = { kind: 'string'; text: string } | { kind: 'json'; value: unknown }
type BodyPlan = { value: unknown }

function bodyPlan(input: BodyInput): BodyPlan {
  return { value: input.kind === 'string' ? input.text : input.value }
}

function isDocument(value: unknown): boolean {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { type?: unknown }).type === 'doc'
  )
}

oracleProperty<BodyInput, true, BodyPlan>({
  id: 'markdown.legacy-body',
  law: {
    statement:
      'For every legacy value, a string becomes the document its Markdown parses to, a `doc` node passes through untouched, and anything else becomes the empty document, so a corrupted row costs the body and never the note.',
    authority:
      'README "The editor" and src/lib/editor-document.ts: bodies written by older builds were Markdown strings and are converted on open by `normalizeBody`; a value that is not a `doc` node becomes one. src/lib/notes-db.ts runs that repair on load.',
    limits:
      'The oracle judges the pure conversion only. It does not judge when the repair runs or what the persistence adapter stored; a string is judged against `markdownToDocument`, the same conversion the app uses.',
  },
  owns: ['src/lib/editor-document.ts'],
  histories: {
    arbitrary: fc.oneof(
      fc.record({
        kind: fc.constant('string' as const),
        text: fc.string({ unit: 'binary', maxLength: 120 }),
      }),
      fc.record({ kind: fc.constant('json' as const), value: fc.jsonValue() }),
    ),
    runs: 50,
    fixedSeeds: [7, 19],
    states: ['legacy-string', 'document', 'garbage'],
    bases: 1,
    constructed: [
      {
        name: 'legacy-string',
        enters: ['legacy-string'],
        build: () => ({ kind: 'string', text: '# Título\n\ntexto' }),
      },
      {
        name: 'a-document',
        enters: ['document'],
        build: () => ({
          kind: 'json',
          value: {
            type: 'doc',
            content: [
              { type: 'paragraph', content: [{ type: 'text', text: 'hola' }] },
            ],
          },
        }),
      },
      {
        name: 'garbage',
        enters: ['garbage'],
        build: () => ({ kind: 'json', value: { hello: 'world' } }),
      },
    ],
    fixed: [{ name: 'legacy-plain', history: { kind: 'string', text: 'Hola' } }],
  },
  resolve: bodyPlan,
  model: () => true,
  reached: (plan) => {
    if (typeof plan.value === 'string') return ['legacy-string']
    if (isDocument(plan.value)) return ['document']
    return ['garbage']
  },
  driver: (plan, observe) => {
    try {
      observe('normalized', canon(normalizeBody(plan.value)))
    } catch (error) {
      observe('normalized', thrown(error))
    }
  },
  check: (plan, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(
        observations[0]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW_LEGACY,
      )
    const expected =
      typeof plan.value === 'string'
        ? canon(markdownToDocument(plan.value))
        : isDocument(plan.value)
          ? canon(plan.value)
          : canon(EMPTY_DOCUMENT)
    if (observed !== expected)
      return violation(
        observations[0]!.checkpoint,
        typeof plan.value === 'string'
          ? 'did not convert the legacy string'
          : isDocument(plan.value)
            ? 'did not keep the document'
            : 'did not fall back to an empty document',
        LAW_LEGACY,
        { actual: observed, expected },
      )
    return pass
  },
  calibrations: [
    {
      name: 'a legacy string becomes empty',
      law: LAW_LEGACY,
      difference: 'did not convert the legacy string',
      history: { constructed: 'legacy-string' },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: canon(EMPTY_DOCUMENT),
        })),
    },
    {
      name: 'a document is dropped',
      law: LAW_LEGACY,
      difference: 'did not keep the document',
      history: { constructed: 'a-document' },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: canon(EMPTY_DOCUMENT),
        })),
    },
    {
      name: 'garbage is kept',
      law: LAW_LEGACY,
      difference: 'did not fall back to an empty document',
      history: { constructed: 'garbage' },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: canon({ hello: 'world' }),
        })),
    },
  ],
})

// ---------------------------------------------------------------------------
// 4. A raw Markdown file parses by its documented front matter
// ---------------------------------------------------------------------------

const LAW_FILE = 'a raw Markdown file parses by its documented front matter'

const RAW_VALUES = [
  '',
  ' ',
  '  x  ',
  '""',
  "''",
  '"hola"',
  "'hola'",
  '"a \\"b\\""',
  "'a''b'",
  'true',
  'false',
  'TRUE',
  '2026-12-12T00:00:00.000Z',
  '"2026-12-12T00:00:00.000Z"',
  'not-a-date',
  '123',
  'null',
  'undefined',
  '"not json"',
  "'unterminated",
  'a: b',
  '# comment',
  '"n1"',
  '"Plan"',
  '"nota\\nlinea"',
  "'Plan''s'",
  '3f1c2f7a',
] as const

const RAW_EXTRAS = ['', '# comment', '  - nested', 'sin dos puntos', ' id: x'] as const

type FileField = { key: 'id' | 'title' | 'pinned' | 'updated'; value: string }
type FileCase = {
  fileName: string
  frontMatter: boolean
  fields: FileField[]
  extra: string[]
  body: string
}

type FilePlan = FileCase

function fileSource(c: FileCase): string {
  // A leading newline keeps a body that happens to start with `---` from being
  // read as front matter; the parser drops leading blank lines from the body.
  if (!c.frontMatter) return `\n${c.body}`
  const lines = [
    ...c.fields.map((field) => `${field.key}: ${field.value}`),
    ...c.extra,
  ]
  return `---\n${lines.join('\n')}\n---\n\n${c.body}`
}

/** The documented rules, written independently of the parser. */
function readRaw(value: string | undefined): string | undefined {
  if (!value) return undefined
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value)
      return typeof parsed === 'string' ? parsed : undefined
    } catch {
      return undefined
    }
  }
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'")
  }
  return value
}

function readRawDate(value: string | undefined): number | undefined {
  const iso = readRaw(value)
  if (!iso) return undefined
  const parsed = Date.parse(iso)
  return Number.isFinite(parsed) ? parsed : undefined
}

type ExpectedFile = {
  id: string | undefined
  title: string
  body: string
  pinned: boolean
  updatedAt: number | undefined
}

function expectedFile(c: FileCase): ExpectedFile {
  const text = fileSource(c).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const fallbackTitle = c.fileName.replace(/\.md$/i, '').trim() || 'Untitled'
  const fields = new Map<string, string>()
  let body = text

  if (text.startsWith('---\n')) {
    const close = /^---[ \t]*$/m.exec(text.slice(4))
    if (close) {
      const end = 4 + close.index
      const raw = text.slice(4, end)
      for (const line of raw.split('\n')) {
        if (!line || line.startsWith('#') || line.startsWith(' ')) continue
        const colon = line.indexOf(':')
        if (colon === -1) continue
        const key = line.slice(0, colon).trim()
        if (key) fields.set(key, line.slice(colon + 1).trim())
      }
      body = text.slice(end + close[0].length)
    }
  }

  return {
    id: readRaw(fields.get('id')) || undefined,
    title: readRaw(fields.get('title')) ?? fallbackTitle,
    body: body.replace(/^\n+/, '').replace(/\s+$/, ''),
    pinned: fields.get('pinned') === 'true',
    updatedAt: readRawDate(fields.get('updated')),
  }
}

type FileObservation = {
  id: string | undefined
  title: string
  body: string
  pinned: boolean
  updatedAt: number | null
  fresh: boolean
}

oracleProperty<FileCase, true, FilePlan>({
  id: 'markdown.raw-file',
  law: {
    statement:
      'For every raw Markdown file and file name, parsing it never throws: the id and title come from the front matter after the documented unquoting (an empty id is not an id, and a missing title falls back to the file name without `.md`, or `Untitled`), `pinned` is true exactly when the value is `true`, `updated` is the parsed date when it is valid and a timestamp between the call boundaries otherwise, and the body is the text after a closing delimiter with line endings folded, leading blank lines dropped and trailing whitespace trimmed.',
    authority:
      'AGENTS.md pins the front matter contract (`id`, `title`, `pinned`, `updated`) as stable; src/lib/markdown.test.ts documents the accepted shapes (unquoted legacy ids, empty ids, an unclosed opener as body, unknown keys ignored), and src/lib/markdown.ts holds the parser that import uses for a bare file and for zip entries.',
    limits:
      'The oracle judges `parseMarkdown` only. It does not judge the Tiptap body content, the slug of the file name, or the exact instant of the invalid-date fallback, which it only bounds with the call window.',
  },
  owns: ['src/lib/markdown.ts'],
  histories: {
    arbitrary: fc.record({
      fileName: fc.string({ minLength: 1, maxLength: 20 }),
      frontMatter: fc.boolean(),
      fields: fc.uniqueArray(
        fc.record({
          key: fc.constantFrom('id', 'title', 'pinned', 'updated'),
          value: fc.constantFrom(...RAW_VALUES),
        }),
        { selector: (field) => field.key, maxLength: 4 },
      ),
      extra: fc.array(fc.constantFrom(...RAW_EXTRAS), { maxLength: 3 }),
      body: fc.string({ unit: 'binary', maxLength: 80 }),
    }),
    runs: 60,
    fixedSeeds: [23, 41],
    states: ['with-front-matter', 'without-front-matter', 'quoted-values', 'invalid-date', 'ignored-lines'],
    bases: 1,
    constructed: [
      {
        name: 'with-front-matter',
        enters: ['with-front-matter'],
        build: () => ({
          fileName: 'nota.md',
          frontMatter: true,
          fields: [
            { key: 'id', value: '"n1"' },
            { key: 'title', value: '"Plan"' },
            { key: 'pinned', value: 'true' },
            { key: 'updated', value: '"2026-12-12T00:00:00.000Z"' },
          ],
          extra: [],
          body: 'cuerpo',
        }),
      },
      {
        name: 'without-front-matter',
        enters: ['without-front-matter'],
        build: () => ({
          fileName: 'mi-nota.md',
          frontMatter: false,
          fields: [],
          extra: [],
          body: 'Hola\n\nmundo',
        }),
      },
      {
        name: 'quoted-values',
        enters: ['quoted-values'],
        build: () => ({
          fileName: 'x.md',
          frontMatter: true,
          fields: [
            { key: 'id', value: '"nota\\nlinea"' },
            { key: 'title', value: "'Plan''s'" },
          ],
          extra: [],
          body: 'cuerpo',
        }),
      },
      {
        name: 'invalid-date',
        enters: ['invalid-date'],
        build: () => ({
          fileName: 'x.md',
          frontMatter: true,
          fields: [{ key: 'updated', value: 'not-a-date' }],
          extra: [],
          body: 'cuerpo',
        }),
      },
      {
        name: 'ignored-lines',
        enters: ['ignored-lines'],
        build: () => ({
          fileName: 'x.md',
          frontMatter: true,
          fields: [{ key: 'id', value: '"n1"' }],
          extra: ['# comment', '  - nested', ' id: x'],
          body: 'cuerpo',
        }),
      },
    ],
    fixed: [
      {
        name: 'legacy-unquoted-id',
        history: {
          fileName: 'x.md',
          frontMatter: true,
          fields: [
            { key: 'id', value: '3f1c2f7a' },
            { key: 'pinned', value: 'false' },
          ],
          extra: [],
          body: 'cuerpo',
        },
      },
    ],
  },
  resolve: (history) => history,
  model: () => true,
  reached: (c) => {
    const states = new Set<string>()
    if (!c.frontMatter) states.add('without-front-matter')
    if (c.fields.some((field) => field.value.startsWith('"') || field.value.startsWith("'"))) {
      states.add('quoted-values')
    }
    if (c.fields.some((field) => field.key === 'updated' && field.value === 'not-a-date')) {
      states.add('invalid-date')
    }
    if (c.extra.some((line) => line.startsWith('#') || line.startsWith(' '))) {
      states.add('ignored-lines')
    }
    if (c.frontMatter) states.add('with-front-matter')
    return states
  },
  driver: (c, observe) => {
    const expectedDate = c.frontMatter
      ? readRawDate(c.fields.find((field) => field.key === 'updated')?.value)
      : undefined
    const before = Date.now()
    try {
      const parsed = parseMarkdown(c.fileName, fileSource(c))
      const after = Date.now()
      observe('parsed', {
        id: parsed.id,
        title: parsed.title,
        body: parsed.body,
        pinned: parsed.pinned,
        // A clock reading is not data a replay can reproduce: record the exact
        // date only when the file supplies it, and a relation otherwise.
        updatedAt: expectedDate === undefined ? null : parsed.updatedAt,
        fresh:
          expectedDate === undefined &&
          parsed.updatedAt >= before &&
          parsed.updatedAt <= after,
      })
    } catch (error) {
      observe('parsed', thrown(error))
    }
  },
  check: (c, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(
        observations[0]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW_FILE,
      )
    const got = observed as FileObservation
    const expected = expectedFile(c)
    if (got.id !== expected.id)
      return violation(observations[0]!.checkpoint, 'changed the id', LAW_FILE, {
        actual: got.id,
        expected: expected.id,
      })
    if (got.title !== expected.title)
      return violation(observations[0]!.checkpoint, 'changed the title', LAW_FILE, {
        actual: got.title,
        expected: expected.title,
      })
    if (got.pinned !== expected.pinned)
      return violation(observations[0]!.checkpoint, 'lost the pin', LAW_FILE, {
        actual: got.pinned,
        expected: expected.pinned,
      })
    if (got.body !== expected.body)
      return violation(observations[0]!.checkpoint, 'changed the body', LAW_FILE, {
        actual: got.body,
        expected: expected.body,
      })
    if (expected.updatedAt !== undefined) {
      if (got.updatedAt !== expected.updatedAt)
        return violation(
          observations[0]!.checkpoint,
          'changed the updated timestamp',
          LAW_FILE,
          { actual: got.updatedAt, expected: expected.updatedAt },
        )
    } else if (!got.fresh) {
      return violation(
        observations[0]!.checkpoint,
        'the invalid date did not fall back to now',
        LAW_FILE,
        { actual: got.updatedAt },
      )
    }
    return pass
  },
  calibrations: [
    {
      name: 'the title is lowercased',
      law: LAW_FILE,
      difference: 'changed the title',
      history: { constructed: 'with-front-matter' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (isThrown(observation.value)) return observation
          const got = observation.value as FileObservation
          return { ...observation, value: { ...got, title: got.title.toLowerCase() } }
        }),
    },
    {
      name: 'the pin is dropped',
      law: LAW_FILE,
      difference: 'lost the pin',
      history: { constructed: 'with-front-matter' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (isThrown(observation.value)) return observation
          const got = observation.value as FileObservation
          return { ...observation, value: { ...got, pinned: false } }
        }),
    },
    {
      name: 'the quotes stay in the id',
      law: LAW_FILE,
      difference: 'changed the id',
      history: { constructed: 'quoted-values' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (isThrown(observation.value)) return observation
          const got = observation.value as FileObservation
          return { ...observation, value: { ...got, id: 'nota' } }
        }),
    },
    {
      name: 'an invalid date is not now',
      law: LAW_FILE,
      difference: 'did not fall back to now',
      history: { constructed: 'invalid-date' },
      corrupt: (trace) =>
        trace.map((observation) => {
          if (isThrown(observation.value)) return observation
          const got = observation.value as FileObservation
          return { ...observation, value: { ...got, fresh: false } }
        }),
    },
  ],
})

// ---------------------------------------------------------------------------
// 5. Every supported construct survives one pass through the editor
// ---------------------------------------------------------------------------

const LAW_CONSTRUCT = 'a supported construct survives one pass through the editor'

const CONSTRUCTS = {
  heading: { md: '# Título', markers: ['# '] },
  bullet: { md: '- uno\n- dos', markers: ['- '] },
  ordered: { md: '1. uno\n2. dos', markers: ['1. '] },
  code: { md: '```ts\nconst a = 1\n```', markers: ['```'] },
  image: { md: '![alt](https://example.com/a.png)', markers: ['!['] },
  inline: {
    md: '**negrita** y [enlace](https://example.com)',
    markers: ['**', ']('],
  },
  table: {
    md: '| A | B |\n| --- | --- |\n| 1 | 2 |',
    markers: ['| ', '| ---'],
  },
} as const

type ConstructName = keyof typeof CONSTRUCTS
const CONSTRUCT_NAMES = Object.keys(CONSTRUCTS) as ConstructName[]

type ConstructHistory = { names: ConstructName[] }
type ConstructPlan = { names: ConstructName[] }

oracleProperty<ConstructHistory, true, ConstructPlan>({
  id: 'markdown.constructs',
  law: {
    statement:
      'For every set of supported Markdown constructs, serializing the source through the editor and parsing it back leaves each construct visible in the output: the heading marker, the list markers, the code fence, the image marker and the inline emphasis and link markers.',
    authority:
      'AGENTS.md: the Tiptap editor and the Markdown manager share one `editorExtensions` list, so what the editor can create the manager serializes. src/lib/editor-extensions.ts owns the shared list; src/lib/editor-document.ts owns the Markdown manager that reads it. README "The editor" documents that the body is Markdown only at the edge; `markdown.stability` owns byte stability and this law owns that supported constructs survive.',
    limits:
      'The oracle judges the selected constructs from `editorExtensions` only. It does not promise byte identity, and unsupported syntax may be normalized away by the first pass.',
  },
  owns: ['src/lib/editor-document.ts', 'src/lib/editor-extensions.ts'],
  histories: {
    arbitrary: fc.record({
      names: fc.uniqueArray(fc.constantFrom(...CONSTRUCT_NAMES), {
        minLength: 1,
        maxLength: CONSTRUCT_NAMES.length,
      }),
    }),
    runs: 40,
    fixedSeeds: [13, 29],
    states: CONSTRUCT_NAMES,
    bases: 1,
    constructed: CONSTRUCT_NAMES.map((name) => ({
      name: `only-${name}`,
      enters: [name],
      build: () => ({ names: [name] }),
    })),
    fixed: [{ name: 'heading-and-list', history: { names: ['heading', 'bullet'] } }],
  },
  resolve: (history) => history,
  model: () => true,
  reached: (plan) => plan.names,
  driver: (plan, observe) => {
    const source = plan.names.map((name) => CONSTRUCTS[name].md).join('\n\n')
    try {
      observe('serialized', documentToMarkdown(markdownToDocument(source)))
    } catch (error) {
      observe('serialized', thrown(error))
    }
  },
  check: (plan, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(
        observations[0]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW_CONSTRUCT,
      )
    const output = observed as string
    for (const name of plan.names) {
      for (const marker of CONSTRUCTS[name].markers) {
        if (!output.includes(marker))
          return violation(
            observations[0]!.checkpoint,
            `lost the ${name} construct`,
            LAW_CONSTRUCT,
            { actual: output },
          )
      }
    }
    return pass
  },
  calibrations: [
    {
      name: 'a heading is dropped',
      law: LAW_CONSTRUCT,
      difference: 'lost the heading construct',
      history: { constructed: 'only-heading' },
      corrupt: (trace) => trace.map((observation) => ({ ...observation, value: 'Título' })),
    },
    {
      name: 'an image is dropped',
      law: LAW_CONSTRUCT,
      difference: 'lost the image construct',
      history: { constructed: 'only-image' },
      corrupt: (trace) =>
        trace.map((observation) => ({
          ...observation,
          value: String(observation.value).replace('![', ''),
        })),
    },
  ],
})

// ---------------------------------------------------------------------------
// 6. The node views replace the plain code block and image and nothing else
// ---------------------------------------------------------------------------

const LAW_NODE_VIEWS =
  'the node views replace the plain code block and image and nothing else'

type NodeViewPlan = { codeBlock: AnyExtension; image: AnyExtension }

type NodeViews = {
  names: string[]
  replaced: number
  unchanged: boolean
  codeBlockIndex: number
  imageIndex: number
}

oracleProperty<{ codeBlock: string; image: string }, true, NodeViewPlan>({
  id: 'editor.node-views',
  law: {
    statement:
      'For every code block and image extension, `withNodeViews` returns the same extension list with exactly those extensions in the place of the plain entries, every other entry unchanged by reference, and the names of the list unchanged.',
    authority:
      'src/lib/editor-extensions.ts: both extensions keep their names so Markdown serialization stays the one the manager knows, and the editor swaps each plain node for its node-view one. AGENTS.md requires the shared `editorExtensions` list.',
    limits:
      'The oracle judges the mapping over the real `editorExtensions` list only. It does not judge the rendered node views or ProseMirror events.',
  },
  owns: ['src/lib/editor-extensions.ts'],
  histories: {
    arbitrary: fc.record({
      codeBlock: fc.constant('codeBlock'),
      image: fc.constant('image'),
    }),
    runs: 20,
    fixedSeeds: [17],
    states: ['node-view-extensions'],
    bases: 1,
    constructed: [
      {
        name: 'node-view-extensions',
        enters: ['node-view-extensions'],
        build: () => ({ codeBlock: 'codeBlock', image: 'image' }),
      },
    ],
    fixed: [
      {
        codeBlock: 'codeBlock',
        image: 'image',
        history: { codeBlock: 'codeBlock', image: 'image' },
      },
    ],
  },
  resolve: (history) => ({
    codeBlock: { name: history.codeBlock } as unknown as AnyExtension,
    image: { name: history.image } as unknown as AnyExtension,
  }),
  model: () => true,
  reached: () => ['node-view-extensions'],
  driver: (plan, observe) => {
    try {
      const result = withNodeViews(plan)
      if (!Array.isArray(result)) {
        observe('extensions', { missing: true })
        return
      }
      const view: NodeViews = {
        names: result.map((extension) => extension.name),
        replaced: result.filter(
          (extension) => extension === plan.codeBlock || extension === plan.image,
        ).length,
        unchanged: editorExtensions.every((extension, index) =>
          extension.name === 'codeBlock' || extension.name === 'image'
            ? true
            : result[index] === extension,
        ),
        codeBlockIndex: result.findIndex((extension) => extension === plan.codeBlock),
        imageIndex: result.findIndex((extension) => extension === plan.image),
      }
      observe('extensions', view)
    } catch (error) {
      observe('extensions', thrown(error))
    }
  },
  check: (_plan, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(
        observations[0]!.checkpoint,
        `production threw: ${observed.threw}`,
        LAW_NODE_VIEWS,
      )
    if (typeof observed !== 'object' || observed === null || !('names' in observed))
      return violation(
        observations[0]!.checkpoint,
        'the extension list was not returned',
        LAW_NODE_VIEWS,
      )
    const view = observed as NodeViews
    const expectedNames = editorExtensions.map((extension) => extension.name)
    if (JSON.stringify(view.names) !== JSON.stringify(expectedNames))
      return violation(
        observations[0]!.checkpoint,
        'changed the extension list',
        LAW_NODE_VIEWS,
        { actual: view.names, expected: expectedNames },
      )
    if (view.replaced !== 2)
      return violation(
        observations[0]!.checkpoint,
        'did not install the node views',
        LAW_NODE_VIEWS,
        { actual: view.replaced, expected: 2 },
      )
    if (!view.unchanged)
      return violation(
        observations[0]!.checkpoint,
        'changed an extension it was not replacing',
        LAW_NODE_VIEWS,
      )
    const codeBlockIndex = editorExtensions.findIndex(
      (extension) => extension.name === 'codeBlock',
    )
    const imageIndex = editorExtensions.findIndex((extension) => extension.name === 'image')
    if (view.codeBlockIndex !== codeBlockIndex || view.imageIndex !== imageIndex)
      return violation(
        observations[0]!.checkpoint,
        'put a node view in another place',
        LAW_NODE_VIEWS,
        {
          actual: [view.codeBlockIndex, view.imageIndex],
          expected: [codeBlockIndex, imageIndex],
        },
      )
    return pass
  },
  calibrations: [
    {
      name: 'a node view is not installed',
      law: LAW_NODE_VIEWS,
      difference: 'did not install the node views',
      history: { constructed: 'node-view-extensions' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const view = observation.value as NodeViews
          return { ...observation, value: { ...view, replaced: 1 } }
        }),
    },
    {
      name: 'the list is reordered',
      law: LAW_NODE_VIEWS,
      difference: 'changed the extension list',
      history: { constructed: 'node-view-extensions' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const view = observation.value as NodeViews
          return {
            ...observation,
            value: { ...view, names: [...view.names].reverse() },
          }
        }),
    },
  ],
})
