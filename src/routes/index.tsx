import { createFileRoute } from '@tanstack/solid-router'
import {
  createComponent,
  createSignal,
  For,
  lazy,
  Loading,
  onSettled,
  runWithOwner,
  Show,
  type Component,
} from 'solid-js'
import { Logo } from '~/components/logo'
import type { NotesProps } from '~/components/notes-app'
import { t } from '~/lib/i18n'
import type { NotesDatabase } from '~/lib/notes-db'
import {
  readSidebarHint,
  COLLAPSED_SHELL_STYLE,
  fitFocusWidth,
  shellColumns,
} from '~/lib/sidebar-hint'
import { ensurePersistentStorage, type Durability } from '~/lib/storage'
import { STACK_BELOW } from '~/lib/use-viewport'
import { registerServiceWorker } from '~/lib/pwa'
import { MAX_SIDEBAR, MIN_SIDEBAR } from '~/lib/workspace'

export const Route = createFileRoute('/')({
  component: Home,
})

// The failure screen is only reachable when the database refuses to open, so
// it stays out of the first paint and its ui-sdk controls load on demand.
const DatabaseError = lazy(() =>
  import('~/components/database-error').then((module) => ({
    default: module.DatabaseError,
  })),
)

type LoadedApp = {
  Notes: Component<NotesProps>
  db: NotesDatabase
}

/**
 * The startup shell: it paints before the database module is fetched. The notes
 * app and the SQLite persistence are separate chunks, so the first paint does
 * not wait for either.
 */
function Home() {
  // Written from promise callbacks, which may run inside an active Solid scope;
  // Solid 2 only allows that for signals that opt into owned writes.
  const [app, setApp] = createSignal<LoadedApp | null>(null, { ownedWrite: true })
  const [failure, setFailure] = createSignal<unknown>(null, { ownedWrite: true })
  const [durability, setDurability] = createSignal<Durability | null>(null, {
    ownedWrite: true,
  })

  onSettled(() => {
    registerServiceWorker()
  })

  void (async () => {
    try {
      const { openNotesDatabase } = await import('~/lib/notes-db')
      const db = await openNotesDatabase()
      // The store is watched from the module that owns the connection: a crash
      // is reopened with cleanup + preload, and the live queries are told.
      const { installStoreRecovery } = await import('~/lib/notes-recovery')
      installStoreRecovery({
        notes: db.notes,
        workspace: db.workspace,
        folders: db.folders,
        savedWorkspaces: db.savedWorkspaces,
      })
      const { Notes } = await import('~/components/notes-app')
      runWithOwner(null, () => setApp({ Notes, db }))
    } catch (error) {
      runWithOwner(null, () => setFailure(error))
    }
  })()
  void (async () => {
    try {
      const durability = await ensurePersistentStorage()
      runWithOwner(null, () => setDurability(durability))
    } catch {
      runWithOwner(null, () => setDurability('unsupported'))
    }
  })()

  // A database that will not open is not a small line in the panel: there is no
  // list, no editor, and nothing any control behind it could act on. It takes
  // the whole screen, and it replaces the startup shell instead of sitting on
  // top of one that will never load.
  return (
    <Show when={failure()} fallback={
      <Show when={app()} keyed fallback={<Startup />}>
        {(loaded) => (
          // A getter, not a value: `Show`'s children run inside its own scope, so
          // reading `durability()` here is what the untracked-read guard reports
          // and what leaves the Storage copy at its checking text when the answer
          // lands after the app mounts. The component reads it in its own scope.
          createComponent(loaded.Notes, {
            ready: loaded.db,
            get durability() {
              return durability()
            },
          })
        )}
      </Show>
    }>
      {(error) => (
        <Loading fallback={null}>
          <DatabaseError error={error()} />
        </Loading>
      )}
    </Show>
  )
}

/**
 * The startup shell reserves the saved sidebar width so the swap to the app does
 * not move the notes panel. Returns undefined when the shell stacks into one
 * column, where the CSS rules already own the layout.
 */
function startupColumns(sidebarHint: number, viewport: number): string | undefined {
  if (viewport <= STACK_BELOW) return undefined
  const max = Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, viewport * 0.55))
  return shellColumns(Math.min(sidebarHint, max))
}

