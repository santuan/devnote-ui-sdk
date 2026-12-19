import type { JSONContent } from '@tiptap/core'
import type { Collection } from '@tanstack/db'
import type { Folder } from './note-tree'
import type { Note } from './notes-db'
import {
  vaultActive,
  vaultNoteCreated,
  vaultNoteDeleted,
  vaultNoteRestored,
  vaultNoteSaved,
  vaultNewNotePath,
} from './vault/bridge'
import { vaultMediaTabIds } from './vault/session'
import { pruneMissingNotes, type Workspace } from './workspace'

export const WORKSPACE_ID = 'workspace'

export type NotesCollections = {
  notes: Pick<Collection<Note, string>, 'toArray' | 'delete' | 'get' | 'insert' | 'update'>
  workspace: Pick<Collection<Workspace, string>, 'get' | 'insert' | 'update'>
}

/** The write the collection started, so a caller can report a refused one. */
type Settlement = ReturnType<NotesCollections['workspace']['update']>

/**
 * Copies every field of `next` onto the draft and drops fields the model no
 * longer owns. TanStack DB represents a removed key as `undefined` in its
 * update diff, so the persisted JSON loses it on the next write.
 */
export function assignWorkspace(draft: Workspace, next: Workspace): void {
  const target = draft as unknown as Record<string, unknown>
  const source = next as unknown as Record<string, unknown>
  for (const key of Object.keys(target)) {
    if (!(key in source)) delete target[key]
  }
  Object.assign(draft, next)
}

export function saveWorkspace(db: NotesCollections, next: Workspace): Settlement {
  if (!db.workspace.get(WORKSPACE_ID)) return db.workspace.insert(next)
  return db.workspace.update(WORKSPACE_ID, (draft) => {
    assignWorkspace(draft as Workspace, next)
  })
}

/**
 * Creates a note row. With a vault active the row is born with the unique
 * `.md` path inside its folder and the file is written through the bridge, so
 * the folder stays the source of truth from the first moment.
 */
export function createNote(
  db: NotesCollections & { folders?: Pick<Collection<Folder, string>, 'toArray'> },
  input: { title: string; body: JSONContent; folderId?: string | null },
): string {
  const id = crypto.randomUUID()
  const base: Note = {
    id,
    title: input.title,
    body: input.body,
    pinned: false,
    updatedAt: Date.now(),
  }
  const folderId = input.folderId ?? null
  if (!vaultActive()) {
    db.notes.insert(
      folderId === null ? base : { ...base, folderId },
    )
    return id
  }
  const folders = db.folders?.toArray ?? []
  const vaultPath = vaultNewNotePath(db.notes.toArray, folders, folderId, input.title)
  const row: Note = { ...base, folderId, vaultPath }
  db.notes.insert(row)
  vaultNoteCreated(row)
  return id
}

/**
 * Deleting a note empties the pane that showed it instead of closing the pane,
 * so the layout the user built survives the deletion.
 *
 * Both writes are issued here, so a caller keeps them in the press that
 * answered the dialog. The returned promise only reports: a refused write rolls
 * its own optimistic change back, and the caller tells the user rather than
 * leaving the row's return unexplained. `undefined` means there was nothing to
 * delete. Neither write is retried, the same way TanStack DB retries no
 * mutation. With a vault active the note's file is removed after the row, and a
 * media tab stays open because its file is not a note.
 */
export function deleteNote(db: NotesCollections, noteId: string): Promise<void> | undefined {
  const snapshot = db.notes.toArray.find((note) => note.id === noteId)
  if (!snapshot) return undefined

  const remaining = new Set(
    db.notes.toArray.map((note) => note.id).filter((id) => id !== noteId),
  )
  // Vault media files have tabs of their own and are not notes.
  for (const tabId of vaultMediaTabIds()) remaining.add(tabId)
  const workspace = db.workspace.get(WORKSPACE_ID)
  let pruned = undefined
  if (workspace) {
    const next = pruneMissingNotes(workspace, remaining)
    if (next !== workspace) pruned = saveWorkspace(db, next)
  }
  const removed = db.notes.delete(noteId)
  const fileRemoved = vaultNoteDeleted(snapshot)

  return Promise.all([pruned?.when('settled'), removed.when('settled'), fileRemoved]).then(
    () => undefined,
  )
}

/**
 * Puts a deleted note back from the copy taken before its delete landed, so the
 * row keeps its body, folder, pin and order. A note that is already there is
 * left alone: the copy is what an Undo brings back, and a repeated press must
 * never duplicate it. With a vault active the file is written again.
 */
export function restoreNote(db: NotesCollections, note: Note): void {
  if (db.notes.get(note.id)) return
  db.notes.insert(note)
  vaultNoteRestored(note)
}

/**
 * Renames a note. A name is metadata, so `updatedAt` stays untouched: the list
 * is sorted by it, and a rename must not move the row out from under the pointer
 * that just left it. Open tabs read the live row, so they pick the name up here.
 * In a vault the front matter title is rewritten; the file name stays.
 */
export function renameNote(db: NotesCollections, noteId: string, title: string): void {
  const next = title.trim()
  const note = db.notes.get(noteId)
  if (!note || !next || next === note.title) return
  db.notes.update(noteId, (draft) => {
    draft.title = next
  })
  vaultNoteSaved(db.notes, noteId)
}

/** Pins or unpins a note; a vault rewrites its front matter pinned flag. */
export function setPinned(db: NotesCollections, noteId: string, pinned: boolean): void {
  if (!db.notes.get(noteId)) return
  db.notes.update(noteId, (draft) => {
    draft.pinned = pinned
    draft.updatedAt = Date.now()
  })
  vaultNoteSaved(db.notes, noteId)
}

/**
 * A pending edit can land after its note was deleted, because the editor flushes
 * on unmount. Writing it would throw on the missing key, so the save is dropped.
 */
export function saveDocument(
  db: NotesCollections,
  noteId: string,
  document: JSONContent,
): void {
  if (!db.notes.get(noteId)) return
  db.notes.update(noteId, (draft) => {
    draft.body = document
    draft.updatedAt = Date.now()
  })
  vaultNoteSaved(db.notes, noteId)
}
