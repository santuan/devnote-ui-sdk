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
import { For, Show, createEffect, createMemo, createSignal } from 'solid-js'
import { t } from '~/lib/i18n'
import { searchNotes } from '~/lib/note-search'
import type { Folder } from '~/lib/note-tree'
import type { Note } from '~/lib/notes-db'

type NoteSearchMenuProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  notes: readonly Note[]
  folders: readonly Folder[]
  /** Opens the chosen note in the active pane. */
  onOpenNote: (id: string) => void
}

/**
 * The notes palette: a command menu whose rows are the notes themselves. It
 * searches titles and body text with `searchNotes`, so its own `filter={false}`
 * keeps ui-sdk from re-filtering the ranked results, and Enter opens the
 * highlighted note in the active pane.
 */
export function NoteSearchMenu(props: NoteSearchMenuProps) {
  // The palette resets on every open: a stale query would hide the note the
  // user expected to find after the last search.
  const [query, setQuery] = createSignal('', { ownedWrite: true })
  const matches = createMemo(() => searchNotes(props.notes, props.folders, query()))

  createEffect(
    () => props.open,
    (open) => {
      if (open) setQuery('')
    },
  )

  return (
    <Dialog open={props.open} onOpenChange={(open) => props.onOpenChange(open)}>
      <DialogBackdrop />
      <DialogContent class="command-menu">
        <DialogTitle class="command-menu-title">{t('search.title')}</DialogTitle>
        <Command
          class="command-palette"
          query={query()}
          onQueryChange={(next) => setQuery(next)}
          filter={false}
          onAction={(id) => {
            props.onOpenChange(false)
            props.onOpenNote(id)
          }}
        >
          <CommandInput aria-label={t('search.inputAria')} placeholder={t('search.placeholder')} />
          <CommandEmpty>
            {props.notes.length === 0 ? t('search.emptyNoNotes') : t('search.emptyNoMatch')}
          </CommandEmpty>
          <ScrollArea class="command-scroll" type="auto">
            <ScrollAreaViewport role="region" aria-label={t('search.matchesRegion')}>
              <ScrollAreaContent>
                <CommandList>
                  <CommandGroup>
                    <CommandGroupLabel>{t('search.groupNotes')}</CommandGroupLabel>
                    <For each={matches()}>
                      {(match) => (
                        <CommandItem value={match.id} label={match.title}>
                          <span class="note-search-copy">
                            <span class="note-search-title">{match.title}</span>
                            <Show when={match.path}>
                              <span class="note-search-path">{match.path}</span>
                            </Show>
                            <Show when={match.snippet}>
                              <span class="note-search-snippet">{match.snippet}</span>
                            </Show>
                          </span>
                        </CommandItem>
                      )}
                    </For>
                  </CommandGroup>
                </CommandList>
              </ScrollAreaContent>
            </ScrollAreaViewport>
            <ScrollAreaScrollbar orientation="vertical">
              <ScrollAreaThumb />
            </ScrollAreaScrollbar>
          </ScrollArea>
        </Command>
      </DialogContent>
    </Dialog>
  )
}
