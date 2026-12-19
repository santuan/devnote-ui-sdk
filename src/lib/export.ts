import { strFromU8, strToU8, unzipSync, zipSync } from 'fflate'
import { documentToMarkdown } from './editor-document'
import { t } from './i18n'
import { parseMarkdown, toMarkdown, uniqueFileName, type ParsedNote } from './markdown'
import { folderPath, type Folder } from './note-tree'
import type { Note } from './notes-db'

export type ExportBundle = {
  bytes: Uint8Array<ArrayBuffer>
  fileName: string
}

/** One entry of a bundle: the note it parsed to and the folders that held it. */
export type ImportedNote = {
  note: ParsedNote
  path: string[]
}

const MANIFEST = 'devnote.json'
const FORMAT_VERSION = 1

/**
 * Every note goes under the folders that hold it, so the bundle keeps the tree
 * an Obsidian vault already has. A name collision is settled inside one
 * directory, so two notes called `Notes` in different folders keep both names.
 */
export function exportNotes(
  notes: readonly Note[],
  folders: readonly Folder[],
  now = new Date(),
): ExportBundle {
  const files: Record<string, Uint8Array> = {}
  const takenByDirectory = new Map<string, Set<string>>()

  for (const note of notes) {
    const directory = folderPath(folders, note.folderId ?? null).join('/')
    let taken = takenByDirectory.get(directory)
    if (!taken) {
      taken = new Set<string>()
      takenByDirectory.set(directory, taken)
    }
    const name = uniqueFileName(note.title, taken)
    files[directory === '' ? name : `${directory}/${name}`] = strToU8(
      toMarkdown({ ...note, body: documentToMarkdown(note.body) }),
    )
  }

  files[MANIFEST] = strToU8(
    JSON.stringify(
      {
        format: 'devnote',
        version: FORMAT_VERSION,
        exportedAt: now.toISOString(),
        notes: notes.length,
      },
      null,
      2,
    ),
  )

  return {
    bytes: new Uint8Array(zipSync(files, { level: 6 })),
    fileName: `devnote-${now.toISOString().slice(0, 10)}.zip`,
  }
}

/**
 * Resource ceilings for a zip import, checked while unzipping so an archive
 * never expands an unbounded payload into memory. `fflate` reads the
 * uncompressed size from each entry header, so the filter refuses before
 * allocating that entry's bytes.
 */
export type ImportLimits = {
  maxEntries: number
  maxEntryBytes: number
  maxTotalBytes: number
}

export const IMPORT_LIMITS: ImportLimits = {
  maxEntries: 500,
  maxEntryBytes: 8 << 20,
  maxTotalBytes: 64 << 20,
}

/**
 * The folders an entry sits in are reported, never created: the caller owns the
 * tree and decides which chain an import has to add (`ensureFolderPath`).
 */
export function importNotes(
  bytes: Uint8Array,
  fileName = 'import.zip',
  limits: ImportLimits = IMPORT_LIMITS,
): ImportedNote[] {
  if (isZip(bytes)) {
    let seen = 0
    let expanded = 0
    const entries = unzipSync(bytes, {
      filter(file) {
        seen += 1
        if (seen > limits.maxEntries) throw new Error(t('import.error.tooManyEntries'))
        if (file.originalSize > limits.maxEntryBytes) throw new Error(t('import.error.entryTooLarge'))
        expanded += file.originalSize
        if (expanded > limits.maxTotalBytes) throw new Error(t('import.error.totalTooLarge'))
        return true
      },
    })
    const imported: ImportedNote[] = []

    for (const [path, data] of Object.entries(entries)) {
      if (!path.toLowerCase().endsWith('.md')) continue
      const segments = path.split('/')
      if (segments.some((segment) => segment.startsWith('.'))) continue
      imported.push({
        note: parseMarkdown(baseName(path), strFromU8(data)),
        // An empty segment is no folder name, so a malformed `a//b.md` reports
        // the same chain as `a/b.md`.
        path: segments.slice(0, -1).filter((segment) => segment !== ''),
      })
    }

    return imported
  }

  return [{ note: parseMarkdown(baseName(fileName), strFromU8(bytes)), path: [] }]
}

function isZip(bytes: Uint8Array): boolean {
  return bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04
}

function baseName(path: string): string {
  return path.slice(path.lastIndexOf('/') + 1)
}
