import type { Editor } from '@tiptap/core'
import type { JSX } from '@solidjs/web'
import { bindDrag, bindDragPreview, dragThreshold, type DragPreview } from '@ui-sdk/core'
import { Button } from '@ui-sdk/solid/button'
import {
  createMenuController,
  Menu,
  MenuContent,
  MenuContextTrigger,
  MenuItem,
  MenuItemIndicator,
  MenuItems,
  MenuRadioGroup,
  MenuRadioItem,
  MenuSeparator,
} from '@ui-sdk/solid/menu'
import { Tooltip, TooltipContent, TooltipTrigger } from '@ui-sdk/solid/tooltip'
import {
  createEffect,
  createMemo,
  createSignal,
  For,
  lazy,
  Loading,
  onCleanup,
  onSettled,
  Show,
  untrack,
} from 'solid-js'
import { BindingHint } from '~/components/binding-keys'
import { ContextMenuArea } from '~/components/context-menu-area'
import { Icon } from '~/components/icon'
import { Splitter } from '~/components/splitter'
import { VaultMediaView } from '~/components/vault-media-view'
import { t, type MessageKey } from '~/lib/i18n'
import type { Preset } from '~/lib/keymap'
import { noteMenuItems, runNoteMenuAction } from '~/lib/note-menu'
import { renameNote, saveDocument } from '~/lib/notes-lifecycle'
import type { Note, NotesDatabase } from '~/lib/notes-db'
import {
  panelDropAt,
  tabDropAt,
  type BodyTarget,
  type DockTarget,
  type PanelDrop,
  type Rect,
  type StripTarget,
} from '~/lib/pane-geometry'
import { mayStartDrag } from '~/lib/pointer-press'
import {
  clampFocusWidth,
  fitFocusWidth,
  maxFocusWidth,
  MIN_FOCUS_WIDTH,
} from '~/lib/sidebar-hint'
import {
  previewCenterShift,
  previewGrip,
  primaryPress,
  tabBoundary,
  tabDropHint,
  type TabDrop,
} from '~/lib/tab-drag'
import { stepTab, wheelStep } from '~/lib/tab-wheel'
import { baseVaultName, isVaultFileTabId, vaultFileTabPath } from '~/lib/vault/paths'
import type { WorkspaceApi } from '~/lib/use-workspace'
import type { Bounds } from '~/lib/use-viewport'
import {
  boundaryPosition,
  clampFloating,
  collapseFloating,
  DEFAULT_FLOAT,
  floatingBox,
  mainPane,
  MAX_COLUMNS,
  MIN_COLUMN,
  resizeFloatingBox,
  snapsToBottom,
  splitColumns,
  type Columns,
  type FloatBox,
  type ResizeEdge,
} from '~/lib/workspace'

type NotePanesProps = {
  db: NotesDatabase
  workspace: WorkspaceApi
  /** The whole note list, live, so a renamed note retitles every open tab. */
  allNotes: Note[]
  /** Creates an "Untitled" note in the named pane; the empty state asks for it. */
  onCreateNote: (paneId: string) => void
  /** The empty pane's shortcuts open the app's own search and settings dialogs. */
  onSearchNotes: () => void
  onOpenSettings: () => void
  /** The shell's measured viewport and stacked flag, owned by the app. */
  viewport: () => Bounds
  stacked: () => boolean
  /** Focus layout: only the active pane shows, centered with symmetric gutters. */
  focus: () => boolean
  focusWidth: () => number
  onFocusWidth: (width: number) => void
  /** Leaves Focus mode so a dropped floating panel lands in the base shell. */
  onExitFocus: () => void
  /** The panel's reopen control, shown only on the main pane while collapsed. */
  panelToggle?: JSX.Element
  /** The live keymap, so an empty pane's buttons show the keys they answer to. */
  preset: () => Preset
}

/** How far below the pointer a dragged tab's copy hangs. */
const PREVIEW_OFFSET = 14
/** How long the wheel can pause before its leftover travel is forgotten. */
const WHEEL_IDLE_MS = 250
/** A floating panel resizes from every edge and corner. */
const FLOAT_RESIZE_EDGES: readonly ResizeEdge[] = ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw']
/** A bottom-pinned panel keeps its bottom edge fixed: top, left and right only. */
const PINNED_RESIZE_EDGES: readonly ResizeEdge[] = ['n', 'e', 'w', 'ne', 'nw']
const RESIZE_LABEL_KEYS: Record<ResizeEdge, MessageKey> = {
  n: 'resize.label.n',
  s: 'resize.label.s',
  e: 'resize.label.e',
  w: 'resize.label.w',
  ne: 'resize.label.ne',
  nw: 'resize.label.nw',
  se: 'resize.label.se',
  sw: 'resize.label.sw',
}
const RESIZE_HINT_KEYS: Record<ResizeEdge, MessageKey> = {
  n: 'resize.hint.n',
  s: 'resize.hint.s',
  e: 'resize.hint.e',
  w: 'resize.hint.w',
  ne: 'resize.hint.ne',
  nw: 'resize.hint.nw',
  se: 'resize.hint.se',
  sw: 'resize.hint.sw',
}

// Tiptap and the node view live in their own chunk: the editor only exists once
// a note is open, and the startup workspace starts empty.
const NoteEditor = lazy(() =>
  import('~/components/note-editor').then((module) => ({ default: module.NoteEditor })),
)

/** Warm the editor chunk from a row hover or focus, before a click asks for it. */
export function preloadNoteEditor() {
  void NoteEditor.preload()
}

/** The box the editor paints before the lazy component or the deferred mount lands. */
function EditorLoading() {
  return (
    <div class="editor-shell" aria-busy="true" data-testid="editor-loading">
      <div class="editor-surface" />
    </div>
  )
}



