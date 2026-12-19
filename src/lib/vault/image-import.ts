import { vaultImportImage } from './bridge'
import { joinVaultPath, mediaKindOf } from './paths'
import { activeVaultBackend } from './session'

/**
 * Importing an image from outside the vault copies its bytes into an `assets`
 * folder at the vault root. The note only ever holds the vault-relative path,
 * so the image travels with the vault like any other media file.
 */
export const VAULT_IMPORT_DIR = 'assets'

const UNSAFE_NAME_CHARACTERS = /[\u0000-\u001f\u007f\\/:*?"<>|]/g

/**
 * Turns a picked file name into one safe vault path segment. Path separators
 * are stripped to the basename and characters a vault path cannot carry become
 * dashes; a name whose extension is not a supported image is refused.
 */
export function importedImageName(rawName: string): string | null {
  const base = rawName.split(/[\\/]/).pop() ?? ''
  const cleaned = base
    .replace(UNSAFE_NAME_CHARACTERS, '-')
    .trim()
    .replace(/^[. ]+/, '')
    .replace(/[. ]+$/, '')
  if (cleaned === '' || mediaKindOf(cleaned) !== 'image') return null
  return cleaned
}

/**
 * Chooses the destination inside the vault's assets folder, adding a `-2`,
 * `-3` suffix before the extension when that name is already taken. The
 * comparison is case-insensitive so Windows and macOS vaults stay predictable.
 */
export function uniqueVaultImagePath(
  existingPaths: Iterable<string>,
  fileName: string,
): { path: string; name: string } | null {
  const name = importedImageName(fileName)
  if (!name) return null
  const taken = new Set<string>()
  for (const path of existingPaths) taken.add(path.toLowerCase())
  const candidate = (candidateName: string) => joinVaultPath(VAULT_IMPORT_DIR, candidateName)
  if (!taken.has(candidate(name).toLowerCase())) return { path: candidate(name), name }
  const dot = name.lastIndexOf('.')
  const stem = dot > 0 ? name.slice(0, dot) : name
  const extension = dot > 0 ? name.slice(dot) : ''
  for (let index = 2; ; index += 1) {
    const nextName = `${stem}-${index}${extension}`
    const path = candidate(nextName)
    if (!taken.has(path.toLowerCase())) return { path, name: nextName }
  }
}

/** Copies the picked bytes into the active vault and returns the stored path. */
export async function copyImageIntoVault(
  picked: { name: string; bytes: Uint8Array },
): Promise<{ path: string; name: string }> {
  const backend = activeVaultBackend()
  if (!backend) throw new Error('No vault is connected')
  const entries = await backend.list()
  const target = uniqueVaultImagePath(
    entries.map((entry) => entry.path),
    picked.name,
  )
  if (!target) throw new Error('Unsupported image file')
  await vaultImportImage(target.path, picked.bytes)
  return target
}
