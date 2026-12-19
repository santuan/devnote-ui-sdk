import { activeVaultBackend } from './session'

/**
 * Resolves vault-relative paths to URLs the page can render. A source with a
 * scheme (`https:`, `data:`, `blob:`, …) is external and never resolved against
 * the vault; anything else names a file in the active vault.
 */
export function isExternalAssetSrc(src: string): boolean {
  return classifyAssetSrc(src) !== 'vault'
}

/** How an image `src` may be rendered: vault path, allowed direct URL, or blocked. */
export type AssetSrcKind = 'vault' | 'remote' | 'blob' | 'data' | 'blocked'

const SCHEME = /^([a-zA-Z][a-zA-Z0-9+.-]*):/
// Only raster data URLs are renderable images. SVG data URLs are refused, and
// so is anything that is not an image; no other scheme reaches an <img src>.
const RASTER_DATA_IMAGE = /^data:image\/(?:png|jpe?g|gif|webp|avif|bmp|x-icon|ico)(?:;[a-z0-9=._-]+)*;/i

/**
 * Classifies an image source at the render boundary. `http:`, `https:` and
 * protocol-relative URLs are `remote`; `blob:` is `blob`; raster `data:image/*`
 * is `data`; a path with no scheme is a vault path; every other scheme
 * (`javascript:`, `file:`, non-image `data:`, `data:image/svg+xml`, …) is
 * `blocked`.
 */
export function classifyAssetSrc(src: string): AssetSrcKind {
  const trimmed = src.trim()
  if (trimmed.toLowerCase().startsWith('//')) return 'remote'
  const match = SCHEME.exec(trimmed)
  if (!match) return 'vault'
  const scheme = match[1]!.toLowerCase()
  if (scheme === 'http' || scheme === 'https') return 'remote'
  if (scheme === 'blob') return 'blob'
  if (scheme === 'data') return RASTER_DATA_IMAGE.test(trimmed) ? 'data' : 'blocked'
  return 'blocked'
}

/**
 * The URL an `<img src>` may receive for this source, or null when it must not
 * load: blocked schemes, vault paths (resolved separately) and remote http(s)
 * sources, which notes never request.
 */
export function allowedImageSrc(src: string): string | null {
  const kind = classifyAssetSrc(src)
  if (kind === 'blocked' || kind === 'vault' || kind === 'remote') return null
  return src
}

export async function resolveVaultMediaUrl(path: string): Promise<string> {
  const backend = activeVaultBackend()
  if (!backend) throw new Error('No vault is connected')
  return backend.mediaUrl(path)
}

export async function resolveVaultAssetSrc(src: string): Promise<string> {
  if (isExternalAssetSrc(src)) return src
  return resolveVaultMediaUrl(src)
}