export function NotePanes(props: NotePanesProps) {
  let layout: HTMLDivElement | undefined
  // A tab dragged over another pane marks its strip, so the target is visible
  // before the pointer lifts. The right edge previews the column it would open.
  const [overPane, setOverPane] = createSignal<string | null>(null, {
    ownedWrite: true,
  })
  const [ghost, setGhost] = createSignal<number | null>(null, { ownedWrite: true })
  // A floating panel dragged over a docked pane marks it before the drop docks.
  const [dockTarget, setDockTarget] = createSignal<string | null>(null, {
    ownedWrite: true,
  })
  // Panes are found by their own element, never by a slot under them.
  const paneElements = new Map<string, HTMLElement>()
  // Splitters preview while they drag and commit once, so a pointer moving
  // across the layout does not write a row per frame.
  const [draft, setDraft] = createSignal<Columns | null>(null, { ownedWrite: true })
  const columns = () =>
    draft() ?? props.workspace.current()?.columns ?? ([] as Columns)
  // Focus mode has its own symmetric handle pair: both sides move the same
  // amount, so the width changes by twice the pointer's travel from the center.
  const focusMode = () => props.focus() && !props.stacked()
  const [focusDraft, setFocusDraft] = createSignal<number | null>(null, {
    ownedWrite: true,
  })
  // The measured canvas width, tracked through the viewport signal so a resize
  // re-evaluates the safe width. The right side reserves the exit control's band,
  // and the equal gutters give the pane the same clearance on both sides.
  const focusCanvasWidth = (): number | null => {
    props.viewport()
    const box = layout?.getBoundingClientRect()
    return box && box.width > 0 ? box.width : null
  }
  const focusMax = () => {
    const width = focusCanvasWidth()
    return width === null ? clampFocusWidth(props.focusWidth()) : maxFocusWidth(width)
  }
  const focusPaneWidth = () => {
    const width = focusCanvasWidth()
    const wanted = focusDraft() ?? props.focusWidth()
    return width === null ? clampFocusWidth(wanted) : fitFocusWidth(wanted, width)
  }
  const focusWidthAt = (x: number): number | null => {
    const box = layout?.getBoundingClientRect()
    if (!box) return null
    const center = box.left + box.width / 2
    return fitFocusWidth(Math.round(Math.abs(x - center) * 2), box.width)
  }
  const commitFocusWidth = (width: number | null) => {
    setFocusDraft(null)
    if (width !== null) props.onFocusWidth(width)
  }
  const mainPaneId = () => {
    const current = props.workspace.current()
    return current ? mainPane(current)?.id : undefined
  }
  // Collapsed desktop mounts the toggle on the main pane; stacked mounts it on
  // the active pane, which may be another column (or a floating panel) after
  // "Open in a new pane". Only one pane ever receives it.
  const panelToggleFor = (paneId: string) => {
    if (!props.panelToggle) return undefined
    if (props.stacked()) {
      return props.workspace.current()?.activePaneId === paneId
        ? props.panelToggle
        : undefined
    }
    return paneId === mainPaneId() ? props.panelToggle : undefined
  }
  // The handle between column `n` and `n + 1`; stable numbers, so a preview does
  // not remount the splitter under the pointer.
  const handles = createMemo(() =>
    Array.from({ length: Math.max(0, columns().length - 1) }, (_, index) => index),
  )

  /**
   * The rects the pure geometry maps; panes are found by their own element. A
   * pane with tabs receives another tab over its whole header band, not only the
   * strip, so the header's padding and leading controls join the tabs. The source
   * pane is skipped: its own strip is the reorder path and the rest of it lets the
   * right edge and a detach keep working. A pane with no tabs collapses its strip
   * to a line, so a tab gets the whole card as its target. A floating panel aims
   * at a docked pane's header band, never its body: with tabs the whole band joins
   * that strip, and an empty pane has no strip target so its header dock target
   * fills the column instead.
   */
  const tabTargets = (sourcePaneId: string): StripTarget[] => {
    const panes = props.workspace.current()?.panes ?? []
    const targets: StripTarget[] = []
    for (const [paneId, element] of paneElements) {
      if (paneId === sourcePaneId || !element.isConnected) continue
      const pane = panes.find((candidate) => candidate.id === paneId)
      const card =
        pane && pane.notes.length === 0 ? element.getBoundingClientRect() : null
      if (card) {
        targets.push({ paneId, rect: card, card })
        continue
      }
      const header = element.querySelector<HTMLElement>('.pane-header')
      if (header) targets.push({ paneId, rect: header.getBoundingClientRect() })
    }
    return targets
  }

  const panelTargets = (): StripTarget[] => {
    const panes = props.workspace.current()?.panes ?? []
    const targets: StripTarget[] = []
    for (const [paneId, element] of paneElements) {
      if (!element.isConnected) continue
      const pane = panes.find((candidate) => candidate.id === paneId)
      if (!pane || pane.notes.length === 0) continue
      // A docked pane's whole header band joins its tabs; a floating pane keeps
      // its real strip. An empty docked pane is left to the header dock target.
      const target =
        pane.placement.kind === 'column'
          ? element.querySelector<HTMLElement>('.pane-header')
          : element.querySelector<HTMLElement>('.pane-tabs')
      if (target) targets.push({ paneId, rect: target.getBoundingClientRect() })
    }
    return targets
  }

  const bodies = (): BodyTarget[] => {
    const targets: BodyTarget[] = []
    for (const [paneId, element] of paneElements) {
      if (!element.isConnected) continue
      targets.push({ paneId, rect: element.getBoundingClientRect() })
    }
    return targets
  }

  const docks = (sourcePaneId: string): DockTarget[] => {
    const panes = props.workspace.current()?.panes ?? []
    const targets: DockTarget[] = []
    for (const [paneId, element] of paneElements) {
      if (paneId === sourcePaneId || !element.isConnected) continue
      const pane = panes.find((candidate) => candidate.id === paneId)
      if (!pane || pane.placement.kind !== 'column') continue
      const header = element.querySelector<HTMLElement>('.pane-header')
      if (header) {
        targets.push({
          paneId,
          columnId: pane.placement.columnId,
          rect: header.getBoundingClientRect(),
        })
      }
    }
    return targets
  }

  const layoutRect = (): Rect | null => (layout ? layout.getBoundingClientRect() : null)

  /**
   * The surface a release has to land in: the window's client box, the same box
   * `clampFloating` keeps a panel inside. The notes area is only the reference
   * for the right edge, so a release over the sidebar floats there instead of
   * doing nothing, and a release past the window still does nothing at all.
   */
  const surfaceRect = (): Rect => {
    const bounds = props.viewport()
    return { left: 0, top: 0, right: bounds.width, bottom: bounds.height }
  }

  const tabTargetAt = (
    x: number,
    y: number,
    sourcePaneId: string,
    sourceFloating: boolean,
  ): TabDrop | null =>
    tabDropAt({
      strips: tabTargets(sourcePaneId),
      bodies: bodies(),
      layout: layoutRect(),
      surface: surfaceRect(),
      columns: columns(),
      sourcePaneId,
      sourceFloating,
      point: { x, y },
    })

  const onTabHover = (drop: TabDrop | null) => {
    setOverPane(drop?.kind === 'pane' ? drop.paneId : null)
    setGhost(drop?.kind === 'column' ? drop.width : null)
  }

  const panelTargetAt = (
    x: number,
    y: number,
    sourcePaneId: string,
  ): PanelDrop | null =>
    panelDropAt({
      strips: panelTargets(),
      docks: docks(sourcePaneId),
      layout: layoutRect(),
      surface: surfaceRect(),
      columns: columns(),
      sourcePaneId,
      point: { x, y },
    })

  const onPanelHover = (drop: PanelDrop | null) => {
    setDockTarget(drop?.kind === 'dock' ? drop.paneId : null)
    setOverPane(drop?.kind === 'group' ? drop.paneId : null)
    setGhost(drop?.kind === 'column' ? drop.width : null)
  }

  return (
    <div
      class="workspace-layout"
      ref={layout}
      data-stacked={props.stacked() || undefined}
      data-focus={focusMode() || undefined}
      data-testid="workspace-layout"
    >
      <Show when={!props.stacked() && !focusMode()}>
        <For each={handles()}>
          {(handle) => (
            <Splitter
              order={handle * 2 + 1}
              value={boundaryPosition(columns(), handle)}
              min={MIN_COLUMN}
              max={100 - MIN_COLUMN}
              at={(x) => {
                const box = layout?.getBoundingClientRect()
                if (!box) return null
                return ((x - box.left) / Math.max(1, box.width)) * 100
              }}
              onPreview={(at) => setDraft(splitColumns(columns(), handle, at))}
              onCommit={(at) => {
                setDraft(null)
                if (at !== null) props.workspace.splitter(handle, at)
              }}
              label={t('pane.resizeColumns')}
              testid={`splitter-${handle}`}
            />
          )}
        </For>
      </Show>

      <Show when={focusMode()}>
        <>
          <div class="focus-gutter" data-side="start" aria-hidden="true" />
          <Splitter
            order={1}
            class="focus-splitter"
            testid="focus-splitter-left"
            label={t('pane.resizeFocus')}
            value={focusPaneWidth()}
            min={MIN_FOCUS_WIDTH}
            max={focusMax()}
            step={-16}
            at={focusWidthAt}
            onPreview={(width) => setFocusDraft(width)}
            onCommit={commitFocusWidth}
          />
          <Splitter
            order={3}
            class="focus-splitter"
            testid="focus-splitter-right"
            label={t('pane.resizeFocus')}
            value={focusPaneWidth()}
            min={MIN_FOCUS_WIDTH}
            max={focusMax()}
            step={16}
            at={focusWidthAt}
            onPreview={(width) => setFocusDraft(width)}
            onCommit={commitFocusWidth}
          />
          <div class="focus-gutter" data-side="end" aria-hidden="true" />
        </>
      </Show>

      <For each={props.workspace.paneIds()}>
        {(paneId) => (
          <Pane
            paneId={paneId}
            db={props.db}
            workspace={props.workspace}
            allNotes={props.allNotes}
            onCreateNote={props.onCreateNote}
            onSearchNotes={props.onSearchNotes}
            onOpenSettings={props.onOpenSettings}
            columns={columns}
            viewport={props.viewport}
            stacked={props.stacked}
            focusLayout={props.focus}
            focusMode={focusMode}
            focusWidth={focusPaneWidth}
            onExitFocus={props.onExitFocus}
            preset={props.preset}
            panelToggle={panelToggleFor(paneId)}
            tabTargetAt={tabTargetAt}
            onTabHover={onTabHover}
            panelTargetAt={panelTargetAt}
            onPanelHover={onPanelHover}
            overPane={overPane}
            dockTarget={dockTarget}
            register={(id, element) => {
              if (element) paneElements.set(id, element)
              else paneElements.delete(id)
            }}
          />
        )}
      </For>

      <Show when={ghost() !== null}>
        <div
          class="drop-ghost"
          data-testid="drop-ghost"
          style={`width:${ghost()}%`}
        />
      </Show>
    </div>
  )
}

