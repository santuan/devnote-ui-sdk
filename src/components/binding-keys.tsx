import { createFormatForDisplay } from '@tanstack/solid-hotkeys'
import { Show } from 'solid-js'
import type { CommandId } from '~/lib/commands'
import { t } from '~/lib/i18n'
import type { Preset } from '~/lib/keymap'

/**
 * The format helper takes the engine's chord type, a literal union; a stored key
 * is a string that `keymap.ts` validated, so it is that language at runtime.
 */
function label(format: (keys: never) => string, keys: string): string {
  return format(keys as never)
}

/**
 * The keys of one command. A leader binding reads as nvim writes it, `<leader>`
 * followed by its key, because the leader itself is long enough that spelling it
 * in every row would bury the key that matters.
 */
export function BindingKeys(props: { preset: Preset; id: CommandId }) {
  const format = createFormatForDisplay()
  const spec = () => props.preset.bindings[props.id] ?? null

  return (
    <Show
      when={spec()}
      fallback={<span class="binding-keys" data-empty="true">{t('keymap.unassigned')}</span>}
    >
      {(binding) => (
        <span class="binding-keys" aria-hidden="true">
          <Show
            when={binding().kind === 'leader'}
            fallback={<kbd class="binding-key">{label(format, binding().keys)}</kbd>}
          >
            <kbd class="binding-key binding-key-leader">&lt;leader&gt;</kbd>
            <kbd class="binding-key">{binding().keys.trim()}</kbd>
          </Show>
        </span>
      )}
    </Show>
  )
}

/** One chord as the user reads it on this platform. */
export function KeyLabel(props: { keys: string }) {
  const format = createFormatForDisplay()
  return <kbd class="binding-key">{label(format, props.keys)}</kbd>
}

/**
 * The keys of one command as plain inline text, without the keycap frame: an
 * empty pane's button wears its shortcut at a quieter opacity than its label.
 * An unbound command renders nothing, so the button keeps only its name.
 */
export function BindingHint(props: { preset: Preset; id: CommandId; class?: string }) {
  const format = createFormatForDisplay()
  const spec = () => props.preset.bindings[props.id] ?? null

  return (
    <Show when={spec()}>
      {(binding) => (
        <span class={props.class ?? 'binding-hint'} aria-hidden="true">
          {binding().kind === 'leader'
            ? `<leader>${binding().keys.trim()}`
            : label(format, binding().keys)}
        </span>
      )}
    </Show>
  )
}
