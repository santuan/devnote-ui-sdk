import type { NodeViewRendererProps } from '@tiptap/core'
import type { Node as ProseMirrorNode } from '@tiptap/pm/model'
import type { NodeView } from '@tiptap/pm/view'
import Image from '@tiptap/extension-image'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@ui-sdk/solid/dialog'
import { Input } from '@ui-sdk/solid/input'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/solid/segmented-control'
import {
  Slider,
  SliderControl,
  SliderIndicator,
  SliderThumb,
  SliderTrack,
  SliderValue,
} from '@ui-sdk/solid/slider'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/solid/tooltip'
import { render } from '@solidjs/web'
import { createEffect, createSignal, For, runWithOwner, Show } from 'solid-js'
import { Icon, type IconName } from '~/components/icon'
import { t, type MessageKey } from '~/lib/i18n'
import {
  clampImageWidth,
  IMAGE_ALIGNS,
  IMAGE_WIDTH_STEP,
  MAX_IMAGE_WIDTH,
  MIN_IMAGE_WIDTH,
  normalizeImageAlign,
  type ImageAlign,
} from '~/lib/image'

const ALIGN_LABELS: Record<ImageAlign, MessageKey> = {
  left: 'image.alignLeft',
  center: 'image.alignCenter',
  right: 'image.alignRight',
}

const ALIGN_ICONS: Record<ImageAlign, IconName> = {
  left: 'align-left',
  center: 'align-center',
  right: 'align-right',
}
import { allowedImageSrc, classifyAssetSrc, resolveVaultAssetSrc } from '~/lib/vault/media'
import { requestOpenVaultFile } from '~/lib/vault/open-file'
import { vaultState } from '~/lib/vault/session'

/**
 * ProseMirror asks a node view for a DOM element and calls `update`/`destroy`.
 * Solid owns everything inside. The signal is the bridge: `update` writes the
 * new node, the component reads it.
 */
export const ImageWithNodeView = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      width: {
        default: null,
        parseHTML: (element) => {
          const raw = element.getAttribute('data-width')
          if (raw === null || raw === '') return null
          const width = Number(raw)
          return Number.isFinite(width) ? clampImageWidth(width) : null
        },
        renderHTML: (attributes) =>
          attributes.width ? { 'data-width': String(attributes.width) } : {},
      },
      align: {
        default: null,
        parseHTML: (element) => normalizeImageAlign(element.getAttribute('data-align')),
        renderHTML: (attributes) =>
          attributes.align ? { 'data-align': String(attributes.align) } : {},
      },
    }
  },
  addNodeView() {
    return (props: NodeViewRendererProps): NodeView => {
      const host = document.createElement('div')
      host.className = 'image-nodeview'
      // ProseMirror calls `update` while it builds this view, which happens
      // inside `new Editor(...)` in the component body of `NoteEditor`. The
      // write is the mirror of the editor's own imperative state, because that
      // is the only place the current node exists, so it is declared
      // intentional instead of being pushed out of the build.
      const [node, setNode] = createSignal(props.node, { ownedWrite: true })

      const updateAttributes = (attributes: Record<string, unknown>) => {
        const position = props.getPos()
        if (typeof position !== 'number') return
        // Read the live node: the props captured at creation hold the attributes
        // from that moment, so writing them back would undo later edits.
        const current = props.editor.state.doc.nodeAt(position)
        if (!current) return
        props.editor.view.dispatch(
          props.editor.state.tr.setNodeMarkup(position, undefined, {
            ...current.attrs,
            ...attributes,
          }),
        )
      }

      // ProseMirror creates the node view from a settle/ref scope where Solid 2
      // forbids new roots; detaching the owner lets this root live on its own.
      const dispose = runWithOwner(null, () =>
        render(
          () => <ImageNode node={node} updateAttributes={updateAttributes} />,
          host,
        ),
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
        // The control owns its events and its mutations; without this ProseMirror
        // types into the document from the caption input.
        stopEvent: () => true,
        ignoreMutation: () => true,
      }
    }
  },
})

type ImageNodeProps = {
  node: () => ProseMirrorNode
  updateAttributes: (attributes: Record<string, unknown>) => void
}

function attrs(node: ProseMirrorNode) {
  return node.attrs as {
    src: string
    alt?: string | null
    width?: number | null
    align?: ImageAlign | null
  }
}

