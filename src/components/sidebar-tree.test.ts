import { readFileSync } from 'node:fs'
import { describe, expect, test } from 'vitest'
import { en } from '../lib/i18n/en'
import type { Folder } from '../lib/note-tree'
import type { Note } from '../lib/notes-db'
import type { VaultFile } from '../lib/vault/paths'
import { depthStyle, folderMoveTargets, noteMoveTargets, rowKey, sidebarRows } from './sidebar-tree'

// No DOM test runs in this project, so the row selection is pure and tested
// directly, and the folder row's markup is read from the panel that paints it.
const app = readFileSync(new URL('./notes-app.tsx', import.meta.url), 'utf8')

function folder(id: string, name: string, parentId: string | null = null, order = 0): Folder {
  return { id, name, parentId, order, createdAt: 0 }
}

function note(id: string, updatedAt: number, extra: Partial<Note> = {}): Note {
  return { id, title: id, body: { type: 'doc' }, pinned: false, updatedAt, ...extra }
}

describe('the rows the panel paints', () => {
  test('the All notes view is the tree, children only under an open folder', () => {
    const folders = [folder('f1', 'Work'), folder('f2', 'Plans', 'f1')]
    const notes = [
      note('n1', 10, { folderId: 'f2' }),
      note('n2', 5, { folderId: 'f1' }),
      note('n3', 1),
    ]

    expect(sidebarRows({ folders, notes, view: 'all', expanded: new Set(['f1']) })).toEqual([
      { kind: 'folder', id: 'f1', depth: 0 },
      { kind: 'folder', id: 'f2', depth: 1 },
      { kind: 'note', id: 'n2', depth: 1 },
      { kind: 'note', id: 'n3', depth: 0 },
    ])
  })

  test('a library with no folders paints the same list as before', () => {
    const notes = [note('a', 1), note('b', 3), note('c', 2)]

    expect(sidebarRows({ folders: [], notes, view: 'all', expanded: new Set() })).toEqual([
      { kind: 'note', id: 'b', depth: 0 },
      { kind: 'note', id: 'c', depth: 0 },
      { kind: 'note', id: 'a', depth: 0 },
    ])
  })

  test('a closed folder hides its subtree, and a note left in no folder stays at the root', () => {
    const folders = [folder('f1', 'Work')]
    const notes = [note('n1', 10, { folderId: 'f1' }), note('n2', 5)]

    expect(sidebarRows({ folders, notes, view: 'all', expanded: new Set() })).toEqual([
      { kind: 'folder', id: 'f1', depth: 0 },
      { kind: 'note', id: 'n2', depth: 0 },
    ])
  })

  test('the Pinned view stays a flat list: folders are structure, pinning is a filter', () => {
    const folders = [folder('f1', 'Work')]
    const notes = [
      note('p1', 20, { pinned: true, folderId: 'f1' }),
      note('n1', 10, { folderId: 'f1' }),
      note('p2', 5, { pinned: true }),
    ]

    expect(sidebarRows({ folders, notes, view: 'pinned', expanded: new Set(['f1']) })).toEqual([
      { kind: 'note', id: 'p1', depth: 0 },
      { kind: 'note', id: 'p2', depth: 0 },
    ])
  })

  test('a row is keyed by kind and id, so a rewrite keeps the field or menu open', () => {
    const before = rowKey({ kind: 'note', id: 'n1', depth: 0 })
    const after = rowKey({ kind: 'note', id: 'n1', depth: 2 })

    expect(after).toBe(before)
    expect(rowKey({ kind: 'folder', id: 'n1', depth: 0 })).not.toBe(before)
  })

  test('a row hands its depth to CSS as the property that indents it', () => {
    expect(depthStyle(0)).toBe('--depth:0')
    expect(depthStyle(2)).toBe('--depth:2')
  })

  test('vault media files sit in their folder after its notes, and only show when it is open', () => {
    const folders = [{ ...folder('f1', 'Work'), vaultPath: 'Work' }]
    const notes = [note('n1', 10, { folderId: 'f1' }), note('n2', 5)]
    const files: VaultFile[] = [
      { path: 'photo.png', name: 'photo.png', dir: '', kind: 'image' },
      { path: 'Work/clip.mp4', name: 'clip.mp4', dir: 'Work', kind: 'video' },
      { path: 'Work/manual.pdf', name: 'manual.pdf', dir: 'Work', kind: 'pdf' },
    ]

    expect(sidebarRows({ folders, notes, view: 'all', expanded: new Set(), files })).toEqual([
      { kind: 'folder', id: 'f1', depth: 0 },
      { kind: 'note', id: 'n2', depth: 0 },
      { kind: 'file', id: 'photo.png', depth: 0 },
    ])

    expect(
      sidebarRows({ folders, notes, view: 'all', expanded: new Set(['f1']), files }),
    ).toEqual([
      { kind: 'folder', id: 'f1', depth: 0 },
      { kind: 'note', id: 'n1', depth: 1 },
      { kind: 'file', id: 'Work/clip.mp4', depth: 1 },
      { kind: 'file', id: 'Work/manual.pdf', depth: 1 },
      { kind: 'note', id: 'n2', depth: 0 },
      { kind: 'file', id: 'photo.png', depth: 0 },
    ])
  })

  test('the Pinned view never lists media files', () => {
    const files: VaultFile[] = [{ path: 'photo.png', name: 'photo.png', dir: '', kind: 'image' }]
    expect(
      sidebarRows({ folders: [], notes: [note('p1', 1, { pinned: true })], view: 'pinned', expanded: new Set(), files }),
    ).toEqual([{ kind: 'note', id: 'p1', depth: 0 }])
  })

  test('a file row is keyed like any other row', () => {
    expect(rowKey({ kind: 'file', id: 'a/photo.png', depth: 0 })).toBe('file:a/photo.png')
  })

  test('a vault file row shows its extension at the right end of the row', () => {
    const start = app.indexOf('class="vault-file-open"')
    const end = app.indexOf('</button>', start)
    const row = app.slice(start, end)
    expect(row.indexOf('vault-file-name')).toBeGreaterThan(-1)
    expect(row.indexOf('vault-file-name')).toBeLessThan(row.indexOf('vault-file-badge'))
  })
})

