import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  createConfirm,
} from '@ui-sdk/solid/alert-dialog'
import { Button } from '@ui-sdk/solid/button'
import {
  Dialog,
  DialogBackdrop,
  DialogClose,
  DialogContent,
  DialogTitle,
} from '@ui-sdk/solid/dialog'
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
import { Tabs, TabsList, TabsPanel, TabsTab } from '@ui-sdk/solid/tabs'
import { Toggle } from '@ui-sdk/solid/toggle'
import { createEffect, createSignal, For, Show } from 'solid-js'
import { KeymapSettings } from '~/components/keymap-settings'
import {
  LOCALE_LABELS,
  LOCALES,
  locale,
  setLocale,
  t,
  type Locale,
} from '~/lib/i18n'
import { importReportText, type ImportReport } from '~/lib/import-notes'
import { resetNotesDatabase } from '~/lib/notes-db'
import { describeSavedLayout, type SavedWorkspace } from '~/lib/saved-workspaces'
import type { WorkspaceLayout } from '~/lib/sidebar-hint'
import type { Durability } from '~/lib/storage'
import type { KeymapApi } from '~/lib/use-keymap'
import type { WorkspaceApi } from '~/lib/use-workspace'
import {
  connectVault,
  disconnectVault,
  reconnectVault,
  vaultAvailability,
  vaultState,
} from '~/lib/vault/session'

type SettingsDialogProps = {
  /** Controlled by the app shell: the command menu opens the Keys section. */
  open: boolean
  onOpenChange: (open: boolean) => void
  tab: string
  onTabChange: (tab: string) => void
  keymap: KeymapApi
  workspace: WorkspaceApi
  noteCount: number
  durability: Durability | null
  importResult: ImportReport | null
  /** A file is being read and merged; a second press would race it. */
  importing: boolean
  /** The app owns Focus mode, so the control only reports a press. */
  layout: WorkspaceLayout
  onLayoutChange: (layout: WorkspaceLayout) => void
  onExport: () => void
  onImport: () => void
  /** Warm the export/import chunks when the pointer or focus reaches the control. */
  onPrefetchExport?: () => void
  onPrefetchImport?: () => void
  /** Narrow viewports stack the section tabs above the panel instead of beside it. */
  compact: boolean
}

function storageNote(durability: Durability | null): string {
  switch (durability) {
    case 'persisted':
      return t('settings.storage.persisted')
    case 'best-effort':
      return t('settings.storage.bestEffort')
    case 'unsupported':
      return t('settings.storage.unsupported')
    default:
      return t('settings.storage.checking')
  }
}

