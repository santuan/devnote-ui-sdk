import type { Collection } from '@tanstack/db'
import { slugify, toMarkdown } from '../markdown'
import type { Folder } from '../note-tree'
import type { Note } from '../notes-db'
import type { SavedWorkspace } from '../saved-workspaces'
import type { VaultBackend } from './backend'
import { forgetVaultPrefix, rememberVaultPath } from './ids'
import {
  VAULT_WORKSPACES_PATH,
  baseVaultName,
  joinVaultPath,
  parentVaultPath,
  type VaultFile,
} from './paths'
import { serializeSavedWorkspaces } from './saved-workspaces'
import {
  activeVaultBackend,
  activeVaultIdStore,
  activeVaultKey,
  reportVaultWriteError,
  vaultFiles,
} from './session'

/**
 * Write-through from the vault collections to the folder on disk.
 *
 * Every write is queued and run in order, so a delete followed by an undo ends
 * with the file present, and a directory rename runs after the notes it moved
 * were addressed at their old paths. A failed write reports through
 * `vaultWriteError`; nothing pretends the file was saved.
 */

export type VaultNotesRows = Pick<Collection<Note, string>, 'toArray' | 'get'>
export type VaultFolderRows = Pick<Collection<Folder, string>, 'toArray' | 'get'>
export type VaultBridgeTarget = {
  notes: Pick<Collection<Note, string>, 'toArray' | 'get' | 'update'>
  folders: Pick<Collection<Folder, string>, 'toArray' | 'get' | 'update'>
}

let tail: Promise<void> = Promise.resolve()

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

function enqueue(label: string, task: (backend: VaultBackend) => Promise<void>): Promise<void> {
  const backend = activeVaultBackend()
  if (!backend) return Promise.resolve()
  const run = tail.then(async () => {
    if (activeVaultBackend() !== backend) return
    try {
      await task(backend)
      if (activeVaultBackend() === backend) reportVaultWriteError(null)
    } catch (error) {
      if (activeVaultBackend() === backend) {
        reportVaultWriteError(`${label}: ${reasonOf(error)}`)
      }
    }
  })
  tail = run
  return run
}

/** Resolves when every disk operation queued so far has finished. */
export function vaultWriteIdle(): Promise<void> {
  return tail
}

/**
 * Rewrites the vault's saved-workspaces file after a save or delete. The whole
 * snapshot is serialized before queuing, so later collection changes cannot
 * alter a write already in flight.
 */
export function vaultSavedWorkspacesChanged(workspaces: readonly SavedWorkspace[]): void {
  if (!activeVaultBackend()) return
  const text = serializeSavedWorkspaces(workspaces)
  void enqueue(`Saving ${VAULT_WORKSPACES_PATH}`, (backend) =>
    backend.writeText(VAULT_WORKSPACES_PATH, text),
  )
}

/**
 * Copies imported image bytes into the active vault through the same queue as
 * every other write, so it cannot race a note save or a rename. A failure is
 * both reported through `vaultWriteError` and thrown for the caller's message.
 */
export async function vaultImportImage(path: string, bytes: Uint8Array): Promise<void> {
  if (!activeVaultBackend()) throw new Error('No vault is connected')
  let failure: unknown = null
  await enqueue(`Copying ${path}`, async (backend) => {
    try {
      await backend.writeBytes(path, bytes)
    } catch (error) {
      failure = error
      throw error
    }
  })
  if (failure) throw failure
}

export function vaultActive(): boolean {
  return activeVaultBackend() !== null
}

function remember(kind: 'notes' | 'folders', oldPath: string, newPath: string, id: string): void {
  const key = activeVaultKey()
  if (!key) return
  rememberVaultPath(activeVaultIdStore(), key, kind, oldPath, newPath, id)
}

function forgetDirectory(directory: string): void {
  const key = activeVaultKey()
  if (key) forgetVaultPrefix(activeVaultIdStore(), key, directory)
}

async function serializeNote(note: Note): Promise<string> {
  const { documentToMarkdown } = await import('../editor-document')
  return toMarkdown({
    id: note.id,
    title: note.title,
    body: documentToMarkdown(note.body),
    pinned: note.pinned,
    updatedAt: note.updatedAt,
  })
}

function queueNoteWrite(note: Note): Promise<void> {
  const path = note.vaultPath
  if (!path) return Promise.resolve()
  const snapshot: Note = { ...note }
  return enqueue(`Saving ${path}`, async (backend) => {
    const text = await serializeNote(snapshot)
    await backend.writeText(path, text)
  })
}

