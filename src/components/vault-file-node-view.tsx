import type { NodeViewRendererProps } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { NodeView } from '@tiptap/pm/view'
import { Button } from '@ui-sdk/solid/button'
import { render } from '@solidjs/web'
import { createSignal, runWithOwner, Show } from 'solid-js'
import { createVaultMediaUrl } from '~/components/vault-media-view'
import { t } from '~/lib/i18n'
import { VaultFileNode } from '~/lib/vault-file-node'
import { requestOpenVaultFile } from '~/lib/vault/open-file'
import { baseVaultName } from '~/lib/vault/paths'

type VaultEmbedAttrs = { path: string; kind: string }

function attrs(node: ProseMirrorNode): VaultEmbedAttrs {
  const raw = node.attrs as { path?: unknown; kind?: unknown }
  return {
    path: typeof raw.path === 'string' ? raw.path : '',
    kind: typeof raw.kind === 'string' ? raw.kind : 'pdf',
  }
}

export const VaultFileWithNodeView = VaultFileNode.extend({
  addNodeView() {
    return (props: NodeViewRendererProps): NodeView => {
      const host = document.createElement('div')
      host.className = 'vault-file-nodeview'
      const [node, setNode] = createSignal(props.node, { ownedWrite: true })

      const dispose = runWithOwner(null, () =>
        render(() => <VaultFileEmbed node={node} />, host),
      )

      return {
        dom: host,
        update: (updated: ProseMirrorNode) => {
          if (updated.type !== props.node.type) return false
          setNode(updated)
          return true
        },
        destroy: () => {
          dispose()
        },
        // The video controls, the PDF frame and the open button own their
        // events and their DOM; ProseMirror must not type into the embed.
        stopEvent: () => true,
        ignoreMutation: () => true,
      }
    }
  },
})

function VaultFileEmbed(props: { node: () => ProseMirrorNode }) {
  const current = () => attrs(props.node())
  const path = () => current().path
  const name = () => baseVaultName(path())
  const media = createVaultMediaUrl(path)
  const extension = () => {
    const dot = name().lastIndexOf('.')
    return dot === -1 ? '' : name().slice(dot + 1).toUpperCase()
  }

  return (
    <figure class="vault-file-embed" data-kind={current().kind} data-path={path()}>
      <figcaption class="vault-file-embed-header">
        <span class="vault-file-badge" aria-hidden="true">
          {extension()}
        </span>
        <span class="vault-file-embed-name">{name()}</span>
        <Button
          class="vault-file-open-button"
          data-testid="vault-file-open"
          onClick={() => requestOpenVaultFile(path())}
        >
          {t('vault.openInTab')}
        </Button>
      </figcaption>
      <div class="vault-file-embed-body">
        <Show
          when={media.url()}
          fallback={
            <Show
              when={media.error()}
              fallback={
                <div class="vault-media-loading" data-testid="vault-file-embed-loading" role="status">
                  {t('vault.mediaLoading')}
                </div>
              }
            >
              <div class="vault-media-error" data-testid="vault-file-embed-error" role="alert">
                {t('vault.assetMissing', { path: path() })}
              </div>
            </Show>
          }
        >
          {(url) => (
            <Show
              when={current().kind === 'video'}
              fallback={
                <iframe
                  class="vault-file-embed-pdf"
                  data-testid="vault-file-embed-pdf"
                  src={url()}
                  title={name()}
                />
              }
            >
              <video
                class="vault-file-embed-video"
                data-testid="vault-file-embed-video"
                src={url()}
                controls
                preload="metadata"
                playsinline
              />
            </Show>
          )}
        </Show>
      </div>
    </figure>
  )
}