export function SettingsDialog(props: SettingsDialogProps) {
  const openTabs = () =>
    props.workspace
      .current()
      ?.panes.reduce((total, pane) => total + pane.notes.length, 0) ?? 0
  const openPanes = () => props.workspace.current()?.panes.length ?? 0
  // One question for the whole app: deleting the database cannot be undone, so
  // the button only asks and the confirming press is what deletes.
  const resetConfirmed = createConfirm()
  const [resetError, setResetError] = createSignal<string | null>(null, {
    ownedWrite: true,
  })

  // The Keys tab and Focus layout are desktop-only settings; if the viewport
  // shrinks while Keys is selected, come back to a tab the compact sheet has.
  createEffect(
    () => [props.compact, props.tab] as const,
    ([compact, tab]) => {
      if (compact && tab === 'keys') props.onTabChange('workspace')
    },
  )

  /**
   * The reset ends with a reload, because the running app holds live collections
   * of the file that was just deleted. A failure keeps the dialog open and is
   * reported in the panel instead of leaving the screen blank.
   */
  async function resetDatabase() {
    setResetError(null)
    try {
      await resetNotesDatabase()
      globalThis.location.reload()
    } catch (error) {
      setResetError(String(error))
    }
  }

  return (
    <Dialog
      open={props.open}
      onOpenChange={(open) => props.onOpenChange(open)}
      presentation="auto"
    >
      <DialogBackdrop />
      <DialogContent class="settings-dialog">
        <header class="settings-header">
          <DialogTitle>{t('settings.title')}</DialogTitle>
          <DialogClose data-testid="settings-close">{t('settings.close')}</DialogClose>
        </header>

        <Tabs
          value={props.tab}
          onValueChange={(next) => next && props.onTabChange(next)}
          orientation={props.compact ? 'horizontal' : 'vertical'}
          class="settings-tabs"
        >
          <TabsList aria-label={t('settings.sectionsAria')}>
            <TabsTab value="workspace">{t('settings.tab.workspace')}</TabsTab>
            <Show when={!props.compact}>
              <TabsTab value="keys">{t('settings.tab.keys')}</TabsTab>
            </Show>
            <TabsTab value="data">{t('settings.tab.data')}</TabsTab>
          </TabsList>

          <TabsPanel value="workspace" class="settings-panel">
            <ScrollArea class="settings-scroll" type="auto">
              <ScrollAreaViewport role="region" aria-label={t('settings.workspaceRegionAria')}>
                <ScrollAreaContent>
                  <div class="settings-workspace">
                    <section>
                      <h3>{t('settings.language')}</h3>
                      <SegmentedControl
                        class="settings-language"
                        aria-label={t('settings.languageLabel')}
                        value={locale()}
                        onValueChange={(value) => value && setLocale(value as Locale)}
                      >
                        <SegmentedControlIndicator />
                        <For each={LOCALES}>
                          {(code) => (
                            <SegmentedControlItem value={code}>
                              {LOCALE_LABELS[code]}
                            </SegmentedControlItem>
                          )}
                        </For>
                      </SegmentedControl>
                    </section>
                    <Show when={!props.compact}>
                      <section>
                        <h3>{t('settings.workspaceLayout')}</h3>
                        {/* The only workspace mode is Focus; the control reports the press and
                            the app owns it, so a reload paints the same geometry from the hint. */}
                        <Toggle
                          class="settings-layout"
                          data-testid="focus-mode"
                          pressed={props.layout === 'focus'}
                          onPressedChange={(pressed) =>
                            props.onLayoutChange(pressed ? 'focus' : 'left')
                          }
                        >
                          {t('settings.focusMode')}
                        </Toggle>
                      </section>
                    </Show>
                    <section>
                      <h3>{t('settings.panes')}</h3>
                      <p class="hint">
                        {t('settings.panesHint', { tabs: openTabs(), panes: openPanes() })}
                      </p>
                      <Button
                        data-testid="close-all"
                        disabled={!props.workspace.hasOpenNotes()}
                        onClick={() => props.workspace.closeAll()}
                      >
                        {t('settings.closeAll')}
                      </Button>
                    </section>
                    <SavedWorkspacesPanel workspace={props.workspace} />
                  </div>
                </ScrollAreaContent>
              </ScrollAreaViewport>
              <ScrollAreaScrollbar orientation="vertical">
                <ScrollAreaThumb />
              </ScrollAreaScrollbar>
            </ScrollArea>
          </TabsPanel>

          <Show when={!props.compact}>
            <TabsPanel value="keys" class="settings-panel">
              <KeymapSettings keymap={props.keymap} />
            </TabsPanel>
          </Show>

          <TabsPanel value="data" class="settings-panel">
            <ScrollArea class="settings-scroll" type="auto">
              <ScrollAreaViewport role="region" aria-label={t('settings.dataRegionAria')}>
                <ScrollAreaContent>
                  <div class="settings-sections">
                    <Show when={vaultAvailability() === 'desktop'}>
                      <VaultSettingsSection />
                    </Show>
                    <section>
                      <h3>{t('settings.data.heading')}</h3>
                      <p class="hint">{t('settings.data.hint')}</p>
                      <div class="dialog-actions">
                        <Button
                          data-testid="export"
                          onClick={() => props.onExport()}
                          onPointerEnter={() => props.onPrefetchExport?.()}
                          onFocus={() => props.onPrefetchExport?.()}
                        >
                          {t('settings.data.export')}
                        </Button>
                        <Button
                          data-testid="import"
                          disabled={props.importing}
                          onClick={() => props.onImport()}
                          onPointerEnter={() => props.onPrefetchImport?.()}
                          onFocus={() => props.onPrefetchImport?.()}
                        >
                          {t('settings.data.import')}
                        </Button>
                      </div>
                      <Show when={props.importResult}>
                        {(message) => (
                          <p
                            class="hint"
                            role="status"
                            data-tone={message().tone === 'alert' ? 'alert' : undefined}
                            data-testid="import-result"
                          >
                            {importReportText(message())}
                          </p>
                        )}
                      </Show>
                    </section>

                    <section>
                      <h3>{t('settings.storage.heading')}</h3>
                      <p class="hint">{storageNote(props.durability)}</p>
                      <p class="hint">
                        <span data-testid="settings-note-count">{props.noteCount}</span>{' '}
                        {t('settings.storage.countSuffix', { count: props.noteCount })}
                      </p>
                      <div class="dialog-actions">
                        <Button data-testid="reset-db" onClick={() => void resetConfirmed()}>
                          {t('settings.storage.reset')}
                        </Button>
                      </div>
                      <Show when={resetError()}>
                        {(reason) => (
                          <p class="hint" role="alert" data-testid="reset-error">
                            {t('settings.reset.error', { reason: reason() })}
                          </p>
                        )}
                      </Show>
                    </section>
                  </div>
                </ScrollAreaContent>
              </ScrollAreaViewport>
              <ScrollAreaScrollbar orientation="vertical">
                <ScrollAreaThumb />
              </ScrollAreaScrollbar>
            </ScrollArea>
          </TabsPanel>
        </Tabs>

        <AlertDialog controller={resetConfirmed.controller}>
          <AlertDialogBackdrop />
          <AlertDialogContent>
            <div class="confirm-copy">
              <AlertDialogTitle>{t('settings.reset.title')}</AlertDialogTitle>
              <AlertDialogDescription>
                {t('settings.reset.description')}
              </AlertDialogDescription>
            </div>
            <div class="dialog-actions">
              <AlertDialogClose>{t('action.cancel')}</AlertDialogClose>
              <AlertDialogClose
                data-variant="solid"
                value="confirm"
                data-testid="reset-confirm"
                action={() => {
                  void resetDatabase()
                }}
              >
                {t('settings.reset.confirm')}
              </AlertDialogClose>
            </div>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  )
}

