import { bindDrag, dragThreshold } from '@ui-sdk/core'
import {
  AlertDialog,
  AlertDialogBackdrop,
  AlertDialogClose,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogTitle,
  createConfirm,
} from '@ui-sdk/solid/alert-dialog'
import {
  Drawer,
  DrawerBackdrop,
  DrawerContent,
  DrawerTitle,
} from '@ui-sdk/solid/drawer'
import {
  createMenuController,
  Menu,
  MenuContent,
  MenuItem,
  MenuSeparator,
  MenuSub,
  MenuSubContent,
  MenuSubTrigger,
} from '@ui-sdk/solid/menu'
import {
  ScrollArea,
  ScrollAreaContent,
  ScrollAreaScrollbar,
  ScrollAreaThumb,
  ScrollAreaViewport,
} from '@ui-sdk/solid/scroll-area'
import {
  createToaster,
  Toast,
  ToastAction,
  ToastProgress,
  ToastRegion,
  ToastTitle,
} from '@ui-sdk/solid/toast'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/solid/tooltip'
import { createEffect, createMemo, createSignal, For, lazy, Loading, onCleanup, Show } from 'solid-js'
import { AppHotkeys, type CommandActions } from '~/components/app-hotkeys'
import { ContextMenuArea } from '~/components/context-menu-area'
import { Icon } from '~/components/icon'
import { LeaderChip, usePendingLeader } from '~/components/leader-hint'
import { NotePanes, preloadNoteEditor } from '~/components/note-panes'
import { PanelIconButton, PanelTabs, PanelToggle } from '~/components/panel-tabs'
import { SavedWorkspacesControl, SWITCH_PREFIX } from '~/components/saved-workspaces-control'
import {
  depthStyle,
  folderMoveTargets,
  noteMoveTargets,
  rowKey,
  sidebarRows,
} from '~/components/sidebar-tree'
import { StoreAlert } from '~/components/store-alert'
import { Splitter } from '~/components/splitter'
import { VaultImageImport } from '~/components/vault-image-import'
import { VaultInsertDialog } from '~/components/vault-insert-dialog'
import {
  endEdgeSwipe,
  IDLE_EDGE_SWIPE,
  moveEdgeSwipe,
  startEdgeSwipe,
  type EdgeSwipeState,
} from '~/lib/edge-swipe'
import { emptyDocument } from '~/lib/empty-document'
import {
  createFolder,
  deleteFolder,
  moveFolderTo,
  moveNoteToFolder,
  renameFolder,
  reorderFolders,
  reorderNotes,
} from '~/lib/folders'
import { hasDesktopImport, pickDesktopImport } from '~/lib/desktop-import'
import type { ImportReport } from '~/lib/import-notes'
import { editedTime, isoTimestamp } from '~/lib/relative-time'
import { t } from '~/lib/i18n'
import {
  descendantFolderIds,
  folderPathIds,
  noteCountsByFolder,
  notesInFolder,
  type Folder,
} from '~/lib/note-tree'
import {
  createNote as insertNote,
  deleteNote,
  renameNote,
  restoreNote,
  setPinned,
} from '~/lib/notes-lifecycle'
import { mayStartDrag } from '~/lib/pointer-press'
import {
  rowDropPlan,
  rowTargetAt,
  type RowBox,
  type RowKind,
  type RowSource,
  type RowTarget,
} from '~/lib/row-drag'
import { useKeymap } from '~/lib/use-keymap'
import type { Note, NotesDatabase } from '~/lib/notes-db'
import { type NotesTab, type PanelItem, reorderTabs } from '~/lib/panel-tabs'
import {
  clampFocusWidth,
  COLLAPSED_SHELL_STYLE,
  readSidebarHint,
  shellColumns,
  writeSidebarHint,
  type WorkspaceLayout,
} from '~/lib/sidebar-hint'
import type { Durability } from '~/lib/storage'
import { useLiveRows } from '~/lib/use-live-rows'
import { useWorkspace } from '~/lib/use-workspace'
import { useViewport } from '~/lib/use-viewport'
import {
  hexAnnotationErrorReasonOf,
  HEX_ANNOTATION_ERROR_EVENT,
} from '~/lib/hex-annotation'
import { hasFileDrag, importDroppedImages } from '~/lib/vault/file-drop'
import { openVaultFilePathOf, OPEN_VAULT_FILE_EVENT } from '~/lib/vault/open-file'
import { baseVaultName, mediaKindOf, vaultFileTabId } from '~/lib/vault/paths'
import {
  canRevealVaultItem,
  reconnectVault,
  revealVaultItem,
  vaultFiles,
  vaultState,
  vaultWriteError,
} from '~/lib/vault/session'
import {
  DEFAULT_SIDEBAR,
  MAX_COLUMNS,
  MAX_SIDEBAR,
  MIN_SIDEBAR,
} from '~/lib/workspace'

export type NotesProps = { ready: NotesDatabase; durability: Durability | null }

// The dialogs are opened by a click or a chord, never by the first paint. Each
// one lives in its own chunk; the settings button and the import/export
// controls warm theirs on hover or focus, while the keyboard-only palettes load
// the first time their shortcut opens them.
const SettingsLoading = () => (
  <div class="settings-loading" role="status" aria-live="polite">
    {t('settings.loading')}
  </div>
)
const SettingsDialog = lazy(() =>
  import('~/components/settings-dialog').then((module) => ({
    default: module.SettingsDialog,
  })),
)
const CommandMenu = lazy(() =>
  import('~/components/command-menu').then((module) => ({ default: module.CommandMenu })),
)
const NoteSearchMenu = lazy(() =>
  import('~/components/note-search-menu').then((module) => ({
    default: module.NoteSearchMenu,
  })),
)

/**
 * What each collection state means, in words. The panel's status line paints its
 * state as a mark and prints the store's own word beside it; this sentence is what
 * a reader who cannot see the mark's colour gets instead. The vocabulary is
 * `@tanstack/db`'s, and an unknown state falls back to its own name.
 */
function statusWord(status: string): string {
  switch (status) {
    case 'idle':
      return t('status.word.idle')
    case 'loading':
      return t('status.word.loading')
    case 'ready':
      return t('status.word.ready')
    case 'error':
      return t('status.word.error')
    case 'crashed':
      return t('status.word.crashed')
    case 'cleaned-up':
      return t('status.word.cleanedUp')
    default:
      return status
  }
}

function statusMeaningOf(status: string): string {
  switch (status) {
    case 'idle':
      return t('status.meaning.idle')
    case 'loading':
      return t('status.meaning.loading')
    case 'ready':
      return t('status.meaning.ready')
    case 'error':
      return t('status.meaning.error')
    case 'crashed':
      return t('status.meaning.crashed')
    case 'cleaned-up':
      return t('status.meaning.cleanedUp')
    default:
      return t('status.meaning.unknown', { status })
  }
}

/**
 * The notes app, loaded after the database is ready. It owns the note list, the
 * workspace shell and the editor; the editor and the export/import modules are
 * themselves loaded on demand.
 */
function importReadFailure(fileName: string, error: unknown): ImportReport {
  const reason = error instanceof Error ? error.message : String(error)
  return { kind: 'read-failed', fileName, reason, tone: 'alert' }
}

const EDGE_SWIPE_IGNORED = 'input, textarea, select'
const EDGE_SWIPE_OVERLAY =
  "[data-slot='dialog-content']:not([hidden]), [data-slot='drawer-content']:not([hidden]), [data-slot='menu-content']:not([hidden]), [data-slot='popover-content']:not([hidden])"

function edgeSwipeIgnored(target: EventTarget | null): boolean {
  if (!(target instanceof Element)) return false
  if (target.closest(EDGE_SWIPE_IGNORED)) return true
  for (let node: Element | null = target; node; node = node.parentElement) {
    const overflowX = getComputedStyle(node).overflowX
    if (
      (overflowX === 'auto' || overflowX === 'scroll') &&
      node.scrollWidth > node.clientWidth + 1 &&
      Math.abs(node.scrollLeft) > 0
    ) {
      return true
    }
  }
  return false
}

function edgeSwipeOverlayOpen(): boolean {
  return typeof document !== 'undefined' && document.querySelector(EDGE_SWIPE_OVERLAY) !== null
}

function edgeSwipeStartsOnToggle(target: EventTarget | null): boolean {
  return target instanceof Element && target.closest('[data-testid="notes-toggle"]') !== null
}