describe('the Move to targets', () => {
  // Two folders named Projects in different parents: the label has to say which.
  const tree = [
    folder('w', 'Work', null, 0),
    folder('p', 'Projects', 'w', 0),
    folder('a', 'Archive', null, 1),
    folder('q', 'Projects', 'a', 0),
  ]

  test('a note is offered every folder by its full path, and the one it is in is not offered', () => {
    expect(noteMoveTargets(tree, { folderId: 'p' })).toEqual([
      { value: 'move:root', folderId: null, label: 'Root' },
      { value: 'move:w', folderId: 'w', label: 'Work' },
      { value: 'move:a', folderId: 'a', label: 'Archive' },
      { value: 'move:q', folderId: 'q', label: 'Archive / Projects' },
    ])
  })

  test('a note already at the root is offered no Root entry', () => {
    expect(noteMoveTargets(tree, { folderId: null }).map((target) => target.label)).toEqual([
      'Work',
      'Work / Projects',
      'Archive',
      'Archive / Projects',
    ])
    expect(noteMoveTargets(tree, {}).map((target) => target.label)).toEqual([
      'Work',
      'Work / Projects',
      'Archive',
      'Archive / Projects',
    ])
  })

  test('a folder is offered Root when nested, and never its own subtree', () => {
    expect(folderMoveTargets(tree, 'p')).toEqual([
      { value: 'move:root', folderId: null, label: 'Root' },
      { value: 'move:a', folderId: 'a', label: 'Archive' },
      { value: 'move:q', folderId: 'q', label: 'Archive / Projects' },
    ])
  })

  test('a folder at the root is offered no Root entry and not itself', () => {
    expect(folderMoveTargets(tree, 'w').map((target) => target.label)).toEqual([
      'Archive',
      'Archive / Projects',
    ])
  })

  test('a folder can be filed under a sibling, by its path', () => {
    expect(folderMoveTargets(tree, 'a').map((target) => target.label)).toEqual([
      'Work',
      'Work / Projects',
    ])
  })
})

describe('filing a row without a drag', () => {
  test('both row menus render a Move to submenu from the builder', () => {
    expect(app).toContain('MenuSub')
    expect(app).toContain('noteMoveTargets(folders(), note())')
    expect(app).toContain('folderMoveTargets(folders(), current().id)')
  })

  test('choosing a target moves the row through folders.ts, then opens the destination', () => {
    expect(app).toContain('moveNoteToFolder(props.ready, note.id,')
    expect(app).toContain('moveFolderTo(props.ready, folder.id,')
    expect(app).toContain('expandFolders(folderPathIds(folders(), folderId))')
    expect(app).toContain('expandFolders(folderPathIds(folders(), parentId))')
  })

  test('a move writes no note: the handlers leave updatedAt alone', () => {
    const start = app.indexOf('function chooseNoteAction')
    const end = app.indexOf('const NEW_FOLDER')

    expect(start).toBeGreaterThan(-1)
    expect(app.slice(start, end)).not.toContain('updatedAt')
  })
})

