import { Button } from '@ui-sdk/solid/button'
import { Input } from '@ui-sdk/solid/input'
import {
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from '@ui-sdk/solid/scroll-area'
import {
  SegmentedControl,
  SegmentedControlIndicator,
  SegmentedControlItem,
} from '@ui-sdk/solid/segmented-control'
import { createHotkeyRecorder, type Hotkey } from '@tanstack/solid-hotkeys'
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js'
import { BindingKeys, KeyLabel } from '~/components/binding-keys'
import { COMMAND_IDS, commandGroup, commandName, type CommandId } from '~/lib/commands'
import { t } from '~/lib/i18n'
import {
  bindingError,
  keymapConflicts,
  leaderError,
  recordedBinding,
  setLeader,
  type Preset,
} from '~/lib/keymap'
import type { KeymapApi } from '~/lib/use-keymap'

/** A recorder hands back a chord or a sequence; the leader is always one chord. */
function asChord(hotkey: Hotkey): string {
  return typeof hotkey === 'string' ? hotkey : hotkey.join(' ')
}

/**
 * The keymap editor, shown in Settings › Keys. It edits the preset in use and
 * never a copy: every accepted change is written at once, so the next key press
 * already follows the new map, and a refusal names the command that owns the
 * keys instead of saving a collision.
 */
export function KeymapSettings(props: { keymap: KeymapApi }) {
  const groups = createMemo(() => {
    const order: string[] = []
    const ids = new Map<string, CommandId[]>()
    for (const id of COMMAND_IDS) {
      const group = commandGroup(id)
      if (!ids.has(group)) {
        ids.set(group, [])
        order.push(group)
      }
      ids.get(group)!.push(id)
    }
    return order.map((name) => ({ name, ids: ids.get(name)! }))
  })

  return (
    <ScrollArea class="keymap-scroll" type="auto">
      <ScrollAreaViewport role="region" aria-label={t('keymap.regionAria')}>
        <ScrollAreaContent>
          <div class="keymap">
            <PresetBar keymap={props.keymap} />
            <LeaderRow keymap={props.keymap} preset={props.keymap.preset()} />

            <h3>{t('keymap.commands')}</h3>
            <For each={groups()}>
              {(group) => (
                <section class="keymap-group" aria-label={group.name}>
                  <h4>{group.name}</h4>
                  <ul class="keymap-rows">
                    <For each={group.ids}>
                      {(id) => <CommandRow keymap={props.keymap} id={id} />}
                    </For>
                  </ul>
                </section>
              )}
            </For>
          </div>
        </ScrollAreaContent>
      </ScrollAreaViewport>
      <ScrollAreaScrollbar orientation="vertical">
        <ScrollAreaThumb />
      </ScrollAreaScrollbar>
    </ScrollArea>
  )
}

/** Which saved keymap the app runs, and the name it is saved under. */
function PresetBar(props: { keymap: KeymapApi }) {
  const presets = () => props.keymap.keymap().presets
  const active = () => props.keymap.preset()
  // The name is edited in a local draft and committed on blur: the stored name
  // is trimmed, and a controlled input bound to it would swallow every space
  // the user typed at the end of the name.
  const [draft, setDraft] = createSignal(active().name, { ownedWrite: true })

  createEffect(
    () => active().name,
    (name) => {
      setDraft(name)
    },
  )

  function commit() {
    const name = draft().trim()
    if (!name || name === active().name) {
      setDraft(active().name)
      return
    }
    props.keymap.rename(name)
  }

  return (
    <section class="keymap-presets" aria-label={t('keymap.presetsAria')}>
      <h3>{t('keymap.preset')}</h3>
      {/* With one saved keymap there is nothing to switch between, and a
          one-item control reads as a field; it appears with the second preset. */}
      <Show when={presets().length > 1}>
        <SegmentedControl
          aria-label={t('keymap.presetAria')}
          value={active().id}
          onValueChange={(id) => id && props.keymap.use(id)}
        >
          <SegmentedControlIndicator />
          <For each={presets()}>
            {(preset) => (
              <SegmentedControlItem value={preset.id}>{preset.name}</SegmentedControlItem>
            )}
          </For>
        </SegmentedControl>
      </Show>

      <div class="keymap-preset-name">
        <Input
          aria-label={t('keymap.presetNameAria')}
          data-testid="preset-name"
          value={draft()}
          onValueChange={(name) => setDraft(name)}
          onBlur={commit}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              event.currentTarget.blur()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              setDraft(active().name)
              event.currentTarget.blur()
            }
          }}
        />
      </div>
      <div class="keymap-preset-actions">
        <Button
          data-testid="preset-save-as"
          onClick={() =>
            props.keymap.saveAs(
              t('keymap.newPresetName', { count: presets().length + 1 }),
            )
          }
        >
          {t('keymap.saveAsNew')}
        </Button>
        <Button
          data-testid="preset-reset"
          onClick={() => props.keymap.resetPreset()}
        >
          {t('keymap.resetKeys')}
        </Button>
        <Button
          data-testid="preset-delete"
          disabled={presets().length <= 1}
          onClick={() => props.keymap.remove()}
        >
          {t('keymap.deletePreset')}
        </Button>
      </div>
    </section>
  )
}