type PaneProps = {
  paneId: string
  db: NotesDatabase
  workspace: WorkspaceApi
  allNotes: Note[]
  onCreateNote: (paneId: string) => void
  onSearchNotes: () => void
  onOpenSettings: () => void
  columns: () => Columns
  viewport: () => Bounds
  stacked: () => boolean
  /** The user's Focus preference, even while stacked, so the pinned logo keeps its box. */
  focusLayout: () => boolean
  focusMode: () => boolean
  focusWidth: () => number
  onExitFocus: () => void
  preset: () => Preset
  panelToggle?: JSX.Element
  tabTargetAt: (
    x: number,
    y: number,
    sourcePaneId: string,
    sourceFloating: boolean,
  ) => TabDrop | null
  onTabHover: (drop: TabDrop | null) => void
  panelTargetAt: (
    x: number,
    y: number,
    sourcePaneId: string,
  ) => PanelDrop | null
  onPanelHover: (drop: PanelDrop | null) => void
  overPane: () => string | null
  dockTarget: () => string | null
  register: (paneId: string, element: HTMLElement | undefined) => void
}

function Pane(props: PaneProps) {
  let section: HTMLElement | undefined
  let stopDrag: (() => void) | undefined
  let stopResize: (() => void) | undefined
  let stopTabDrag: (() => void) | undefined
  let tabPreview: DragPreview | undefined
  // The press that starts a gesture, so a click can be judged by what pressed it
  // and not only by its own `button`.
  let pressButton = 0
  // Every open tab keeps its editor mounted, so a switch does not throw away an
  // undo history, a cursor or a scroll position. This map is what the header
  // actions address: only the active tab's editor is the one on screen.
  const [editors, setEditors] = createSignal<Record<string, Editor | undefined>>(
    {},
    { ownedWrite: true },
  )
  const [drag, setDrag] = createSignal<{ dx: number; dy: number } | null>(null, {
    ownedWrite: true,
  })
  const [resizeBox, setResizeBox] = createSignal<FloatBox | null>(null, {
    ownedWrite: true,
  })
  // Where a tab dragged over its own strip would land: a boundary in the strip
  // as it stands before the drop, from 0 (the front) to `notes().length` (the end).
  const [insertAt, setInsertAt] = createSignal<number | null>(null, { ownedWrite: true })
  // The tab whose floating copy is in the air, so its strip shows it left until
  // the drop writes the model.
  const [draggingTab, setDraggingTab] = createSignal<string | null>(null, {
    ownedWrite: true,
  })
  // Inline rename from a tab's context menu. The draft stays local, so the note
  // (and every tab showing it) keeps the old name until the edit is committed.
  const [renamingTab, setRenamingTab] = createSignal<string | null>(null, {
    ownedWrite: true,
  })
  const [tabNameDraft, setTabNameDraft] = createSignal('', { ownedWrite: true })
  // The note body's menu is controlled so it can present as a sheet on small
  // touch screens; ui-sdk always keeps MenuContextTrigger menus as popovers.
  const noteMenu = createMenuController()
  // The stacked pane switcher opens its own controlled menu so the button stays
  // an ordinary icon control; the menu lists panes as a radio group so the
  // active pane is checked, with a pointer as well as by touch.
  const switcherMenu = createMenuController()
  const [switcherOpen, setSwitcherOpen] = createSignal(false, { ownedWrite: true })
  let switcherButton: HTMLButtonElement | undefined
  let noteMenuButton: HTMLButtonElement | undefined
  // A double press opens the rename field itself, so the field has to take the
  // focus once it mounts; the menu hands it back on close through `finalFocus`.
  let focusTabRename = false
  // A wheel gesture arrives as a stream of small events, so its travel is
  // carried between them; the idle timer forgets what a pause left behind.
  let wheelTravel = 0
  let wheelIdle: ReturnType<typeof setTimeout> | undefined
  const pane = () =>
    props.workspace.current()?.panes.find((candidate) => candidate.id === props.paneId)
  const placement = () => pane()?.placement
  const notes = () => pane()?.notes ?? []
  const activeNoteId = () => pane()?.activeNoteId ?? null
  const isActive = () => props.workspace.current()?.activePaneId === props.paneId
  const minimized = () => {
    if (props.stacked()) return false
    const current = placement()
    return current?.kind === 'floating' && current.minimized === true
  }
  const pinnedBottom = () => {
    const current = placement()
    return current?.kind === 'floating' && current.pinned === 'bottom'
  }
  const resizeEdges = () =>
    pinnedBottom() ? PINNED_RESIZE_EDGES : FLOAT_RESIZE_EDGES
  // A floating panel whose tabs are its only bar: a minimized pane, or one that
  // holds a single tab. Pressing a tab there moves the panel, never the note.
  const barIsTabs = () => minimized() || notes().length === 1
  // Every pane keeps its header from the start, even with no tabs: the header
  // reserves the tab height, so the first note fills the strip instead of
  // opening a bar and shifting the pane body.
  const showHeader = () => true
  // Read the live list first: it republishes a row when a vault rescan rewrites
  // its body, which the editor's effect needs to adopt. `db.notes.get` is the
  // fallback for a note the list has not delivered yet.
  const note = (id: string) =>
    props.allNotes.find((candidate) => candidate.id === id) ?? props.db.notes.get(id)
  // The live list, not `db.notes.get`: a rename has to retitle the tab that shows
  // the note, and only a tracked read re-runs this. A vault file tab is named by
  // its file in the folder.
  const title = (id: string) => {
    const filePath = vaultFileTabPath(id)
    if (filePath !== null) return baseVaultName(filePath)
    return (
      props.allNotes.find((candidate) => candidate.id === id)?.title ??
      note(id)?.title ??
      t('note.missing')
    )
  }
  // What a tab's tooltip says: the full name (the label truncates at 12rem) and
  // what a drag of it does in this pane.
  const tabHint = (id: string) =>
    props.focusMode() || props.stacked()
      ? title(id)
      : placement()?.kind === 'floating' && barIsTabs()
        ? t('note.tabDragMove', { title: title(id) })
        : t('note.tabDragReorder', { title: title(id) })
  const column = () => {
    const current = placement()
    if (!current || current.kind !== 'column') return undefined
    return props.columns().find((candidate) => candidate.id === current.columnId)
  }
  const columnIndex = () => {
    const current = placement()
    if (!current || current.kind !== 'column') return -1
    return props.columns().findIndex((candidate) => candidate.id === current.columnId)
  }
  const activeEditor = () => {
    const id = activeNoteId()
    return id === null ? undefined : editors()[id]
  }
  const activeFile = () => {
    const id = activeNoteId()
    return id === null ? null : vaultFileTabPath(id)
  }
  // The switcher lists panes in visual order: docked columns first, then the
  // floating panels. The index is the pane's place in that list, not its id.
  const orderedPanes = () => {
    const workspace = props.workspace.current()
    if (!workspace) return []
    const docked = workspace.columns.flatMap((column) => {
      const found = workspace.panes.find(
        (candidate) =>
          candidate.placement.kind === 'column' &&
          candidate.placement.columnId === column.id,
      )
      return found ? [found] : []
    })
    const floating = workspace.panes.filter(
      (candidate) => candidate.placement.kind === 'floating',
    )
    return [...docked, ...floating]
  }
  const paneTitle = (candidate: { activeNoteId: string | null }) =>
    candidate.activeNoteId ? title(candidate.activeNoteId) : t('pane.empty')

  // A tab click writes the model asynchronously, so the switch is applied once
  // the new tab is on screen. The map is read untracked on purpose: the editor is
  // looked up when the switch lands, and subscribing to it would re-focus the tab
  // every time another editor mounts or unmounts. The same switch scrolls the tab
  // into view: a drop may land it past the strip's visible width, and a click on a
  // half-hidden tab would stay hidden.
  createEffect(
    () => activeNoteId(),
    (id, previous) => {
      if (id === null || previous === id) return
      untrack(() => editors()[id]?.commands.focus())
      revealTab(id)
    },
    { defer: true },
  )

  function trackEditor(noteId: string) {
    return (editor: Editor | undefined) => {
      setEditors((current) => {
        const next = { ...current }
        if (editor) next[noteId] = editor
        else delete next[noteId]
        return next
      })
    }
  }

  // A drag owns document listeners and the map holds this pane's element. Both
  // outlive the component unless they are stopped when it unmounts: a closed
  // pane would otherwise keep its detached subtree and a stale pointer handler.
  onCleanup(() => {
    stopDrag?.()
    stopResize?.()
    stopTabDrag?.()
    // The outline, the dock mark and the column ghost live in the root and are
    // otherwise reset only by a drag's own end: a pane that dies mid-gesture
    // would leave one of them painted for good.
    props.onTabHover(null)
    props.onPanelHover(null)
    clearTimeout(wheelIdle)
    props.register(props.paneId, undefined)
  })

  // Placement is model state and geometry is CSS: the section stays a child of
  // one container, so the editors below it are never remounted. A column is a
  // flex share in visual order; a floating panel is fixed geometry. Focus mode
  // keeps only the active pane, centered at the symmetric width between the two
  // gutters and their splitters.
  const geometry = (): string => {
    if (props.stacked()) {
      if (!isActive()) return ''
      return 'order:0;flex:1 1 0%;min-width:0'
    }
    if (props.focusMode()) {
      if (!isActive()) return ''
      return `order:2;flex:0 1 ${props.focusWidth()}px;min-width:0`
    }
    const current = placement()
    if (!current) return ''

    let resting: string
    if (current.kind === 'column') {
      const width = column()?.width ?? 100
      resting = `order:${Math.max(0, columnIndex()) * 2};flex:${width} 1 0%`
    } else {
      const bounds = props.viewport()
      // A panel saved on a bigger screen must not overflow the current one: the
      // handles and the close button would be out of reach. A minimized panel is
      // clamped as the header bar it actually renders, not its stored size, so a
      // drag can take it to the bottom edge and Restore grows it upward from there.
      // A bottom-pinned panel derives its top from the bottom edge on every paint.
      const live = resizeBox()
      const fitted = live
        ? { ...current, ...live }
        : clampFloating(floatingBox(current, bounds), bounds)
      resting =
        `position:fixed;left:${fitted.x}px;top:${fitted.y}px;` +
        `width:${fitted.width}px;height:${fitted.height}px;` +
        `z-index:${current.z + 10}`
    }

    const moving = drag()
    if (!moving) return resting
    return `${resting};transform:translate3d(${moving.dx}px,${moving.dy}px,0);z-index:60`
  }

  /**
   * Only a floating panel drags. A docked panel is fixed in its column: tabs are
   * the things that move, so the panel below is never reparented by a gesture.
   * Dropping it on a docked pane docks it after that column.
   */
  function startDrag(event: PointerEvent, allowButton = false) {
    if (!mayStartDrag(event)) return
    if (props.stacked()) return
    // Focus mode paints the pane from its focus geometry, not its floating
    // placement, so a drag would move an invisible box and write where the
    // panel reappears after leaving Focus mode.
    if (props.focusMode()) return
    const current = placement()
    if (!current || current.kind !== 'floating') return
    const target = event.target as HTMLElement | null
    // A press on a tab belongs to the tab. A minimized bar and a single-tab panel
    // hand it here themselves (`startTabDrag` presses with `allowButton`), so the
    // bubbled press must not bind the same drag a second time.
    if (!allowButton && target?.closest('.pane-tab')) return
    if (!allowButton && target?.closest('button')) return
    if (!section) return

    const own = section.getBoundingClientRect()
    const startX = event.clientX
    const startY = event.clientY
    // Where the pointer grabbed the panel, so a page scroll during the drag moves
    // the drop with the pointer instead of biasing it.
    const grab = { x: startX - own.left, y: startY - own.top }
    // A press below the threshold still ends with onEnd, and a click must not
    // commit a placement: only a real move may.
    let moved = false

    stopDrag?.()
    stopDrag = bindDrag(section, event, {
      threshold: dragThreshold,
      cancelOnEscape: true,
      onMove: ({ x, y }) => {
        moved = true
        const bounds = props.viewport()
        const dx = x - startX
        let dy = y - startY
        // Approaching the floor pulls the panel onto the bottom edge: it sits
        // on the snap line while the pointer stays inside the zone.
        if (snapsToBottom(own.top + dy, own.height, bounds)) {
          dy = bounds.height - own.bottom
        }
        setDrag({ dx, dy })
        props.onPanelHover(props.panelTargetAt(x, y, props.paneId))
      },
      onEnd: (endEvent, canceled) => {
        setDrag(null)
        props.onPanelHover(null)
        if (canceled || !moved) return

        const drop = props.panelTargetAt(
          endEvent.clientX,
          endEvent.clientY,
          props.paneId,
        )
        if (drop?.kind === 'group') {
          props.workspace.groupPane(props.paneId, drop.paneId)
          return
        }
        if (drop?.kind === 'dock') {
          props.workspace.dock(props.paneId, drop.columnId)
          return
        }
        if (drop?.kind === 'column') {
          props.workspace.dock(props.paneId, null)
          return
        }

        const bounds = props.viewport()
        // A drag is free movement: the drop decides the pin again, so the box
        // starts unpinned even when the panel was pinned when the drag began.
        const { pinned: _pin, ...free } = current
        const box = floatingBox(free, bounds)
        const desired = {
          ...box,
          x: endEvent.clientX - grab.x,
          y: endEvent.clientY - grab.y,
        }
        const rests = snapsToBottom(desired.y, box.height, bounds)
        const target = rests
          ? { ...desired, y: bounds.height - box.height, pinned: 'bottom' as const }
          : desired
        const fitted = clampFloating(target, bounds)
        props.workspace.move(props.paneId, {
          kind: 'floating',
          x: fitted.x,
          y: fitted.y,
          ...(rests ? { pinned: 'bottom' as const } : {}),
        })
      },
    })
  }

  /**
   * A minimized panel is dragged by its bar, so that bar can sit on the bottom
   * edge; restoring it then grows upward from there. Collapsing writes the place
   * `collapseFloating` derives: a panel resting on the floor keeps that edge, so
   * its bar lands on the floor instead of where the panel's header was. Restore
   * writes the position the clamp allows for the stored size, so the model holds
   * the place that on screen is painted and never a position below it.
   */
  function toggleMinimized() {
    const current = placement()
    if (!current || current.kind !== 'floating') return
    if (props.stacked()) return
    const bounds = props.viewport()
    if (!minimized()) {
      props.workspace.minimize(props.paneId, collapseFloating(current, bounds))
      return
    }
    const fitted = clampFloating(floatingBox({ ...current, minimized: false }, bounds), bounds)
    props.workspace.restore(props.paneId, { x: fitted.x, y: fitted.y })
  }

  /**
   * The tab becomes a panel of its own, placed over the pane it came from so the
   * note stays where the pointer is instead of jumping to a cascade origin. Its
   * size is the pane's own last floating size, or the default.
   */
  function floatTab(id: string) {
    if (props.stacked()) return
    const box = section?.getBoundingClientRect()
    const at = box
      ? { x: Math.round(box.left + 48), y: Math.round(box.top + 48) }
      : { x: 48, y: 48 }
    props.workspace.moveNoteToFloating(props.paneId, id, at)
  }

  /**
   * Pins the tab to the workspace's main pane, the first docked column, which
   * takes it as a new tab. A floating panel comes back to it the same way, and
   * goes away when the tab was its last one.
   */
  function sendToMainPane(id: string) {
    props.workspace.moveNoteToMainPane(props.paneId, id)
  }

  /** Nowhere to pin to when this pane is the main one, or when none is docked. */
  function canMoveToMainPane() {
    const workspace = props.workspace.current()
    if (!workspace) return false
    const target = mainPane(workspace)
    return target !== undefined && target.id !== props.paneId
  }

  /** A column of its own is born at the right edge; the layout caps their number. */
  function openInNewPane(id: string) {
    props.workspace.moveNote(props.paneId, id)
  }

  function canOpenInNewPane() {
    return props.columns().length < MAX_COLUMNS
  }

  /** Closing to the right has something to close only while a tab follows this one. */
  function canCloseTabsAfter(id: string) {
    const at = notes().indexOf(id)
    return at !== -1 && at < notes().length - 1
  }

  /** Closing the others needs at least one sibling tab beside this one. */
  function canCloseOtherTabs(id: string) {
    return notes().indexOf(id) !== -1 && notes().length > 1
  }

  /**
   * The note body's menu on a phone: touch keeps the browser's own selection
   * and context menu, so the stacked header carries a button that opens the
   * editor actions as a sheet instead.
   */
  function openNoteMenu() {
    if (!noteMenuButton) return
    void noteMenu.open({ anchor: noteMenuButton })
  }

  /**
   * Rename a note from its tab. The menu opens the field, which commits on blur;
   * a double press on the name opens the same field and asks it to take focus.
   */
  function startTabRename(id: string, focus = false) {
    // A vault file tab is named by its file in the folder, never by a row.
    if (isVaultFileTabId(id)) return
    focusTabRename = focus
    setTabNameDraft(title(id))
    setRenamingTab(id)
  }

  function finishTabRename(id: string) {
    if (isVaultFileTabId(id)) return
    setRenamingTab(null)
    renameNote(props.db, id, tabNameDraft())
  }

  /** The strip overflows sideways, so a tab the wheel reached is brought into view. */
  function revealTab(noteId: string) {
    const strip = section?.querySelector<HTMLElement>('.pane-tabs')
    if (!strip) return
    for (const tab of strip.querySelectorAll<HTMLElement>('[data-note-id]')) {
      if (tab.dataset.noteId !== noteId) continue
      tab.scrollIntoView({ inline: 'nearest', block: 'nearest' })
      return
    }
  }

  /**
   * The wheel over the strip walks this pane's tabs, the way every desktop tab
   * strip beside it does: one tab per notch, wrapping at both ends. A step makes
   * this pane the active one first, so the strip under the pointer behaves like
   * a click on it.
   *
   * A gesture that cannot step is left to the browser: a sideways one is the
   * strip's own `overflow-x` scroll, and one that has not travelled far enough
   * has not asked for anything yet.
   */
  function onTabWheel(event: WheelEvent) {
    // A drag owns the strip: a notch would activate another tab and scroll the
    // row the pointer is aiming at, so the drop would land somewhere else.
    if (draggingTab() !== null) return
    if (Math.abs(event.deltaX) > Math.abs(event.deltaY)) return
    // `deltaY` counts pixels, lines or pages depending on the device; a line is
    // 16px and a page 100px, so one measure reaches the step.
    const scale = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 100 : 1
    const { accum, step } = wheelStep(wheelTravel, event.deltaY * scale)
    wheelTravel = accum
    clearTimeout(wheelIdle)
    wheelIdle = setTimeout(() => {
      wheelTravel = 0
    }, WHEEL_IDLE_MS)

    if (step === 0) return
    const next = stepTab(notes(), activeNoteId(), step)
    if (next === null) return

    event.preventDefault()
    // `activateNote` already makes this pane the active one, so this is one
    // write to the model and not two.
    props.workspace.activateNote(props.paneId, next)
    revealTab(next)
  }

  /**
   * The insertion boundary when the pointer is over this pane's own strip. The
   * DOM supplies the boxes; `tabBoundary` owns the rule: the first tab whose
   * midpoint the pointer has not reached, so the tab count means the end, and
   * null anywhere outside the strip.
   */
  function ownStripBoundary(x: number, y: number): number | null {
    const strip = section?.querySelector<HTMLElement>('.pane-tabs')
    if (!strip) return null
    const box = strip.getBoundingClientRect()
    const scroll = strip.scrollLeft
    const tabs = [...strip.querySelectorAll<HTMLElement>('[data-note-id]')].map((tab) => {
      const rect = tab.getBoundingClientRect()
      return { left: rect.left - box.left + scroll, width: rect.width }
    })
    return tabBoundary(box, tabs, { x, y }, scroll)
  }

  /**
   * A tab drags on its own. Released over another panel's strip (or, coming from
   * a floating panel, its body) it joins it; released on the right edge it opens
   * a new column; over its own strip it reorders; released anywhere else it
   * leaves its pane and floats. A floating panel with a single tab is its own
   * title bar, so dragging that tab moves and docks the panel instead of the note.
   * A minimized panel's bar is nothing but its tabs, whatever their number: a
   * press there moves the panel too, so a note never floats out of a 48px bar.
   *
   * The press carries a copy that reads as a floating panel from the first
   * movement, so the tab says it left its strip before the release, and the copy
   * names the drop it would land on.
   */
  /**
   * Whether a click may run its command, judged against the press that preceded
   * it: the click's own button looks primary after a wheel press on some
   * engines, while the recorded press still says button 1. A keyboard activation
   * has no press and passes.
   */
  function clickIsPrimary(event: MouseEvent): boolean {
    const press = pressButton
    pressButton = 0
    return primaryPress(event, press)
  }

  function startTabDrag(event: PointerEvent, noteId: string) {
    if (!mayStartDrag(event)) return
    if (props.stacked()) return
    const target = event.target as HTMLElement | null
    if (target?.closest('.pane-tab-close')) return
    if (target?.closest('.pane-tab-rename, [data-slot="menu-content"]')) return
    const sourceFloating = placement()?.kind === 'floating'
    if (sourceFloating && barIsTabs()) {
      startDrag(event, true)
      return
    }
    const handle = event.currentTarget as HTMLElement | null
    if (!handle) return
    const tab = handle.closest<HTMLElement>('.pane-tab') ?? handle
    let moved = false

    stopTabDrag?.()
    const release = bindDrag(handle, event, {
      threshold: dragThreshold,
      cancelOnEscape: true,
      onStart: (start) => {
        const box = tab.getBoundingClientRect()
        tabPreview = bindDragPreview(tab, previewGrip(box, PREVIEW_OFFSET))
        tabPreview.el.setAttribute('data-tab-preview', '')
        tabPreview.el.setAttribute('data-drop', 'float')
        // The panel look is wider than the tab: shift it so both centers meet
        // under the pointer.
        const copy = tabPreview.el.getBoundingClientRect()
        tabPreview.el.style.marginLeft = `${previewCenterShift(box.width, copy.width)}px`
        tabPreview.move(start.clientX, start.clientY)
        setDraggingTab(noteId)
      },
      onMove: ({ x, y }) => {
        moved = true
        const boundary = ownStripBoundary(x, y)
        const drop =
          boundary === null
            ? props.tabTargetAt(x, y, props.paneId, sourceFloating)
            : null
        setInsertAt(boundary)
        props.onTabHover(drop)
        tabPreview?.move(x, y)
        tabPreview?.el.setAttribute('data-drop', tabDropHint(drop, boundary !== null))
      },
      onEnd: (endEvent, canceled) => {
        stopTabDrag?.()
        props.onTabHover(null)
        setInsertAt(null)
        if (canceled || !moved) return

        const boundary = ownStripBoundary(endEvent.clientX, endEvent.clientY)
        if (boundary !== null) {
          props.workspace.reorderNote(props.paneId, noteId, boundary)
          // The write reaches the row a microtask later, so measure the strip
          // after the order it produced is on screen, not the one it replaced.
          requestAnimationFrame(() => revealTab(noteId))
          return
        }

        const target = props.tabTargetAt(
          endEvent.clientX,
          endEvent.clientY,
          props.paneId,
          sourceFloating,
        )
        if (!target) return
        if (target.kind === 'pane') {
          props.workspace.moveNoteToPane(props.paneId, noteId, target.paneId)
          return
        }
        if (target.kind === 'column') {
          props.workspace.moveNote(props.paneId, noteId)
          return
        }

        const size = pane()?.lastFloat ?? DEFAULT_FLOAT
        const fitted = clampFloating(
          {
            kind: 'floating',
            x: target.x - 24,
            y: target.y - 16,
            z: 1,
            ...size,
          },
          props.viewport(),
        )
        props.workspace.moveNoteToFloating(props.paneId, noteId, {
          x: fitted.x,
          y: fitted.y,
        })
        // Focus paints panes centered without floating geometry, so a tab that
        // becomes a floating panel leaves Focus mode first to land in the shell.
        if (props.focusMode()) props.onExitFocus()
      },
    })
    // The cleanup covers every exit: a release, Escape, a new drag, and unmount.
    stopTabDrag = () => {
      release()
      tabPreview?.remove()
      tabPreview = undefined
      setDraggingTab(null)
    }
  }

  function startResize(event: PointerEvent, edge: ResizeEdge) {
    if (!mayStartDrag(event)) return
    if (props.stacked()) return
    const handle = event.currentTarget as HTMLButtonElement | null
    if (!handle) return
    const current = placement()
    if (!current || current.kind !== 'floating') return

    const pinned = current.pinned === 'bottom'
    const startX = event.clientX
    const startY = event.clientY
    // Start from the box on screen, not the stored size: a panel saved on a
    // larger viewport is painted capped to this one, and dragging its edge must
    // not jump before the pointer has moved.
    const bounds = props.viewport()
    const shown = clampFloating(floatingBox(current, bounds), bounds)
    const from: FloatBox = {
      x: shown.x,
      y: shown.y,
      width: shown.width,
      height: shown.height,
    }
    let moved = false

    stopResize?.()
    setResizeBox(null)
    stopResize = bindDrag(handle, event, {
      threshold: dragThreshold,
      cancelOnEscape: true,
      onMove: ({ x, y }) => {
        moved = true
        setResizeBox(
          resizeFloatingBox(
            from,
            edge,
            x - startX,
            y - startY,
            props.viewport(),
            pinned,
          ),
        )
      },
      onEnd: (endEvent, canceled) => {
        setResizeBox(null)
        if (canceled || !moved) return
        const next = resizeFloatingBox(
          from,
          edge,
          endEvent.clientX - startX,
          endEvent.clientY - startY,
          props.viewport(),
          pinned,
        )
        props.workspace.resize(props.paneId, {
          x: next.x,
          y: next.y,
          width: next.width,
          height: next.height,
        })
      },
    })
  }

  function toggleSwitcher() {
    if (!switcherButton) return
    if (switcherMenu.isOpen()) {
      switcherMenu.close()
      return
    }
    void switcherMenu.open({ anchor: switcherButton })
  }

  function resizeFromKeyboard(event: KeyboardEvent, edge: ResizeEdge) {
    if (props.stacked()) return
    const step = {
      ArrowRight: { dx: 16, dy: 0 },
      ArrowLeft: { dx: -16, dy: 0 },
      ArrowDown: { dx: 0, dy: 16 },
      ArrowUp: { dx: 0, dy: -16 },
    }[event.key]
    if (!step) return
    const current = placement()
    if (!current || current.kind !== 'floating') return
    event.preventDefault()
    const bounds = props.viewport()
    const shown = clampFloating(floatingBox(current, bounds), bounds)
    const next = resizeFloatingBox(
      { x: shown.x, y: shown.y, width: shown.width, height: shown.height },
      edge,
      step.dx,
      step.dy,
      bounds,
      current.pinned === 'bottom',
    )
    props.workspace.resize(props.paneId, {
      x: next.x,
      y: next.y,
      width: next.width,
      height: next.height,
    })
  }

  return (
    <section
      class="pane"
      ref={(element) => {
        section = element
        props.register(props.paneId, element)
      }}
      style={geometry()}
      data-active={isActive() || undefined}
      data-placement={placement()?.kind}
      data-minimized={minimized() || undefined}
      data-pinned={pinnedBottom() ? 'bottom' : undefined}
      data-dragging={drag() ? '' : undefined}
      data-drop-target={
        notes().length === 0 && props.overPane() === props.paneId ? '' : undefined
      }
      data-testid={`pane-${props.paneId}`}
      aria-label={t('pane.title')}
      onPointerDown={() => props.workspace.activate(props.paneId)}
    >
      <Show when={showHeader()}>
        <header
          class="pane-header"
          data-drop-target={
            notes().length > 0 && props.overPane() === props.paneId ? '' : undefined
          }
          data-dock-target={
          placement()?.kind === 'column' && props.dockTarget() === props.paneId
            ? ''
            : undefined
        }
        onPointerDown={startDrag}
        title={
          placement()?.kind === 'floating' && !props.focusMode() && !props.stacked()
            ? t('pane.floatDragTitle')
            : undefined
        }
      >
        {/* Collapsed, the panel is its bar: the strip below names every note it
            holds, so this label only stands in for a bar with no tabs. */}
        <Show when={minimized() && notes().length === 0}>
          <span class="pane-minimized-title" data-testid="minimized-title">
            {activeNoteId() ? title(activeNoteId()!) : t('pane.empty')}
          </span>
        </Show>

        {/* Stacked Focus pins the logo at the window corner, so the active
            header reserves its box; the tab strip must not run under it. */}
        <Show when={props.stacked() && props.focusLayout() && isActive()}>
          <span class="panel-logo-spacer focus-pane-spacer" aria-hidden="true" />
        </Show>

        {props.panelToggle}

        {/* One entry per open note. A dragged tab joins this pane from anywhere in
            its header, including the padding around this strip; an empty pane has
            no tabs, so the card below stands in for it. A minimized bar keeps the
            strip, so a panel holding several tabs names them all instead of showing
            only the active one. */}
        <nav
          class="pane-tabs"
          aria-label={t('pane.tabsAria')}
          data-testid="pane-tabs"
          data-insert-end={insertAt() === notes().length ? '' : undefined}
          onWheel={onTabWheel}
          onPointerDown={(event) => {
            // Recorded before any click can arrive: the press names the button a
            // click was made with, even when the engine reports it as primary.
            pressButton = event.button
          }}
          onMouseDown={(event) => {
            // A wheel press over the strip is not a command for the tabs, and
            // its default is the browser's own gesture (autoscroll, or a paste
            // on X11): stop it before it takes the press away from the tab.
            if (event.button === 1) event.preventDefault()
          }}
          onAuxClick={(event) => {
            if (event.button !== 1) return
            event.preventDefault()
            // A wheel press never emits a click here; clear its button so a
            // later keyboard activation is not judged by a stale press.
            pressButton = 0
          }}
        >
          <For each={notes()}>
            {(id, index) => {
              // Per tab, so the menu can hand focus back to the field it just
              // opened (or to the tab) when it closes.
              let tabElement: HTMLElement | undefined
              let renameInput: HTMLInputElement | undefined
              return (
              <span
                class="pane-tab"
                data-active={id === activeNoteId() || undefined}
                data-dragging={draggingTab() === id ? '' : undefined}
                data-insert-before={insertAt() === index() ? '' : undefined}
                data-note-id={id}
                onPointerDown={(event) => startTabDrag(event, id)}
                onClick={(event) => {
                  // A wheel press never opens a tab, whichever event the engine
                  // sends it as.
                  if (!clickIsPrimary(event)) return
                  if (
                    (event.target as HTMLElement | null)?.closest(
                      '.pane-tab-close, .pane-tab-rename, [data-slot="menu-content"]',
                    )
                  )
                    return
                  props.workspace.activateNote(props.paneId, id)
                }}
              >
                <Menu
                  onAction={(action) => {
                    if (action === 'rename') startTabRename(id)
                    else if (action === 'main-pane') sendToMainPane(id)
                    else if (action === 'new-pane') openInNewPane(id)
                    else if (action === 'float') floatTab(id)
                    else if (action === 'close') props.workspace.closeNote(props.paneId, id)
                    else if (action === 'close-others')
                      props.workspace.closeOtherNotes(props.paneId, id)
                    else if (action === 'close-right')
                      props.workspace.closeNotesAfter(props.paneId, id)
                  }}
                >
                  <MenuContextTrigger
                    ref={(element) => (tabElement = element)}
                    class="pane-tab-trigger"
                  >
                  <Show
                    when={renamingTab() === id}
                    fallback={
                      <Tooltip>
                        <TooltipTrigger
                          render={(part) => (
                            <button
                              {...part}
                              type="button"
                              class="pane-tab-name"
                              data-testid="pane-tab"
                              aria-current={id === activeNoteId() ? 'true' : undefined}
                              onDblClick={(event) => {
                                event.stopPropagation()
                                if (!isVaultFileTabId(id)) startTabRename(id, true)
                              }}
                              onKeyDown={(event) => {
                                if (!event.ctrlKey || !event.shiftKey) return
                                const at = notes().indexOf(id)
                                if (at === -1) return
                                // The boundary counts the tab itself, so moving one
                                // place right lands after the next tab.
                                if (event.key === 'ArrowLeft') {
                                  event.preventDefault()
                                  props.workspace.reorderNote(props.paneId, id, at - 1)
                                } else if (event.key === 'ArrowRight') {
                                  event.preventDefault()
                                  props.workspace.reorderNote(props.paneId, id, at + 2)
                                }
                              }}
                            >
                              {title(id)}
                            </button>
                          )}
                        />
                        <TooltipContent>{tabHint(id)}</TooltipContent>
                      </Tooltip>
                    }
                  >
                    <input
                      ref={(element) => {
                        renameInput = element
                        // A double press mounted the field for typing, so it takes
                        // the focus once this event settles. The menu path leaves
                        // the focus to `finalFocus` when its content closes.
                        if (!focusTabRename) return
                        focusTabRename = false
                        queueMicrotask(() => {
                          if (element.isConnected) element.focus()
                        })
                      }}
                      class="pane-tab-rename"
                      data-testid="pane-tab-rename"
                      aria-label={t('note.renameLabel', { title: title(id) })}
                      value={tabNameDraft()}
                      onPointerDown={(event) => event.stopPropagation()}
                      onInput={(event) => setTabNameDraft(event.currentTarget.value)}
                      onFocus={(event) => event.currentTarget.select()}
                      onBlur={() => finishTabRename(id)}
                      onKeyDown={(event) => {
                        if (event.key === 'Enter' || event.key === 'Escape') {
                          event.preventDefault()
                          event.currentTarget.blur()
                        }
                      }}
                    />
                  </Show>
                  <Tooltip>
                    <TooltipTrigger
                      render={(part) => (
                        <button
                          {...part}
                          type="button"
                          class="pane-tab-close"
                          data-testid="close-tab"
                          aria-label={t('note.tabCloseLabel', { title: title(id) })}
                          onClick={(event) => {
                            // Only a primary press closes: the wheel press that
                            // some engines hand over as a click must leave the
                            // note open.
                            if (!clickIsPrimary(event)) return
                            props.workspace.closeNote(props.paneId, id)
                          }}
                        >
                          <Icon name="x" />
                        </button>
                      )}
                    />
                    <TooltipContent>{t('note.tabClose')}</TooltipContent>
                  </Tooltip>
                </MenuContextTrigger>
                <MenuContent
                  finalFocus={() => (renamingTab() === id ? renameInput : tabElement)}
                >
                  <Show when={!isVaultFileTabId(id)}>
                    <MenuItem value="rename">{t('action.rename')}</MenuItem>
                  </Show>
                  <MenuItem value="main-pane" disabled={!canMoveToMainPane()}>
                    {t('note.tabMenuMainPane')}
                  </MenuItem>
                  <MenuItem value="new-pane" disabled={!canOpenInNewPane()}>
                    {t('note.openInNewPane')}
                  </MenuItem>
                  <Show when={!props.stacked()}>
                    <Show when={placement()?.kind !== 'floating'}>
                      <MenuItem value="float">{t('note.tabMenuFloat')}</MenuItem>
                    </Show>
                  </Show>
                  <MenuSeparator />
                  <MenuItem value="close">{t('action.close')}</MenuItem>
                  <MenuItem value="close-others" disabled={!canCloseOtherTabs(id)}>
                    {t('note.tabMenuCloseOthers')}
                  </MenuItem>
                  <MenuItem value="close-right" disabled={!canCloseTabsAfter(id)}>
                    {t('note.tabMenuCloseRight')}
                  </MenuItem>
                </MenuContent>
              </Menu>
              </span>
              )
            }}
          </For>
          <Show when={notes().length > 0}>
            <Tooltip>
              <TooltipTrigger
                render={(part) => (
                  <button
                    {...part}
                    type="button"
                    class="pane-new-tab"
                    data-testid="new-tab"
                    aria-label={t('app.newNote')}
                    onClick={(event) => {
                      if (!clickIsPrimary(event)) return
                      props.onCreateNote(props.paneId)
                    }}
                    onPointerEnter={() => preloadNoteEditor()}
                    onFocus={() => preloadNoteEditor()}
                  >
                    <Icon name="plus" />
                  </button>
                )}
              />
              <TooltipContent>{t('note.newInPane')}</TooltipContent>
            </Tooltip>
          </Show>
        </nav>

        <Show
          when={
            props.stacked() &&
            isActive() &&
            notes().length > 0 &&
            activeFile() === null
          }
        >
          <Tooltip>
            <TooltipTrigger
              ref={(element) => {
                noteMenuButton = element
              }}
              render={(part) => (
                <button
                  {...part}
                  type="button"
                  class="pane-note-menu"
                  data-testid="note-menu-button"
                  aria-label={t('note.menuButton')}
                  aria-haspopup="menu"
                  onClick={() => openNoteMenu()}
                >
                  <Icon name="ellipsis-vertical" />
                </button>
              )}
            />
            <TooltipContent>{t('note.menuButton')}</TooltipContent>
          </Tooltip>
        </Show>

        <Show when={props.stacked() && isActive() && (props.workspace.current()?.panes.length ?? 0) > 1}>
          <Tooltip>
            <TooltipTrigger
              ref={(element) => {
                switcherButton = element
              }}
              render={(part) => (
                <button
                  {...part}
                  type="button"
                  class="pane-switcher"
                  data-testid="pane-switcher"
                  aria-label={t('pane.switch')}
                  aria-haspopup="menu"
                  aria-expanded={switcherOpen() ? 'true' : 'false'}
                  onClick={() => toggleSwitcher()}
                >
                  <Icon name="workspaces" />
                </button>
              )}
            />
            <TooltipContent>{t('pane.switch')}</TooltipContent>
          </Tooltip>
          <Menu
            controller={switcherMenu}
            onOpenChange={(next) => setSwitcherOpen(next)}
          >
            <MenuContent
              align="start"
              class="pane-switcher-menu"
              aria-label={t('pane.switch')}
              finalFocus={() => switcherButton}
            >
              <MenuRadioGroup
                name="active-pane"
                value={props.workspace.current()?.activePaneId ?? ''}
                onValueChange={(paneId) => {
                  if (paneId) props.workspace.activate(paneId)
                }}
              >
                <For each={orderedPanes()}>
                  {(entry, index) => (
                    <MenuRadioItem value={entry.id} closeOnSelect>
                      <MenuItemIndicator />
                      {t('pane.switchItem', {
                        index: index() + 1,
                        title: paneTitle(entry),
                      })}
                    </MenuRadioItem>
                  )}
                </For>
              </MenuRadioGroup>
            </MenuContent>
          </Menu>
        </Show>

        <Show when={placement()?.kind === 'floating' && !props.focusMode() && !props.stacked()}>
          <Tooltip>
            <TooltipTrigger
              render={(part) => (
                <Button
                  {...part}
                  data-testid="minimize-pane"
                  class="pane-minimize"
                  aria-label={minimized() ? t('pane.restore') : t('pane.minimize')}
                  onClick={() => toggleMinimized()}
                >
                  <Icon name={minimized() ? 'chevron-up' : 'chevron-down'} />
                </Button>
              )}
            />
            <TooltipContent>
              {minimized() ? t('pane.restoreHint') : t('pane.minimizeHint')}
            </TooltipContent>
          </Tooltip>
        </Show>
        </header>
      </Show>

      <Show when={placement()?.kind === 'floating' && !props.focusMode() && !props.stacked()}>
        <For each={resizeEdges()}>
          {(edge) => (
            <Tooltip>
              <TooltipTrigger
                render={(part) => (
                  <button
                    {...part}
                    type="button"
                    class="pane-resize"
                    data-edge={edge}
                    data-testid={edge === 'se' ? 'resize-pane' : `resize-pane-${edge}`}
                    aria-label={t(RESIZE_LABEL_KEYS[edge])}
                    onPointerDown={(event) => startResize(event, edge)}
                    onKeyDown={(event) => resizeFromKeyboard(event, edge)}
                  />
                )}
              />
              <TooltipContent>{t(RESIZE_HINT_KEYS[edge])}</TooltipContent>
            </Tooltip>
          )}
        </For>
      </Show>

      {/* The note body is one context-menu area: a right-click on a note opens
          the editor's own actions (format, paragraph, insert, clipboard) where
          the note is. An empty pane holds no note to act on, so it carries no
          menu at all: right-clicking it opens nothing instead of a menu whose
          entries would all be dead. */}
      <Show
        when={notes().length > 0}
        fallback={
          <div class="pane-panels">
            {/* An empty pane offers the app's common buttons in a centered
                stack: create a note, search the library, or open Settings. */}
            <div class="pane-empty-actions">
              <Button
                class="pane-empty"
                data-testid="empty-pane"
                onClick={() => props.onCreateNote(props.paneId)}
                onPointerEnter={() => preloadNoteEditor()}
                onFocus={() => preloadNoteEditor()}
              >
                <span class="pane-empty-label">{t('app.newNote')}</span>
                <BindingHint preset={props.preset()} id="note.new" class="pane-empty-shortcut" />
              </Button>
              <Button
                class="pane-empty-action"
                data-testid="empty-search"
                onClick={() => props.onSearchNotes()}
              >
                <span class="pane-empty-label">{t('app.searchNotes')}</span>
                <BindingHint preset={props.preset()} id="note.find" class="pane-empty-shortcut" />
              </Button>
              <Button
                class="pane-empty-action"
                data-testid="empty-settings"
                onClick={() => props.onOpenSettings()}
              >
                <span class="pane-empty-label">{t('app.settings')}</span>
                <BindingHint preset={props.preset()} id="settings.open" class="pane-empty-shortcut" />
              </Button>
            </div>
          </div>
        }
      >
        <Menu
          controller={noteMenu}
          items={noteMenuItems()}
          itemShortcuts={false}
          presentation="auto"
          onAction={(value) => runNoteMenuAction(activeEditor(), value)}
        >
          <ContextMenuArea
            controller={noteMenu}
            touch="native"
            class="pane-panels"
            data-testid="note-context"
          >
            <For each={notes()}>
              {(id) => (
                <div
                  class="pane-panel"
                  data-testid="pane-panel"
                  data-note-id={id}
                  data-inactive={id === activeNoteId() ? undefined : ''}
                >
                  {/* A vault media tab renders the file itself; a note tab mounts
                      the editor once its live row exists and keeps it mounted. */}
                  <Show
                    when={vaultFileTabPath(id)}
                    fallback={
                      <Show when={note(id)}>
                        {(current) => (
                          <DeferredNoteEditor
                            note={() => current()}
                            id={id}
                            db={props.db}
                            onReady={trackEditor(id)}
                            focus={id === activeNoteId() && isActive()}
                          />
                        )}
                      </Show>
                    }
                  >
                    {(filePath) => <VaultMediaView path={filePath()} />}
                  </Show>
                </div>
              )}
            </For>
          </ContextMenuArea>
          {/* An action that focuses the editor would lose that focus when the
              menu closes and returns it to the trigger, so the close hands it
              back to the note under the pointer instead. A media tab has no
              formatting menu to offer. */}
          <MenuContent
            class="note-menu"
            finalFocus={() => activeFile() === null ? activeEditor()?.view.dom : undefined}
          >
            <MenuItems items={noteMenuItems()} />
          </MenuContent>
        </Menu>
      </Show>
    </section>
  )
}

