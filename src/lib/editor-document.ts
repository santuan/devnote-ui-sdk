import type { JSONContent } from '@tiptap/core'
import { MarkdownManager } from '@tiptap/markdown'
import { editorExtensions } from './editor-extensions'
import { emptyDocument } from './empty-document'

export { emptyDocument } from './empty-document'
export { CodeBlockNode, editorExtensions, withNodeViews } from './editor-extensions'

let manager: MarkdownManager | null = null

function markdown(): MarkdownManager {
  manager ??= new MarkdownManager({
    extensions: editorExtensions,
    markedOptions: { gfm: true },
  })
  return manager
}

export function documentToMarkdown(document: JSONContent): string {
  return markdown().serialize(document).trimEnd()
}

export function markdownToDocument(source: string): JSONContent {
  if (!source.trim()) return emptyDocument()
  return markdown().parse(source)
}

/**
 * Legacy rows stored the body as a Markdown string. Anything that is not a
 * `doc` node becomes one, so a corrupted row costs the note's body, never the
 * note.
 */
export function normalizeBody(value: unknown): JSONContent {
  if (typeof value === 'string') return markdownToDocument(value)
  if (isDocument(value)) return value
  return emptyDocument()
}

function isDocument(value: unknown): value is JSONContent {
  return (
    typeof value === 'object' &&
    value !== null &&
    (value as { type?: unknown }).type === 'doc'
  )
}
