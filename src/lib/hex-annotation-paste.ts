import type { Editor, JSONContent } from '@tiptap/core'
import { Extension } from '@tiptap/core'
import { Plugin, PluginKey } from '@tiptap/pm/state'
import {
  hexAnnotationContent,
  parseHexAnnotation,
  requestHexAnnotationError,
  type HexAnnotation,
} from './hex-annotation'
import { copyImageIntoVault } from './vault/image-import'
import { hasDesktopHexAnnotationImage, readDesktopHexAnnotationImage } from './vault/hex-annotation-image'
import { isVaultActive, syncActiveVault } from './vault/session'

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * The parsed annotation when this paste can be handled here: the text is a hex
 * summary, a vault is active and the Wails desktop binding is available. The
 * web page build has neither a vault nor the binding, so it pastes plain text.
 */
export function parsePasteableHexAnnotation(text: string): HexAnnotation | null {
  if (!isVaultActive() || !hasDesktopHexAnnotationImage()) return null
  return parseHexAnnotation(text)
}

export type PasteRange = { from: number; to: number }

async function pasteHexAnnotation(
  editor: Editor,
  annotation: HexAnnotation,
  range?: PasteRange,
): Promise<void> {
  let imagePath: string | null = null
  let failure: string | null = null
  try {
    const picked = await readDesktopHexAnnotationImage(annotation.bundlePath)
    const stored = await copyImageIntoVault(picked)
    await syncActiveVault().catch(() => undefined)
    imagePath = stored.path
  } catch (error) {
    failure = reasonOf(error)
  }
  if (editor.isDestroyed) return
  const target = range
    ? {
        from: Math.min(range.from, editor.state.doc.content.size),
        to: Math.min(range.to, editor.state.doc.content.size),
      }
    : undefined
  const content: JSONContent[] = hexAnnotationContent(annotation, imagePath)
  if (target) editor.chain().focus().insertContentAt(target, content).run()
  else editor.chain().focus().insertContent(content).run()
  if (failure) requestHexAnnotationError(failure)
}

/**
 * Tiptap plugin for Ctrl+V/native paste. It intercepts only when a vault is
 * open in the Wails window, so the page build falls through to plain text.
 */
export const HexAnnotationPaste = Extension.create({
  name: 'hexAnnotationPaste',
  addProseMirrorPlugins() {
    const editor = this.editor
    return [
      new Plugin({
        key: new PluginKey('hexAnnotationPaste'),
        props: {
          handlePaste(view, event) {
            const text = event.clipboardData?.getData('text/plain') ?? ''
            const annotation = parsePasteableHexAnnotation(text)
            if (!annotation) return false
            event.preventDefault()
            const range = {
              from: view.state.selection.from,
              to: view.state.selection.to,
            }
            void pasteHexAnnotation(editor, annotation, range)
            return true
          },
        },
      }),
    ]
  },
})

/**
 * Context-menu Paste path: its own clipboard reader bypasses the DOM paste
 * event, so it calls this before inserting the plain text. Returns true only
 * when the annotation was handled here.
 */
export async function pasteHexAnnotationFromMenu(
  editor: Editor,
  text: string,
): Promise<boolean> {
  const annotation = parsePasteableHexAnnotation(text)
  if (!annotation) return false
  await pasteHexAnnotation(editor, annotation)
  return true
}