export function Notes(props: NotesProps) {
  const notes = useLiveRows<Note>((q) =>
    q
      .from({ note: props.ready.notes })
      .orderBy(({ note }) => note.updatedAt, 'desc'),
  )
  // Folders come from the same store as the notes, so the tree paints from one
  // live list and a folder write never waits for a separate query.
  const folders = useLiveRows<Folder>((q) => q.from({ folder: props.ready.folders }))
  const workspace = useWorkspace(props.ready)
  const keymap = useKeymap()
  // The keys a leader sequence has matched so far, read from the hotkey engine.
  const pendingLeader = usePendingLeader()
  const { viewport, stacked } = useViewport()
  // The blank space of the list is a creation surface of its own. It opens
  // from the pointer, so it needs no trigger part and no wrapper around rows.
  const listMenu = createMenuController()
  // The collapsed logo's right-click action row (search, workspaces, settings).
  const logoMenu = createMenuController()
  // The delete toast lives in the app's own queue so a database reset tears it
  // down with the screen that showed it.
  const toaster = createToaster()
  onCleanup(() => toaster.dismiss())
  const [importResult, setImportResult] = createSignal<ImportReport | null>(null, {
    ownedWrite: true,
  })
  // An import reads the file, parses it and writes in one go, so the button has
  // to say it is working: a second press would race the first one's writes.
  const [importing, setImporting] = createSignal(false, { ownedWrite: true })
  // The command menu and the settings section it can open are shell view state,
  // because a command (and its shortcut) may reach them from anywhere. A hotkey
  // callback and the dialog's own dismissal both write them, and neither is a
  // JSX handler, so the writes opt out of the owned-scope guard.
  const [paletteOpen, setPaletteOpen] = createSignal(false, { ownedWrite: true })
  const [findOpen, setFindOpen] = createSignal(false, { ownedWrite: true })
  const [settingsOpen, setSettingsOpen] = createSignal(false, { ownedWrite: true })
  const [settingsTab, setSettingsTab] = createSignal('workspace', { ownedWrite: true })
  // Once a lazy dialog has been opened it stays mounted, so closing it keeps
  // its exit motion and reopening it never waits for the chunk again.
  const [settingsMounted, setSettingsMounted] = createSignal(false, { ownedWrite: true })
  const [paletteMounted, setPaletteMounted] = createSignal(false, { ownedWrite: true })
  const [findMounted, setFindMounted] = createSignal(false, { ownedWrite: true })
  // Inline rename: the draft belongs to the field, so the note (and therefore
  // every tab showing it) keeps its old name until the edit is committed.
  const [renaming, setRenaming] = createSignal<string | null>(null, { ownedWrite: true })
  const [nameDraft, setNameDraft] = createSignal('', { ownedWrite: true })
  // A folder's rename is the same field in a folder row. It differs in one way:
  // Escape drops the draft instead of committing it, so the two are separate.
  const [renamingFolder, setRenamingFolder] = createSignal<string | null>(null, {
    ownedWrite: true,
  })
  const [folderDraft, setFolderDraft] = createSignal('', { ownedWrite: true })
  // One question, answered per row: `createConfirm` queues a second delete
  // behind the answer to the first, so the trash button and the menu item never
  // stack two dialogs.
  const removeConfirmed = createConfirm<{ id: string; title: string }>()
  // The folder question is its own controller: it asks about structure and says
  // that the notes survive, which is the opposite of what the note dialog says.
  const removeFolderConfirmed = createConfirm<{ id: string; name: string }>()
  // The last delete the store refused, by the name of the note it kept. The
  // write rolls itself back, so the row stays; without this line the user would
  // see it come back and never learn why.
  const [deleteFailure, setDeleteFailure] = createSignal<string | null>(null, {
    ownedWrite: true,
  })
  const [sidebarDraft, setSidebarDraft] = createSignal<number | null>(null, {
    ownedWrite: true,
  })
  // Whether the notes panel is hidden, which view it shows and the order of its
  // icon tabs. View preferences kept beside the width hint so the startup shell
  // paints the same chrome before the database opens.
  const hint = readSidebarHint()
  const [collapsed, setCollapsed] = createSignal(hint.collapsed, {
    ownedWrite: true,
  })
  // The stacked notes panel is an offcanvas drawer whose open state is
  // transient: it starts closed, closes when the viewport leaves stacked, and
  // never writes the desktop `collapsed` preference.
  const [mobileSidebarOpen, setMobileSidebarOpen] = createSignal(false, {
    ownedWrite: true,
  })
  const [view, setView] = createSignal<NotesTab>(hint.view, { ownedWrite: true })
  const [tabOrder, setTabOrder] = createSignal<PanelItem[]>(hint.tabs, {
    ownedWrite: true,
  })
  // Which folders the tree has open. A view preference like the panel's width,
  // so it rides the same hint and the workspace row keeps only its own model.
  const [expandedFolders, setExpandedFolders] = createSignal<Set<string>>(
    new Set(hint.expandedFolders),
    { ownedWrite: true },
  )
  // Whether Focus mode is on. A hint field like the width, so the startup shell
  // paints the same focused box before the database opens.
  const [layout, setLayout] = createSignal<WorkspaceLayout>(hint.layout, {
    ownedWrite: true,
  })
  // Focus mode's centered pane width, another hint field: the two splitters
  // change it symmetrically and the startup shell reserves the same box.
  const [focusWidth, setFocusWidth] = createSignal(hint.focusWidth, {
    ownedWrite: true,
  })
  // Whether the sidebar was open when Focus began, so leaving Focus returns it
  // to that state; the hint persists it across a reload while focused.
  const [focusSidebarOpen, setFocusSidebarOpen] = createSignal(hint.focusSidebarOpen, {
    ownedWrite: true,
  })
  let shell: HTMLElement | undefined
  let fileInput: HTMLInputElement | undefined
  // Whether an external file drag is over the sidebar; the panel wears the
  // dashed drop frame while a file could land, and clears it on leave or drop.
  const [fileDropActive, setFileDropActive] = createSignal(false, { ownedWrite: true })
  let fileDragDepth = 0

  function isFileDrag(event: DragEvent): boolean {
    return hasFileDrag(event.dataTransfer?.types)
  }

  /**
   * Stop the webview/browser default for every external file drag, so a drop
   * anywhere outside the sidebar never navigates the app to the file. Only the
   * sidebar accepts the drop, and only there does the cursor promise a copy.
   */
  function blockFileDrop(event: DragEvent): void {
    if (!isFileDrag(event)) return
    event.preventDefault()
    if (event.type === 'dragover' && event.dataTransfer) {
      const overSidebar =
        event.target instanceof Element && event.target.closest('.sidebar') !== null
      event.dataTransfer.dropEffect = overSidebar ? 'copy' : 'none'
    }
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('dragover', blockFileDrop)
    window.addEventListener('drop', blockFileDrop)
  }
  onCleanup(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener('dragover', blockFileDrop)
      window.removeEventListener('drop', blockFileDrop)
    }
  })

  function sidebarDragEnter(event: DragEvent): void {
    if (!isFileDrag(event)) return
    event.preventDefault()
    fileDragDepth += 1
    setFileDropActive(true)
  }

  function sidebarDragOver(event: DragEvent): void {
    if (!isFileDrag(event)) return
    event.preventDefault()
    if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy'
    setFileDropActive(true)
  }

  function sidebarDragLeave(event: DragEvent): void {
    if (!isFileDrag(event)) return
    fileDragDepth = Math.max(0, fileDragDepth - 1)
    if (fileDragDepth === 0) setFileDropActive(false)
  }

  async function sidebarDrop(event: DragEvent): Promise<void> {
    if (!isFileDrag(event)) return
    event.preventDefault()
    event.stopPropagation()
    fileDragDepth = 0
    setFileDropActive(false)
    const files = event.dataTransfer ? Array.from(event.dataTransfer.files) : []
    if (files.length === 0) return
    const result = await importDroppedImages(files)
    if (result.status === 'needs-vault') {
      void toaster(t('vault.imageNeedsVault'))
    } else if (result.status === 'unsupported') {
      void toaster(t('vault.imageUnsupported'))
    } else if (result.status === 'failed') {
      void toaster(t('vault.imageImportFailed', { reason: result.reason }))
    } else if (result.skipped > 0) {
      void toaster(t('vault.imageUnsupported'))
    }
  }

  // An editor node view opens a vault file through this one window event,
  // because it has no workspace handle of its own.
  function openVaultFileFromEditor(event: Event): void {
    const path = openVaultFilePathOf(event)
    if (path) workspace.open(vaultFileTabId(path))
  }
  function hexAnnotationError(event: Event): void {
    const reason = hexAnnotationErrorReasonOf(event)
    if (reason) void toaster(t('hex.annotationError', { reason }))
  }
  if (typeof window !== 'undefined') {
    window.addEventListener(OPEN_VAULT_FILE_EVENT, openVaultFileFromEditor)
    window.addEventListener(HEX_ANNOTATION_ERROR_EVENT, hexAnnotationError)
  }
  onCleanup(() => {
    if (typeof window !== 'undefined') {
      window.removeEventListener(OPEN_VAULT_FILE_EVENT, openVaultFileFromEditor)
      window.removeEventListener(HEX_ANNOTATION_ERROR_EVENT, hexAnnotationError)
    }
  })

  // The sidebar is one of the two default panels. Its stored width is in pixels;
  // the view caps it so the notes area never disappears under it.
  const maxSidebar = () =>
    Math.min(MAX_SIDEBAR, Math.max(MIN_SIDEBAR, viewport().width * 0.55))
  const sidebarWidth = () =>
    Math.min(
      sidebarDraft() ?? workspace.current()?.sidebar ?? DEFAULT_SIDEBAR,
      maxSidebar(),
    )
  // Collapsed, the notes panel is gone and the canvas takes the whole width; the
  // grid overrides the three-column areas so no empty track is left behind.
  // Stacked, the panel is an offcanvas drawer, so the shell is the same
  // full-height canvas. Otherwise the layout decides the template.
  const shellTemplate = () =>
    stacked() || collapsed() ? COLLAPSED_SHELL_STYLE : shellColumns(sidebarWidth())

  function toggleNotes(next: boolean) {
    setCollapsed(next)
    // While Focus is on, the logo remains a reachable toggle; a press is the
    // latest wish for the sidebar, so leaving Focus keeps this state. `next` is
    // the collapsed flag, and the hint stores whether the sidebar is open.
    const open = !next
    if (layout() === 'focus') setFocusSidebarOpen(open)
    writeSidebarHint({
      width: sidebarWidth(),
      collapsed: next,
      ...(layout() === 'focus' ? { focusSidebarOpen: open } : {}),
    })
  }

  const sidebarVisible = () => (stacked() ? mobileSidebarOpen() : !collapsed())

  function setSidebarVisible(next: boolean) {
    if (stacked()) {
      setMobileSidebarOpen(next)
      return
    }
    toggleNotes(!next)
  }

  function closeMobileSidebar() {
    setMobileSidebarOpen(false)
  }

  // A viewport change across the stacked breakpoint drops the transient drawer.
  createEffect(
    () => stacked(),
    () => {
      setMobileSidebarOpen(false)
    },
  )

  // A rightward swipe from the left edge opens the closed stacked drawer. The
  // listener is document-level and non-passive so it can stop the browser's
  // own swipe/back/scroll once a horizontal rightward move is recognized,
  // without an overlay stealing presses at the edge.
  createEffect(
    () => stacked() && !mobileSidebarOpen(),
    (active) => {
      if (!active || typeof document === 'undefined') return
      let state: EdgeSwipeState = IDLE_EDGE_SWIPE
      let trackedTouch: number | null = null

      const touchById = (touches: TouchList, id: number): Touch | null => {
        for (let index = 0; index < touches.length; index += 1) {
          const touch = touches[index]
          if (touch && touch.identifier === id) return touch
        }
        return null
      }

      const reset = () => {
        state = IDLE_EDGE_SWIPE
        trackedTouch = null
      }

      const onTouchStart = (event: TouchEvent) => {
        const touch = event.touches[0]
        if (!touch || event.touches.length !== 1) {
          reset()
          return
        }
        trackedTouch = touch.identifier
        state = startEdgeSwipe({
          enabled: true,
          touchCount: event.touches.length,
          x: touch.clientX,
          y: touch.clientY,
          ignored: edgeSwipeIgnored(event.target) || edgeSwipeOverlayOpen(),
          fromEdgeControl: edgeSwipeStartsOnToggle(event.target),
        })
      }

      const onTouchMove = (event: TouchEvent) => {
        if (trackedTouch === null) {
          reset()
          return
        }
        const touch = touchById(event.touches, trackedTouch)
        if (!touch) {
          reset()
          return
        }
        const result = moveEdgeSwipe(state, {
          touchCount: event.touches.length,
          x: touch.clientX,
          y: touch.clientY,
        })
        state = result.state
        if (result.preventDefault && event.cancelable) event.preventDefault()
      }

      const onTouchEnd = (event: TouchEvent) => {
        const wasHorizontal = state.phase === 'horizontal'
        const stillDown =
          trackedTouch === null ? event.touches.length > 0 : touchById(event.touches, trackedTouch) !== null
        if (!stillDown) {
          if (endEdgeSwipe(state).open) setMobileSidebarOpen(true)
          reset()
        } else {
          state = { phase: 'cancelled' }
          trackedTouch = null
        }
        if (wasHorizontal && event.cancelable) event.preventDefault()
      }

      const onTouchCancel = () => {
        reset()
      }

      document.addEventListener('touchstart', onTouchStart, { passive: false, capture: true })
      document.addEventListener('touchmove', onTouchMove, { passive: false, capture: true })
      document.addEventListener('touchend', onTouchEnd, { passive: false, capture: true })
      document.addEventListener('touchcancel', onTouchCancel, { passive: false, capture: true })
      return () => {
        document.removeEventListener('touchstart', onTouchStart, true)
        document.removeEventListener('touchmove', onTouchMove, true)
        document.removeEventListener('touchend', onTouchEnd, true)
        document.removeEventListener('touchcancel', onTouchCancel, true)
      }
    },
  )

  let hoverCloseTimer: ReturnType<typeof setTimeout> | undefined

  function cancelHoverClose() {
    if (hoverCloseTimer === undefined) return
    clearTimeout(hoverCloseTimer)
    hoverCloseTimer = undefined
  }

  onCleanup(cancelHoverClose)

  function scheduleHoverClose() {
    if (!logoMenu.isOpen()) return
    cancelHoverClose()
    hoverCloseTimer = setTimeout(() => {
      hoverCloseTimer = undefined
      if (logoMenu.isOpen()) logoMenu.close()
    }, 180)
  }

  /**
   * Right-clicking the collapsed logo opens the panel's quick action column
   * anchored to the logo; hovering it opens the same column without moving
   * focus. While the panel is open these controls already live in its own rows,
   * so the logo keeps its normal click and the browser's native menu.
   */
  function openLogoMenu(event: MouseEvent) {
    if (sidebarVisible()) return
    event.preventDefault()
    event.stopPropagation()
    cancelHoverClose()
    void logoMenu.open({ anchor: event.currentTarget as HTMLElement })
  }

  function hoverLogoMenu(event: PointerEvent) {
    if (sidebarVisible() || event.pointerType === 'touch') return
    cancelHoverClose()
    if (logoMenu.isOpen()) return
    void logoMenu.open({
      anchor: event.currentTarget as HTMLElement,
      focus: 'none',
    })
  }

  function leaveLogoMenu(event: PointerEvent) {
    if (event.pointerType === 'touch') return
    scheduleHoverClose()
  }

  function keepLogoMenuOpen() {
    if (!sidebarVisible()) cancelHoverClose()
  }

  // Opening the sidebar from the logo or a command removes its collapsed
  // action column instead of leaving it floating over the open panel.
  createEffect(
    () => sidebarVisible(),
    (visible) => {
      if (!visible || !logoMenu.isOpen()) return
      cancelHoverClose()
      logoMenu.close()
    },
  )

  /** The logo action row reuses the panel controls' actions. */
  function chooseLogoAction(action: string) {
    if (action === 'search') showFind()
    else if (action === 'settings') showSettings()
    else if (action === 'manage') openSettings('workspace')
    else if (action.startsWith(SWITCH_PREFIX)) {
      workspace.switchSaved(action.slice(SWITCH_PREFIX.length))
    }
  }

  /** The one square logo toggle, mounted either in the panel row or the main pane header. */
  const panelToggle = (extraClass?: string) => (
    <PanelToggle
      class={extraClass}
      pressed={sidebarVisible()}
      onPressedChange={(pressed) => setSidebarVisible(pressed)}
      onContextMenu={sidebarVisible() ? undefined : openLogoMenu}
      onHoverOpen={sidebarVisible() ? undefined : hoverLogoMenu}
      onHoverLeave={sidebarVisible() ? undefined : leaveLogoMenu}
    />
  )

  /**
   * Enter or leave Focus mode. Entering remembers whether the notes panel was
   * open and collapses it; leaving restores that exact state, and the hint
   * keeps the answer for the next first paint and a reload while focused.
   */
  function chooseLayout(next: WorkspaceLayout) {
    if (next === layout()) return
    if (next === 'focus') {
      const open = !collapsed()
      setFocusSidebarOpen(open)
      setLayout(next)
      setCollapsed(true)
      writeSidebarHint({ layout: next, collapsed: true, focusSidebarOpen: open })
      return
    }
    const open = focusSidebarOpen()
    setLayout(next)
    setCollapsed(!open)
    writeSidebarHint({ layout: next, collapsed: !open })
  }

  /** A focus splitter commits the symmetric width; the hint keeps it for the next paint. */
  function chooseFocusWidth(width: number) {
    const next = clampFocusWidth(width)
    setFocusWidth(next)
    writeSidebarHint({ focusWidth: next })
  }

  /** The panel's views filter the same live list; only the row set changes. */
  const visibleNotes = () =>
    view() === 'pinned' ? notes().filter((note) => note.pinned) : notes()

  // The status line's two facts. The count is the live collection, not the
  // filtered view, so the panel reports the same number from either tab.
  const noteCount = () => notes().length
  const collectionStatus = () => props.ready.notes.status
  const statusMeaning = () => statusMeaningOf(collectionStatus())

  /**
   * The rows the panel paints: the tree in All notes, a flat filter in Pinned.
   * The list is keyed by `rowKey`, never by the row object: the query hands new
   * objects on every write, and `For` keys by reference, so an object-keyed list
   * would destroy and rebuild the row (and the menu or field open inside it)
   * while the write is in flight.
   */
  const rows = createMemo(() =>
    sidebarRows({
      folders: folders(),
      notes: notes(),
      view: view(),
      expanded: expandedFolders(),
      files: vaultFiles(),
    }),
  )
  const rowKeys = createMemo(() => rows().map(rowKey))
  const rowByKey = createMemo(() => new Map(rows().map((row) => [rowKey(row), row])))
  // The rows read their live note and folder through these maps, so a repaint
  // costs one lookup per row instead of a scan of the whole library per row.
  const noteIndex = createMemo(() => new Map(notes().map((note) => [note.id, note])))
  const folderIndex = createMemo(() => new Map(folders().map((folder) => [folder.id, folder])))
  const noteById = (id: string) => noteIndex().get(id)
  const folderById = (id: string) => folderIndex().get(id)
  /** How many notes a folder holds at any depth, which is what open-all counts. */
  const folderCounts = createMemo(() => noteCountsByFolder(folders(), notes()))
  const folderNoteCount = (id: string) => folderCounts().get(id) ?? 0

  /** The notes the workspace holds open, in any pane. */
  const openNoteIds = createMemo(
    () => new Set(workspace.current()?.panes.flatMap((pane) => pane.notes) ?? []),
  )

  /**
   * A row's place in the workspace, which is what its state mark paints:
   * `active` is the note the active pane is showing, `open` is a note another
   * pane holds, and nothing is a closed note. It reads the live workspace, so
   * opening, closing and focusing a pane repaint the list with it.
   */
  function rowState(id: string): 'active' | 'open' | undefined {
    if (activeNote() === id) return 'active'
    return openNoteIds().has(id) ? 'open' : undefined
  }

  /** The mark's meaning for a reader who cannot see its fill. */
  function rowStateLabel(id: string): string | undefined {
    const state = rowState(id)
    if (state === 'active') return t('panel.rowStateActive')
    if (state === 'open') return t('panel.rowStateOpen')
    return undefined
  }

  function selectTab(tab: NotesTab) {
    setView(tab)
    writeSidebarHint({ view: tab })
  }

  /**
   * The list-row controls cannot be closed, only moved. The reorder writes the
   * order to the same hint so the startup shell reserves the row in the chosen
   * order.
   */
  function moveTab(from: number, to: number) {
    const next = reorderTabs(tabOrder(), from, to)
    if (next.every((tab, index) => tab === tabOrder()[index])) return
    setTabOrder(next)
    writeSidebarHint({ tabs: next })
  }

  /** The empty notes panel asks for a note; it opens in the pane that asked. */
  function createNote(paneId: string) {
    const id = insertNote(props.ready, {
      title: t('note.untitled'),
      body: emptyDocument(),
    })
    workspace.openIn(paneId, id)
    closeMobileSidebar()
  }

  /** Banner for a vault that needs permission or failed to open. */
  function vaultAlert(): string | null {
    const current = vaultState()
    if (current.status === 'needs-permission') return t('vault.needsPermission')
    if (current.status === 'error') return t('vault.openError', { reason: current.reason })
    return null
  }

  /** A vault file row's uppercase extension badge, e.g. `PNG` or `PDF`. */
  function fileExtension(path: string): string {
    const name = baseVaultName(path)
    const dot = name.lastIndexOf('.')
    return dot === -1 ? '' : name.slice(dot + 1).toUpperCase()
  }

  function vaultFileLabel(path: string): string {
    return t('vault.pickerInsertLabel', { name: baseVaultName(path) })
  }

  /** A rename is committed when the field loses focus, never per keystroke. */
  function startRename(note: Note) {
    setNameDraft(note.title)
    setRenaming(note.id)
  }

  /**
   * Clicking outside the field is what accepts the name: the row closes and the
   * note gets the new title, so the open tabs (which read the live row) rename
   * with it. Escape and Enter both blur, so they take the same path.
   */
  function finishRename(note: Note) {
    setRenaming(null)
    renameNote(props.ready, note.id, nameDraft())
  }

  function chooseNoteAction(note: Note, action: string) {
    if (action === 'open') {
      workspace.open(note.id)
      closeMobileSidebar()
    } else if (action === 'open-in-pane') {
      workspace.openInNewPane(note.id)
      closeMobileSidebar()
    } else if (action === 'rename') startRename(note)
    else if (action === 'pin') setPinned(props.ready, note.id, !note.pinned)
    else if (action === 'reveal') revealVaultItem(note.vaultPath)
    else if (action.startsWith('move:')) {
      const folderId = moveDestination(action)
      moveNoteToFolder(props.ready, note.id, folderId)
      // The destination and its ancestors open, so the filed row cannot vanish
      // behind a collapsed parent.
      if (folderId !== null) expandFolders(folderPathIds(folders(), folderId))
    } else if (action === 'delete') requestDelete(note)
  }

  /** A `Move to` value names its destination; `move:root` is the root. */
  function moveDestination(value: string): string | null {
    return value === 'move:root' ? null : value.slice('move:'.length)
  }

  /** The name a new folder starts with, the way a new note starts "Untitled". */
  const NEW_FOLDER = () => t('folder.untitled')

  /** The hint keeps the expansion, so the tree reopens as it was left. */
  function writeExpansion(expanded: ReadonlySet<string>) {
    setExpandedFolders(new Set(expanded))
    writeSidebarHint({ expandedFolders: [...expanded] })
  }

  /** Opens folders without collapsing any, and writes only a real change. */
  function expandFolders(ids: readonly string[]) {
    const next = new Set(expandedFolders())
    let changed = false
    for (const id of ids) {
      if (next.has(id)) continue
      next.add(id)
      changed = true
    }
    if (changed) writeExpansion(next)
  }

  function toggleFolder(folderId: string) {
    const next = new Set(expandedFolders())
    if (next.has(folderId)) next.delete(folderId)
    else next.add(folderId)
    writeExpansion(next)
  }

  /**
   * A new folder opens, and its name is edited in place. A subfolder also opens
   * its parent: a row inside a closed folder would be created invisibly. The
   * Pinned view has no tree, so creating a folder leaves it for All notes where
   * the new row can be seen.
   */
  function createFolderAt(parentId: string | null) {
    const id = createFolder(props.ready, parentId, NEW_FOLDER())
    if (!id) return
    if (view() !== 'all') selectTab('all')
    // A subfolder opens its whole ancestor chain: a row inside a closed parent
    // would be created invisibly.
    expandFolders(parentId ? [...folderPathIds(folders(), parentId), id] : [id])
    setFolderDraft(NEW_FOLDER())
    setRenamingFolder(id)
  }

  function startFolderRename(folder: Folder) {
    setFolderDraft(folder.name)
    setRenamingFolder(folder.id)
  }

  /**
   * The name is written when the field loses focus, never per keystroke. Escape
   * clears the row first, so its blur finds no rename in flight and writes
   * nothing; a folder's rename never touches a note's `updatedAt`.
   */
  function finishFolderRename(folder: Folder) {
    if (renamingFolder() !== folder.id) return
    setRenamingFolder(null)
    renameFolder(props.ready, folder.id, folderDraft())
  }

  function cancelFolderRename(folder: Folder) {
    if (renamingFolder() !== folder.id) return
    setRenamingFolder(null)
  }

  /** A folder opens all of its notes as tabs of the pane the user is looking at. */
  function openFolder(folder: Folder) {
    const pane = activePane()
    if (!pane) return
    const ids = notesInFolder(folders(), notes(), folder.id).map((note) => note.id)
    workspace.openNotes(pane.id, ids)
    closeMobileSidebar()
  }

  function chooseFolderAction(folder: Folder, action: string) {
    if (action === 'new-subfolder') createFolderAt(folder.id)
    else if (action === 'rename') startFolderRename(folder)
    else if (action === 'open-all') openFolder(folder)
    else if (action === 'reveal') revealVaultItem(folder.vaultPath)
    else if (action.startsWith('move:')) {
      const parentId = moveDestination(action)
      moveFolderTo(props.ready, folder.id, parentId)
      // The destination and its ancestors open, so the folder stays in sight.
      if (parentId !== null) expandFolders(folderPathIds(folders(), parentId))
    } else if (action === 'delete') void removeFolderConfirmed({ id: folder.id, name: folder.name })
  }

  // A row of the list drags the way a tab does: the press starts it, the row
  // travels by its own transform, and only the release writes. `Move to` in both
  // row menus stays the keyboard path to the same destinations.
  const [dragged, setDragged] = createSignal<{
    source: RowSource
    dx: number
    dy: number
  } | null>(null, { ownedWrite: true })
  /** Where a release would land: the one mark a gesture paints besides the row. */
  const [rowDrop, setRowDrop] = createSignal<RowTarget | null>(null, { ownedWrite: true })
  let rowsElement: HTMLElement | undefined
  let stopRowDrag: (() => void) | undefined

  /** What a row hands the gesture: its identity and the group it came from. */
  function folderSource(folder: Pick<Folder, 'id' | 'parentId'>): RowSource {
    return { kind: 'folder', id: folder.id, parentId: folder.parentId }
  }

  function noteSource(note: Pick<Note, 'id' | 'folderId'>): RowSource {
    return { kind: 'note', id: note.id, parentId: note.folderId ?? null }
  }

  /** Whether this row is the one in the pointer's hand. */
  function isDragged(kind: RowKind, id: string): boolean {
    const moving = dragged()
    return moving !== null && moving.source.kind === kind && moving.source.id === id
  }

  /**
   * The row's own translate while it is the one in the hand. `bindDrag` reports
   * at most one position per frame, so the row is never relaid out per pointer
   * event and the list keeps its scroll and its siblings' boxes.
   */
  function dragOffset(kind: RowKind, id: string): string | undefined {
    const moving = dragged()
    if (!moving || moving.source.kind !== kind || moving.source.id !== id) return undefined
    return `;transform:translate3d(${moving.dx}px,${moving.dy}px,0)`
  }

  /** The edge a row would be inserted at, which is the line it paints. */
  function insertSide(kind: RowKind, id: string): 'before' | 'after' | undefined {
    const drop = rowDrop()
    if (!drop || (drop.kind !== 'before' && drop.kind !== 'after')) return undefined
    return drop.row.kind === kind && drop.row.id === id ? drop.kind : undefined
  }

  /** Whether this folder is the one a release would file the row into. */
  function markedFolder(id: string): boolean {
    const drop = rowDrop()
    return drop?.kind === 'inside' && drop.folderId === id
  }

  /**
   * The rows the list painted, measured where its layout put them. The ids are
   * the identity, so a write that republishes the rows while the gesture runs
   * changes nothing here.
   */
  function measureRows(): RowBox[] {
    const elements = new Map<string, HTMLElement>()
    for (const element of rowsElement?.querySelectorAll<HTMLElement>('[data-row]') ?? []) {
      const key = element.dataset.row
      if (key) elements.set(key, element)
    }

    return rows().flatMap((row) => {
      // Vault files are media shortcuts, not draggable rows: the gesture
      // measures only folders and notes.
      if (row.kind === 'file') return []
      const element = elements.get(rowKey(row))
      if (!element) return []
      const box = element.getBoundingClientRect()
      const parentId =
        row.kind === 'folder'
          ? (folderById(row.id)?.parentId ?? null)
          : (noteById(row.id)?.folderId ?? null)
      return [
        {
          kind: row.kind,
          id: row.id,
          depth: row.depth,
          parentId,
          top: box.top,
          bottom: box.bottom,
        },
      ]
    })
  }

  /** The target of the pointer, read from the rows measured when the drag began. */
  function targetIn(
    painted: readonly RowBox[],
    x: number,
    y: number,
    source: RowSource,
  ): RowTarget | null {
    const band = rowsElement?.getBoundingClientRect()
    if (!band) return null
    return rowTargetAt({
      rows: painted,
      band: { left: band.left, right: band.right, top: band.top, bottom: band.bottom },
      x,
      y,
      source,
      folders: folders(),
    })
  }

  /**
   * The press that can become a drag. `bindDrag` keeps a press under its
   * threshold a click, so a row still opens its note or toggles its folder
   * exactly as it did; a real drag swallows the click it would have sent.
   */
  function startRowDrag(event: PointerEvent, source: RowSource) {
    if (!mayStartDrag(event)) return
    // The Pinned view is a filter, not the list's order: a drag there would write
    // positions for a subset and leave the rows it hides where they were. Filing
    // and reordering belong to the tree, which is what All notes paints.
    if (view() !== 'all') return
    const target = event.target as HTMLElement | null
    // The controls own their press: the pin, the trash, the disclosure and the
    // two inline rename fields. The name and the rest of the row drag.
    if (target?.closest('.note-actions, .note-rename, .folder-toggle, .folder-rename')) return
    const handle = event.currentTarget as HTMLElement | null
    if (!handle) return

    const startX = event.clientX
    const startY = event.clientY
    let moved = false
    let painted: RowBox[] | null = null

    stopRowDrag?.()
    const release = bindDrag(handle, event, {
      threshold: dragThreshold,
      cancelOnEscape: true,
      onStart: () => {
        setDragged({ source, dx: 0, dy: 0 })
        // Measured before the row moves: the layout is what the hit test reads,
        // and a write during the gesture keeps every row where it already is.
        painted = measureRows()
      },
      onMove: ({ x, y }) => {
        moved = true
        setDragged({ source, dx: x - startX, dy: y - startY })
        setRowDrop(painted ? targetIn(painted, x, y, source) : null)
      },
      onEnd: (endEvent, canceled) => {
        const drop =
          canceled || !moved || !painted
            ? null
            : targetIn(painted, endEvent.clientX, endEvent.clientY, source)
        stopRowDrag?.()
        if (!drop) return
        const plan = rowDropPlan({
          target: drop,
          source,
          travel: { dx: endEvent.clientX - startX, dy: endEvent.clientY - startY },
        })
        if (!plan) return
        if (plan.kind === 'reorder') {
          if (source.kind === 'note') reorderNotes(props.ready, plan.parentId, plan.ids)
          else reorderFolders(props.ready, plan.parentId, plan.ids)
          return
        }
        if (source.kind === 'note')
          moveNoteToFolder(props.ready, source.id, plan.folderId, plan.ids)
        else moveFolderTo(props.ready, source.id, plan.folderId)
        // The destination and its ancestors open after the write, the way the menu
        // path leaves the row the user just filed in sight.
        if (plan.folderId !== null) expandFolders(folderPathIds(folders(), plan.folderId))
      },
    })
    stopRowDrag = () => {
      release()
      setDragged(null)
      setRowDrop(null)
    }
  }

  // A gesture that outlives the panel must not leave a transform or a mark.
  onCleanup(() => stopRowDrag?.())

  /**
   * Deleting a note is the one action nothing can undo, so the trash button and
   * the menu item ask the same question. The press that answers it is what
   * deletes (see the Close part below): the delete must land in that press, not
   * in the `await` after it, or it races the dialog's close and the collection
   * drops the publication that redraws the list, leaving the row on screen
   * until the next change or a reload.
   */
  function requestDelete(note: Note) {
    setDeleteFailure(null)
    void removeConfirmed({ id: note.id, title: note.title })
  }

  /**
   * The delete's receipt: a toast whose Undo puts the copy back, and whose bar
   * runs out with the toast's own timer so the window is visible. The note was
   * open before the delete, so Undo also brings its tab back to that pane (or to
   * the active pane if the pane went away meanwhile).
   */
  function showDeletedToast(snapshot: Note, openPaneId: string | undefined): string {
    return toaster(t('note.deletedToast', { title: snapshot.title }), {
      action: {
        label: t('action.undo'),
        onAction: () => {
          restoreNote(props.ready, snapshot)
          if (!openPaneId) return
          if (workspace.current()?.panes.some((pane) => pane.id === openPaneId)) {
            workspace.openIn(openPaneId, snapshot.id)
          } else {
            workspace.open(snapshot.id)
          }
        },
      },
    })
  }

  /**
   * Right-clicking the list's blank space offers the two things a fresh library
   * needs: a note in the active pane, or a folder at the root. Rows own their
   * own menus, so a press on a row (or the scrollbar) is left to them.
   */
  function openListMenu(event: MouseEvent) {
    const target = event.target instanceof Element ? event.target : null
    if (target?.closest('li.note, li.folder, li.vault-file, [data-slot="scroll-area-scrollbar"]'))
      return
    event.preventDefault()
    preloadNoteEditor()
    void listMenu.open({ anchor: { x: event.clientX, y: event.clientY } })
  }

  /** A deleted folder and its subtree leave the saved expansion behind. */
  function pruneFolderExpansion(folderId: string) {
    const removed = descendantFolderIds(folders(), folderId)
    removed.add(folderId)
    const next = new Set([...expandedFolders()].filter((id) => !removed.has(id)))
    if (next.size !== expandedFolders().size) writeExpansion(next)
  }

  /** A new pane is a new column, and a full layout has no room for one. */
  const canAddPane = () => (workspace.current()?.columns.length ?? 0) < MAX_COLUMNS

  const activePane = () => {
    const current = workspace.current()
    if (!current) return null
    return current.panes.find((pane) => pane.id === current.activePaneId) ?? null
  }
  const activeNote = () => activePane()?.activeNoteId ?? null

  function showSettings() {
    setMobileSidebarOpen(false)
    setSettingsMounted(true)
    setSettingsOpen(true)
  }

  function showFind() {
    setMobileSidebarOpen(false)
    setPaletteOpen(false)
    setFindMounted(true)
    setFindOpen(true)
  }

  const settingsCompact = () => viewport().width <= 640

  function openSettings(tab: string) {
    setSettingsTab(tab === 'keys' && settingsCompact() ? 'workspace' : tab)
    showSettings()
  }

  /** Warm the chunks the Data & Storage tab actions load, before the press asks for them. */
  function prefetchExport() {
    void import('~/lib/export')
  }

  function prefetchImport() {
    void import('~/lib/import-notes')
    void import('~/lib/export')
    void import('~/lib/editor-document')
  }

  /**
   * Every command the app can run, in one table: the menu lists it, the hotkey
   * engine registers it, and `enabled` is what both read, so a command that
   * needs an open tab is never offered — or fired — without one.
   */
  const actions: CommandActions = {
    'palette.open': {
      run: () => {
        setFindOpen(false)
        const open = !paletteOpen()
        if (open) setPaletteMounted(true)
        setPaletteOpen(open)
      },
      enabled: () => true,
    },
    'note.find': { run: showFind, enabled: () => true },
    'shortcuts.open': { run: () => openSettings('keys'), enabled: () => true },
    'note.new': {
      run: () => {
        const pane = activePane()
        if (pane) createNote(pane.id)
      },
      enabled: () => activePane() !== null,
    },
    'pane.closeTab': {
      run: () => {
        const pane = activePane()
        if (pane?.activeNoteId) workspace.closeNote(pane.id, pane.activeNoteId)
      },
      enabled: () => activeNote() !== null,
    },
    'pane.split': {
      run: () => {
        const pane = activePane()
        if (pane?.activeNoteId) workspace.moveNote(pane.id, pane.activeNoteId)
      },
      enabled: () => activeNote() !== null && canAddPane(),
    },
    'panes.closeAll': {
      run: () => workspace.closeAll(),
      enabled: () => workspace.hasOpenNotes(),
    },
    'notes.toggle': { run: () => setSidebarVisible(!sidebarVisible()), enabled: () => true },
    'focus.toggle': {
      run: () => chooseLayout(layout() === 'focus' ? 'left' : 'focus'),
      enabled: () => true,
    },
    'settings.open': { run: () => openSettings('workspace'), enabled: () => true },
    'export.notes': { run: () => void download(), enabled: () => true },
  }

  async function download() {
    const { exportNotes } = await import('~/lib/export')
    const bundle = exportNotes(notes(), folders())
    const blob = new Blob([bundle.bytes], { type: 'application/zip' })
    const url = URL.createObjectURL(blob)
    const anchor = document.createElement('a')
    anchor.href = url
    anchor.download = bundle.fileName
    anchor.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }

  async function mergeImport(fileName: string, bytes: Uint8Array): Promise<ImportReport> {
    const { importNotesInto } = await import('~/lib/import-notes')
    const outcome = await importNotesInto(
      { notes: props.ready.notes, folders: props.ready.folders },
      { name: fileName, bytes },
    )
    return {
      kind: 'outcome',
      outcome,
      fileName,
      tone: outcome.status === 'failed' ? 'alert' : 'info',
    }
  }

  async function importFile(event: Event) {
    const input = event.currentTarget as HTMLInputElement
    const file = input.files?.[0]
    if (!file) return
    if (importing()) return

    setImporting(true)
    setImportResult(null)
    try {
      const bytes = new Uint8Array(await file.arrayBuffer())
      setImportResult(await mergeImport(file.name, bytes))
    } catch (error) {
      // Reading the file, loading the merge chunk or merging can land here;
      // the merge reports its own failure, and nothing is written before the
      // whole bundle was parsed.
      setImportResult(importReadFailure(file.name, error))
    } finally {
      // Cleared whether or not the import landed, so picking the same file
      // again still fires `change` (and reports the same failure).
      setImporting(false)
      input.value = ''
    }
  }

  async function importFromDesktop() {
    if (importing()) return
    setImporting(true)
    setImportResult(null)
    let fileName = t('settings.data.import')
    try {
      const picked = await pickDesktopImport()
      if (!picked) return
      if (picked.status === 'failed') {
        setImportResult(
          importReadFailure(picked.name || fileName, new Error(picked.reason)),
        )
        return
      }
      fileName = picked.name
      setImportResult(await mergeImport(picked.name, picked.bytes))
    } catch (error) {
      setImportResult(importReadFailure(fileName, error))
    } finally {
      setImporting(false)
    }
  }

  function requestImport() {
    if (hasDesktopImport()) void importFromDesktop()
    else fileInput?.click()
  }

  const sidebarPanel = () => (
    <aside
      class="sidebar"
      aria-label={t('app.notesSidebar')}
      data-file-drop={fileDropActive() ? '' : undefined}
      onDragEnter={sidebarDragEnter}
      onDragOver={sidebarDragOver}
      onDragLeave={sidebarDragLeave}
      onDrop={(event) => void sidebarDrop(event)}
    >
    <PanelTabs
      order={tabOrder()}
      view={view()}
      onSelect={selectTab}
      onReorder={moveTab}
      onSearch={showFind}
      leading={
        layout() === 'focus' && !(stacked() && mobileSidebarOpen()) ? (
          <span class="panel-logo-spacer" aria-hidden="true" />
        ) : (
          panelToggle()
        )
      }
      actions={
        <>
          <SavedWorkspacesControl
            workspace={workspace}
            onManage={() => openSettings('workspace')}
            onSwitched={closeMobileSidebar}
          />
          <PanelIconButton
            label={t('app.settings')}
            testid="settings"
            onPrefetch={() => void SettingsDialog.preload()}
            onClick={() => showSettings()}
          >
            <Icon name="cog" />
          </PanelIconButton>
          <PanelIconButton
            label={t('panel.close')}
            testid="notes-close"
            onClick={() => setSidebarVisible(false)}
          >
            <Icon name="x" />
          </PanelIconButton>
        </>
      }
      status={
        // The panel's status line: the store's state and the note count,
        // in the slot the startup shell paints its "opening" hint in. It is
        // secondary text, not a card — no frame, no fill, no shape, no rule
        // — and the only colour it spends is the warning on the word when
        // the store refuses.
        <p class="hint panel-status" data-state={collectionStatus()} data-testid="status">
          <span class="panel-status-word">{statusWord(collectionStatus())}</span>
          <span aria-hidden="true">·</span>
          <span class="panel-status-count">
            <span data-testid="note-count">{noteCount()}</span>{' '}
            {t('panel.noteUnit', { count: noteCount() })}
          </span>
          <span class="visually-hidden">{statusMeaning()}</span>
        </p>
      }
    />

    <Show when={deleteFailure()}>
      {(title) => (
        <p class="hint" data-tone="alert" data-testid="delete-failure" role="status">
          {t('panel.deleteFailure', { title: title() })}
        </p>
      )}
    </Show>

    <StoreAlert />

    <Show when={vaultAlert()}>
      {(message) => (
        <p class="hint" data-tone="alert" data-testid="vault-banner" role="status">
          <span>{message()}</span>
          <Show when={vaultState().status === 'needs-permission'}>
            {' '}
            <button
              type="button"
              class="vault-reconnect"
              data-testid="vault-reconnect"
              onClick={() => void reconnectVault()}
            >
              {t('vault.reconnect')}
            </button>
          </Show>
        </p>
      )}
    </Show>

    <Show when={vaultWriteError()}>
      {(reason) => (
        <p class="hint" data-tone="alert" data-testid="vault-error" role="alert">
          {t('vault.writeError', { reason: reason() })}
        </p>
      )}
    </Show>

    <Show when={view() === 'pinned' && visibleNotes().length === 0}>
      <p class="hint" data-testid="no-pinned">
        {t('panel.noPinned')}
      </p>
    </Show>

    <ScrollArea
      class="notes-scroll"
      type="auto"
      onContextMenu={openListMenu}
      ref={(element) => {
        rowsElement = element
      }}
    >
      <ScrollAreaViewport role="region" aria-label={t('panel.noteListAria')}>
        <ScrollAreaContent>
          <ul class="notes">
      {/* One row per kind:id. A write republishes the tree as new row
          objects, not new ids, so `For` keeps the element (and the menu or
          field open inside it) and the row re-reads its live note. */}
      <For each={rowKeys()}>
        {(key) => {
          const row = () => rowByKey().get(key)
          const depth = () => row()?.depth ?? 0
          const folder = () => {
            const current = row()
            return current?.kind === 'folder' ? folderById(current.id) : undefined
          }
          const noteId = () => {
            const current = row()
            return current?.kind === 'note' ? current.id : null
          }
          const filePath = () => {
            const current = row()
            return current?.kind === 'file' ? current.id : null
          }
          const isExpanded = () => {
            const current = folder()
            return current ? expandedFolders().has(current.id) : false
          }
          // One controller per row key, shared by that row's menu so the
          // pointer/keyboard opener can open it as a sheet on small touch screens.
          const rowMenu = createMenuController()

          return (
            <>
              <Show when={folder()}>
                {(current) => {
                  // Per row, so a closed menu knows where focus belongs: into
                  // the rename field the action just opened, or back to the row.
                  let rowElement: HTMLElement | undefined
                  let field: HTMLInputElement | undefined
                  const moveTargets = () => folderMoveTargets(folders(), current().id)

                  return (
                    <li
                      class="folder"
                      data-testid="folder"
                      data-depth={depth()}
                      data-row={key}
                      data-dragging={isDragged('folder', current().id) ? '' : undefined}
                      data-drop={markedFolder(current().id) ? '' : undefined}
                      data-insert={insertSide('folder', current().id)}
                      style={depthStyle(depth()) + (dragOffset('folder', current().id) ?? '')}
                      onPointerDown={(event) =>
                        startRowDrag(event, folderSource(current()))
                      }
                    >
                      <Menu
                        controller={rowMenu}
                        presentation="auto"
                        onAction={(action) => chooseFolderAction(current(), action)}
                      >
                        {/* The whole row is the folder's context area, the way a
                            note row is: a right-click anywhere opens its actions. */}
                        <ContextMenuArea
                          controller={rowMenu}
                          ref={(element) => (rowElement = element)}
                          class="folder-row"
                          data-testid="folder-context"
                          onClick={(event) => {
                            if (renamingFolder() === current().id) return
                            const target = event.target as HTMLElement | null
                            // The name and the disclosure own their press;
                            // anywhere else on the row toggles the folder.
                            if (
                              target?.closest('.folder-title, .folder-toggle, .folder-rename')
                            )
                              return
                            toggleFolder(current().id)
                          }}
                        >
                          <button
                            type="button"
                            class="folder-toggle"
                            data-testid="folder-toggle"
                            aria-expanded={isExpanded() ? 'true' : 'false'}
                            aria-label={
                              isExpanded()
                                ? t('folder.collapse', { name: current().name })
                                : t('folder.expand', { name: current().name })
                            }
                            onClick={() => toggleFolder(current().id)}
                          >
                            <Icon name={isExpanded() ? 'chevron-down' : 'chevron-right'} />
                          </button>
                          <Show
                            when={renamingFolder() === current().id}
                            fallback={
                              <button
                                type="button"
                                class="folder-title"
                                data-testid="folder-title"
                                onClick={(event) => {
                                  if (event.button !== 0) return
                                  toggleFolder(current().id)
                                }}
                              >
                                {current().name}
                              </button>
                            }
                          >
                            <input
                              ref={(element) => {
                                field = element
                                // The press that created this row is still focusing the
                                // control that made it when the field mounts, so the
                                // focus is taken once that press settles.
                                queueMicrotask(() => {
                                  element.focus()
                                  element.select()
                                })
                              }}
                              class="folder-rename"
                              data-testid="folder-rename"
                              aria-label={t('folder.renameLabel', { name: current().name })}
                              value={folderDraft()}
                              onInput={(event) => setFolderDraft(event.currentTarget.value)}
                              onBlur={() => finishFolderRename(current())}
                              onKeyDown={(event) => {
                                if (event.key === 'Enter') {
                                  event.preventDefault()
                                  event.currentTarget.blur()
                                } else if (event.key === 'Escape') {
                                  // Escape drops the draft: the row is cleared
                                  // first, so the blur finds no rename in flight
                                  // and nothing is written.
                                  event.preventDefault()
                                  cancelFolderRename(current())
                                  event.currentTarget.blur()
                                }
                              }}
                            />
                          </Show>
                        </ContextMenuArea>
                        <MenuContent
                          class="sidebar-menu"
                          aria-label={t('folder.menuAria', { name: current().name })}
                          finalFocus={() =>
                            renamingFolder() === current().id ? field : rowElement
                          }
                        >
                          <MenuItem value="new-subfolder">{t('folder.newSubfolder')}</MenuItem>
                          <MenuItem value="rename">{t('action.rename')}</MenuItem>
                          <MenuItem
                            value="open-all"
                            disabled={folderNoteCount(current().id) === 0}
                          >
                            {t('folder.openAll')}
                          </MenuItem>
                          {/* Filing without a drag, and the keyboard path to
                              it: only the folders that can adopt this one. */}
                          <Show when={moveTargets().length > 0}>
                            <MenuSub>
                              <MenuSubTrigger>
                                {t('note.moveTo')}
                                <Icon name="chevron-down" class="menu-sub-mark" />
                              </MenuSubTrigger>
                              <MenuSubContent class="sidebar-menu">
                                <For each={moveTargets()}>
                                  {(target) => (
                                    <MenuItem value={target.value}>{target.label}</MenuItem>
                                  )}
                                </For>
                              </MenuSubContent>
                            </MenuSub>
                          </Show>
                          <Show when={canRevealVaultItem() && current().vaultPath}>
                            <MenuItem value="reveal">
                              {t('action.showInExplorer')}
                            </MenuItem>
                          </Show>
                          <MenuSeparator />
                          <MenuItem value="delete" destructive>
                            {t('action.delete')}
                          </MenuItem>
                        </MenuContent>
                      </Menu>
                    </li>
                  )
                }}
              </Show>
              <Show when={noteId()}>
                {(id) => (
                  // The note re-reads the live row, so the text and the pin
                  // follow a write while the element (and its menu) stay.
                  <Show when={noteById(id())}>
                    {(note) => {
                      // Per row, so a closed menu knows where focus belongs: into
                      // the rename field the action just opened, or back to the row.
                      // The row is what the age opens beside, so it is a signal: the
                      // tooltip reads its anchor again every time it places itself.
                      const [row, setRow] = createSignal<HTMLElement>()
                      let field: HTMLInputElement | undefined
                      const moveTargets = () => noteMoveTargets(folders(), note())

                      return (
                        <li
                          class="note"
                          data-pinned={note().pinned || undefined}
                          data-state={rowState(note().id)}
                          data-depth={depth()}
                          data-row={key}
                          data-dragging={isDragged('note', note().id) ? '' : undefined}
                          data-insert={insertSide('note', note().id)}
                          style={depthStyle(depth()) + (dragOffset('note', note().id) ?? '')}
                          onPointerDown={(event) => startRowDrag(event, noteSource(note()))}
                          onPointerEnter={() => preloadNoteEditor()}
                          onFocusIn={() => preloadNoteEditor()}
                        >
                          <Menu
                            controller={rowMenu}
                            presentation="auto"
                            onAction={(action) => chooseNoteAction(note(), action)}
                          >
                            {/* The whole row is the context area: a right-click anywhere
                                on it opens the note's own actions. */}
                            <ContextMenuArea
                              controller={rowMenu}
                              ref={(element) => setRow(element)}
                              class="note-row"
                              data-testid="note-context"
                              onClick={(event) => {
                                if (renaming() === note().id) return
                                const target = event.target as HTMLElement | null
                                // The row opens the note anywhere the controls are not:
                                // the pin and the trash own their press, the title owns
                                // its own click, and the rename field owns the typing.
                                if (target?.closest('.note-actions, .note-title, .note-rename'))
                                  return
                                workspace.open(note().id)
                                closeMobileSidebar()
                              }}
                            >
                              {/* The name and its age share the row's free width: the
                                  title truncates instead of crowding the controls, and
                                  the age sits under the name. The row's `data-state`
                                  paints the text, never a shape. */}
                              <span class="note-copy">
                                <Show
                                  when={renaming() === note().id}
                                  fallback={
                                    <Tooltip>
                                      <TooltipTrigger
                                        render={(part) => (
                                          <button
                                            {...part}
                                            type="button"
                                            class="note-title"
                                            data-testid="note-title"
                                            onClick={(event) => {
                                              if (event.button !== 0) return
                                              workspace.open(note().id)
                                              closeMobileSidebar()
                                            }}
                                          >
                                            {note().title}
                                          </button>
                                        )}
                                      />
                                      {/* The age opens at the row's trailing edge, past the
                                          delete control, so reading a name never covers it. */}
                                      <TooltipContent anchor={row()} side="right">
                                        <time datetime={isoTimestamp(note().updatedAt)}>
                                          {editedTime(note().updatedAt)}
                                        </time>
                                      </TooltipContent>
                                    </Tooltip>
                                  }
                                >
                                  <input
                                    ref={(element) => {
                                      field = element
                                      element.focus()
                                      element.select()
                                    }}
                                    class="note-rename"
                                    data-testid="note-rename"
                                    aria-label={t('note.renameLabel', { title: note().title })}
                                    value={nameDraft()}
                                    onInput={(event) =>
                                      setNameDraft(event.currentTarget.value)
                                    }
                                    onBlur={() => finishRename(note())}
                                    onKeyDown={(event) => {
                                      if (event.key === 'Enter') {
                                        event.preventDefault()
                                        event.currentTarget.blur()
                                      } else if (event.key === 'Escape') {
                                        event.preventDefault()
                                        event.currentTarget.blur()
                                      }
                                    }}
                                  />
                                </Show>
                                {/* The row's state for a reader who cannot see the
                                    weight and colour: one clipped pixel, out of flow. */}
                                <Show when={rowStateLabel(note().id)}>
                                  <span class="visually-hidden">
                                    {rowStateLabel(note().id)}
                                  </span>
                                </Show>
                              </span>
                              <div class="note-actions">
                                <Tooltip>
                                  <TooltipTrigger
                                    render={(part) => (
                                      <button
                                        {...part}
                                        type="button"
                                        class="note-action"
                                        aria-label={t('note.pinLabel', { title: note().title })}
                                        aria-pressed={note().pinned ? 'true' : 'false'}
                                        onClick={() =>
                                          setPinned(props.ready, note().id, !note().pinned)
                                        }
                                      >
                                        <Icon name="pushpin" class="note-pin" />
                                      </button>
                                    )}
                                  />
                                  <TooltipContent>
                                    {note().pinned ? t('note.unpinHint') : t('note.pinHint')}
                                  </TooltipContent>
                                </Tooltip>
                                <Tooltip>
                                  <TooltipTrigger
                                    render={(part) => (
                                      <button
                                        {...part}
                                        type="button"
                                        class="note-action"
                                        aria-label={t('note.deleteLabel', {
                                          title: note().title,
                                        })}
                                        onClick={() => void requestDelete(note())}
                                      >
                                        <Icon name="trash" />
                                      </button>
                                    )}
                                  />
                                  <TooltipContent>{t('note.deleteHint')}</TooltipContent>
                                </Tooltip>
                              </div>
                            </ContextMenuArea>
                            <MenuContent
                              class="sidebar-menu"
                              aria-label={t('note.menuAria', { title: note().title })}
                              finalFocus={() =>
                                renaming() === note().id ? field : row()
                              }
                            >
                              <MenuItem value="open">{t('action.open')}</MenuItem>
                              <MenuItem value="open-in-pane" disabled={!canAddPane()}>
                                {t('note.openInNewPane')}
                              </MenuItem>
                              <MenuItem value="rename">{t('action.rename')}</MenuItem>
                              <MenuItem value="pin">
                                {note().pinned ? t('note.unpinAction') : t('note.pinAction')}
                              </MenuItem>
                              {/* Filing without a drag, and the keyboard path to
                                  it: every folder by path, with Root from inside. */}
                              <Show when={moveTargets().length > 0}>
                                <MenuSub>
                                  <MenuSubTrigger>
                                    {t('note.moveTo')}
                                    <Icon name="chevron-down" class="menu-sub-mark" />
                                  </MenuSubTrigger>
                                  <MenuSubContent class="sidebar-menu">
                                    <For each={moveTargets()}>
                                      {(target) => (
                                        <MenuItem value={target.value}>
                                          {target.label}
                                        </MenuItem>
                                      )}
                                    </For>
                                  </MenuSubContent>
                                </MenuSub>
                              </Show>
                              <Show when={canRevealVaultItem() && note().vaultPath}>
                                <MenuItem value="reveal">
                                  {t('action.showInExplorer')}
                                </MenuItem>
                              </Show>
                              <MenuSeparator />
                              <MenuItem value="delete" destructive>
                                {t('action.delete')}
                              </MenuItem>
                            </MenuContent>
                          </Menu>
                        </li>
                      )
                    }}
                  </Show>
                )}
              </Show>
              <Show when={filePath()}>
                {(path) => (
                  <li
                    class="vault-file"
                    data-testid="vault-file"
                    data-kind={mediaKindOf(path()) ?? undefined}
                    data-depth={depth()}
                    data-row={key}
                    data-state={rowState(vaultFileTabId(path()))}
                    style={depthStyle(depth())}
                  >
                    <Menu
                      controller={rowMenu}
                      presentation="auto"
                      onAction={(action) => {
                        if (action === 'reveal') revealVaultItem(path())
                      }}
                    >
                      <ContextMenuArea
                        controller={rowMenu}
                        class="vault-file-row"
                        data-testid="vault-file-context"
                        disabled={!canRevealVaultItem()}
                      >
                        <button
                          type="button"
                          class="vault-file-open"
                          aria-label={vaultFileLabel(path())}
                          onClick={() => {
                            workspace.open(vaultFileTabId(path()))
                            closeMobileSidebar()
                          }}
                        >
                          <span class="vault-file-name">{baseVaultName(path())}</span>
                          <span class="vault-file-badge" aria-hidden="true">
                            {fileExtension(path())}
                          </span>
                        </button>
                      </ContextMenuArea>
                      <MenuContent
                        class="sidebar-menu"
                        aria-label={t('vault.menuAria', { name: baseVaultName(path()) })}
                      >
                        <MenuItem value="reveal">{t('action.showInExplorer')}</MenuItem>
                      </MenuContent>
                    </Menu>
                  </li>
                )}
              </Show>
            </>
          )
        }}
      </For>
          </ul>
        </ScrollAreaContent>
      </ScrollAreaViewport>
      <ScrollAreaScrollbar orientation="vertical">
        <ScrollAreaThumb />
      </ScrollAreaScrollbar>
    </ScrollArea>

    {/* Created from the list's blank space, at the pointer. */}
    <Menu
      controller={listMenu}
      presentation="auto"
      onAction={(action) => {
        if (action === 'new-note') actions['note.new'].run()
        else if (action === 'new-folder') createFolderAt(null)
      }}
    >
      <MenuContent class="sidebar-menu" aria-label={t('panel.listMenuAria')}>
        <MenuItem value="new-note" disabled={!actions['note.new'].enabled()}>
          {t('app.newNote')}
        </MenuItem>
        <MenuItem value="new-folder">{t('panel.newFolder')}</MenuItem>
      </MenuContent>
    </Menu>

    {/* One dialog for the whole list, not one per row: a note is asked
        about by name, and the answer belongs to the row that asked. */}
    <AlertDialog controller={removeConfirmed.controller}>
      <AlertDialogBackdrop />
      <AlertDialogContent<{ id: string; title: string }>>
        {(state) => (
          <>
            <div class="confirm-copy">
              <AlertDialogTitle>
                {t('note.deleteTitle', { title: state.payload?.title ?? '' })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('note.deleteDescription')}
              </AlertDialogDescription>
            </div>
            <div class="dialog-actions">
              <AlertDialogClose>{t('action.cancel')}</AlertDialogClose>
              <AlertDialogClose
                data-variant="solid"
                value="confirm"
                action={() => {
                  const note = state.payload
                  if (!note) return
                  // The copy is taken before the delete lands: it is what the
                  // toast's Undo puts back, and it is a plain clone so the
                  // deleted row never stays referenced by a live proxy.
                  const stored = props.ready.notes.get(note.id)
                  const openPaneId = workspace
                    .current()
                    ?.panes.find((pane) => pane.notes.includes(note.id))?.id
                  const snapshot = stored
                    ? ({
                        ...stored,
                        body: JSON.parse(JSON.stringify(stored.body)) as Note['body'],
                      } satisfies Note)
                    : undefined
                  const toastId = snapshot ? showDeletedToast(snapshot, openPaneId) : undefined
                  // The writes leave in this press, never after the dialog's
                  // promise. Only their settlement waits: a refused delete
                  // rolls its own row back, so the user is told instead and
                  // the receipt goes away with the note that stayed.
                  void deleteNote(props.ready, note.id)?.catch(() => {
                    if (toastId) toaster.dismiss(toastId)
                    setDeleteFailure(note.title)
                  })
                }}
              >
                {t('note.deleteConfirm')}
              </AlertDialogClose>
            </div>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>

    {/* A folder's own question: it deletes structure, never a note, so its
        answer says so and runs in the confirming press like the note's. */}
    <AlertDialog controller={removeFolderConfirmed.controller}>
      <AlertDialogBackdrop />
      <AlertDialogContent<{ id: string; name: string }>>
        {(state) => (
          <>
            <div class="confirm-copy">
              <AlertDialogTitle>
                {t('folder.deleteTitle', { name: state.payload?.name ?? '' })}
              </AlertDialogTitle>
              <AlertDialogDescription>
                {t('folder.deleteDescription')}
              </AlertDialogDescription>
            </div>
            <div class="dialog-actions">
              <AlertDialogClose>{t('action.cancel')}</AlertDialogClose>
              <AlertDialogClose
                data-variant="solid"
                value="confirm"
                action={() => {
                  const folder = state.payload
                  if (!folder) return
                  // The tree leaves the folder in this press, never after
                  // the dialog's promise: closing it republishes the list.
                  pruneFolderExpansion(folder.id)
                  deleteFolder(props.ready, folder.id)
                }}
              >
                {t('folder.deleteConfirm')}
              </AlertDialogClose>
            </div>
          </>
        )}
      </AlertDialogContent>
    </AlertDialog>
    </aside>
  )

  return (
    <main
      class="shell"
      ref={shell}
      data-layout={layout()}
      data-stacked={stacked() || undefined}
      style={shellTemplate()}
    >
      {/* One component owns the listeners, so they go with it when the app does. */}
      <AppHotkeys hotkeys={keymap.hotkeys} actions={actions} />
      <Show when={layout() === 'focus'}>
        <>
          <Show when={!(stacked() && mobileSidebarOpen())}>
            <div class="focus-logo">{panelToggle()}</div>
          </Show>
          <div class="focus-exit">
            <PanelIconButton
              label={t('panel.exitFocus')}
              testid="focus-exit"
              onClick={() => chooseLayout('left')}
            >
              <Icon name="x" />
            </PanelIconButton>
          </div>
        </>
      </Show>
      <Show when={stacked()}>
        <Drawer
          open={mobileSidebarOpen()}
          onOpenChange={setMobileSidebarOpen}
          side="start"
          preventEdgeSwipe
        >
          <DrawerBackdrop />
          <DrawerContent class="sidebar-drawer">
            <DrawerTitle class="visually-hidden">{t('app.notesSidebar')}</DrawerTitle>
            {sidebarPanel()}
          </DrawerContent>
        </Drawer>
      </Show>
      <Show when={!stacked() && !collapsed()}>
        {sidebarPanel()}
      </Show>

      {/* Settings belongs to the app, not to the panel: collapsed, the panel's
          icon row is gone, and the command menu is the only way in. Mounted
          here, its dialog answers whichever trigger opened it. */}
      <Show when={settingsMounted()}>
        <Loading fallback={<Show when={settingsOpen()}><SettingsLoading /></Show>}>
          <SettingsDialog
            open={settingsOpen()}
            onOpenChange={setSettingsOpen}
            tab={settingsTab()}
            onTabChange={setSettingsTab}
            keymap={keymap}
            workspace={workspace}
            noteCount={notes().length}
            durability={props.durability}
            importResult={importResult()}
            importing={importing()}
            layout={layout()}
            onLayoutChange={chooseLayout}
            onExport={() => void download()}
            onImport={requestImport}
            onPrefetchExport={prefetchExport}
            onPrefetchImport={prefetchImport}
            compact={settingsCompact()}
          />
        </Loading>
      </Show>
      <VaultInsertDialog />
      <VaultImageImport onError={(message) => void toaster(message)} />
      <input
        ref={fileInput}
        type="file"
        accept=".zip,.md,text/markdown"
        data-testid="import-input"
        hidden
        onChange={importFile}
      />

      {/* The handle between the notes panel and the canvas; the panel grows
          rightwards, so the pointer and the arrows measure from the shell's
          leading edge. */}
      <Show when={!stacked() && !collapsed()}>
        <Splitter
          class="shell-splitter"
          testid="sidebar-splitter"
          label={t('panel.resizeSidebar')}
          value={sidebarWidth()}
          min={MIN_SIDEBAR}
          max={Math.round(maxSidebar())}
          step={16}
          at={(x) => {
            const box = shell?.getBoundingClientRect()
            if (!box) return null
            const distance = x - box.left
            return Math.max(MIN_SIDEBAR, Math.min(distance, maxSidebar()))
          }}
          onPreview={(width) => setSidebarDraft(width)}
          onCommit={(width) => {
            setSidebarDraft(null)
            if (width !== null) workspace.sidebar(width)
          }}
        />
      </Show>

      <section class="canvas" aria-label={t('app.workspace')}>
        <NotePanes
          db={props.ready}
          workspace={workspace}
          allNotes={notes()}
          onCreateNote={createNote}
          onSearchNotes={showFind}
          onOpenSettings={showSettings}
          viewport={viewport}
          stacked={stacked}
          focus={() => layout() === 'focus'}
          focusWidth={focusWidth}
          onFocusWidth={chooseFocusWidth}
          preset={keymap.preset}
          panelToggle={
            ((!stacked() && collapsed() && layout() !== 'focus') ||
              (stacked() && !mobileSidebarOpen() && layout() !== 'focus'))
              ? panelToggle('pane-panel-toggle')
              : undefined
          }
        />
      </section>

      {/* The collapsed logo's quick actions: opened by right-clicking or
          hovering the logo while the panel is hidden. Search, workspaces and
          settings stack vertically aligned under the logo, with workspaces
          above settings. */}
      <Menu
        controller={logoMenu}
        modal={false}
        presentation="auto"
        onAction={chooseLogoAction}
        onOpenChange={(open) => {
          if (!open) cancelHoverClose()
        }}
      >
        <MenuContent
          class="panel-logo-menu sidebar-menu"
          side="bottom"
          align="start"
          sideOffset={4}
          onPointerEnter={keepLogoMenuOpen}
          onPointerLeave={leaveLogoMenu}
        >
          <MenuItem
            value="search"
            class="panel-logo-action"
            aria-label={t('app.searchNotes')}
            label={t('app.searchNotes')}
          >
            <Icon name="search" />
            <span class="panel-logo-label">{t('app.searchNotes')}</span>
          </MenuItem>
          <MenuSub>
            <MenuSubTrigger
              class="panel-logo-action"
              aria-label={t('settings.saved.regionAria')}
            >
              <Icon name="workspaces" />
              <span class="panel-logo-label">{t('settings.saved.regionAria')}</span>
            </MenuSubTrigger>
            <MenuSubContent class="saved-workspaces-menu sidebar-menu">
              <Show
                when={workspace.saved().length > 0}
                fallback={
                  <MenuItem value="none" disabled>
                    {t('workspaces.control.empty')}
                  </MenuItem>
                }
              >
                <For each={workspace.saved()}>
                  {(entry) => (
                    <MenuItem value={`${SWITCH_PREFIX}${entry.id}`}>{entry.name}</MenuItem>
                  )}
                </For>
              </Show>
              <MenuSeparator />
              <MenuItem value="manage">{t('workspaces.control.manage')}</MenuItem>
            </MenuSubContent>
          </MenuSub>
          <MenuItem
            value="settings"
            class="panel-logo-action"
            aria-label={t('app.settings')}
            label={t('app.settings')}
          >
            <Icon name="cog" />
            <span class="panel-logo-label">{t('app.settings')}</span>
          </MenuItem>
        </MenuContent>
      </Menu>

      <Show when={paletteMounted()}>
        <Loading fallback={null}>
          <CommandMenu
            open={paletteOpen()}
            onOpenChange={setPaletteOpen}
            preset={keymap.preset()}
            canRun={(id) => actions[id].enabled()}
            run={(id) => actions[id].run()}
          />
        </Loading>
      </Show>
      <Show when={findMounted()}>
        <Loading fallback={null}>
          <NoteSearchMenu
            open={findOpen()}
            onOpenChange={setFindOpen}
            notes={notes()}
            folders={folders()}
            onOpenNote={(id) => {
              workspace.open(id)
              closeMobileSidebar()
            }}
          />
        </Loading>
      </Show>
      <LeaderChip keys={pendingLeader()} />
      <ToastRegion toaster={toaster} side="bottom" align="end" aria-label={t('notifications.aria')}>
        {() => (
          <Toast>
            <ToastTitle />
            <ToastAction data-variant="solid" />
            <ToastProgress />
          </Toast>
        )}
      </ToastRegion>
    </main>
  )
}
