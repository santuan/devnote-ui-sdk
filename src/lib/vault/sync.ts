import type { JSONContent } from '@tiptap/core'
import type { Collection } from '@tanstack/db'
import { parseMarkdown, toMarkdown } from '../markdown'
import type { Folder } from '../note-tree'
import type { Note } from '../notes-db'
import type { VaultBackend } from './backend'
import type { VaultIdMap, VaultIdStore } from './ids'
import { mediaRecordsOf, renamedMedia, type VaultMediaStore } from './media-map'
import { relinkVaultReferences } from './relink'
import {
  baseVaultName,
  isHiddenVaultPath,
  isSafeVaultPath,
  isVaultNotePath,
  mediaFilesOf,
  mediaKindOf,
  parentVaultPath,
  vaultIdFor,
  type VaultEntry,
  type VaultFile,
} from './paths'
import { vaultEntriesSignature } from './watch'

export type VaultCollections = {
  notes: Pick<Collection<Note, string>, 'toArray' | 'get' | 'insert' | 'update' | 'delete'>
  folders: Pick<Collection<Folder, string>, 'toArray' | 'get' | 'insert' | 'update' | 'delete'>
}

export type VaultScanFailure = { path: string; reason: string }

export type VaultSyncResult = {
  files: VaultFile[]
  noteCount: number
  folderCount: number
  failures: VaultScanFailure[]
  /** External media renames found during this scan, old path → new path. */
  renamed: Array<{ from: string; to: string }>
  /** Entry-list signature after the scan; the watcher compares against it. */
  signature: string
}

export type VaultSyncOptions = {
  /** Identity of this vault for the path ↔ id map. */
  key: string
  idStore: VaultIdStore
  /** Inventory of media files from the previous scan, for external renames. */
  mediaStore?: VaultMediaStore
}