function ImageNode(props: ImageNodeProps) {
  const image = () => attrs(props.node())
  const width = () => clampImageWidth(image().width)
  const align = () => normalizeImageAlign(image().align)
  const [viewerOpen, setViewerOpen] = createSignal(false, { ownedWrite: true })

  const updateWidth = (value: number | number[]) => {
    const next = Array.isArray(value) ? (value[0] ?? MAX_IMAGE_WIDTH) : value
    props.updateAttributes({ width: next >= MAX_IMAGE_WIDTH ? null : next })
  }

  // An allowed embedded source renders directly; a vault-relative path resolves
  // against the active vault and re-resolves after a rescan; a blocked scheme or
  // remote http(s) source shows a labelled box and never reaches an <img src>.
  const initialSource = attrs(props.node()).src ?? ''
  const [url, setUrl] = createSignal<string | null>(allowedImageSrc(initialSource))
  const [missing, setMissing] = createSignal(false)
  const [blocked, setBlocked] = createSignal<'scheme' | 'remote' | null>(null, {
    ownedWrite: true,
  })
  createEffect(
    () => [image().src, vaultState()] as const,
    ([source]) => {
      setMissing(false)
      const kind = classifyAssetSrc(source)
      if (kind === 'blocked') {
        setBlocked('scheme')
        setUrl(null)
        return
      }
      if (kind === 'remote') {
        setBlocked('remote')
        setUrl(null)
        return
      }
      if (kind !== 'vault') {
        setBlocked(null)
        setUrl(allowedImageSrc(source))
        return
      }
      setBlocked(null)
      setUrl(null)
      let cancelled = false
      resolveVaultAssetSrc(source)
        .then((resolved) => {
          if (!cancelled) setUrl(resolved)
        })
        .catch(() => {
          if (!cancelled) setMissing(true)
        })
      return () => {
        cancelled = true
      }
    },
  )

  function blockedCopy() {
    return blocked() === 'scheme' ? t('image.blockedScheme') : t('image.blockedRemote')
  }

  function openInTab() {
    const source = image().src
    if (classifyAssetSrc(source) === 'vault') requestOpenVaultFile(source)
  }

  return (
    <>
      <figure class="image-node" data-width={image().width ?? undefined} data-align={align()}>
        <div class="image-header">
          <Input
            class="image-caption-input"
            data-testid="image-caption"
            aria-label={t('image.captionAria')}
            placeholder={t('image.captionPlaceholder')}
            value={image().alt ?? ''}
            onValueChange={(value) => props.updateAttributes({ alt: value })}
          />
          <Slider
            class="image-width"
            value={width()}
            min={MIN_IMAGE_WIDTH}
            max={MAX_IMAGE_WIDTH}
            step={IMAGE_WIDTH_STEP}
            onValueChange={updateWidth}
          >
            <SliderValue>{width()}%</SliderValue>
            <SliderControl>
              <SliderTrack>
                <SliderIndicator />
                <SliderThumb aria-label={t('image.widthAria')} />
              </SliderTrack>
            </SliderControl>
          </Slider>
          <SegmentedControl
            class="image-align"
            aria-label={t('image.alignAria')}
            value={align()}
            onValueChange={(value) => {
              if (value === 'left' || value === 'center' || value === 'right')
                props.updateAttributes({ align: value === 'left' ? null : value })
            }}
          >
            <SegmentedControlIndicator />
            <For each={IMAGE_ALIGNS}>
              {(option) => (
                <Tooltip>
                  <TooltipTrigger
                    render={(part) => (
                      <SegmentedControlItem
                        {...part}
                        value={option}
                        aria-label={t(ALIGN_LABELS[option])}
                      >
                        <Icon name={ALIGN_ICONS[option]} class="image-align-icon" />
                      </SegmentedControlItem>
                    )}
                  />
                  <TooltipContent>{t(ALIGN_LABELS[option])}</TooltipContent>
                </Tooltip>
              )}
            </For>
          </SegmentedControl>
          <Tooltip>
            <TooltipTrigger
              class="image-expand"
              aria-label={t('image.open')}
              onClick={() => setViewerOpen(true)}
            >
              <Icon name="expand" class="image-expand-icon" />
            </TooltipTrigger>
            <TooltipContent>{t('image.open')}</TooltipContent>
          </Tooltip>
        </div>
        <div class="image-content">
          <div class="image-frame" style={`width:${width()}%`}>
            {/* Width and height reserve the placeholder's box before its bytes
                arrive, so the caption and anything below do not jump when it loads. */}
            <Show
              when={!blocked()}
              fallback={
                <div
                  class="image-missing"
                  data-testid={blocked() === 'scheme' ? 'image-blocked' : 'image-remote-blocked'}
                  role="img"
                >
                  {blockedCopy()}
                </div>
              }
            >
              <Show
                when={missing()}
                fallback={
                  <Show
                    when={url()}
                    fallback={<div class="image-loading" data-testid="image-loading" />}
                  >
                    {(source) => (
                      <img src={source()} alt={image().alt ?? ''} onDblClick={openInTab} />
                    )}
                  </Show>
                }
              >
                <div class="image-missing" data-testid="image-missing" role="img">
                  {t('vault.assetMissing', { path: image().src })}
                </div>
              </Show>
            </Show>
          </div>
        </div>
      </figure>
      <Dialog open={viewerOpen()} onOpenChange={(next) => setViewerOpen(next)}>
        <DialogBackdrop />
        <DialogContent class="image-lightbox">
          <DialogClose class="image-lightbox-close" aria-label={t('image.close')}>
            <Icon name="x" />
          </DialogClose>
          <DialogTitle class="visually-hidden">{t('image.viewerTitle')}</DialogTitle>
          <Show
            when={url()}
            fallback={
              <div
                class="image-missing"
                data-testid={
                  blocked()
                    ? blocked() === 'scheme'
                      ? 'image-blocked'
                      : 'image-remote-blocked'
                    : 'image-missing'
                }
                role="img"
              >
                {blocked()
                  ? blockedCopy()
                  : missing()
                    ? t('vault.assetMissing', { path: image().src })
                    : t('vault.mediaLoading')}
              </div>
            }
          >
            {(source) => (
              <img class="image-lightbox-image" src={source()} alt={image().alt ?? ''} />
            )}
          </Show>
          <Show when={image().alt}>
            <p class="image-lightbox-caption">{image().alt}</p>
          </Show>
        </DialogContent>
      </Dialog>
    </>
  )
}
