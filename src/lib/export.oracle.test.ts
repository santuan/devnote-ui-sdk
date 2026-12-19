/**
 * Oracle: a vault survives a zip export and import.
 *
 * Export is the only file the app hands to the user, so a note must come back
 * from it with the same identity the front matter carries (`id`, `title`,
 * `pinned`, `updated`) and the same body after the editor's documented pass.
 * Import never uses the file name as identity, and duplicate titles only choose
 * file names, never merge two notes. A bare `.md` file goes through the same
 * parser, and the manifest names the format, version and note count.
 *
 * Observations record the imported notes by their public fields and the body
 * document, never the zip bytes as such; the manifest is observed only by the
 * fields the format promises.
 *
 * The oracle judges the pure export/import functions only. It does not judge
 * the download, the file picker, the hydrated DOM, or the UI merge that skips an
 * id already in the database.
 */
import type { Observation, Verdict } from '@tanstack/oracles'
import { oracleProperty, pass, violation } from '@tanstack/oracles'
import fc from 'fast-check'
import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { documentToMarkdown, markdownToDocument } from './editor-document'
import { exportNotes, importNotes, type ImportedNote } from './export'
import { parseMarkdown } from './markdown'
import type { Note } from './notes-db'

const LAW_EXPORT = 'a vault survives a zip export and import'

const BODIES = [
  '',
  'Hola',
  '# Título\n\ntexto',
  '- uno\n- dos',
  '![alt](https://example.com/a.png)',
  'texto con **negrita**',
] as const

/**
 * Bare-file sources carry a valid `updated` so two parses in one history agree:
 * an absent or invalid date reads the clock, which a replay cannot reproduce.
 */
const FILE_SOURCES = [
  '---\nid: "n1"\npinned: true\nupdated: "2026-12-12T00:00:00.000Z"\n---\n\nHola',
  '---\nid: "n2"\nupdated: "2026-12-12T00:00:00.000Z"\n---\n\nmundo',
] as const

const ZIP_VISIBLE = { path: 'sub/nota.md', source: FILE_SOURCES[0] }
const ZIP_HIDDEN = [
  { path: '.oculta/oculta.md', source: FILE_SOURCES[1] },
  { path: 'sub/.oculta/oculta.md', source: FILE_SOURCES[1] },
  { path: '.oculta.md', source: FILE_SOURCES[1] },
]
const ZIP_VISIBLE_ONLY = [ZIP_VISIBLE]
const ZIP_WITH_HIDDEN = [
  ZIP_VISIBLE,
  ...ZIP_HIDDEN,
  { path: 'readme.txt', source: 'no es markdown' },
]

/** The zip entry sets the generated and constructed histories draw from. */
const ZIP_ENTRY_SETS = [ZIP_VISIBLE_ONLY, ZIP_WITH_HIDDEN]

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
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

type NoteCase = {
  id: string
  title: string
  body: string
  pinned: boolean
  updatedAt: number
}

type ExportHistory =
  | { kind: 'vault'; notes: NoteCase[] }
  | { kind: 'file'; name: string; source: string }
  | { kind: 'zip'; entries: { path: string; source: string }[] }

type ExportPlan =
  | { kind: 'vault'; notes: Note[] }
  | { kind: 'file'; name: string; source: string }
  | { kind: 'zip'; entries: { path: string; source: string }[] }

type ObservedNote = {
  id: string | undefined
  title: string
  pinned: boolean
  updatedAt: number
  body: string
}

type ImportedObservation =
  | {
      kind: 'vault'
      imported: ObservedNote[]
      manifest: { format: unknown; version: unknown; notes: unknown }
    }
  | { kind: 'file'; imported: ObservedNote[] }
  | { kind: 'zip'; imported: ObservedNote[] }

function toNote(note: NoteCase): Note {
  return {
    id: note.id,
    title: note.title,
    body: markdownToDocument(note.body),
    pinned: note.pinned,
    updatedAt: note.updatedAt,
  }
}

function observeNote(note: {
  id?: string
  title: string
  pinned: boolean
  updatedAt: number
  body: string
}): ObservedNote {
  return {
    id: note.id,
    title: note.title,
    pinned: note.pinned,
    updatedAt: note.updatedAt,
    body: canon(markdownToDocument(note.body)),
  }
}

/** The law judges the notes, so an imported entry is observed by its note alone. */
function observeImported(entry: ImportedNote): ObservedNote {
  return observeNote(entry.note)
}

/** The body after the one editor pass that export and import perform. */
function expectedBody(note: Note): string {
  return canon(markdownToDocument(documentToMarkdown(note.body)))
}

