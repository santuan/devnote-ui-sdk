import type { JSONContent } from '@tiptap/core'
import { vaultFileTabId, vaultFileTabPath } from './paths'

/**
 * Rewrites media references after an external rename: image `src` and vault
 * embed `path` attributes that name an old vault path move to its new one.
 * Only changed branches are copied; an untouched document keeps its identity.
 */
function relinkNode(node: JSONContent, renames: ReadonlyMap<string, string>): JSONContent | null {
  let changed = false
  let attrs = node.attrs

  if (node.type === 'image' && typeof attrs?.src === 'string') {
    const next = renames.get(attrs.src)
    if (next) {
      attrs = { ...attrs, src: next }
      changed = true
    }
  } else if (node.type === 'vaultFile' && typeof attrs?.path === 'string') {
    const next = renames.get(attrs.path)
    if (next) {
      attrs = { ...attrs, path: next }
      changed = true
    }
  }

  let content = node.content
  if (Array.isArray(node.content)) {
    let contentChanged = false
    const nextContent = node.content.map((child) => {
      const next = relinkNode(child, renames)
      if (!next) return child
      contentChanged = true
      return next
    })
    if (contentChanged) {
      content = nextContent
      changed = true
    }
  }

  if (!changed) return null
  return {
    ...node,
    ...(attrs !== node.attrs ? { attrs } : {}),
    ...(content !== node.content ? { content } : {}),
  }
}

export function relinkVaultReferences(
  body: JSONContent,
  renames: ReadonlyMap<string, string>,
): { body: JSONContent; changed: boolean } {
  if (renames.size === 0) return { body, changed: false }
  const next = relinkNode(body, renames)
  return next ? { body: next, changed: true } : { body, changed: false }
}

type RelinkablePane = { id: string; notes: string[]; activeNoteId: string | null }
type RelinkableWorkspace = {
  panes: RelinkablePane[]
  activePaneId: string
  updatedAt: number
}

function sameNotes(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((value, index) => value === right[index])
}

/**
 * Moves open vault-media tabs from an old path to its renamed path, keeps the
 * one-tab-per-file invariant across panes, and repairs each pane's active tab.
 */
export function relinkWorkspaceTabs<T extends RelinkableWorkspace>(
  workspace: T,
  renames: ReadonlyMap<string, string>,
  now = Date.now(),
): T | null {
  if (renames.size === 0) return null
  const mapTab = (id: string): string => {
    if (!id.startsWith('vault-file:')) return id
    const path = vaultFileTabPath(id)
    if (path === null) return id
    const next = renames.get(path)
    return next === undefined ? id : vaultFileTabId(next)
  }

  const seen = new Set<string>()
  let changed = false
  const panes = workspace.panes.map((pane) => {
    const notes: string[] = []
    for (const id of pane.notes) {
      const next = mapTab(id)
      if (next !== id) changed = true
      if (seen.has(next)) {
        changed = true
        continue
      }
      seen.add(next)
      notes.push(next)
    }
    const mappedActive = pane.activeNoteId === null ? null : mapTab(pane.activeNoteId)
    const activeNoteId =
      mappedActive !== null && notes.includes(mappedActive) ? mappedActive : (notes[0] ?? null)
    if (mappedActive !== pane.activeNoteId || activeNoteId !== pane.activeNoteId) changed = true
    if (sameNotes(notes, pane.notes) && activeNoteId === pane.activeNoteId) return pane
    return { ...pane, notes, activeNoteId }
  })
  if (!changed) return null
  return { ...workspace, panes, updatedAt: now }
}
