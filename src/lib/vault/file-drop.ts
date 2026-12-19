import { copyImageIntoVault, importedImageName } from './image-import'
import { isVaultActive, syncActiveVault } from './session'

/** One file dragged in from outside the app. Only `File` members are needed. */
export type DroppedImageFile = {
  name: string
  arrayBuffer(): Promise<ArrayBuffer>
}

export type DroppedImageResult =
  | { status: 'imported'; paths: string[]; skipped: number }
  | { status: 'needs-vault' }
  | { status: 'unsupported' }
  | { status: 'failed'; reason: string }

/**
 * Whether a drag carries files from outside the app (`DataTransfer.types` has
 * the `Files` entry). Internal HTML drags carry text or custom types instead.
 */
export function hasFileDrag(types: ArrayLike<string> | null | undefined): boolean {
  if (!types) return false
  for (let index = 0; index < types.length; index += 1) {
    if (types[index] === 'Files') return true
  }
  return false
}

/**
 * Copies each dropped supported image into the active vault's `assets/` folder
 * with the picker's naming rules and refreshes the vault so the sidebar paints
 * the new files. Non-image files are skipped; a drop with no image is refused.
 */
export async function importDroppedImages(
  files: readonly DroppedImageFile[],
): Promise<DroppedImageResult> {
  if (!isVaultActive()) return { status: 'needs-vault' }
  if (files.length === 0) return { status: 'unsupported' }
  const images = files.filter((file) => importedImageName(file.name) !== null)
  if (images.length === 0) return { status: 'unsupported' }

  const paths: string[] = []
  let failure: string | null = null
  for (const file of images) {
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      const stored = await copyImageIntoVault({ name: file.name, bytes })
      paths.push(stored.path)
    } catch (error) {
      failure = error instanceof Error ? error.message : String(error)
      break
    }
  }

  if (paths.length > 0) await syncActiveVault().catch(() => undefined)
  if (failure) return { status: 'failed', reason: failure }
  return { status: 'imported', paths, skipped: files.length - images.length }
}