function queueRename(from: string, to: string): Promise<void> {
  if (from === to) return Promise.resolve()
  return enqueue(`Moving ${from}`, (backend) => backend.rename(from, to))
}

function folderDir(folders: readonly Folder[], folderId: string | null): string {
  if (folderId === null) return ''
  return folders.find((folder) => folder.id === folderId)?.vaultPath ?? ''
}

function takenNames(
  notes: readonly Note[],
  folders: readonly Folder[],
  dir: string,
  ignore: ReadonlySet<string> = new Set(),
): Set<string> {
  const taken = new Set<string>()
  for (const note of notes) {
    const path = note.vaultPath
    if (!path || ignore.has(path)) continue
    if (parentVaultPath(path) === dir) taken.add(baseVaultName(path))
  }
  for (const folder of folders) {
    const path = folder.vaultPath
    if (!path || ignore.has(path) || path === dir) continue
    if (parentVaultPath(path) === dir) taken.add(baseVaultName(path))
  }
  for (const file of vaultFiles() as readonly VaultFile[]) {
    if (file.dir === dir) taken.add(file.name)
  }
  return taken
}

function uniquePath(dir: string, name: string, taken: Set<string>): string {
  if (!taken.has(name)) {
    taken.add(name)
    return joinVaultPath(dir, name)
  }
  const dot = name.lastIndexOf('.')
  const base = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ''
  let index = 2
  let candidate = `${base}-${index}${extension}`
  while (taken.has(candidate)) {
    index += 1
    candidate = `${base}-${index}${extension}`
  }
  taken.add(candidate)
  return joinVaultPath(dir, candidate)
}

/** The unique `.md` path a new note takes in its folder. */
export function vaultNewNotePath(
  notes: readonly Note[],
  folders: readonly Folder[],
  folderId: string | null,
  title: string,
): string {
  const dir = folderDir(folders, folderId)
  const taken = takenNames(notes, folders, dir)
  return uniquePath(dir, `${slugify(title)}.md`, taken)
}

/** The unique directory path a new folder takes under its parent. */
export function vaultNewFolderPath(
  folders: readonly Folder[],
  parentId: string | null,
  name: string,
): string {
  const dir = parentId === null ? '' : (folders.find((folder) => folder.id === parentId)?.vaultPath ?? '')
  const taken = takenNames([], folders, dir)
  return uniquePath(dir, name, taken)
}

/** Call after inserting a new vault note row: remembers its path and writes the file. */
export function vaultNoteCreated(note: Note): void {
  if (!note.vaultPath) return
  remember('notes', note.vaultPath, note.vaultPath, note.id)
  void queueNoteWrite(note)
}

/** A saved/renamed/pinned note rewrites its file from the live row. */
export function vaultNoteSaved(notes: VaultNotesRows, noteId: string): void {
  const note = notes.get(noteId)
  if (note?.vaultPath) void queueNoteWrite(note)
}

export function vaultNoteDeleted(note: Note): Promise<void> {
  const path = note.vaultPath
  if (!path) return Promise.resolve()
  return enqueue(`Deleting ${path}`, (backend) => backend.remove(path))
}

export function vaultNoteRestored(note: Note): void {
  if (!note.vaultPath) return
  remember('notes', note.vaultPath, note.vaultPath, note.id)
  void queueNoteWrite(note)
}

/** Remaps one note's file after its row moved to another folder. */
export function vaultNoteMoved(
  target: VaultBridgeTarget,
  noteId: string,
  previousPath: string,
): void {
  if (!activeVaultBackend() || !previousPath) return
  const note = target.notes.get(noteId)
  if (!note?.vaultPath) return
  const folders = target.folders.toArray
  const dir = folderDir(folders, note.folderId ?? null)
  if (dir === parentVaultPath(previousPath)) {
    if (note.vaultPath !== previousPath) {
      target.notes.update(noteId, (draft) => {
        draft.vaultPath = previousPath
      })
    }
    return
  }
  const taken = takenNames(target.notes.toArray, folders, dir, new Set([previousPath]))
  const path = uniquePath(dir, baseVaultName(previousPath), taken)
  target.notes.update(noteId, (draft) => {
    draft.vaultPath = path
  })
  remember('notes', previousPath, path, noteId)
  void queueRename(previousPath, path)
}

export function vaultFolderCreated(folder: Folder): void {
  const path = folder.vaultPath
  if (!path) return
  remember('folders', path, path, folder.id)
  void enqueue(`Creating ${path}`, (backend) => backend.mkdir(path))
}

