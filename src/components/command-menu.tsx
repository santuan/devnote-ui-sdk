import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandGroupLabel,
  CommandInput,
  CommandItem,
  CommandList,
} from '@ui-sdk/solid/command'
import { Dialog, DialogBackdrop, DialogContent, DialogTitle } from '@ui-sdk/solid/dialog'
import {
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from '@ui-sdk/solid/scroll-area'
import { For, createMemo } from 'solid-js'
import { BindingKeys, KeyLabel } from '~/components/binding-keys'
import {
  COMMAND_IDS,
  commandGroup,
  commandKeywords,
  commandName,
  type CommandId,
} from '~/lib/commands'
import { t } from '~/lib/i18n'
import type { Preset } from '~/lib/keymap'

type CommandMenuProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** The live keymap, so every row shows the keys the user actually has. */
  preset: Preset
  canRun: (id: CommandId) => boolean
  run: (id: CommandId) => void
}

/**
 * The command menu: every action in one searchable list, grouped by what it
 * touches. It is the discovery surface for the shortcuts — an action the user
 * never bound is still here — and the leader footer names the prefix that
 * leader bindings wait for.
 */
export function CommandMenu(props: CommandMenuProps) {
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
    <Dialog open={props.open} onOpenChange={(open) => props.onOpenChange(open)}>
      <DialogBackdrop />
      <DialogContent class="command-menu">
        <DialogTitle class="command-menu-title">{t('commandMenu.title')}</DialogTitle>
        <Command
          class="command-palette"
          onAction={(id) => {
            props.onOpenChange(false)
            props.run(id as CommandId)
          }}
        >
          <CommandInput
            aria-label={t('commandMenu.search')}
            placeholder={t('commandMenu.placeholder')}
          />
          <CommandEmpty>{t('commandMenu.empty')}</CommandEmpty>
          {/* The scroll area is the only scroller. ui-sdk's list reveals the
              highlighted command by walking up to the nearest scrollable
              ancestor, so the list keeps no scrollbar of its own. */}
          <ScrollArea class="command-scroll" type="auto">
            <ScrollAreaViewport role="region" aria-label={t('commandMenu.list')}>
              <ScrollAreaContent>
                <CommandList>
                  <For each={groups()}>
                    {(group) => (
                      <CommandGroup>
                        <CommandGroupLabel>{group.name}</CommandGroupLabel>
                        <For each={group.ids}>
                          {(id) => (
                            <CommandItem
                              value={id}
                              label={commandName(id)}
                              keywords={commandKeywords(id)}
                              disabled={!props.canRun(id)}
                            >
                              {commandName(id)}
                              <BindingKeys preset={props.preset} id={id} />
                            </CommandItem>
                          )}
                        </For>
                      </CommandGroup>
                    )}
                  </For>
                </CommandList>
              </ScrollAreaContent>
            </ScrollAreaViewport>
            <ScrollAreaScrollbar orientation="vertical">
              <ScrollAreaThumb />
            </ScrollAreaScrollbar>
          </ScrollArea>
        </Command>
        <p class="command-menu-footer">
          <span>{t('commandMenu.leader')}</span>
          <KeyLabel keys={props.preset.leader} />
          <span>{t('commandMenu.thenKey')}</span>
        </p>
      </DialogContent>
    </Dialog>
  )
}
