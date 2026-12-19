import { createEffect, createSignal, Show } from 'solid-js'
import { t } from '~/lib/i18n'
import { resolveVaultMediaUrl } from '~/lib/vault/media'
import { baseVaultName, mediaKindOf } from '~/lib/vault/paths'
import { vaultState } from '~/lib/vault/session'

/**
 * Resolves a vault file path to a URL the page can render, again whenever the
 * vault rescans (a refreshed file gets a fresh object URL). The vault itself
 * caches and revokes the URLs.
 */
export function createVaultMediaUrl(path: () => string) {
  const [url, setUrl] = createSignal<string | null>(null)
  const [error, setError] = createSignal<string | null>(null)
  // The source reads the path and the vault state, so a rescan resolves the
  // file again and a refreshed file gets its fresh object URL.
  createEffect(
    () => [path(), vaultState()] as const,
    ([current]) => {
      setUrl(null)
      setError(null)
      let cancelled = false
      resolveVaultMediaUrl(current)
        .then((resolved) => {
          if (!cancelled) setUrl(resolved)
        })
        .catch((reason: unknown) => {
          if (!cancelled) {
            setError(reason instanceof Error ? reason.message : String(reason))
          }
        })
      return () => {
        cancelled = true
      }
    },
  )
  return { url, error }
}

export function VaultMediaView(props: { path: string }) {
  const media = createVaultMediaUrl(() => props.path)
  const kind = () => mediaKindOf(props.path)
  const name = () => baseVaultName(props.path)

  return (
    <div
      class="vault-media-view"
      data-kind={kind() ?? undefined}
      onContextMenu={(event) => event.stopPropagation()}
    >
      <Show
        when={media.url()}
        fallback={
          <Show
            when={media.error() || kind() === null}
            fallback={
              <div class="vault-media-loading" data-testid="vault-media-loading" role="status">
                {t('vault.mediaLoading')}
              </div>
            }
          >
            <div class="vault-media-error" data-testid="vault-media-error" role="alert">
              {t('vault.mediaUnavailable', { name: name() })}
            </div>
          </Show>
        }
      >
        {(url) => (
          <Show
            when={kind() === 'image'}
            fallback={
              <Show
                when={kind() === 'video'}
                fallback={
                  <iframe
                    class="vault-media-pdf"
                    data-testid="vault-media-pdf"
                    src={url()}
                    title={name()}
                  />
                }
              >
                <video
                  class="vault-media-video"
                  data-testid="vault-media-video"
                  src={url()}
                  controls
                  preload="metadata"
                  playsinline
                />
              </Show>
            }
          >
            <img class="vault-media-image" data-testid="vault-media-image" src={url()} alt={name()} />
          </Show>
        )}
      </Show>
    </div>
  )
}