function rewriteSubtree(
  target: VaultBridgeTarget,
  oldPrefix: string,
  newPrefix: string,
): void {
  const prefix = `${oldPrefix}/`
  for (const folder of target.folders.toArray) {
    const path = folder.vaultPath
    if (!path?.startsWith(prefix)) continue
    const next = `${newPrefix}${path.slice(oldPrefix.length)}`
    target.folders.update(folder.id, (draft) => {
      draft.vaultPath = next
    })
    remember('folders', path, next, folder.id)
  }
  for (const note of target.notes.toArray) {
    const path = note.vaultPath
    if (!path?.startsWith(prefix)) continue
    const next = `${newPrefix}${path.slice(oldPrefix.length)}`
    target.notes.update(note.id, (draft) => {
      draft.vaultPath = next
    })
    remember('notes', path, next, note.id)
  }
}

/** Renames a folder row's directory and remaps everything inside it. */
export function vaultFolderRenamed(
  target: VaultBridgeTarget,
  folderId: string,
  oldPath: string,
): void {
  if (!activeVaultBackend() || !oldPath) return
  const folder = target.folders.get(folderId)
  if (!folder?.vaultPath) return
  const parentDir = parentVaultPath(oldPath)
  const taken = takenNames(
    target.notes.toArray,
    target.folders.toArray,
    parentDir,
    new Set([oldPath]),
  )
  const newPath = uniquePath(parentDir, folder.name, taken)
  const diskName = baseVaultName(newPath)
  if (newPath === oldPath) {
    if (diskName !== folder.name) {
      target.folders.update(folderId, (draft) => {
        draft.name = diskName
      })
    }
    return
  }
  target.folders.update(folderId, (draft) => {
    draft.name = diskName
    draft.vaultPath = newPath
  })
  rewriteSubtree(target, oldPath, newPath)
  remember('folders', oldPath, newPath, folderId)
  void queueRename(oldPath, newPath)
}

/** Moves a folder row's directory under its new parent and remaps its contents. */
export function vaultFolderMoved(
  target: VaultBridgeTarget,
  folderId: string,
  oldPath: string,
): void {
  if (!activeVaultBackend() || !oldPath) return
  const folder = target.folders.get(folderId)
  if (!folder?.vaultPath) return
  const parentDir = folderDir(target.folders.toArray, folder.parentId)
  const taken = takenNames(
    target.notes.toArray,
    target.folders.toArray,
    parentDir,
    new Set([oldPath]),
  )
  const newPath = uniquePath(parentDir, folder.name, taken)
  if (newPath === oldPath) return
  const diskName = baseVaultName(newPath)
  target.folders.update(folderId, (draft) => {
    draft.name = diskName
    draft.vaultPath = newPath
  })
  rewriteSubtree(target, oldPath, newPath)
  remember('folders', oldPath, newPath, folderId)
  void queueRename(oldPath, newPath)
}

/**
 * Removes a deleted folder's directory after its contents moved up to the
 * parent. Direct notes and child folders get a fresh unique name in the parent;
 * deeper entries follow their child folder's prefix.
 */
export function vaultFolderDeleted(target: VaultBridgeTarget, oldPath: string): void {
  if (!activeVaultBackend() || !oldPath) return
  const parentDir = parentVaultPath(oldPath)
  const taken = takenNames(target.notes.toArray, target.folders.toArray, parentDir)
  forgetDirectory(oldPath)

  const childPrefix = `${oldPath}/`
  const movedFolders: Array<{ id: string; oldPath: string; newPath: string }> = []
  for (const folder of target.folders.toArray) {
    const path = folder.vaultPath
    if (!path || !path.startsWith(childPrefix)) continue
    if (parentVaultPath(path) !== oldPath) continue
    const newPath = uniquePath(parentDir, baseVaultName(path), taken)
    movedFolders.push({ id: folder.id, oldPath: path, newPath })
    target.folders.update(folder.id, (draft) => {
      draft.name = baseVaultName(newPath)
      draft.vaultPath = newPath
    })
    remember('folders', path, newPath, folder.id)
    void queueRename(path, newPath)
  }

  for (const note of target.notes.toArray) {
    const path = note.vaultPath
    if (!path || !path.startsWith(childPrefix)) continue
    if (parentVaultPath(path) !== oldPath) continue
    const newPath = uniquePath(parentDir, baseVaultName(path), taken)
    target.notes.update(note.id, (draft) => {
      draft.vaultPath = newPath
    })
    remember('notes', path, newPath, note.id)
    void queueRename(path, newPath)
  }

  for (const moved of movedFolders) rewriteSubtree(target, moved.oldPath, moved.newPath)
  void enqueue(`Removing ${oldPath}`, (backend) => backend.remove(oldPath))
}