/**
 * Chooses the folder that backs the library, or shows the connected one. The
 * vault selection lives in storage, so connecting, disconnecting and
 * refreshing reload the page and let the store open over the chosen library.
 */
function VaultSettingsSection() {
  const [busy, setBusy] = createSignal(false, { ownedWrite: true })
  const [error, setError] = createSignal<string | null>(null, { ownedWrite: true })
  const availability = () => vaultAvailability()
  const activeVault = () => {
    const current = vaultState()
    return current.status === 'active' ? current : null
  }
  const needsPermission = () => vaultState().status === 'needs-permission'
  const errorReason = () => {
    const current = vaultState()
    return current.status === 'error' ? current.reason : null
  }

  async function connect() {
    setError(null)
    setBusy(true)
    try {
      await connectVault()
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason))
    } finally {
      setBusy(false)
    }
  }

  async function reconnect() {
    setError(null)
    setBusy(true)
    try {
      const opened = await reconnectVault()
      if (!opened) setError(t('vault.openError', { reason: t('vault.needsPermission') }))
    } finally {
      setBusy(false)
    }
  }

  function refresh() {
    // Reloading rescans the folder from disk and rebuilds every open editor
    // from the file, so an external edit cannot be overwritten by a stale one.
    globalThis.location.reload()
  }

  return (
    <section class="settings-vault" aria-label={t('vault.heading')}>
      <h3>{t('vault.heading')}</h3>
      <Show
        when={activeVault()}
        fallback={
          <>
            <p class="hint">{t('vault.hint')}</p>
            <Show when={needsPermission()}>
              <p class="hint" data-tone="alert" data-testid="vault-status" role="status">
                {t('vault.needsPermission')}
              </p>
              <div class="dialog-actions">
                <Button
                  data-testid="vault-reconnect"
                  disabled={busy()}
                  onClick={() => void reconnect()}
                >
                  {t('vault.reconnect')}
                </Button>
              </div>
            </Show>
            <Show when={errorReason()}>
              {(reason) => (
                <p class="hint" data-tone="alert" data-testid="vault-status" role="alert">
                  {t('vault.openError', { reason: reason() })}
                </p>
              )}
            </Show>
            <Show when={availability() === 'none'}>
              <p class="hint">{t('vault.pickerUnavailable')}</p>
            </Show>
            <div class="dialog-actions">
              <Button
                data-testid="vault-connect"
                disabled={busy() || availability() === 'none'}
                onClick={() => void connect()}
              >
                {t('vault.choose')}
              </Button>
            </div>
          </>
        }
      >
        {(active) => (
          <>
            <p class="hint" data-testid="vault-status">
              {t('vault.connected', {
                name: active().info.name,
                path: active().info.path,
              })}
            </p>
            <p class="hint">{t('vault.activeHint')}</p>
            <Show when={active().failures > 0}>
              <p class="hint" data-tone="alert" role="status">
                {t('vault.failures', { count: active().failures })}
              </p>
            </Show>
            <div class="dialog-actions">
              <Button data-testid="vault-refresh" onClick={refresh}>
                {t('vault.refresh')}
              </Button>
              <Button
                data-testid="vault-disconnect"
                disabled={busy()}
                onClick={() => void disconnectVault()}
              >
                {t('vault.disconnect')}
              </Button>
            </div>
          </>
        )}
      </Show>
      <Show when={error()}>
        {(reason) => (
          <p class="hint" role="alert" data-tone="alert" data-testid="vault-settings-error">
            {reason()}
          </p>
        )}
      </Show>
    </section>
  )
}

