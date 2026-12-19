import { Button } from '@ui-sdk/solid/button'
import { Show, createSignal, onSettled } from 'solid-js'
import { requestDatabaseReset } from '~/lib/database-reset'
import { t } from '~/lib/i18n'

/**
 * The one failure the app cannot paint past: the local database did not open,
 * so there are no notes and no editor to show. It is a full-screen blocking
 * alert — no shell, no controls behind it — because anything softer reads as a
 * missing sidebar and invites clicking around an app that has no store.
 *
 * Its two answers are the only exits: try the open again, or delete what is on
 * disk and start from an empty database (which is what a half-cleared browser
 * profile needs, and what the message says it costs).
 */
export function DatabaseError(props: { error: unknown }) {
  const [busy, setBusy] = createSignal(false, { ownedWrite: true })
  const [failure, setFailure] = createSignal(false, { ownedWrite: true })
  let retry: HTMLButtonElement | undefined

  onSettled(() => retry?.focus())

  /**
   * The delete cannot happen here: the failed open left its worker holding the
   * database file, and OPFS refuses to remove a file that is still open. The
   * request is one-shot for the next load, which tears the page (and that
   * worker) down first and deletes the files before it opens anything.
   */
  function startOver() {
    if (!requestDatabaseReset()) {
      setFailure(true)
      return
    }
    setBusy(true)
    setFailure(false)
    globalThis.location.reload()
  }

  return (
    <main
      class="db-error"
      role="alertdialog"
      aria-modal="true"
      aria-labelledby="db-error-title"
      aria-describedby="db-error-detail"
    >
      <section class="db-error-panel">
        <h1 id="db-error-title" class="db-error-title">
          {t('db.title')}
        </h1>
        <p id="db-error-detail" class="hint" data-testid="db-error-detail">
          {t('db.detail')}
        </p>
        <pre class="db-error-reason" data-testid="db-error-reason">
          {String(props.error)}
        </pre>
        <div class="db-error-actions">
          <Button
            ref={(element) => (retry = element)}
            data-testid="db-error-retry"
            data-variant="solid"
            onClick={() => globalThis.location.reload()}
          >
            {t('db.retry')}
          </Button>
          <Button
            data-testid="db-error-reset"
            disabled={busy()}
            onClick={() => startOver()}
          >
            {busy() ? t('db.deleting') : t('db.reset')}
          </Button>
        </div>
        <Show when={failure()}>
          <p class="hint" data-tone="alert" role="alert">
            {t('db.resetBlocked')}
          </p>
        </Show>
      </section>
    </main>
  )
}
