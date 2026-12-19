import type { Editor } from '@tiptap/core'
import { createSignal } from 'solid-js'
import type { VaultFile } from './paths'

/**
 * The context menu action and the picker dialog live in different components:
 * the action receives the editor, the dialog is rendered once by the app shell.
 * This signal carries the editor between them.
 */
const [pending, setPending] = createSignal<Editor | null>(null, { ownedWrite: true })

/** The same handoff for importing an image from outside the vault. */
const [pendingImageFile, setPendingImageFile] = createSignal<Editor | null>(null, {
  ownedWrite: true,
})

export function pendingVaultInsert(): Editor | null {
  return pending()
}

export function closeVaultInsert(): void {
  setPending(null)
}

export function requestVaultInsert(editor: Editor): void {
  setPending(editor)
}

export function pendingImageFileInsert(): Editor | null {
  return pendingImageFile()
}

export function closeImageFileInsert(): void {
  setPendingImageFile(null)
}

export function requestImageFileInsert(editor: Editor): void {
  setPendingImageFile(editor)
}

/**
 * Inserts a block at the caret. A selected node (an embed the previous
 * insertion or a click left selected) receives the new block after it instead
 * of being replaced: the embed is content, not a slot.
 */
function insertBlock(editor: Editor, content: Record<string, unknown>): void {
  const selection = editor.state.selection as { from: number; to: number; node?: unknown }
  if (selection.node) {
    editor.chain().focus().insertContentAt(selection.to, content).run()
  } else {
    editor.chain().focus().insertContent(content).run()
  }
}

/** Inserts the picked file at the caret and closes the dialog. */
export function insertVaultFile(editor: Editor, file: VaultFile): void {
  const content =
    file.kind === 'image'
      ? { type: 'image', attrs: { src: file.path, alt: file.name } }
      : { type: 'vaultFile', attrs: { path: file.path, kind: file.kind } }
  insertBlock(editor, content)
  setPending(null)
}

/** Inserts an image that was just copied into the vault under its stored path. */
export function insertVaultImageFile(editor: Editor, path: string): void {
  insertBlock(editor, { type: 'image', attrs: { src: path, alt: '' } })
  setPendingImageFile(null)
}
