import type { AnyExtension } from '@tiptap/core'
import CodeBlock from '@tiptap/extension-code-block'
import Image from '@tiptap/extension-image'
import {
  renderTableToMarkdown,
  Table,
  TableCell,
  TableHeader,
  TableRow,
} from '@tiptap/extension-table'
import StarterKit from '@tiptap/starter-kit'
import { CodeHighlight } from './code-highlight-extension'
import { languageExtension } from './code-languages'
import { VaultFileNode } from './vault-file-node'

/**
 * The schema shared by the editor and the Markdown manager. It stays free of
 * `@tiptap/markdown` so opening a note does not load the Markdown parser
 * (marked) into the editor chunk; `editor-document.ts` adds the manager on top
 * of this list.
 */

// The fence's info string carries the code block's file name: ````ts title="main.ts"`.
// `title=` is ours, so a fence without it parses exactly as before. The value is
// percent-encoded for the few characters marked would unescape in an info string
// (quotes, backslashes, backticks and control characters), so a name with any of
// them still comes back whole.
const TITLE_IN_INFO = /(?:^|\s)title="([^"]*)"/
const TITLE_ESCAPE = /[%\\"`\u0000-\u001f\u007f]/g

function encodeTitle(title: string): string {
  return title.replace(
    TITLE_ESCAPE,
    (character) =>
      `%${character.charCodeAt(0).toString(16).toUpperCase().padStart(2, '0')}`,
  )
}

function decodeTitle(title: string): string {
  return title.replace(/%([0-9a-f]{2})/gi, (_, hex: string) =>
    String.fromCharCode(Number.parseInt(hex, 16)),
  )
}

function readCodeBlockInfo(info: unknown): { language: string | null; title: string } {
  if (typeof info !== 'string') return { language: null, title: '' }
  const match = info.match(TITLE_IN_INFO)
  const rest = match ? info.replace(TITLE_IN_INFO, ' ') : info
  const language = rest.trim().split(/\s+/)[0] || null
  const title = match ? decodeTitle(match[1]!) : ''
  return { language, title: stripExtension(title, language) }
}

/** The fence carries the whole displayed name; the node stores the basename. */
function stripExtension(title: string, language: string | null): string {
  const suffix = `.${languageExtension(language)}`
  return title.toLowerCase().endsWith(suffix.toLowerCase())
    ? title.slice(0, title.length - suffix.length)
    : title
}

/** The name the header shows: the stored basename plus the language's extension. */
function fileTitle(title: string, language: string): string {
  return title ? `${title}.${languageExtension(language)}` : ''
}

/**
 * The shared code block: the plain node the Markdown manager reads and the base
 * the editor extends with its node view. The `title` attribute is the file's
 * basename, so changing the language rewrites only the extension the header
 * prints and the fence's info string.
 */
export const CodeBlockNode = CodeBlock.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      title: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-title') ?? '',
        renderHTML: (attributes) =>
          attributes.title ? { 'data-title': String(attributes.title) } : {},
      },
    }
  },
  parseMarkdown(token, helpers) {
    const raw = token.raw
    if (
      raw?.startsWith('```') === false &&
      raw?.startsWith('~~~') === false &&
      token.codeBlockStyle !== 'indented'
    ) {
      return []
    }
    const { language, title } = readCodeBlockInfo(token.lang)
    return helpers.createNode(
      'codeBlock',
      { language, title },
      token.text ? [helpers.createTextNode(token.text)] : [],
    )
  },
  renderMarkdown(node, helpers) {
    const language = typeof node.attrs?.language === 'string' ? node.attrs.language : ''
    const title = typeof node.attrs?.title === 'string' ? node.attrs.title : ''
    const info = [
      language,
      title ? `title="${encodeTitle(fileTitle(title, language))}"` : '',
    ]
      .filter(Boolean)
      .join(' ')
    if (!node.content) return `\`\`\`${info}\n\n\`\`\``
    return [`\`\`\`${info}`, helpers.renderChildren(node.content), '```'].join('\n')
  },
})

/**
 * Tables keep their attributes and commands from the Tiptap extension. The
 * stock Markdown renderer pads the table with a leading and trailing newline;
 * trimming it keeps the serializer's blank-line join between blocks from
 * doubling around a table.
 */
export const TableNode = Table.extend({
  renderMarkdown(node, helpers) {
    return renderTableToMarkdown(node, helpers).trim()
  },
})

// The editor and the Markdown manager must share one extension list, or a node
// the editor can create cannot be serialized. The editor replaces the code block
// and the image with their node views; the manager only needs the schema, so it
// keeps the plain nodes.
export const editorExtensions = [
  // Links keep their mark for the Markdown round trip but never navigate: a
  // click on a link to a vault file or an external origin must not turn the
  // editor into a browser (Link's default openOnClick calls window.open).
  StarterKit.configure({ codeBlock: false, link: { openOnClick: false } }),
  CodeBlockNode,
  CodeHighlight,
  Image,
  VaultFileNode,
  TableNode.configure({ resizable: true, cellMinWidth: 60 }),
  TableRow,
  TableCell,
  TableHeader,
]

/**
 * Replaces the plain code block, image and vault file embed with the
 * extensions that render their node views, keeping the rest of the shared list
 * intact. All keep their names, so Markdown serialization stays the one the
 * manager already knows.
 */
export function withNodeViews(views: {
  codeBlock: AnyExtension
  image: AnyExtension
  vaultFile?: AnyExtension
}): AnyExtension[] {
  return editorExtensions.map((extension) => {
    if (extension.name === 'codeBlock') return views.codeBlock
    if (extension.name === 'image') return views.image
    if (extension.name === 'vaultFile' && views.vaultFile) return views.vaultFile
    return extension
  })
}