type ParsedFile = {
  path: string
  frontMatterId: string | undefined
  title: string
  pinned: boolean
  updatedAt: number
  body: JSONContent
  originalBody: JSONContent
  /** The Markdown body read from disk, for comparing against the row's own output. */
  markdownBody: string
  relinked: boolean
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function folderSnapshot(folder: Folder): string {
  return JSON.stringify({
    name: folder.name,
    parentId: folder.parentId,
    order: folder.order,
    vaultPath: folder.vaultPath ?? null,
  })
}

function noteSnapshot(note: Note): string {
  return JSON.stringify({
    title: note.title,
    body: note.body,
    pinned: note.pinned,
    updatedAt: note.updatedAt,
    folderId: note.folderId ?? null,
    order: note.order ?? null,
    vaultPath: note.vaultPath ?? null,
  })
}

function applyFolder(draft: Folder, next: Folder): void {
  draft.name = next.name
  draft.parentId = next.parentId
  draft.order = next.order
  draft.vaultPath = next.vaultPath
}

function applyNote(draft: Note, next: Note): void {
  draft.title = next.title
  draft.body = next.body
  draft.pinned = next.pinned
  draft.updatedAt = next.updatedAt
  draft.folderId = next.folderId ?? null
  if (next.order === undefined) delete draft.order
  else draft.order = next.order
  draft.vaultPath = next.vaultPath
}

/**
 * Reads the whole vault into the library collections and keeps their row ids
 * stable: an existing row for the same path, the file's front matter id, the
 * remembered path id, or a deterministic path hash, in that order. Rows whose
 * file disappeared are removed; a file that cannot be read or parsed is
 * reported and left out, so the UI can never edit a stale body over it.
 *
 * When a media file was renamed outside the app, the previous media inventory
 * identifies the old and new paths; notes referencing the old path are rewritten
 * (row and `.md` file) and open workspace tabs are relinked by the caller.
 */
export async function syncVault(
  backend: Pick<VaultBackend, 'list' | 'readText' | 'writeText'>,
  collections: VaultCollections,
  options: VaultSyncOptions,
): Promise<VaultSyncResult> {
  const entries = await backend.list()
  const readable = entries.filter(
    (entry) => isSafeVaultPath(entry.path) && !isHiddenVaultPath(entry.path),
  )
  const noteEntries = readable.filter(
    (entry) => entry.kind === 'file' && isVaultNotePath(entry.path),
  )
  const mediaEntries = readable.filter(
    (entry) => entry.kind === 'file' && mediaKindOf(entry.path) !== null,
  )

  const currentRecords = mediaRecordsOf(readable)
  const previousRecords = options.mediaStore?.read(options.key) ?? []
  const renames = renamedMedia(previousRecords, currentRecords)

  // Directories exist even when a backend lists files without their folders.
  const directoryPaths = new Set<string>()
  for (const entry of readable) {
    if (entry.kind === 'folder') directoryPaths.add(entry.path)
  }
  const addAncestors = (path: string): void => {
    let directory = parentVaultPath(path)
    while (directory !== '') {
      directoryPaths.add(directory)
      directory = parentVaultPath(directory)
    }
  }
  for (const entry of noteEntries) addAncestors(entry.path)
  for (const entry of mediaEntries) addAncestors(entry.path)
  const directories = [...directoryPaths]
    .filter((path) => isSafeVaultPath(path))
    .sort(
      (left, right) =>
        left.split('/').length - right.split('/').length || left.localeCompare(right),
    )

  const failures: VaultScanFailure[] = []
  const parsedFiles: ParsedFile[] = []
  let documentToMarkdown: ((document: JSONContent) => string) | null = null
  if (noteEntries.length > 0) {
    const editorDocument = await import('../editor-document')
    documentToMarkdown = editorDocument.documentToMarkdown
    await Promise.all(
      noteEntries.map(async (entry: VaultEntry) => {
        try {
          const source = await backend.readText(entry.path)
          const parsed = parseMarkdown(
            baseVaultName(entry.path),
            source,
            entry.mtime ?? Date.now(),
          )
          const originalBody = editorDocument.markdownToDocument(parsed.body)
          let body = originalBody
          let relinked = false
          if (renames.size > 0) {
            const next = relinkVaultReferences(originalBody, renames)
            if (next.changed) {
              body = next.body
              relinked = true
            }
          }
          parsedFiles.push({
            path: entry.path,
            frontMatterId: parsed.id,
            title: parsed.title,
            pinned: parsed.pinned,
            updatedAt: parsed.updatedAt,
            body,
            originalBody,
            markdownBody: parsed.body.trim(),
            relinked,
          })
        } catch (error) {
          failures.push({ path: entry.path, reason: reasonOf(error) })
        }
      }),
    )
  }
  parsedFiles.sort((left, right) => left.path.localeCompare(right.path))
  failures.sort((left, right) => left.path.localeCompare(right.path))

  const existingNotes = collections.notes.toArray
  const existingFolders = collections.folders.toArray
  const existingNoteById = new Map(existingNotes.map((note) => [note.id, note]))
  const existingFolderById = new Map(existingFolders.map((folder) => [folder.id, folder]))
  const existingNoteByPath = new Map<string, Note>()
  for (const note of existingNotes) {
    if (note.vaultPath) existingNoteByPath.set(note.vaultPath, note)
  }
  const existingFolderByPath = new Map<string, Folder>()
  for (const folder of existingFolders) {
    if (folder.vaultPath) existingFolderByPath.set(folder.vaultPath, folder)
  }
  const idMap = options.idStore.read(options.key)

  const childrenByParent = new Map<string, string[]>()
  for (const directory of directories) {
    const parent = parentVaultPath(directory)
    const siblings = childrenByParent.get(parent) ?? []
    siblings.push(baseVaultName(directory))
    childrenByParent.set(parent, siblings)
  }
  for (const siblings of childrenByParent.values()) siblings.sort((a, b) => a.localeCompare(b))

  const claimedFolderIds = new Set<string>()
  const folderIdByPath = new Map<string, string>()
  const desiredFolders: Folder[] = []
  for (const directory of directories) {
    const existing = existingFolderByPath.get(directory)
    let id = existing?.id
    if (!id || claimedFolderIds.has(id)) {
      const cached = idMap.folders[directory]
      id = cached && !claimedFolderIds.has(cached) ? cached : vaultIdFor('folder', directory)
    }
    let suffix = 2
    while (claimedFolderIds.has(id)) id = `${vaultIdFor('folder', directory)}-${suffix++}`
    claimedFolderIds.add(id)
    folderIdByPath.set(directory, id)
    const parentPath = parentVaultPath(directory)
    const parentId = parentPath === '' ? null : (folderIdByPath.get(parentPath) ?? null)
    const name = baseVaultName(directory)
    const order = (childrenByParent.get(parentPath) ?? []).indexOf(name)
    desiredFolders.push({
      id,
      name,
      parentId,
      order,
      createdAt: existing?.createdAt ?? 0,
      vaultPath: directory,
    })
  }

  const claimedNoteIds = new Set<string>()
  const desiredNotes: Note[] = []
  for (const file of parsedFiles) {
    const existing = existingNoteByPath.get(file.path)
    let id: string | undefined
    if (existing && !claimedNoteIds.has(existing.id)) id = existing.id
    if (!id && file.frontMatterId && !claimedNoteIds.has(file.frontMatterId)) {
      id = file.frontMatterId
    }
    if (!id) {
      const cached = idMap.notes[file.path]
      if (cached && !claimedNoteIds.has(cached)) id = cached
    }
    if (!id) id = vaultIdFor('note', file.path)
    let suffix = 2
    while (claimedNoteIds.has(id)) id = `${vaultIdFor('note', file.path)}-${suffix++}`
    claimedNoteIds.add(id)

    const folderPath = parentVaultPath(file.path)
    const folderId = folderPath === '' ? null : (folderIdByPath.get(folderPath) ?? null)
    // Our own write echoes back through the watcher as normalized Markdown. When
    // the disk body is exactly what the live row serializes to, keep the row's
    // richer body (image width/align are Markdown-invisible), so a save never
    // rewrites the open editor with a lossy parse of itself.
    let body = file.body
    if (
      !file.relinked &&
      existing &&
      documentToMarkdown &&
      documentToMarkdown(existing.body).trim() === file.markdownBody
    ) {
      body = existing.body
    }
    desiredNotes.push({
      id,
      title: file.title,
      body,
      pinned: file.pinned,
      updatedAt: file.updatedAt,
      folderId,
      ...(existing?.order !== undefined ? { order: existing.order } : {}),
      vaultPath: file.path,
    })
  }

  // A rename's rewritten references are saved back to the `.md` file before the
  // row is published; a failed write keeps the old body and the old inventory so
  // the next scan can retry instead of losing the reference silently.
  let relinkFailed = false
  if (documentToMarkdown) {
    const serialize = documentToMarkdown
    const desiredByPath = new Map(desiredNotes.map((note) => [note.vaultPath!, note]))
    for (const file of parsedFiles) {
      if (!file.relinked) continue
      const note = desiredByPath.get(file.path)
      if (!note) continue
      try {
        await backend.writeText(
          file.path,
          toMarkdown({
            id: note.id,
            title: note.title,
            body: serialize(note.body),
            pinned: note.pinned,
            updatedAt: note.updatedAt,
          }),
        )
      } catch (error) {
        failures.push({ path: file.path, reason: reasonOf(error) })
        note.body = file.originalBody
        relinkFailed = true
      }
    }
  }
  failures.sort((left, right) => left.path.localeCompare(right.path))

  const desiredFolderIds = new Set(desiredFolders.map((folder) => folder.id))
  for (const existing of existingFolders) {
    if (!desiredFolderIds.has(existing.id)) collections.folders.delete(existing.id)
  }
  for (const folder of desiredFolders) {
    const existing = existingFolderById.get(folder.id)
    if (!existing) {
      collections.folders.insert(folder)
      continue
    }
    if (folderSnapshot(existing) !== folderSnapshot(folder)) {
      collections.folders.update(folder.id, (draft) => applyFolder(draft, folder))
    }
  }

  const desiredNoteIds = new Set(desiredNotes.map((note) => note.id))
  for (const existing of existingNotes) {
    if (!desiredNoteIds.has(existing.id)) collections.notes.delete(existing.id)
  }
  for (const note of desiredNotes) {
    const existing = existingNoteById.get(note.id)
    if (!existing) {
      collections.notes.insert(note)
      continue
    }
    if (noteSnapshot(existing) !== noteSnapshot(note)) {
      collections.notes.update(note.id, (draft) => applyNote(draft, note))
    }
  }

  const nextMap: VaultIdMap = { key: options.key, notes: {}, folders: {} }
  for (const folder of desiredFolders) {
    if (folder.vaultPath) nextMap.folders[folder.vaultPath] = folder.id
  }
  for (const note of desiredNotes) {
    if (note.vaultPath) nextMap.notes[note.vaultPath] = note.id
  }
  options.idStore.write(nextMap)
  if (options.mediaStore && !relinkFailed) options.mediaStore.write(options.key, currentRecords)

  return {
    files: mediaFilesOf(readable),
    noteCount: desiredNotes.length,
    folderCount: desiredFolders.length,
    failures,
    renamed: [...renames].map(([from, to]) => ({ from, to })),
    signature: vaultEntriesSignature(entries),
  }
}
