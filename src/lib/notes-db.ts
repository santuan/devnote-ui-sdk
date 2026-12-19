import type { JSONContent } from '@tiptap/core'
import { createCollection, type Collection } from '@tanstack/db'
import {
  createBrowserWASQLitePersistence,
  openBrowserWASQLiteOPFSDatabase,
  persistedCollectionOptions,
  type BrowserWASQLiteDatabase,
} from '@tanstack/browser-db-sqlite-persistence'
import { removeDatabaseFiles } from './database-files'
import { runRequestedReset } from './database-reset'
import type { Folder } from './note-tree'
import { assignWorkspace, WORKSPACE_ID } from './notes-lifecycle'
import {
  assignSavedWorkspace,
  normalizeSavedWorkspace,
  type SavedWorkspace,
} from './saved-workspaces'
import { writeSidebarHint } from './sidebar-hint'
import { vaultFileTabId } from './vault/paths'
import {
  DEFAULT_SIDEBAR,
  normalizeWorkspace,
  pruneMissingNotes,
  type Workspace,
} from './workspace'

export type Note = {
  id: string
  title: string
  body: JSONContent
  pinned: boolean
  updatedAt: number
  /** The folder the note sits in; absent or `null` is the root. */
  folderId?: string | null
  /** Its place among its siblings; absent is "never dragged", which sorts last. */
  order?: number
  /** Vault rows only: the file's path inside the vault, relative to its root. */
  vaultPath?: string
}

export type NotesDatabase = {
  notes: Collection<Note, string>
  workspace: Collection<Workspace, string>
  folders: Collection<Folder, string>
  savedWorkspaces: Collection<SavedWorkspace, string>
  database: BrowserWASQLiteDatabase
}

let pending: Promise<NotesDatabase> | null = null

export function openNotesDatabase(): Promise<NotesDatabase> {
  pending ??= init()
  return pending
}

/**
 * Close the shared connection and delete what is on disk. The in-memory
 * collections die with the page, so the reset ends with a reload: a fresh open
 * recreates the schema instead of leaving the running app writing a deleted
 * file.
 */
export async function resetNotesDatabase(): Promise<void> {
  const current = pending
  pending = null

  const opened = await current?.catch(() => null)
  if (opened) await opened.database.close?.()

  const root = await globalThis.navigator.storage.getDirectory()
  await removeDatabaseFiles(root)
  // Reset only the hint fields the fresh workspace owns: the next first paint
  // reserves the default width and no old folder expansion, while the layout,
  // panel state and tab preferences survive the reset (AGENTS.md › Shell).
  writeSidebarHint({ width: DEFAULT_SIDEBAR, expandedFolders: [] })
}