type DeferredNoteEditorProps = {
  note: () => Note
  id: string
  db: NotesDatabase
  focus: boolean
  onReady: (editor: Editor | undefined) => void
}

/**
 * Building the Tiptap editor is the expensive part of opening a note. Paint
 * the tab and the loading surface first, then construct the editor in a later
 * task so the click that opened the note does not also carry ProseMirror.
 */
function DeferredNoteEditor(props: DeferredNoteEditorProps) {
  const [mounted, setMounted] = createSignal(false, { ownedWrite: true })
  let frame: number | undefined
  let timer: ReturnType<typeof setTimeout> | undefined

  onSettled(() => {
    frame = requestAnimationFrame(() => {
      frame = undefined
      // A timer scheduled from the frame callback runs after that frame has
      // painted the fallback.
      timer = setTimeout(() => {
        timer = undefined
        setMounted(true)
      }, 0)
    })
  })

  onCleanup(() => {
    if (frame !== undefined) cancelAnimationFrame(frame)
    if (timer !== undefined) clearTimeout(timer)
  })

  return (
    <Show when={mounted()} fallback={<EditorLoading />}>
      <Loading fallback={<EditorLoading />}>
        <NoteEditor
          note={props.note}
          onChange={(document) => saveDocument(props.db, props.id, document)}
          onReady={props.onReady}
          focus={props.focus}
        />
      </Loading>
    </Show>
  )
}