const noteCase: fc.Arbitrary<NoteCase> = fc.record({
  id: fc.string({ minLength: 1, maxLength: 24 }),
  title: fc.string({ minLength: 1, maxLength: 30 }),
  body: fc.constantFrom(...BODIES),
  pinned: fc.boolean(),
  updatedAt: fc.integer({ min: 0, max: 4_102_444_800_000 }),
})

const fileCase: fc.Arbitrary<Extract<ExportHistory, { kind: 'file' }>> = fc.record({
  kind: fc.constant('file' as const),
  name: fc.constantFrom('mi-nota.md', 'x.md'),
  source: fc.constantFrom(...FILE_SOURCES),
})

const zipCase: fc.Arbitrary<Extract<ExportHistory, { kind: 'zip' }>> = fc.record({
  kind: fc.constant('zip' as const),
  entries: fc.constantFrom(...ZIP_ENTRY_SETS),
})

oracleProperty<ExportHistory, true, ExportPlan>({
  id: 'export.round-trip',
  law: {
    statement:
      'For every vault, exporting it to a zip and importing that bundle back returns one note per exported note, each with the same id, title, pinned flag and updated timestamp, and a body that parses to the document the exported Markdown parses to; a duplicate title only changes file names, an empty vault comes back empty, the manifest names `devnote` version 1 with the note count, a bare `.md` file goes through the same parser, and a zip imports only the `.md` entries outside hidden folders.',
    authority:
      'AGENTS.md fixes the front matter contract (`id`, `title`, `pinned`, `updated`) and the merge-by-id rule; README "Export format" states that import merges by id and never overwrites, and documents the manifest. src/lib/export.ts owns the bundle; src/lib/markdown.ts owns the front matter and the bare-file name.',
    limits:
      'The oracle judges the pure export/import functions. It does not judge the download, the file picker, the hydrated DOM, or the UI merge that skips an id already present; a bare file is judged against `parseMarkdown`, whose rules `markdown.raw-file` owns. An exported timestamp is not observed.',
  },
  owns: ['src/lib/export.ts'],
  histories: {
    arbitrary: fc.oneof(
      {
        weight: 4,
        arbitrary: fc.record({
          kind: fc.constant('vault' as const),
          notes: fc.uniqueArray(noteCase, { selector: (note) => note.id, maxLength: 4 }),
        }),
      },
      { weight: 1, arbitrary: fileCase },
      { weight: 1, arbitrary: zipCase },
    ),
    runs: 40,
    fixedSeeds: [11, 23],
    states: ['empty-vault', 'duplicate-titles', 'single-note', 'bare-file', 'hidden-entry'],
    bases: 1,
    constructed: [
      {
        name: 'empty-vault',
        enters: ['empty-vault'],
        build: () => ({ kind: 'vault', notes: [] }),
      },
      {
        name: 'duplicate-titles',
        enters: ['duplicate-titles'],
        build: () => ({
          kind: 'vault',
          notes: [
            { id: 'n1', title: 'Plan', body: 'Hola', pinned: false, updatedAt: 1000 },
            { id: 'n2', title: 'Plan', body: '- uno\n- dos', pinned: true, updatedAt: 2000 },
          ],
        }),
      },
      {
        name: 'single-note',
        enters: ['single-note'],
        build: () => ({
          kind: 'vault',
          notes: [
            { id: 'n1', title: 'Plan', body: '# Título\n\ntexto', pinned: true, updatedAt: 1000 },
          ],
        }),
      },
      {
        name: 'bare-file',
        enters: ['bare-file'],
        build: () => ({ kind: 'file', name: 'mi-nota.md', source: FILE_SOURCES[0] }),
      },
      {
        name: 'zip-with-hidden-entries',
        enters: ['hidden-entry'],
        build: () => ({ kind: 'zip', entries: ZIP_WITH_HIDDEN }),
      },
    ],
    fixed: [
      {
        name: 'one-plain-note',
        history: {
          kind: 'vault',
          notes: [{ id: 'n1', title: 'Nota', body: 'Hola', pinned: false, updatedAt: 1 }],
        },
      },
      {
        name: 'one-bare-file',
        history: { kind: 'file', name: 'x.md', source: FILE_SOURCES[1] },
      },
      {
        name: 'visible-zip',
        history: { kind: 'zip', entries: ZIP_VISIBLE_ONLY },
      },
    ],
  },
  resolve: (history) =>
    history.kind === 'vault' ? { kind: 'vault', notes: history.notes.map(toNote) } : history,
  model: () => true,
  reached: (plan) => {
    if (plan.kind === 'file') return ['bare-file']
    if (plan.kind === 'zip') {
      const hidden = plan.entries.some((entry) =>
        entry.path.split('/').some((segment) => segment.startsWith('.')),
      )
      return hidden ? ['hidden-entry'] : []
    }
    if (plan.notes.length === 0) return ['empty-vault']
    const titles = plan.notes.map((note) => note.title)
    if (new Set(titles).size !== titles.length) return ['duplicate-titles']
    return ['single-note']
  },
  driver: (plan, observe) => {
    try {
      if (plan.kind === 'zip') {
        const archive = Object.fromEntries(
          plan.entries.map((entry) => [entry.path, strToU8(entry.source)]),
        )
        const imported = importNotes(zipSync(archive), 'x.zip')
        observe('imported', { kind: 'zip', imported: imported.map(observeImported) })
        return
      }
      if (plan.kind === 'file') {
        const imported = importNotes(new TextEncoder().encode(plan.source), plan.name)
        observe('imported', { kind: 'file', imported: imported.map(observeImported) })
        return
      }
      // These histories hold no folders: the tree is flat, so every note sits at
      // the archive root.
      const bundle = exportNotes(plan.notes, [], new Date(1_765_000_000_000))
      const imported = importNotes(bundle.bytes, bundle.fileName)
      const entries = unzipSync(bundle.bytes)
      const manifest = JSON.parse(strFromU8(entries['devnote.json']!)) as {
        format?: unknown
        version?: unknown
        notes?: unknown
      }
      observe('imported', {
        kind: 'vault',
        imported: imported.map(observeImported),
        manifest: {
          format: manifest.format,
          version: manifest.version,
          notes: manifest.notes,
        },
      })
    } catch (error) {
      observe('imported', thrown(error))
    }
  },
  check: (plan, observations) => {
    const observed = observations[0]!.value
    if (isThrown(observed))
      return violation(observations[0]!.checkpoint, `production threw: ${observed.threw}`, LAW_EXPORT)
    const got = observed as ImportedObservation

    if (plan.kind === 'file') {
      if (got.kind !== 'file')
        return violation('imported', 'a bare file was not read as a file', LAW_EXPORT)
      const expected = parseMarkdown(plan.name, plan.source)
      if (got.imported.length !== 1)
        return violation('imported', 'a bare file did not produce one note', LAW_EXPORT, {
          actual: got.imported.length,
        })
      return compareNote(expected, got.imported[0]!, observations[0]!) ?? pass
    }

    if (plan.kind === 'zip') {
      if (got.kind !== 'zip')
        return violation('imported', 'a zip was not read as a zip', LAW_EXPORT)
      const expected = plan.entries
        .filter((entry) => entry.path.toLowerCase().endsWith('.md'))
        .filter(
          (entry) => !entry.path.split('/').some((segment) => segment.startsWith('.')),
        )
        .map((entry) => parseMarkdown(baseName(entry.path), entry.source))
      if (got.imported.length !== expected.length)
        return violation('imported', 'lost or added a note', LAW_EXPORT, {
          actual: got.imported.length,
          expected: expected.length,
        })
      const byId = new Map(got.imported.map((note) => [note.id, note]))
      for (const note of expected) {
        const found = byId.get(note.id)
        if (!found)
          return violation('imported', 'a note did not come back', LAW_EXPORT, {
            actual: note.id,
          })
        const failure = compareNote(note, found, observations[0]!)
        if (failure) return failure
      }
      return pass
    }

    if (got.kind !== 'vault')
      return violation('imported', 'a vault was not read as a vault', LAW_EXPORT)
    const manifest = got.manifest
    if (manifest.format !== 'devnote')
      return violation('imported', 'the manifest does not name devnote', LAW_EXPORT, {
        actual: manifest.format,
        expected: 'devnote',
      })
    if (manifest.version !== 1)
      return violation('imported', 'the manifest version changed', LAW_EXPORT, {
        actual: manifest.version,
        expected: 1,
      })
    if (manifest.notes !== plan.notes.length)
      return violation('imported', 'the manifest note count is wrong', LAW_EXPORT, {
        actual: manifest.notes,
        expected: plan.notes.length,
      })
    return importViolation(plan.notes, got.imported, observations[0]!) ?? pass
  },
  calibrations: [
    {
      name: 'a note is dropped',
      law: LAW_EXPORT,
      difference: 'lost or added a note',
      history: { constructed: 'single-note' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const got = observation.value as ImportedObservation
          return got.kind === 'vault'
            ? { ...observation, value: { ...got, imported: [] } }
            : observation
        }),
    },
    {
      name: 'the pin is dropped',
      law: LAW_EXPORT,
      difference: 'lost the pin',
      history: { constructed: 'single-note' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const got = observation.value as ImportedObservation
          return got.kind === 'vault'
            ? {
                ...observation,
                value: {
                  ...got,
                  imported: got.imported.map((note) => ({ ...note, pinned: false })),
                },
              }
            : observation
        }),
    },
    {
      name: 'the title is rewritten',
      law: LAW_EXPORT,
      difference: 'changed the title',
      history: { constructed: 'single-note' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const got = observation.value as ImportedObservation
          return got.kind === 'vault'
            ? {
                ...observation,
                value: {
                  ...got,
                  imported: got.imported.map((note) => ({ ...note, title: `${note.title} x` })),
                },
              }
            : observation
        }),
    },
    {
      name: 'the manifest loses its format',
      law: LAW_EXPORT,
      difference: 'does not name devnote',
      history: { constructed: 'single-note' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const got = observation.value as ImportedObservation
          return got.kind === 'vault'
            ? {
                ...observation,
                value: { ...got, manifest: { ...got.manifest, format: 'other' } },
              }
            : observation
        }),
    },
    {
      name: 'a bare file loses the title fallback',
      law: LAW_EXPORT,
      difference: 'changed the title',
      history: { constructed: 'bare-file' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const got = observation.value as ImportedObservation
          return got.kind === 'file'
            ? {
                ...observation,
                value: {
                  ...got,
                  imported: got.imported.map((note) => ({ ...note, title: 'Untitled' })),
                },
              }
            : observation
        }),
    },
    {
      name: 'a hidden note comes back',
      law: LAW_EXPORT,
      difference: 'lost or added a note',
      history: { constructed: 'zip-with-hidden-entries' },
      corrupt: (trace) =>
        trace.map((observation) => {
          const got = observation.value as ImportedObservation
          if (got.kind !== 'zip') return observation
          const hidden = observeNote(parseMarkdown('oculta.md', FILE_SOURCES[1]))
          return {
            ...observation,
            value: { ...got, imported: [...got.imported, hidden] },
          }
        }),
    },
  ],
})

