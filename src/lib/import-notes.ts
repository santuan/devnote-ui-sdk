import { ensureFolderPath, type FolderRows } from './folders'
import { t } from './i18n'
import type { Note } from './notes-db'
import { vaultActive, vaultNewNotePath, vaultNoteCreated } from './vault/bridge'

/**
 * Bringing a bundle into the store.
 *
 * The import has three outcomes, and the old inline loop only knew one: it read
 * the file, wrote every new note, and left a rejected read as an unhandled
 * rejection with the file still selected. A failure is a real end state — the
 * file can be truncated, renamed, or a `.docx` wearing a `.zip` name — so it is
 * reported here instead of escaping, and the caller can promise what it did.
 *
 * Nothing is written until every note has been parsed and converted, which is
 * what makes "nothing was added" a true sentence for a file that cannot be read.
 * A write refused after that point reports how many notes had already landed,
 * because a collection has no transaction to roll back.
 */

/**
 * The slice of the store an import writes to: the notes it merges into and the
 * folders an entry's directory chain is resolved against.
 */
export type ImportTarget = {
  notes: {
    get: (id: string) => unknown
    insert: (note: Note) => unknown
    /** Present on the real collection; lets a vault pick a unique file path. */
    toArray?: Note[]
  }
  folders: FolderRows['folders']
}

export type ImportSource = { name: string; bytes: Uint8Array }

export type ImportOutcome =
  | { status: 'imported'; added: number; skipped: number }
  | { status: 'failed'; reason: string; added: number }

/** The line the Data & Storage tab shows, and whether it is a warning. */
export type ImportReport =
  | {
      kind: 'outcome'
      outcome: ImportOutcome
      fileName: string
      tone: 'info' | 'alert'
    }
  | {
      kind: 'read-failed'
      fileName: string
      reason: string
      tone: 'alert'
    }

/** Renders a report in the active locale; call it from JSX so it follows a switch. */
export function importReportText(report: ImportReport): string {
  if (report.kind === 'outcome') return describeImport(report.outcome, report.fileName)
  return t('import.readFailed', { fileName: report.fileName, reason: report.reason })
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Merges a bundle by id and never overwrites: a note whose id the store already
 * holds is counted as skipped, and a note carrying no id is always a new one.
 *
 * The parsers arrive as dynamic imports, so this module stays out of the way of
 * the chunks that already keep Tiptap and fflate off the startup path.
 */
export async function importNotesInto(
  target: ImportTarget,
  source: ImportSource,
): Promise<ImportOutcome> {
  const [{ importNotes }, { markdownToDocument }] = await Promise.all([
    import('./export'),
    import('./editor-document'),
  ])

  let added = 0
  try {
    const parsed = importNotes(source.bytes, source.name)
    let skipped = 0
    const accepted = new Set<string>()
    const prepared: Array<{ note: Note; path: readonly string[] }> = []
    for (const entry of parsed) {
      // The entry carries the note it parsed to and the folders that held it: a
      // bare file has an empty path and lands at the root.
      const { note, path } = entry
      if (note.id) {
        // The same id repeated inside one bundle is a duplicate too, not only
        // one the store already holds.
        if (target.notes.get(note.id) !== undefined || accepted.has(note.id)) {
          skipped += 1
          continue
        }
        accepted.add(note.id)
      }
      prepared.push({
        note: {
          id: note.id ?? crypto.randomUUID(),
          title: note.title,
          body: markdownToDocument(note.body),
          pinned: note.pinned,
          updatedAt: note.updatedAt,
        },
        path,
      })
    }

    for (const { note, path } of prepared) {
      // The chain of directories an entry sat in becomes the folders holding
      // it; ensuring the path writes only the folders that are missing. With a
      // vault active the note becomes a `.md` file in that folder.
      const folderId = ensureFolderPath(target, path)
      if (vaultActive()) {
        const vaultPath = vaultNewNotePath(
          target.notes.toArray ?? [],
          target.folders.toArray,
          folderId,
          note.title,
        )
        const row: Note = { ...note, folderId, vaultPath }
        target.notes.insert(row)
        vaultNoteCreated(row)
      } else {
        target.notes.insert({ ...note, folderId })
      }
      added += 1
    }
    return { status: 'imported', added, skipped }
  } catch (error) {
    return { status: 'failed', reason: reasonOf(error), added }
  }
}

/** The one line the Data & Storage tab shows after an import, in both outcomes. */
export function describeImport(outcome: ImportOutcome, fileName: string): string {
  if (outcome.status === 'imported') {
    return t('import.describe.imported', {
      added: outcome.added,
      skipped: outcome.skipped,
    })
  }
  if (outcome.added === 0) {
    return t('import.describe.failedNone', { fileName, reason: outcome.reason })
  }
  return t('import.describe.failedPartial', {
    fileName,
    added: outcome.added,
    reason: outcome.reason,
  })
}