/**
 * The prerendered shell ships one default hint from the build. The browser owns
 * the saved one, so an inline script applies it as soon as the shell is parsed,
 * before the first frame: layout, saved sidebar width, collapsed state and the
 * order and current view of the panel tabs. Without it the skeleton paints the
 * defaults and the swap to the saved shell moves the panel.
 */
const STARTUP_HINT_SCRIPT = `(() => {
  const shell = document.currentScript && document.currentScript.parentElement
  if (!shell || !shell.classList.contains('shell')) return
  try {
    const rawLocale = localStorage.getItem('devnote:locale')
    const base = typeof rawLocale === 'string' ? rawLocale.trim().toLowerCase().split(/[-_]/)[0] : 'en'
    const locale = base === 'es' ? 'es' : 'en'
    document.documentElement.lang = locale
    // The prerendered shell is painted in English; a stored Spanish preference
    // translates its few text nodes before the first frame, before hydration.
    if (locale === 'es') {
      const labels = {
        'Loading notes…': 'Cargando notas…',
        'New note': 'Nueva nota',
        'Search notes': 'Buscar notas',
        'Settings': 'Configuración',
      }
      const status = shell.querySelector('[data-testid="db-loading"]')
      if (status) status.textContent = labels['Loading notes…']
      for (const label of shell.querySelectorAll('.pane-empty-label')) {
        const next = labels[label.textContent]
        if (next) label.textContent = next
      }
      const setAria = (selector, from, to) => {
        for (const element of shell.querySelectorAll(selector)) {
          if (element.getAttribute('aria-label') === from) element.setAttribute('aria-label', to)
        }
      }
      setAria('.sidebar', 'Notes', 'Notas')
      setAria('.canvas', 'Workspace', 'Espacio de trabajo')
      setAria('.pane-skeleton', 'Note pane', 'Panel de nota')
    }
  } catch {}
  let raw = null
  try {
    raw = JSON.parse(localStorage.getItem('devnote:sidebar') || 'null')
  } catch {}
  const hint = typeof raw === 'number' ? { width: raw } : raw && typeof raw === 'object' ? raw : {}
  const clamp = (value, min, max) => Math.min(max, Math.max(min, Math.round(value)))
  const width = clamp(
    typeof hint.width === 'number' && Number.isFinite(hint.width) ? hint.width : 320,
    300,
    720,
  )
  const layout = hint.layout === 'focus' ? 'focus' : 'left'
  const focusWidth = Math.max(
    320,
    Math.round(
      typeof hint.focusWidth === 'number' && Number.isFinite(hint.focusWidth)
        ? hint.focusWidth
        : 720,
    ),
  )
  const collapsed = hint.collapsed === true
  const viewport = document.documentElement.clientWidth
  const capped = Math.min(720, Math.max(300, viewport * 0.55))
  const sidebarPx = Math.min(width, capped)
  shell.setAttribute('data-layout', layout)
  if (viewport <= 960) {
    // Stacked, the notes panel is an offcanvas drawer: the shell is the canvas
    // and the pane header keeps the only logo toggle. The saved sidebar width
    // is not reserved.
    shell.setAttribute('data-startup-collapsed', '')
    shell.setAttribute('data-stacked', '')
    shell.style.gridTemplateColumns = 'minmax(0,1fr)'
    shell.style.gridTemplateRows = 'minmax(0,1fr)'
    shell.style.gridTemplateAreas = "'canvas'"
  } else if (collapsed) {
    shell.setAttribute('data-startup-collapsed', '')
    shell.removeAttribute('data-stacked')
    shell.style.gridTemplateColumns = 'minmax(0,1fr)'
    shell.style.gridTemplateRows = 'minmax(0,1fr)'
    shell.style.gridTemplateAreas = "'canvas'"
  } else {
    shell.removeAttribute('data-startup-collapsed')
    shell.removeAttribute('data-stacked')
    shell.style.gridTemplateColumns = sidebarPx + 'px var(--splitter) minmax(0,1fr)'
    shell.style.gridTemplateRows = ''
    shell.style.gridTemplateAreas = ''
  }
  // Keep the centered pane clear of the top-right exit control: reserve the same
  // 48px on both sides (2rem button + 0.5rem offset + 0.5rem gap). The canvas is
  // the window minus the sidebar and its 10px splitter while the panel is shown.
  const canvasWidth = collapsed ? viewport : viewport - sidebarPx - 10
  const shownFocusWidth = Math.min(focusWidth, Math.max(320, canvasWidth - 96))
  const focus = layout === 'focus' && viewport > 960
  const workspace = shell.querySelector('.workspace-layout')
  const pane = shell.querySelector('.pane-skeleton')
  if (workspace) {
    if (focus) workspace.setAttribute('data-focus', '')
    else workspace.removeAttribute('data-focus')
  }
  if (pane) {
    if (focus) {
      pane.style.order = '2'
      pane.style.flex = '0 1 ' + shownFocusWidth + 'px'
      pane.style.minWidth = '0'
      pane.style.marginInline = 'auto'
    } else {
      pane.style.order = ''
      pane.style.flex = ''
      pane.style.minWidth = ''
      pane.style.marginInline = ''
    }
  }
  const rawTabs = Array.isArray(hint.tabs) ? hint.tabs : []
  const order = []
  for (const tab of rawTabs) {
    if (
      (tab === 'all' || tab === 'pinned' || tab === 'search') &&
      !order.includes(tab)
    ) {
      order.push(tab)
    }
  }
  for (const tab of ['all', 'pinned', 'search']) {
    if (!order.includes(tab)) order.push(tab)
  }
  const view = hint.view === 'pinned' ? 'pinned' : 'all'
  const group = shell.querySelector('.panel-tab-group')
  if (group) {
    const buttons = new Map()
    for (const button of group.querySelectorAll('[data-tab]')) {
      buttons.set(button.getAttribute('data-tab'), button)
    }
    for (const tab of order) if (buttons.has(tab)) group.appendChild(buttons.get(tab))
    for (const [tab, button] of buttons) {
      button.setAttribute('aria-pressed', tab === view ? 'true' : 'false')
    }
  }
})()`

