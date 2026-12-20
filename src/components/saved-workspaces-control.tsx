import {
  createMenuController,
  Menu,
  MenuContent,
  MenuGroup,
  MenuGroupLabel,
  MenuItem,
  MenuSeparator,
} from '@ui-sdk/solid/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/solid/tooltip'
import { createSignal, For, Show } from 'solid-js'
import { Icon } from '~/components/icon'
import { t } from '~/lib/i18n'
import type { WorkspaceApi } from '~/lib/use-workspace'

type SavedWorkspacesControlProps = {
  workspace: WorkspaceApi
  /** Opens Settings › Workspace, where the current view gets its name and save. */
  onManage: () => void
  /** Runs after a saved view was chosen; the stacked drawer closes on navigation. */
  onSwitched?: () => void
}

export const SWITCH_PREFIX = 'switch:'

/**
 * The panel's saved-workspaces selector: a 2rem square beside Settings in the
 * top row that opens a menu of saved views, switches to one, or opens
 * Settings › Workspace to save the current view. It is a plain button with a
 * menu controller (not a menu trigger), so a click opens the menu while the
 * control stays an ordinary button in the row.
 */
export function SavedWorkspacesControl(props: SavedWorkspacesControlProps) {
  const menu = createMenuController()
  // The menu opens from this button rather than a MenuTrigger; the signal keeps
  // `aria-expanded` in step with the controller.
  const [open, setOpen] = createSignal(false, { ownedWrite: true })
  let button: HTMLButtonElement | undefined

  function choose(value: string) {
    if (value === 'manage') {
      props.onManage()
      return
    }
    if (value.startsWith(SWITCH_PREFIX)) {
      props.workspace.switchSaved(value.slice(SWITCH_PREFIX.length))
      props.onSwitched?.()
    }
  }

  function toggleMenu() {
    if (!button) return
    if (menu.isOpen()) {
      menu.close()
      return
    }
    void menu.open({ anchor: button })
  }

  return (
    <>
      <Tooltip>
        <TooltipTrigger
          ref={(element) => {
            button = element
          }}
          render={(part) => (
            <button
              {...part}
              type="button"
              class="panel-tab"
              data-testid="workspaces-selector"
              aria-label={t('settings.saved.regionAria')}
              aria-haspopup="menu"
              aria-expanded={open() ? 'true' : 'false'}
              onClick={() => toggleMenu()}
            >
              <Icon name="workspaces" />
            </button>
          )}
        />
        <TooltipContent>{t('settings.saved.regionAria')}</TooltipContent>
      </Tooltip>
      <Menu
        controller={menu}
        presentation="auto"
        onOpenChange={(next) => setOpen(next)}
        onAction={choose}
      >
        <MenuContent
          align="start"
          class="saved-workspaces-menu sidebar-menu"
          aria-label={t('settings.saved.regionAria')}
          finalFocus={() => button}
        >
          <MenuGroup>
            <MenuGroupLabel>{t('settings.saved.regionAria')}</MenuGroupLabel>
            <Show
              when={props.workspace.saved().length > 0}
              fallback={
                <MenuItem value="none" disabled>
                  {t('workspaces.control.empty')}
                </MenuItem>
              }
            >
              <For each={props.workspace.saved()}>
                {(entry) => (
                  <MenuItem value={`${SWITCH_PREFIX}${entry.id}`}>{entry.name}</MenuItem>
                )}
              </For>
            </Show>
          </MenuGroup>
          <MenuSeparator />
          <MenuItem value="manage">{t('workspaces.control.manage')}</MenuItem>
        </MenuContent>
      </Menu>
    </>
  )
}
