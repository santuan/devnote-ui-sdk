/**
 * The Windows shell cannot use `<input type="file">`: WebView2 crashes the
 * app when the picker returns the chosen file. In the desktop build the dialog
 * and the read happen in Go (`PickImportFile`), and the page only decodes the
 * bytes. The browser keeps its file input.
 */

import { decodeBase64 } from './base64'

export { decodeBase64 }

type DesktopBindings = {
  PickImportFile: () => Promise<RawImportFile | null>
}

type RawImportFile = {
  name?: string
  data?: string | number[]
  error?: string
}

export type DesktopImportPick =
  | { status: 'picked'; name: string; bytes: Uint8Array }
  | { status: 'failed'; name: string; reason: string }

function desktopBindings(): DesktopBindings | null {
  const go = (globalThis as {
    go?: { main?: { App?: Partial<DesktopBindings> } }
  }).go
  const app = go?.main?.App
  return typeof app?.PickImportFile === 'function'
    ? (app as DesktopBindings)
    : null
}

/** Whether the page runs inside the Wails window with the Go picker bound. */
export function hasDesktopImport(): boolean {
  return desktopBindings() !== null
}

/**
 * Opens the native picker and returns the file's bytes. `null` is a cancelled
 * dialog; a picked file that Go could not read comes back as `failed` so the
 * UI can name it in the report.
 */
export async function pickDesktopImport(): Promise<DesktopImportPick | null> {
  const bindings = desktopBindings()
  if (!bindings) return null

  const raw = await bindings.PickImportFile()
  if (!raw) return null

  const name = raw.name ?? ''
  if (raw.error) return { status: 'failed', name, reason: raw.error }
  const bytes =
    typeof raw.data === 'string'
      ? decodeBase64(raw.data)
      : new Uint8Array(raw.data ?? [])
  return { status: 'picked', name, bytes }
}