/**
 * Save the open arrangement under a name and switch back to any saved one.
 * Names the user types stay a local draft until Save, and every action reports
 * its own refusal in the panel instead of closing the dialog.
 */
function SavedWorkspacesPanel(props: { workspace: WorkspaceApi }) {
  const [nameDraft, setNameDraft] = createSignal('', { ownedWrite: true })
  const [message, setMessage] = createSignal<
    { render: () => string; tone: 'alert' | 'info' } | null
  >(null, { ownedWrite: true })

  function save() {
    const name = nameDraft().trim()
    const problem = props.workspace.saveCurrent(name)
    if (problem) {
      setMessage({ render: () => problem, tone: 'alert' })
      return
    }
    setNameDraft('')
    setMessage({
      render: () => t('settings.saved.saved', { name }),
      tone: 'info',
    })
  }

  function switchTo(entry: SavedWorkspace) {
    const problem = props.workspace.switchSaved(entry.id)
    setMessage(
      problem
        ? { render: () => problem, tone: 'alert' }
        : {
            render: () => t('settings.saved.switched', { name: entry.name }),
            tone: 'info',
          },
    )
  }

  function remove(entry: SavedWorkspace) {
    props.workspace.removeSaved(entry.id)
    setMessage({
      render: () => t('settings.saved.deleted', { name: entry.name }),
      tone: 'info',
    })
  }

  return (
    <section class="saved-workspaces" aria-label={t('settings.saved.regionAria')}>
      <h3>{t('settings.saved.heading')}</h3>
      <p class="hint">{t('settings.saved.hint')}</p>
      <div class="saved-workspace-form">
        <div class="saved-workspace-field">
          <Input
            aria-label={t('settings.saved.name')}
            data-testid="workspace-name"
            placeholder={t('settings.saved.placeholder')}
            value={nameDraft()}
            onValueChange={(value) => setNameDraft(value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') {
                event.preventDefault()
                save()
              }
            }}
          />
        </div>
        <Button data-testid="save-workspace" onClick={save}>
          {t('settings.saved.save')}
        </Button>
      </div>
      <Show when={message()}>
        {(current) => (
          <p
            class="hint"
            role="status"
            data-tone={current().tone === 'alert' ? 'alert' : undefined}
            data-testid="workspace-message"
          >
            {current().render()}
          </p>
        )}
      </Show>
      <Show
        when={props.workspace.saved().length > 0}
        fallback={
          <p class="hint" data-testid="no-saved-workspaces">
            {t('settings.saved.empty')}
          </p>
        }
      >
        <ul class="saved-workspace-list">
          <For each={props.workspace.saved()}>
            {(entry) => (
              <li class="saved-workspace" data-testid="saved-workspace">
                <div class="saved-workspace-copy">
                  <span class="saved-workspace-name">{entry.name}</span>
                  <span class="hint saved-workspace-summary">
                    {describeSavedLayout(entry.layout)}
                  </span>
                </div>
                <div class="saved-workspace-actions">
                  <Button data-testid="workspace-switch" onClick={() => switchTo(entry)}>
                    {t('settings.saved.switch')}
                  </Button>
                  <Button data-testid="workspace-delete" onClick={() => remove(entry)}>
                    {t('settings.saved.delete')}
                  </Button>
                </div>
              </li>
            )}
          </For>
        </ul>
      </Show>
    </section>
  )
}