function compareNote(
  expected: ReturnType<typeof parseMarkdown>,
  got: ObservedNote,
  observation: Observation,
): Verdict | undefined {
  if (got.id !== expected.id)
    return violation(observation.checkpoint, 'changed the id', LAW_EXPORT, {
      actual: got.id,
      expected: expected.id,
    })
  if (got.title !== expected.title)
    return violation(observation.checkpoint, 'changed the title', LAW_EXPORT, {
      actual: got.title,
      expected: expected.title,
    })
  if (got.pinned !== expected.pinned)
    return violation(observation.checkpoint, 'lost the pin', LAW_EXPORT, {
      actual: got.pinned,
      expected: expected.pinned,
    })
  if (got.updatedAt !== expected.updatedAt)
    return violation(observation.checkpoint, 'changed the timestamp', LAW_EXPORT, {
      actual: got.updatedAt,
      expected: expected.updatedAt,
    })
  const body = canon(markdownToDocument(expected.body))
  if (got.body !== body)
    return violation(observation.checkpoint, 'the body changed on the way back', LAW_EXPORT, {
      actual: got.body,
      expected: body,
    })
  return undefined
}

function importViolation(
  notes: readonly Note[],
  imported: ObservedNote[],
  observation: Observation,
): Verdict | undefined {
  if (imported.length !== notes.length)
    return violation(
      observation.checkpoint,
      'the bundle lost or added a note',
      LAW_EXPORT,
      { actual: imported.length, expected: notes.length },
    )

  const ids = imported.map((note) => note.id)
  if (new Set(ids).size !== ids.length)
    return violation(observation.checkpoint, 'a note came back twice', LAW_EXPORT)

  const byId = new Map(imported.map((note) => [note.id, note]))
  const expectedIds = new Set(notes.map((note) => note.id))
  for (const id of ids) {
    if (id === undefined || !expectedIds.has(id))
      return violation(observation.checkpoint, 'a note came back with an unknown id', LAW_EXPORT, {
        actual: id,
      })
  }

  for (const note of notes) {
    const got = byId.get(note.id)
    if (!got)
      return violation(observation.checkpoint, 'a note did not come back', LAW_EXPORT, {
        actual: note.id,
      })
    if (got.title !== note.title)
      return violation(observation.checkpoint, 'changed the title', LAW_EXPORT, {
        actual: got.title,
        expected: note.title,
      })
    if (got.pinned !== note.pinned)
      return violation(observation.checkpoint, 'lost the pin', LAW_EXPORT, {
        actual: got.pinned,
        expected: note.pinned,
      })
    if (got.updatedAt !== note.updatedAt)
      return violation(observation.checkpoint, 'changed the timestamp', LAW_EXPORT, {
        actual: got.updatedAt,
        expected: note.updatedAt,
      })
    const expected = expectedBody(note)
    if (got.body !== expected)
      return violation(observation.checkpoint, 'the body changed on the way back', LAW_EXPORT, {
        actual: got.body,
        expected,
      })
  }
  return undefined
}
