import type { JSONContent } from '@tiptap/core'

/**
 * The empty note body. It lives in its own module so the startup code can build
 * an empty note without pulling Tiptap into the first chunk: the type import is
 * erased at build time.
 */
export function emptyDocument(): JSONContent {
  return { type: 'doc', content: [{ type: 'paragraph' }] }
}
