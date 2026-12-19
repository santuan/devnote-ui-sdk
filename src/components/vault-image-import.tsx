import type { Editor } from '@tiptap/core'
import { createEffect } from 'solid-js'
import { t } from '~/lib/i18n'
import { copyImageIntoVault, importedImageName } from '~/lib/vault/image-import'
import { pickVaultImage } from '~/lib/vault/image-pick'
import {
  closeImageFileInsert,
  insertVaultImageFile,
  pendingImageFileInsert,
} from '~/lib/vault/insert-request'
import { isVaultActive, syncActiveVault } from '~/lib/vault/session'

type VaultImageImportProps = {
  /** Shows a message when the import cannot finish; the editor stays untouched. */
  onError: (message: string) => void
}

function reasonOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Picks one image from anywhere on disk, copies it into the active vault's
 * assets folder and inserts its vault-relative path into the note that asked.
 * Mounted once by the app shell next to the vault picker dialog; the editor
 * request travels through `pendingImageFileInsert`.
 */
export function VaultImageImport(props: VaultImageImportProps) {
  let running = false

  createEffect(
    () => pendingImageFileInsert(),
    (editor) => {
      if (!editor) return
      closeImageFileInsert()
      if (running) return
      running = true
      void importImage(editor).finally(() => {
        running = false
      })
    },
  )

  async function importImage(editor: Editor): Promise<void> {
    if (!isVaultActive()) {
      props.onError(t('vault.imageNeedsVault'))
      return
    }
    let picked
    try {
      picked = await pickVaultImage()
    } catch (error) {
      props.onError(t('vault.imageImportFailed', { reason: reasonOf(error) }))
      return
    }
    if (picked.status === 'cancelled') return
    if (picked.status === 'failed') {
      props.onError(t('vault.imageImportFailed', { reason: picked.reason }))
      return
    }
    if (!importedImageName(picked.name)) {
      props.onError(t('vault.imageUnsupported'))
      return
    }
    try {
      const { path } = await copyImageIntoVault({ name: picked.name, bytes: picked.bytes })
      // Refresh right away so the sidebar and media list see the new file; a
      // failed refresh is not fatal because the watcher retries on its tick.
      await syncActiveVault().catch(() => undefined)
      insertVaultImageFile(editor, path)
    } catch (error) {
      props.onError(t('vault.imageImportFailed', { reason: reasonOf(error) }))
    }
  }

  return null
}
