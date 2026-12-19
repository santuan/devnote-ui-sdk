import { Node, type MarkdownToken } from '@tiptap/core'
import { isSafeVaultPath, mediaKindOf } from './vault/paths'

/**
 * A vault PDF or video embedded in a note. The document stores the vault's
 * relative path and the kind; Markdown carries it as the Obsidian-compatible
 * `![[path]]` syntax, so the file round-trips through the folder untouched.
 * Images keep using the standard `image` node and `![alt](path)`.
 */
export type VaultEmbedKind = 'pdf' | 'video'

function embedKind(path: string): VaultEmbedKind | null {
  const media = mediaKindOf(path)
  return media === 'pdf' || media === 'video' ? media : null
}

function tokenPath(token: MarkdownToken): { path: string; kind: VaultEmbedKind } | null {
  const record = token as unknown as { path?: unknown }
  if (typeof record.path !== 'string') return null
  const kind = embedKind(record.path)
  if (!kind || !isSafeVaultPath(record.path)) return null
  return { path: record.path, kind }
}

export const VaultFileNode = Node.create({
  name: 'vaultFile',
  group: 'block',
  atom: true,
  selectable: true,
  draggable: false,

  addAttributes() {
    return {
      path: {
        default: '',
        parseHTML: (element) => element.getAttribute('data-vault-path') ?? '',
        renderHTML: (attributes) =>
          attributes.path ? { 'data-vault-path': String(attributes.path) } : {},
      },
      kind: {
        default: 'pdf',
        parseHTML: (element) => element.getAttribute('data-vault-kind') ?? 'pdf',
        renderHTML: (attributes) => ({ 'data-vault-kind': String(attributes.kind ?? 'pdf') }),
      },
    }
  },

  parseHTML() {
    return [{ tag: 'div[data-vault-file]' }]
  },

  renderHTML({ HTMLAttributes }) {
    return ['div', { ...HTMLAttributes, 'data-vault-file': '' }]
  },

  markdownTokenizer: {
    name: 'vaultFile',
    level: 'block',
    start(src: string) {
      return src.indexOf('![[')
    },
    tokenize(src: string) {
      const match = /^!\[\[([^\]\n]+)\]\]/.exec(src)
      if (!match) return undefined
      const path = match[1]!.trim()
      const kind = embedKind(path)
      if (!kind || !isSafeVaultPath(path)) return undefined
      return {
        type: 'vaultFile',
        raw: match[0],
        path,
        kind,
      } as unknown as MarkdownToken
    },
  },

  parseMarkdown(token, helpers) {
    const found = tokenPath(token)
    if (!found) return []
    return helpers.createNode('vaultFile', found)
  },

  renderMarkdown(node) {
    const path = typeof node.attrs?.path === 'string' ? node.attrs.path : ''
    return path ? `![[${path}]]` : ''
  },
})