function Startup() {
  // The shell paints before the database chunk is even fetched. The real app
  // replaces it once the database is ready; the sidebar and canvas already hold
  // the layout, so the swap does not move the page. The saved sidebar width,
  // collapsed state and layout are read synchronously so the notes panel does not
  // jump horizontally, disappear, or change sides when the workspace row arrives.
  const hint = readSidebarHint()
  const viewport = typeof window === 'undefined' ? 0 : document.documentElement.clientWidth
  // Narrow viewports stack: the notes panel is an offcanvas drawer, so the
  // startup shell paints the same full-canvas geometry as the collapsed shell.
  const stacked = viewport > 0 && viewport <= STACK_BELOW
  const columns =
    stacked || hint.collapsed
      ? COLLAPSED_SHELL_STYLE
      : startupColumns(hint.width, viewport)
  const focusMode = hint.layout === 'focus'
  const focus = focusMode && viewport > STACK_BELOW
  // `--splitter` is 10px; the open shell is sidebar + splitter + canvas. Stacked
  // has no sidebar track, so the canvas is the window.
  const sidebarShown =
    stacked || hint.collapsed
      ? 0
      : Math.min(hint.width, Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, viewport * 0.55)))
  const canvasWidth = viewport - (stacked || hint.collapsed ? 0 : sidebarShown + 10)
  const focusStyle = focus
    ? `order:2;flex:0 1 ${fitFocusWidth(hint.focusWidth, canvasWidth)}px;min-width:0;margin-inline:auto`
    : undefined
  return (
    <main
      class="shell"
      style={columns}
      data-layout={hint.layout}
      data-stacked={stacked || undefined}
      data-startup-collapsed={stacked || hint.collapsed ? '' : undefined}
    >
      {focusMode && !stacked ? (
        <div class="focus-logo">
          <button
            type="button"
            class="panel-logo-toggle panel-tab-ghost"
            disabled
            aria-hidden="true"
          >
            <Logo class="panel-logo" />
          </button>
        </div>
      ) : null}
      {/* Stacked hides the desktop focus logo and shows this fixed bottom-left
          ghost once the hint script sets data-stacked, matching the loaded app. */}
      <div class="mobile-logo">
        <button
          type="button"
          class="panel-logo-toggle panel-tab-ghost"
          disabled
          aria-hidden="true"
        >
          <Logo class="panel-logo" />
        </button>
      </div>
      {!stacked && !hint.collapsed ? (
        <aside class="sidebar" aria-label={t('app.notesSidebar')} aria-busy="true">
          {/* The panel's chrome, in the order and view the hint saved: the
              loaded app replaces these boxes in place, so the swap cannot move
              the list down. The status keeps its row with the list controls. */}
          <div class="panel-tabs">
            <div class="panel-leading">
              {focusMode ? (
                <span class="panel-logo-spacer" aria-hidden="true" />
              ) : (
                <button
                  type="button"
                  class="panel-logo-toggle panel-tab-ghost"
                  disabled
                  aria-hidden="true"
                >
                  <Logo class="panel-logo" />
                </button>
              )}
            </div>
            <div class="panel-tab-actions">
              {/* The loaded panel paints the saved-workspaces selector, Settings
                  and the panel's close here. The ghost count has to match or the
                  swap shifts the controls. */}
              <button
                type="button"
                class="panel-tab panel-tab-ghost"
                disabled
                aria-hidden="true"
              />
              <button
                type="button"
                class="panel-tab panel-tab-ghost"
                disabled
                aria-hidden="true"
              />
              <button
                type="button"
                class="panel-tab panel-tab-ghost"
                disabled
                aria-hidden="true"
              />
            </div>
          </div>
          <div class="panel-list-row">
            <div class="panel-views">
              <div class="panel-tab-group">
                {/* The view tabs and note search share one reorderable group;
                    their order rides hint.tabs. */}
                <For each={hint.tabs}>
                  {(tab) => (
                    <button
                      type="button"
                      class="panel-tab panel-tab-ghost"
                      data-tab={tab}
                      disabled
                      aria-pressed={hint.view === tab ? 'true' : 'false'}
                      aria-hidden="true"
                    />
                  )}
                </For>
              </div>
            </div>
            <p class="hint panel-status" role="status" data-testid="db-loading">
              {t('app.loadingNotes')}
            </p>
          </div>
        </aside>
      ) : null}
      <section class="canvas" aria-label={t('app.workspace')} aria-busy="true">
        {/* The loaded workspace starts as one active empty pane, with a 2rem
            "New note" action centred in its body. Reserve that pane, frame and
            control before the database opens, so the swap paints into a layout
            that is already the measured one. The header and its panel toggle
            belong to the collapsed shell, where the loaded pane keeps them even
            while empty. */}
        <div class="workspace-layout" data-focus={focus || undefined}>
          <section
            class="pane pane-skeleton"
            aria-label={t('app.notePane')}
            data-active=""
            data-placement="column"
            style={focusStyle}
          >
            <header class="pane-header startup-pane-header" aria-hidden="true">
              <Show when={!focusMode}>
                <button
                  type="button"
                  class="panel-logo-toggle panel-tab-ghost pane-panel-toggle"
                  disabled
                  aria-hidden="true"
                >
                  <Logo class="panel-logo" />
                </button>
              </Show>
            </header>
            <div class="pane-panels">
              {/* The same markup and data-slot as ui-sdk's Button, without
                  pulling the ui-sdk kernel into the first paint for a disabled
                  ghost: the loaded app replaces it before it can be pressed. */}
              <div class="pane-empty-actions">
                <button
                  type="button"
                  class="pane-empty pane-empty-ghost"
                  data-slot="button"
                  disabled
                  aria-hidden="true"
                >
                  <span class="pane-empty-label">{t('app.newNote')}</span>
                </button>
                <button
                  type="button"
                  class="pane-empty-action pane-empty-ghost"
                  data-slot="button"
                  disabled
                  aria-hidden="true"
                >
                  <span class="pane-empty-label">{t('app.searchNotes')}</span>
                </button>
                <button
                  type="button"
                  class="pane-empty-action pane-empty-ghost"
                  data-slot="button"
                  disabled
                  aria-hidden="true"
                >
                  <span class="pane-empty-label">{t('app.settings')}</span>
                </button>
              </div>
            </div>
          </section>
        </div>
      </section>
      <script innerHTML={STARTUP_HINT_SCRIPT} />
    </main>
  )
}