/** The leader every leader binding waits for. */
function LeaderRow(props: { keymap: KeymapApi; preset: Preset }) {
  // Written from the recorder's own key listener, which is not a JSX handler.
  const [message, setMessage] = createSignal<string | null>(null, { ownedWrite: true })

  const recorder = createHotkeyRecorder({
    maxSteps: 1,
    validate: (hotkey) => {
      const keys = asChord(hotkey)
      const problem = leaderError(keys)
      if (problem) {
        setMessage(problem)
        return problem
      }
      const conflicts = keymapConflicts(setLeader(props.preset, keys))
      if (conflicts.length > 0) {
        const other = conflicts[0]!.ids[0]
        const problem = other
          ? t('keymap.leaderCollision', { name: commandName(other) })
          : t('keymap.leaderCollisionOther')
        setMessage(problem)
        return problem
      }
      setMessage(null)
      return true
    },
    onRecord: (hotkey) => {
      setMessage(null)
      props.keymap.leader(asChord(hotkey))
    },
  })

  return (
    <section class="keymap-leader" aria-label={t('keymap.leader')}>
      <h3>{t('keymap.leader')}</h3>
      <div class="keymap-leader-row">
        <KeyLabel keys={props.preset.leader} />
        <Button
          data-testid="leader-record"
          onClick={() => {
            setMessage(null)
            recorder.startRecording()
          }}
        >
          {recorder.isRecording() ? t('keymap.recording') : t('keymap.changeLeader')}
        </Button>
      </div>
      <p class="hint">
        <code>&lt;leader&gt;</code> {t('keymap.leaderHint')}
      </p>
      <Show when={message()}>
        {(problem) => (
          <p class="keymap-error" role="alert">
            {problem()}
          </p>
        )}
      </Show>
    </section>
  )
}

/** One command: its keys, a recorder, and the way back to what the app ships. */
function CommandRow(props: { keymap: KeymapApi; id: CommandId }) {
  // Written from the recorder's own key listener, which is not a JSX handler.
  const [message, setMessage] = createSignal<string | null>(null, { ownedWrite: true })
  const preset = () => props.keymap.preset()

  const recorder = createHotkeyRecorder({
    // A sequence records as a sequence, so the leader can be pressed as part of
    // the shortcut instead of being typed into a field.
    maxSteps: Infinity,
    validate: (hotkey) => {
      const spec = recordedBinding(preset().leader, hotkey)
      if (!spec) {
        const problem = t('keymap.recorderInvalid')
        setMessage(problem)
        return problem
      }
      const problem = bindingError(preset(), props.id, spec)
      setMessage(problem)
      return problem ?? true
    },
    onRecord: (hotkey) => {
      const spec = recordedBinding(preset().leader, hotkey)
      if (!spec) return
      setMessage(null)
      props.keymap.bind(props.id, spec)
    },
    onClear: () => {
      setMessage(null)
      props.keymap.bind(props.id, null)
    },
  })

  return (
    <li class="keymap-row">
      <span class="keymap-name">{commandName(props.id)}</span>
      <BindingKeys preset={preset()} id={props.id} />
      <div class="keymap-actions">
        <Button
          data-testid={`record-${props.id}`}
          onClick={() => {
            setMessage(null)
            recorder.startRecording()
          }}
        >
          {recorder.isRecording() ? t('keymap.recording') : t('keymap.record')}
        </Button>
        <Button
          data-testid={`reset-${props.id}`}
          onClick={() => {
            setMessage(null)
            props.keymap.resetBinding(props.id)
          }}
        >
          {t('keymap.reset')}
        </Button>
      </div>
      <Show when={message()}>
        {(problem) => (
          <p class="keymap-error" role="alert">
            {problem()}
          </p>
        )}
      </Show>
    </li>
  )
}
