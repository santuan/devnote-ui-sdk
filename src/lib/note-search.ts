import type { JSONContent } from '@tiptap/core'
import { folderIndex, folderPath, type Folder } from './note-tree'
import type { Note } from './notes-db'

/** One note the palette can open, with why it matched and where it lives. */
export type NoteMatch = {
  id: string
  title: string
  /** The folder chain joined by ` / `, or `null` at the root. */
  path: string | null
  /** Context around the matched body text, or `null` when only the title matched. */
  snippet: string | null
}

// Bodies are immutable rows: a write replaces the object, so the plain text of
// a body only ever needs extracting once.
const bodyTextCache = new WeakMap<object, string>()

/**
 * The searchable text of a note: its blocks joined by spaces, its inline marks
 * kept contiguous, and image alt text included. ProseMirror's JSON carries the
 * text in nested `text` nodes, so no Markdown or editor dependency is needed.
 */
export function noteText(body: JSONContent | null | undefined): string {
  if (!body) return ''
  const cached = bodyTextCache.get(body)
  if (cached !== undefined) return cached
  const text = collapse(textOf(body))
  bodyTextCache.set(body, text)
  return text
}

function textOf(node: JSONContent): string {
  if (typeof node.text === 'string') return node.text
  if (node.type === 'image') {
    const alt = node.attrs?.alt
    return typeof alt === 'string' ? alt : ''
  }
  if (!Array.isArray(node.content)) return ''
  // A paragraph's inline children are contiguous words split only by marks;
  // block children are separate runs and must not merge into one word.
  const separator = node.type === 'paragraph' || node.type === 'heading' ? '' : ' '
  return node.content.map(textOf).filter(Boolean).join(separator)
}

/**
 * Notes matching every term of the query, best match first. Titles outrank
 * body text, a title prefix beats a later title hit, and a loose subsequence
 * falls below real matches so typo-tolerant hits never hide exact ones. An
 * empty query returns the list in its existing order.
 */
export function searchNotes(
  notes: readonly Note[],
  folders: readonly Folder[],
  query: string,
): NoteMatch[] {
  const byId = folderIndex(folders)
  const needle = fold(query)
  const terms = needle ? needle.split(' ').filter(Boolean) : []

  if (terms.length === 0) {
    return notes.map((note) => toMatch(note, folders, byId, null))
  }

  const scored: Array<{ match: NoteMatch; score: number; order: number }> = []
  notes.forEach((note, order) => {
    const title = fold(note.title)
    const text = noteText(note.body)
    const body = fold(text)
    const combined = `${title} ${body}`
    const everyTerm = terms.every((term) => combined.includes(term))
    const fuzzyTitle =
      !everyTerm && subsequence(needle.replace(/\s+/g, ''), title.replace(/\s+/g, ''))
    if (!everyTerm && !fuzzyTitle) return

    const score = scoreMatch(title, body, needle, terms)
    if (score === 0) return
    scored.push({
      match: toMatch(note, folders, byId, snippetFrom(text, terms)),
      score,
      order,
    })
  })

  return scored
    .sort((left, right) => right.score - left.score || left.order - right.order)
    .map((entry) => entry.match)
}

function scoreMatch(
  title: string,
  body: string,
  needle: string,
  terms: readonly string[],
): number {
  if (title === needle) return 1000
  if (title.startsWith(needle)) return 800
  if (title.includes(` ${needle}`)) return 700
  if (title.includes(needle)) return 600
  if (terms.every((term) => title.includes(term))) return 500
  if (body.includes(needle)) return 300
  if (subsequence(needle.replace(/\s+/g, ''), title.replace(/\s+/g, ''))) return 200
  return 100
}

function toMatch(
  note: Note,
  folders: readonly Folder[],
  byId: ReadonlyMap<string, Folder>,
  snippet: string | null,
): NoteMatch {
  const path = folderPath(folders, note.folderId ?? null, byId).join(' / ')
  return { id: note.id, title: note.title, path: path || null, snippet }
}

/** The context around the earliest matched term in the body, or null when none is there. */
function snippetFrom(text: string, terms: readonly string[]): string | null {
  if (!text) return null
  const { folded, map } = foldWithMap(text)
  let first = -1
  let length = 0
  for (const term of terms) {
    const at = folded.indexOf(term)
    if (at === -1) continue
    if (first === -1 || at < first) {
      first = at
      length = term.length
    }
  }
  if (first === -1) return null

  const start = map[first]!
  const last = first + length - 1
  const end = last < map.length ? map[last]! + 1 : text.length
  const radius = 36
  const from = Math.max(0, start - radius)
  const to = Math.min(text.length, end + radius)
  const prefix = from > 0 ? '…' : ''
  const suffix = to < text.length ? '…' : ''
  return `${prefix}${text.slice(from, to).trim()}${suffix}`
}

/**
 * Folding normally is not enough for a snippet: removing accents can change the
 * text's length, so the folded index needs a map back to the original text.
 */
function foldWithMap(text: string): { folded: string; map: number[] } {
  let folded = ''
  const map: number[] = []
  for (let index = 0; index < text.length; index++) {
    const piece = foldChar(text[index]!)
    for (let at = 0; at < piece.length; at++) {
      folded += piece[at]
      map.push(index)
    }
  }
  return { folded, map }
}

function foldChar(char: string): string {
  return char.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function fold(value: string): string {
  return collapse(value).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
}

function collapse(value: string): string {
  return value.replace(/\s+/g, ' ').trim()
}

function subsequence(needle: string, haystack: string): boolean {
  let at = 0
  for (const char of haystack) {
    if (char === needle[at]) at++
    if (at === needle.length) return true
  }
  return needle.length > 0 && at === needle.length
}
