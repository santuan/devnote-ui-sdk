import { isReservedDeviceName } from './file-names'

export type FrontMatter = {
  id?: string
  title?: string
  pinned: boolean
  updated?: number
}

export type ParsedNote = {
  id?: string
  title: string
  body: string
  pinned: boolean
  updatedAt: number
}

const FRONT_MATTER_OPEN = '---'
/** A closing delimiter is its own line, optionally padded by spaces or tabs. */
const FRONT_MATTER_CLOSE = /^---[ \t]*$/m

export function slugify(title: string): string {
  const slug = title
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80)
    .replace(/-+$/g, '')
  if (!slug) return 'note'
  if (isReservedDeviceName(slug)) return `${slug}-note`
  return slug
}

export function uniqueFileName(title: string, taken: Set<string>): string {
  const base = slugify(title)
  let name = `${base}.md`
  let index = 2
  while (taken.has(name)) {
    name = `${base}-${index}.md`
    index += 1
  }
  taken.add(name)
  return name
}

export function toMarkdown(note: {
  id: string
  title: string
  body: string
  pinned: boolean
  updatedAt: number
}): string {
  const lines = [
    FRONT_MATTER_OPEN,
    `id: ${JSON.stringify(note.id)}`,
    `title: ${JSON.stringify(note.title)}`,
    `pinned: ${note.pinned}`,
    `updated: ${exportDate(note.updatedAt)}`,
    FRONT_MATTER_OPEN,
  ]
  const body = note.body.trimEnd()
  return `${lines.join('\n')}\n\n${body}${body ? '\n' : ''}`
}

/**
 * A note whose timestamp is unusable still exports, as the epoch, instead of
 * throwing out of the download. Import reads it back as a normal date.
 */
function exportDate(updatedAt: number): string {
  const date = new Date(updatedAt)
  return Number.isFinite(date.getTime()) ? date.toISOString() : new Date(0).toISOString()
}

export function parseMarkdown(
  fileName: string,
  source: string,
  fallbackUpdatedAt: number = Date.now(),
): ParsedNote {
  const text = source.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n')
  const fallbackTitle = fileName.replace(/\.md$/i, '').trim() || 'Untitled'

  const { frontMatter, body } = splitFrontMatter(text)
  const title = frontMatter.title ?? fallbackTitle
  // A vault file without front matter takes its filesystem mtime, so a rescan
  // of an untouched file does not move its "updated" stamp to the clock.
  const updated = frontMatter.updated ?? fallbackUpdatedAt

  return {
    // An empty id is not an id. A file carrying `id: ""` imports as a new note
    // instead of colliding with every other note that also carries an empty id.
    id: frontMatter.id || undefined,
    title,
    body,
    pinned: frontMatter.pinned,
    updatedAt: updated,
  }
}

function splitFrontMatter(text: string): { frontMatter: FrontMatter; body: string } {
  const empty: FrontMatter = { pinned: false }
  if (!text.startsWith(`${FRONT_MATTER_OPEN}\n`)) {
    return { frontMatter: empty, body: normalizeBody(text) }
  }

  const close = FRONT_MATTER_CLOSE.exec(text.slice(FRONT_MATTER_OPEN.length + 1))
  if (!close) {
    return { frontMatter: empty, body: normalizeBody(text) }
  }

  const end = FRONT_MATTER_OPEN.length + 1 + close.index
  const raw = text.slice(FRONT_MATTER_OPEN.length + 1, end)
  const rest = text.slice(end + close[0].length)
  return {
    frontMatter: parseFrontMatter(raw),
    body: normalizeBody(rest),
  }
}

function normalizeBody(text: string): string {
  return text.replace(/^\n+/, '').replace(/\s+$/, '')
}

function parseFrontMatter(raw: string): FrontMatter {
  const values = new Map<string, string>()
  for (const line of raw.split('\n')) {
    // Only a continuation line needs an explicit skip; an empty or comment line
    // has no colon and falls through to the same continue below.
    if (line.startsWith(' ')) continue
    const colon = line.indexOf(':')
    if (colon === -1) continue
    const key = line.slice(0, colon).trim()
    if (key) values.set(key, line.slice(colon + 1).trim())
  }

  return {
    id: readString(values.get('id')),
    title: readString(values.get('title')),
    pinned: values.get('pinned') === 'true',
    updated: readDate(values.get('updated')),
  }
}

function readString(value: string | undefined): string | undefined {
  if (!value) return undefined
  if (value.startsWith('"') && value.endsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value)
      return typeof parsed === 'string' ? parsed : undefined
    } catch {
      return undefined
    }
  }
  if (value.startsWith("'") && value.endsWith("'")) {
    return value.slice(1, -1).replace(/''/g, "'")
  }
  return value
}

function readDate(value: string | undefined): number | undefined {
  if (!value) return undefined
  const iso = readString(value)
  if (!iso) return undefined
  const parsed = Date.parse(iso)
  return Number.isFinite(parsed) ? parsed : undefined
}
