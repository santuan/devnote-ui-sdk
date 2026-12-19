import { decodeBase64 } from '../base64'

/** One image picked from outside the vault, before it is copied into it. */
export type PickedImage = {
  name: string
  bytes: Uint8Array
}

export type ImagePickResult =
  | ({ status: 'picked' } & PickedImage)
  | { status: 'failed'; reason: string }
  | { status: 'cancelled' }

type RawPickedFile = {
  name?: string
  data?: string | number[]
  error?: string
}

type DesktopPickBindings = {
  PickImageFile: () => Promise<RawPickedFile | null>
}

function desktopBindings(): DesktopPickBindings | null {
  const go = (globalThis as {
    go?: { main?: { App?: Partial<DesktopPickBindings> } }
  }).go
  const app = go?.main?.App
  return typeof app?.PickImageFile === 'function' ? (app as DesktopPickBindings) : null
}

/** Whether the page runs in the Wails window with the native image picker. */
export function hasDesktopImagePick(): boolean {
  return desktopBindings() !== null
}

/**
 * Opens the Go image dialog. WebView2 crashes on the HTML file input, so the
 * desktop build never calls `pickBrowserImage`.
 */
export async function pickDesktopImage(): Promise<ImagePickResult> {
  const bindings = desktopBindings()
  if (!bindings) return { status: 'failed', reason: 'The desktop image picker is unavailable' }
  const raw = await bindings.PickImageFile()
  if (!raw) return { status: 'cancelled' }
  if (raw.error) return { status: 'failed', reason: raw.error }
  const bytes =
    typeof raw.data === 'string' ? decodeBase64(raw.data) : new Uint8Array(raw.data ?? [])
  return { status: 'picked', name: raw.name ?? '', bytes }
}

/**
 * Opens the browser file input for one image. The input is created for this
 * gesture and removed once the selection or the cancel event settles it.
 */
export function pickBrowserImage(): Promise<ImagePickResult> {
  if (typeof document === 'undefined') {
    return Promise.resolve({ status: 'failed', reason: 'The file picker is unavailable' })
  }
  return new Promise((resolve) => {
    const input = document.createElement('input')
    input.type = 'file'
    input.accept = 'image/*'
    input.hidden = true
    let settled = false
    const finish = (result: ImagePickResult) => {
      if (settled) return
      settled = true
      input.remove()
      resolve(result)
    }
    input.addEventListener('change', () => {
      const file = input.files?.[0]
      if (!file) {
        finish({ status: 'cancelled' })
        return
      }
      file.arrayBuffer().then(
        (buffer) =>
          finish({ status: 'picked', name: file.name, bytes: new Uint8Array(buffer) }),
        (error: unknown) =>
          finish({
            status: 'failed',
            reason: error instanceof Error ? error.message : String(error),
          }),
      )
    })
    input.addEventListener('cancel', () => finish({ status: 'cancelled' }))
    document.body.append(input)
    input.click()
  })
}

/** Picks one image file from anywhere on disk, desktop dialog or browser input. */
export function pickVaultImage(): Promise<ImagePickResult> {
  if (hasDesktopImagePick()) return pickDesktopImage()
  return pickBrowserImage()
}
