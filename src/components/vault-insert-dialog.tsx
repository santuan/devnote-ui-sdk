import { Button } from '@ui-sdk/solid/button'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@ui-sdk/solid/dialog'
import { For, Show } from 'solid-js'
import { t } from '~/lib/i18n'
import {
  closeVaultInsert,
  insertVaultFile,
  pendingVaultInsert,
} from '~/lib/vault/insert-request'
import { baseVaultName } from '~/lib/vault/paths'
import { vaultFiles, vaultState } from '~/lib/vault/session'

function extensionOf(path: string): string {
  const name = baseVaultName(path)
  const dot = name.lastIndexOf('.')
  return dot === -1 ? '' : name.slice(dot + 1).toUpperCase()
}

/** Lists the vault's images, PDFs and videos so one can be inserted into the note. */
export function VaultInsertDialog() {
  const open = () => pendingVaultInsert() !== null
  function pick(file: (typeof vaultFiles extends () => Array<infer T> ? T : never)): void {
    const editor = pendingVaultInsert()
    if (editor) insertVaultFile(editor, file)
  }

  return (
    <Dialog
      open={open()}
      onOpenChange={(next) => {
        if (!next) closeVaultInsert()
      }}
    >
      <DialogBackdrop />
      <DialogContent class="vault-insert-dialog" data-testid="vault-insert-dialog">
        <header class="settings-header">
          <DialogTitle>{t('vault.pickerTitle')}</DialogTitle>
          <DialogClose data-testid="vault-insert-close">{t('settings.close')}</DialogClose>
        </header>
        <Show
          when={vaultFiles().length > 0}
          fallback={
            <Show
              when={vaultState().status === 'active'}
              fallback={
                <p class="hint" data-testid="vault-insert-empty">
                  {t('vault.pickerInactive')}
                </p>
              }
            >
              <p class="hint" data-testid="vault-insert-empty">
                {t('vault.pickerEmpty')}
              </p>
            </Show>
          }
        >
          <ul class="vault-insert-list" aria-label={t('vault.pickerListAria')}>
            <For each={vaultFiles()}>
              {(file) => (
                <li class="vault-insert-item" data-kind={file.kind} data-path={file.path}>
                  <Button
                    class="vault-insert-file"
                    data-testid="vault-insert-file"
                    aria-label={t('vault.pickerInsertLabel', { name: file.name })}
                    onClick={() => pick(file)}
                  >
                    <span class="vault-file-badge" aria-hidden="true">
                      {extensionOf(file.path)}
                    </span>
                    <span class="vault-insert-copy">
                      <span class="vault-insert-name">{file.name}</span>
                      <Show when={file.dir !== ''}>
                        <span class="hint vault-insert-dir">{file.dir}</span>
                      </Show>
                    </span>
                  </Button>
                </li>
              )}
            </For>
          </ul>
        </Show>
      </DialogContent>
    </Dialog>
  )
}