describe('the folder row in the panel', () => {
  test('a folder is its own row, never a note row', () => {
    expect(app).toContain('class="folder"')
    expect(app).not.toContain('class="folder note"')
    expect(app).not.toContain('class="note folder"')
    // The e2e specs count `li.note` to count notes.
    expect(app).toMatch(/data-testid="folder"[\s\S]{0,200}data-depth=\{/)
  })

  test('a folder carries a disclosure, a name and its own context area', () => {
    expect(app).toContain('data-testid="folder-toggle"')
    expect(app).toContain('aria-expanded=')
    expect(app).toContain('data-testid="folder-title"')
    expect(app).toContain('data-testid="folder-context"')
    expect(app).toContain('data-testid="folder-rename"')
    // The disclosure uses the drawn chevrons; nothing hand-writes an SVG.
    expect(app).toContain("'chevron-down' : 'chevron-right'")
  })

  test('the blank list menu still creates a folder while the note menu pins from the row', () => {
    expect(app).toContain("<MenuItem value=\"new-folder\">{t('panel.newFolder')}</MenuItem>")
    expect(en['panel.newFolder']).toBe('New folder')
    expect(app).toContain('<MenuItem value="pin">')
    expect(app).toContain("else if (action === 'pin') setPinned(props.ready, note.id, !note.pinned)")
  })

  test('pressing the row toggles it, while the name and the disclosure own their press', () => {
    expect(app).toContain('function toggleFolder(')
    expect(app).toContain(
      "closest('.folder-title, .folder-toggle, .folder-rename')",
    )
  })

  test('the folder menu offers its four actions, and open-all waits for a note', () => {
    expect(app).toContain("t('folder.newSubfolder')")
    expect(app).toContain("t('action.rename')")
    expect(app).toContain("t('folder.openAll')")
    expect(app).toContain("t('action.delete')")
    expect(en['folder.newSubfolder']).toBe('New subfolder')
    expect(en['folder.openAll']).toBe('Open all in this pane')

    expect(app).toMatch(/value="open-all"[\s\S]{0,80}disabled=\{folderNoteCount\(/)
  })

  test('Escape drops a folder rename instead of writing it', () => {
    const start = app.indexOf('function finishFolderRename')
    const end = app.indexOf('function openFolder')
    const rename = app.slice(start, end)

    expect(start, 'the folder rename is gone').toBeGreaterThan(-1)
    expect(rename).toContain('if (renamingFolder() !== folder.id) return')
    expect(rename).toContain('renameFolder(props.ready, folder.id, folderDraft())')
    // Escape clears the row before it blurs, so nothing is written.
    expect(app).toContain('cancelFolderRename(current())')
    // A folder's name is metadata: the rename writes no note.
    expect(rename).not.toContain('notes.update')
    expect(rename).not.toContain('updatedAt')
  })

  test('a folder delete runs in the press that answers its question', () => {
    expect(app).toContain('createConfirm<{ id: string; name: string }>()')
    expect(app).toContain("t('folder.deleteDescription')")
    expect(en['folder.deleteDescription']).toBe(
      'Its notes and folders move up one level. No note is deleted.',
    )
    expect(app).toContain('pruneFolderExpansion(folder.id)')
    expect(app).toContain('deleteFolder(props.ready, folder.id)')
  })

  test('open all hands the folder’s notes to the active pane through the workspace', () => {
    expect(app).toContain('notesInFolder(')
    expect(app).toContain('const pane = activePane()')
    expect(app).toContain('workspace.openNotes(pane.id, ids)')
  })

  test('the tree is the All notes view; the Pinned view never asks for folders', () => {
    expect(app).toContain('sidebarRows({')
    expect(app).toContain('view: view()')
  })

  test('a new folder is created at the root and its name is edited in place', () => {
    expect(app).toContain("action === 'new-folder'")
    expect(app).toContain('createFolderAt(null)')
    expect(app).toContain('createFolder(props.ready, parentId')
    expect(app).toContain('setRenamingFolder(id)')
  })

  test('the expansion is a hint, written on every toggle', () => {
    expect(app).toContain('writeSidebarHint({ expandedFolders:')
  })
})
