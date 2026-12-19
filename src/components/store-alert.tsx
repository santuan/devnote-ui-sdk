import { Show } from 'solid-js'
import { t } from '~/lib/i18n'
import { storeRecovery } from '~/lib/notes-recovery'

/**
 * The one line that says the store stopped and what happens next. A crash is
 * the only failure the app cannot fix by itself: TanStack DB reopens it once
 * with `cleanup` + `preload`, and a reopen whose cause remains crashes again,
 * which is when a reload is the only way left.
 */
export function StoreAlert() {
  return (
    <Show when={storeRecovery() !== 'idle'}>
      <p class="hint" data-tone="alert" data-testid="store-alert" role="status">
        {storeRecovery() === 'recovering' ? t('store.recovering') : t('store.failed')}
        <Show when={storeRecovery() === 'failed'}>
          {' '}
          <button type="button" onClick={() => window.location.reload()}>
            {t('store.reload')}
          </button>
        </Show>
      </p>
    </Show>
  )
}
