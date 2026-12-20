import { decodeBase64 } from '../base64'
import type { PickedImage } from './image-pick'

type RawHexContactSheet = {
  name?: string
  data?: string | number[]
  error?: string
}

type HexBindings = {
  ReadHexAnnotationImage: (bundle: string) => Promise<RawHexContactSheet | null>
}

function desktopBindings(): HexBindings | null {
  const go = (globalThis as {
    go?: { main?: { App?: Partial<HexBindings> } }
  }).go
  const app = go?.main?.App
  return typeof app?.ReadHexAnnotationImage === 'function'
    ? (app as HexBindings)
    : null
}

/** Whether the Wails desktop window exposes the hex contact-sheet reader. */
export function hasDesktopHexAnnotationImage(): boolean {
  return desktopBindings() !== null
}

/**
 * Reads the contact-sheet.webp of one hex annotation bundle through the
 * desktop binding. The binding validates the bundle path against the hex
 * annotations folder; a page served from the web has no binding at all.
 */
export async function readDesktopHexAnnotationImage(
  bundlePath: string,
): Promise<PickedImage> {
  const bindings = desktopBindings()
  if (!bindings) throw new Error('The desktop hex annotation binding is unavailable')
  const raw = await bindings.ReadHexAnnotationImage(bundlePath)
  if (!raw) throw new Error('The hex annotation contact sheet was not returned')
  if (raw.error) throw new Error(raw.error)
  const bytes =
    typeof raw.data === 'string' ? decodeBase64(raw.data) : new Uint8Array(raw.data ?? [])
  return { name: raw.name ?? 'contact-sheet.webp', bytes }
}