async function init(): Promise<NotesDatabase> {
  // A reset the user asked for from a screen that could not open the store runs
  // here, before any worker takes a handle: deleting a file that is still open is
  // refused by OPFS, and the failed open is what left the handle behind.
  await runRequestedReset(async () => {
    const root = await globalThis.navigator.storage.getDirectory()
    await removeDatabaseFiles(root)
    writeSidebarHint({ width: DEFAULT_SIDEBAR, expandedFolders: [] })
  })

  const database = await openBrowserWASQLiteOPFSDatabase({
    databaseName: 'devnote.sqlite',
  })
  const persistence = createBrowserWASQLitePersistence({ database })

  const notes = createCollection(
    persistedCollectionOptions<Note, string>({
      id: 'notes',
      getKey: (note) => note.id,
      persistence,
      schemaVersion: 1,
    }),
  )

  const workspace = createCollection(
    persistedCollectionOptions<Workspace, string>({
      id: 'workspace',
      getKey: (row) => row.id,
      persistence,
      schemaVersion: 1,
    }),
  )

  // A new collection is a schema addition, never a change to an existing one:
  // the persistence adapter throws on a version mismatch and would wipe the
  // store, so `notes` and `workspace` keep the `schemaVersion` they shipped with.
  const folders = createCollection(
    persistedCollectionOptions<Folder, string>({
      id: 'folders',
      getKey: (folder) => folder.id,
      persistence,
      schemaVersion: 1,
    }),
  )

  // Saved views are another additive schema at version 1: the existing
  // collections keep the version they shipped with, and a store from before
  // saved workspaces opens with this table empty.
  const savedWorkspaces = createCollection(
    persistedCollectionOptions<SavedWorkspace, string>({
      id: 'saved-workspaces',
      getKey: (saved) => saved.id,
      persistence,
      schemaVersion: 1,
    }),
  )

  // A vault mirrors its folder into these two additive tables. While a vault is
  // active the app reads and writes them; the local notes/folders above stay
  // untouched and come back when the vault is disconnected.
  const vaultNotes = createCollection(
    persistedCollectionOptions<Note, string>({
      id: 'vault-notes',
      getKey: (note) => note.id,
      persistence,
      schemaVersion: 1,
    }),
  )
  const vaultFolders = createCollection(
    persistedCollectionOptions<Folder, string>({
      id: 'vault-folders',
      getKey: (folder) => folder.id,
      persistence,
      schemaVersion: 1,
    }),
  )
  // Saved workspaces for the active vault come from its own config file, never
  // from the local `savedWorkspaces` table, so each vault (and the local
  // library) keeps the views that reference its own notes.
  const vaultSavedWorkspaces = createCollection(
    persistedCollectionOptions<SavedWorkspace, string>({
      id: 'vault-saved-workspaces',
      getKey: (saved) => saved.id,
      persistence,
      schemaVersion: 1,
    }),
  )

  await Promise.all([
    notes.preload(),
    workspace.preload(),
    folders.preload(),
    savedWorkspaces.preload(),
    vaultNotes.preload(),
    vaultFolders.preload(),
    vaultSavedWorkspaces.preload(),
  ])

  const legacy = notes.toArray.filter((note) => typeof (note.body as unknown) === 'string')
  if (legacy.length > 0) {
    // The Markdown parser is only needed for a row written by an older build;
    // its chunk stays out of the startup bundle.
    const { normalizeBody } = await import('./editor-document')
    for (const note of legacy) {
      notes.update(note.id, (draft) => {
        draft.body = normalizeBody(draft.body as unknown)
      })
    }
  }

  // The configured vault (if any) decides which collections the app reads.
  // Restoring it happens here, after the local legacy migration, so the scan
  // never sees a malformed row from an older build. When a vault is configured
  // but unavailable (permission prompt, missing folder) the local library is
  // shown and the workspace tabs are left untouched, so a reconnect keeps them.
  let activeNotes: typeof notes = notes
  let activeFolders: typeof folders = folders
  let activeSavedWorkspaces: typeof savedWorkspaces = savedWorkspaces
  let skipPrune = false
  let mediaTabIds: string[] = []
  const { restoreVaultSession } = await import('./vault/session')
  const vault = await restoreVaultSession(
    { notes: vaultNotes, folders: vaultFolders },
    workspace,
    vaultSavedWorkspaces,
  )
  if (vault.status === 'active') {
    activeNotes = vaultNotes
    activeFolders = vaultFolders
    activeSavedWorkspaces = vaultSavedWorkspaces
    mediaTabIds = vault.files.map((file) => vaultFileTabId(file.path))
  } else if (vault.status !== 'inactive') {
    skipPrune = true
  }

  const stored = workspace.get(WORKSPACE_ID)
  const existing = new Set([
    ...activeNotes.toArray.map((note) => note.id),
    ...mediaTabIds,
  ])
  const base = normalizeWorkspace(stored ?? null)
  const repaired = skipPrune ? base : pruneMissingNotes(base, existing)

  if (!stored) {
    workspace.insert(repaired)
  } else if (JSON.stringify(stored) !== JSON.stringify(repaired)) {
    workspace.update(WORKSPACE_ID, (draft) => {
      assignWorkspace(draft as Workspace, repaired)
    })
  }

  // A saved view is repaired on the way in, the same way the live workspace is:
  // a corrupt layout can never be offered as a view that restores nothing.
  for (const saved of activeSavedWorkspaces.toArray) {
    const repaired = normalizeSavedWorkspace(saved)
    if (repaired && JSON.stringify(saved) !== JSON.stringify(repaired)) {
      activeSavedWorkspaces.update(saved.id, (draft) => {
        assignSavedWorkspace(draft, repaired)
      })
    }
  }

  // The first paint reads this before the database chunk resolves. Every other
  // view preference (collapsed, tabs) is kept by the merge.
  writeSidebarHint({ width: repaired.sidebar })

  return {
    notes: activeNotes,
    workspace,
    folders: activeFolders,
    savedWorkspaces: activeSavedWorkspaces,
    database,
  }
}

if (import.meta.env.DEV) {
  ;(globalThis as Record<string, unknown>).__devnote = openNotesDatabase
}
