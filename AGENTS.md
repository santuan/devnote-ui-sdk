# AGENTS.md

## ui-sdk

Before using ui-sdk, follow the `ui-sdk` skill if it's installed, and read
`node_modules/@ui-sdk/solid/docs/llms.txt`. To build a new component, also search
`node_modules/@ui-sdk/solid/docs/core.md` by heading, and read `rendering.md` next to it.

## Design

Before building or changing UI, read `DESIGN.md`. It records the decisions this project has
already made (radius scale, motion tokens), so a change extends them instead of picking its own.

## Project facts

- Solid 2 (`solid-js` and `@solidjs/web`), not Solid 1. JSX comes from `@solidjs/web`.
- TanStack Start in SPA mode (`spa: { enabled: true }`): client-only, prerendered shell, static output.
  There is no server runtime; everything runs in the browser.
- Persistence is TanStack DB (`@tanstack/db`) with SQLite over OPFS in a worker
  (`@tanstack/browser-db-sqlite-persistence` + `@journeyapps/wa-sqlite`).
- Performance: the startup route must stay free of Tiptap/the Markdown manager,
  fflate and the SQLite persistence/wa-sqlite. The notes app, editor,
  export/import and database are dynamic chunks; `Startup` (`src/routes/index.tsx`) paints the
  shell before the database and reserves the saved sidebar width and state from the
  `devnote:sidebar` hint (`src/lib/sidebar-hint.ts`), so the swap to the app never moves the
  panel. Measure with `pnpm preview`, never `pnpm dev`.
- `@tanstack/solid-db` is Solid 1 only (peers `solid-js ^1.9`, imports `solid-js/store`).
  Use the core package with `src/lib/use-live-rows.ts` instead. Its `subscribeChanges` must pass
  `{ includeInitialState: false }`: the hook reads the first rows from `toArray`, and only that option
  marks them as delivered. Without it the live query silently drops the change of a row it never sent,
  so deleting a note loaded from disk left the row on screen until a reload. `src/lib/use-live-rows.test.ts`
  pins the delete of a row that was already there, and `src/lib/use-live-rows.oracle.test.ts` generates
  writes, rewrites and deletes over a memory collection and holds the accessor to the collection after each.
- A crash of either store collection is reopened once by `src/lib/store-recovery.ts` — `cleanup({ dependents:
  true })` then `preload()`, the documented way back, since `reload()` rejects. Cleanup ends every live query,
  so `src/lib/notes-recovery.ts` tells `useLiveRows` to build its query again; a second crash is reported by
  `src/components/store-alert.tsx` with a reload, never retried in a loop. The watcher is installed by the route
  that opens the database (`src/routes/index.tsx`), never by the hook layer: importing `notes-db` from there
  split the persistence module into a second chunk.
- `@tanstack/db` must stay a **direct** dependency and stay in `resolve.dedupe`
  (`vite.config.ts`). As a transitive-only dependency pnpm leaves a hard-linked copy at
  `node_modules/@tanstack/db` beside the one the persistence packages read from `.pnpm/`;
  Rolldown keys modules by path, so the build bundled the package twice. Two copies mean two
  `Symbol()` identities in `sync-receipt`, a persisted transaction never sees its own accepted
  receipt, and **every write after the first hangs in production only** (dev pre-bundles one
  copy). `e2e/library.spec.ts` keeps an editor save, a pin and a rename through a reload.
- `@ui-sdk/core`, `@tanstack/browser-db-sqlite-persistence` and `@journeyapps/wa-sqlite`
  stay out of Vite's dependency pre-bundling (see `vite.config.ts`).
- `Note.body` is ProseMirror JSON (`JSONContent`). Never store Markdown in it; convert with
  `src/lib/editor-document.ts`.
- The Tiptap editor and the Markdown manager share `editorExtensions` (`src/lib/editor-extensions.ts`).
  Add an extension to that list once, never in one place only. The list holds the plain `CodeBlockNode`,
  `Image` and the table nodes (`TableNode`, `TableRow`, `TableCell`, `TableHeader`); the editor swaps
  the code block and the image for their node views through `withNodeViews` (the manager only needs the
  schema, and all keep their names so Markdown serialization is unchanged). The editor imports
  `editor-extensions.ts` only; `src/lib/editor-document.ts` adds `@tiptap/markdown` on top of it,
  with `markedOptions: { gfm: true }`, so opening a note never loads the Markdown parser (marked).
  `TableNode` extends `@tiptap/extension-table`'s `Table` only to trim the stock Markdown renderer's
  leading and trailing newline, so blocks around a table join with the manager's normal blank line.
  Tables are configured `resizable: true` with `cellMinWidth: 60`: hovering within a cell's right
  edge shows the `.column-resize-handle` and dragging resizes that column (`colwidth` lives on the
  cells and persists in the note JSON; Markdown export cannot express widths). The editor gets
  `.resize-cursor`/`.column-resize-dragging` while resizing. Hidden ProseMirror selections (a
  `CellSelection`) keep `color: var(--ink)` so the global `::selection` colour cannot turn the
  focused cell's text white on the `.selectedCell` mix.
  The context menu's `Insert > Table` adds a 3x3 table with a header row; GFM tables round-trip through
  Markdown including column alignment, and tables render with the app's `--line`/`--ink` tokens and a
  horizontal scroll inside `.tableWrapper`. `note-menu.ts` carries the editor shortcuts as ui-sdk
  `shortcut` hints (`mod+b`, `mod+i`, `mod+shift+s`, `mod+e`, `mod+alt+0..3`, `mod+shift+8`, `mod+shift+7`,
  `mod+shift+b`, `mod+alt+c`, `mod+v`, `mod+c`, `mod+shift+v`) and the note context `Menu` sets
  `itemShortcuts={false}` so those hints never register global handlers over the editor or inputs.
  StarterKit's Link runs with `openOnClick: false` (`editor-extensions.ts`): links keep their mark for the
  Markdown round trip but a click never calls `window.open`, so neither a vault link nor an external URL
  navigates the editor; `editor-document.test.ts` pins the option and the link mark's type/href
  round-trip, and `e2e/security.spec.ts` pins the observable contract (no `window.open` call, URL
  unchanged) on a link in an imported note.
  `e2e/editor-menu.spec.ts` keeps the insert, column resize and shortcut hint, and `markdown.test.ts`
  the round trip.
- A code block carries `language` and `title` on the node (`CodeBlockNode` in
  `src/lib/editor-extensions.ts`, so both the plain node and the node view share them). `title` is the
  file name's basename; the header (`src/components/code-block-view.tsx`) prints it with the extension
  from `CODE_LANGUAGES` (`languageExtension`, `txt` fallback), so `main` + `.ts` reads `main.ts` and no
  basename reads `snippet.txt`. The field commits on blur/Enter from a local draft, never per keystroke.
  The language control at the end is a ui-sdk `Combobox`: a `ComboboxTrigger` showing the current
  language (`ComboboxValue`, with the label and a chevron) opens a popover containing a
  `ComboboxInput` search above a scrolling `ComboboxList`; on small touch screens
  `presentation="auto"` turns it into a bounded bottom sheet (`min(24rem, 70dvh)`) with the input in
  its header. It sets `modal={false}` because an inert page tears down the ProseMirror node view and
  closes the picker, and renders its content into `document.body` so the popup DOM stays out of the
  editor. The query is controlled and cleared on open, `autoHighlight` lets Enter choose the first
  match, each item has its label and a checked `ComboboxItemIndicator`, and the desktop list is
  capped at `18rem` so it scrolls instead of filling the window. Choosing one writes the node's
  `language` and refocuses the editor; closing without choosing returns focus to the trigger. The
  header's copy control writes the block's exact text with `navigator.clipboard.writeText`, marks its
  wrapper with `data-copied` for a short confirmation, and returns the focus to the editor.
  The Markdown fence's info string carries the name as ```` ```ts title="main.ts" ```` (the value is
  percent-encoded for quotes, backslashes and control characters); a fence without `title=` parses as
  before. `parseMarkdown`/`renderMarkdown` on `CodeBlockNode` are the hook, never a second pipeline.
  The header stops its own events (`stopEvent`, `ignoreMutation`); the code below it must remain the
  editor's, or typing stops arriving. The header is sticky to the editor surface's scrollport, so a long
  block keeps its name, copy and language in view; its `top` is the negative of the surface's top
  `--gutter`, because the scrollport pins a sticky box at its content box and `top: 0` would leave that
  gutter above the header with the document scrolling through it. `.editor-surface` pads `--gutter` on
  all four sides, so the block's frame ends inside the gutter instead of running into the splitter;
  `e2e/code-block.spec.ts` keeps it.
- Code blocks highlight with TanStack Highlight (`src/lib/code-highlight.ts`): `highlightRanges`
  accumulates its tokens into offsets and `CodeHighlight` (`src/lib/code-highlight-extension.ts`)
  paints them as `th-*` inline decorations. The tokenizer and its languages live in their own chunk
  and are imported the first time a document actually holds a code block, so an empty note never loads
  them; that first decoration lands when the chunk arrives, and later changes decorate synchronously.
  View-only; never write tokens or classes into `Note.body`. A block longer than
  `MAX_HIGHLIGHT_LENGTH` (8,000) is tokenized only up to the cap and the rest stays plain, so a
  pathological block (the shell grammar has quadratic heredoc rescanning) cannot freeze the editor.
  The language list lives in
  `src/lib/code-languages.ts` (kept free of the tokenizer) and is also the language control's list, so
  a new language needs its import, its `CODE_LANGUAGES` entry (with a non-empty `extension`), and the
  parser's own input rule (```` ```ts ````) already sets the attribute.
- One Tiptap instance per open note, built in the **component body** over a detached host that the
  ref appends. Creating it in a ref callback, effect or `onSettled` throws in Solid 2.
- The lazy `NoteEditor` sits in its own `<Loading>` boundary with an `editor-shell`/`editor-surface`
  fallback (`data-testid="editor-loading"`), and the wrapper waits one painted frame before mounting
  it so opening a note does not build ProseMirror in the click task. Note rows (pointer enter/focus),
  the blank-list New note menu and the empty pane's New note button preload the editor chunk before
  the click. Without a local boundary the lazy read holds the pane update behind the empty button:
  clicking New note looks stuck, can add duplicate notes, and only paints the tab/editor when the chunk
  lands.
- Signals written from promise callbacks need `ownedWrite: true`.
- Node views: create the Solid root with `runWithOwner(null, ...)`, return `stopEvent` and
  `ignoreMutation`, and read live attributes from `editor.state`, never from the captured node.
- Saves are debounced 200 ms and flushed on unmount.
- Everything a component owns is released when it unmounts: a pane stops its tab/resize/panel drags
  and drops its element from the pane registry, a splitter stops its document drag, `NoteEditor`
  flushes, unregisters, destroys the editor and removes its host, the live query unsubscribes, and the
  viewport hook removes its resize listener. A Solid 2 `ref` only runs on mount, so a map of elements
  needs an owner `onCleanup`; never rely on the ref being called with `undefined`.
  `src/components/lifecycle.test.ts` guards these, and `workspace.test.ts` keeps the model free of
  orphan panes and columns.
- Import ui-sdk components from their own entry, e.g. `@ui-sdk/solid/dialog`, never the package root.
- Icons: draw with the `draw-icons` skill from `icons.yaml` (sources in `src/components/icons/source/`,
  built into `src/components/icons/`), and render with `<Icon name="pushpin" />`. An icon-only control
  keeps an `aria-label` and is wrapped in `<Tooltip>` (never a `title`). Never hand-write an SVG next
  to these.
- Export/import is Markdown + zip (`src/lib/markdown.ts`, `src/lib/export.ts`). Keep the front matter
  contract stable: `id`, `title`, `pinned`, `updated`. Import merges by `id` and never overwrites.
  The merge lives in `src/lib/import-notes.ts`: it parses and converts the whole file before the first
  write, so a file it cannot read reports why and adds nothing, and a write refused after that names how
  many notes landed. `importFile` clears the file input in a `finally` whatever happened, or picking the
  same file again never fires `change`. A zip import is capped by `IMPORT_LIMITS` in the fflate filter
  before any entry allocates (500 entries, 8 MiB per entry, 64 MiB expanded), and Go caps picked files
  (`readPickedFile`), `VaultWriteBytes` payloads and `VaultReadText` at `maxPickedFileBytes` /
  `maxVaultWriteBytes` / `maxVaultReadTextBytes`; a parsed `.devnote/workspaces.json` is capped by
  `SAVED_WORKSPACES_LIMITS` (text length and row count).
- Tests run with Vitest (`pnpm test`) and are excluded from `tsc`. The style guards
  (`src/styles/*.test.ts`) read `app.css` and the markup as text, so a token, gutter or shell rule
  is checked where it is declared.
- Browser tests are Playwright (`pnpm test:e2e`, `e2e/`): they run the production preview (the
  config builds and serves `pnpm preview` on port 4173 with the machine's Chrome, one worker),
  because the startup split only exists in the built bundle.
- Oracles live beside the unit tests (`*.oracle.test.ts`) and use `@tanstack/oracles` + `fast-check`.
  Keep each law's calibrations, and observe pane positions and notes, never random ids.
- Open editors are data, not UI: `src/lib/workspace.ts`. A pane holds tabs: `notes` plus
  `activeNoteId`. Keep the invariant that a note is open in at most one tab of the whole workspace;
  never create two editors for the same note. Every open tab keeps its editor mounted and hidden, so a
  switch keeps undo history, cursor and scroll.
- Opening a note never splits (`openNote` appends a tab to the active pane, or activates one already
  open). There is no tab cap. `moveTabToNewColumn` is what creates a pane and its column. A move that
  empties its source pane closes it, and the column goes with it. Closing the last tab of any pane
  closes that pane (`closeTab`) and its column; when it was the only pane, the workspace resets to one
  fresh empty docked pane. A split from a one-note docked pane keeps its source empty until a note
  lands there, so `moveTabToNewColumn` still creates the two-pane layout.
- The workspace always has at least one pane. "Close all" (`closeAllPanes`) resets to one empty pane and
  keeps the sidebar width; never introduce a zero-pane state.
- One OPFS connection per page: always use `openNotesDatabase()`, never open `devnote.sqlite` twice.
  Deleting the database is `resetNotesDatabase()` (`src/lib/notes-db.ts`): it closes that one
  connection, removes the file and its sidecars through `removeDatabaseFiles` (`src/lib/database-files.ts`)
  and reloads, because the running page still holds live collections of the deleted file.
- A reset asked for from the screen that could not open the store cannot delete in place: the failed
  open left its worker holding the file, and OPFS refuses to remove a file that is still open.
  `requestDatabaseReset()` (`src/lib/database-reset.ts`) records a one-shot `sessionStorage`
  instruction for the next load; the reload tears the page and its workers down, and
  `runRequestedReset()` deletes the files at the start of `init()` before anything opens them.
- Delete notes through `deleteNote` (`src/lib/notes-lifecycle.ts`); it prunes the workspace first. Do not
  call `notes.delete` directly from UI code. The sidebar asks first: one `createConfirm` dialog answers
  for the trash button and the menu item, and the delete runs inside the confirming press, never after
  the `await` the dialog returns (that races the close and the list loses the update). The press
  snapshots the note and shows a ui-sdk toast with an Undo `ToastAction` and a `ToastProgress` bar; Undo
  calls `restoreNote` with that copy and reopens the note's pane tab when it was open.
- A row of the note list is its own context area, and its menu is `src/components/notes-app.tsx`'s per-row
  controlled `Menu` opened by `src/components/context-menu-area.tsx` (`presentation="auto"`): Open, Open in a new pane (a new column, via `openNoteInNewPane`, which
  moves the note instead of cloning it when it is already open), Rename, Pin/Unpin, Move to, Delete.
  The area handles right-click/pen at the pointer, the keyboard context-menu key anchored to the row,
  and touch long press through `bindHold`; `MenuContextTrigger` cannot be used because ui-sdk always
  presents context-trigger menus as popovers. The folder and vault-file rows use the same area, and the
  blank-list and collapsed-logo menus also pass `presentation="auto"`: small touch screens get a bottom
  sheet (with the safe-area padding on `.sidebar-menu[data-presentation='sheet']`), desktop keeps the
  anchored menu. On the logo sheet the actions show their icon plus a `.panel-logo-label` (hidden in the
  icon-only popover) so the sheet does not read as a row of bare icons. The saved-workspaces selector
  menu deliberately keeps ui-sdk's default grouped popover at every width (no `presentation`,
  no `.sidebar-menu`). `--available-height`, `--sheet-backdrop` and the sheet's drag `translate` stay
  ui-sdk's.
  Rename is inline and
  commits on blur through `renameNote` (`src/lib/notes-lifecycle.ts`); the field's draft stays local, so
  open tabs retitle on the commit and never per keystroke, and `renameNote` leaves `updatedAt` alone so
  the list does not reorder while the pointer leaves the row. Right-clicking the list's blank space
  (rows and the scrollbar keep their own targets) opens a menu with New note and New folder at the
  pointer: `note.new` in the active pane, or `createFolderAt(null)` with its name inline.
- A row wears no frame and no mark: `li.note` carries `data-state` (`active` for the active pane's
  note, `open` for one another pane holds, nothing when closed), read from `workspace.current()?.panes`
  and `activePaneId`. A closed name is `--muted`, an open one `--ink`, and the active one also takes
  `600` plus the row's selected surface (an 8% `--ink` mix, rounded by `--radius-row`). The title
  takes the row's free width and truncates, and its age is the **title's tooltip**
  (`relativeTime` / `isoTimestamp`, `src/lib/relative-time.ts`), never a second line; it is anchored to
  the row with `side="right"`, so it opens past the delete control and never covers the name it belongs
  to. A primary click
  anywhere on the row opens the note except on the pin, the trash, the title's own press and the
  inline rename field. The pin/delete `.note-action` buttons are `1.5rem`, borderless and hidden
  until the row is hovered or focused within; on touch they stay out of hit testing and the row menu
  offers Pin/Unpin and Delete. Hover and `:active` paint a surface, never a border.
  Keep `li.note`, `note-context`, `note-title`, `note-rename` and `note-count` working: `e2e/` locates them.
  `.note-title` resets ui-sdk's tooltip-trigger height (`height: auto`), or the trigger's `2rem` button
  makes the note row 11px taller than a folder row. Note and folder rows both carry `min-height:
  2.25rem` (the note actions are `1.5rem` inside the block padding), `border-radius: var(--radius-row)`
  and the same `1.25rem` depth step (the `1rem` disclosure plus its `0.25rem` gap): a child note's text
  starts on its folder's name, and a folder's disclosure on the note text at its own depth. Each row
  below the root paints one vertical `--line` guide per ancestor in `::before` (a repeating gradient
  at `1rem` + `1.25rem` steps, `inset-block: -1px` to bridge the list gap).
- The notes list scrolls in a ui-sdk `ScrollArea` (`notes-scroll`, like Settings › Keys): `.notes` has no
  end gutter, the scroll area owns the scrolling lane and bottom fade, and the row's own end padding
  keeps its controls clear of the overlay thumb while its hover surface still reaches the splitter.
  The scroll area pulls back `-0.5rem` like the toolbar boxes and the rows pad `0.5rem` back, so row
  surfaces align with the list/pinned/folder toolbar while their content stays on the panel gutter.
- The panes' tab titles read `NotePanes.allNotes`, the live note list, never `db.notes.get`: only a
  tracked read re-runs when a rename lands, so the tab would otherwise keep the old name.

## Languages (i18n)

- **English is the default; Spanish ships beside it.** There is no browser-language negotiation: the
  locale is a view preference stored synchronously in `localStorage` under `devnote:locale`
  (`src/lib/i18n/index.ts`), readable before the database opens like the sidebar and keymap hints.
  Unknown or hand-edited values fall back to `en`; setting a locale persists it, switches the reactive
  `locale` signal immediately, and updates `<html lang>`. The startup hint script sets `lang` before
  first paint and the startup shell translates its copy through `t()`, so a saved Spanish preference
  paints Spanish before the store loads.
- **One catalog per language, keyed off English.** `src/lib/i18n/en.ts` owns the key set
  (`MessageKey`); `src/lib/i18n/es.ts` is typed `Record<MessageKey, Message>` so a missing or extra key
  fails `tsc`. A message is a string with `{name}` placeholders or a formatter function for plurals and
  quoted names; `t()` interpolates in the active locale and falls back to English if a catalog entry is
  absent. Adding a language is one catalog file, one `LOCALES`/`LOCALE_LABELS` entry, and one entry in
  `CATALOGS`; no component changes. The startup-hint script also carries the four Spanish skeleton
  strings (`Loading notes…`, the three empty-pane labels and their `aria-label`s) so the prerendered
  English shell is translated before hydration; a new language extends that small map too.
  `src/lib/i18n.test.ts` holds parity, fallback, persistence, interpolation, plural and library-error
  cases.
- **Every user-facing string goes through `t()`** — visible copy, `aria-label`s, tooltips,
  placeholders, dialog titles/descriptions, toasts, menus, empty states, validation errors, import
  reports, relative ages, keymap preset/leader errors, command names/groups/keywords
  (`commandName`/`commandGroup`/`commandKeywords`) and the startup skeleton. Persisted ids/keys,
  `data-testid`s, CSS classes, the export manifest/front matter, Markdown fence syntax and stored user
  names (note titles, folder names, saved-workspace/keymap names already in storage) are never
  translated; a new note/folder uses the active locale for its starting name. `noteMenuItems()` caches
  per locale; `ImportReport` stores the outcome/file name and `importReportText()` translates at
  render so a language switch re-renders reports and messages.
- **Settings › Workspace carries the Language control.** The first `.settings-workspace` section is a
  labelled ui-sdk `SegmentedControl` of native language names (`English`, `Español`); it lives in the
  existing Workspace tab so the Settings tab count stays three and it remains reachable while the
  notes panel is collapsed. The English tab keeps `Data & Storage`; the Spanish tab reads
  `Almacenamiento` (not `Datos y almacenamiento`). `src/lib/i18n/es.ts` is the single place copy
  changes.
- **Tests.** Source-text guards assert the catalog keys and read the English/Spanish copy from the
  catalogs; `e2e/language.spec.ts` covers default English, switching and persistence across reloads,
  translated sidebar/menus/editor/keymap/data surfaces, and the Spanish startup shell. `relative-time`,
  import, keymap, folder and saved-workspace tests run in the default English locale unless they
  explicitly call `setLocale('es')` and restore it.

## Offline PWA (web page build)

- The production page build is installable and offline-capable: `public/manifest.webmanifest` and
  `public/icons/icon-{192,512}.png` declare the app (name Devnote, standalone, root scope), and
  `scripts/pwa.mjs` runs after `pnpm build` to emit `dist/client/sw.js` with a content-hashed cache
  name and a precache list of `/`, `_shell.html`, every emitted asset/chunk, the manifest and icons.
  Keep `sw.js` out of its own precache list; the worker matches cache entries with `ignoreVary` because
  Vite preview sends `Vary: Origin` and cached module requests omit/differ on that header.
- `src/lib/pwa.ts` registers `/sw.js` after `load`, only when `import.meta.env.PROD` and not inside the
  Wails window (`window.go.main.App` present); registration failures are swallowed. The worker serves
  precached assets cache-first, falls back to the cached `/` shell for offline navigations, refreshes
  that shell from each successful online navigation, and keeps runtime caching to `/assets/`,
  `/icons/` and the manifest. `e2e/pwa.spec.ts` loads the production preview, waits for the ready
  worker, goes offline and reloads into a note edit.
- `scripts/pwa.mjs` also copies `dist/client/_shell.html` to `dist/client/index.html` for static hosts and Cloudflare's SPA fallback. `wrangler.jsonc` configures `devnote-ui-sdk` as an assets-only Worker over `./dist/client` with `not_found_handling: "single-page-application"`: `npx wrangler deploy` reads that config instead of Wrangler's TanStack Start autoconfiguration, which only knows `@tanstack/react-start` (this project uses `@tanstack/solid-start`).
- `src/routes/__root.tsx` owns the `<title>Devnote</title>`, manifest link, icons and the
  `theme-color` pair: the default `#ffffff` plus a `media="(prefers-color-scheme: dark)"` `#121212`
  meta that matches the app's dark `--surface`. The manifest itself has no media queries, so it keeps
  the light default.

## Desktop (Windows, offline)

- Wails v2 wraps the built SPA; `main.go` embeds `//go:embed all:dist/client` and
  `wails.json` sets `frontend:dir` to the repo root with
  `frontend:build = pnpm build:wails`. `build/bin/` and `wailsjs/` are ignored.
- Wails finds `index.html` in the embedded FS to locate its root. TanStack Start
  SPA mode emits `dist/client/_shell.html`, so `scripts/wails-dist.mjs` copies it
  to `dist/client/index.html` after `pnpm build` (both files are ignored build
  output). Keep that script in every build path that precedes `wails build`.
- Windows serves the app at `http://wails.localhost/` (secure context for OPFS).
  Do not switch to a custom scheme or rename the executable: the origin and the
  WebView2 user-data folder (`%APPDATA%\<binary>`) hold the notes.
  `wails build -platform windows/amd64` writes `build/bin/devnote.exe`. The Windows icon is tracked
  project artwork, not Wails' generated default: `build/appicon.png` is the Devnote wordmark filling
  almost the whole white square (~94% width), and `build/windows/icon.ico` is its multi-size ICO
  (256/128/64/48/32/16). Wails only generates `icon.ico` when it is missing, so keep both files in
  sync when changing the app icon. `docs/desktop.md` holds the offline WebView2 requirements.

## Shell

- The startup shell and the app are the same grid: `src/routes/index.tsx` renders `<main class="shell">`
  with the notes panel and the canvas before anything loads, and `src/components/notes-app.tsx` replaces
  its contents in the same boxes. The panel chrome is ghost boxes of the loaded 2rem controls; the canvas
  paints the loaded app's single active empty pane, frame and centered `New note`, `Search notes` and
  `Settings` buttons included (the header reserves its 3rem tab height even with no tabs, and its toggle
  shows only when collapsed or stacked), and
  its status copy `Loading notes…` matches the `ready · 0 notes` slot width. A pane's header never
  collapses away while empty: the first note fills the reserved strip instead of moving the body. The
  prerendered markup carries the default hint, so the inline script applies the saved layout,
  width, collapse, stacking and tab order before first paint; `src/styles/skeleton.test.ts` guards these
  boxes and the hint script. There is no top bar: the shell is full height, and the panel's own row
  (`src/components/panel-tabs.tsx`) holds the square Devnote logo toggle (`src/components/logo.tsx`) that
  opens and closes the panel, its view tabs and its actions.
- `ensurePersistentStorage()` (`src/lib/storage.ts`) resolves `persisted | best-effort | unsupported` and
  never throws: a missing API or a rejected call shows the warning copy in Settings › Data & Storage, never a
  failed screen. `Home` passes the signal to `Notes` and `SettingsDialog`; the shell paints no storage
  badge.
- Whether the notes panel is shown is a view preference, kept with the sidebar width in the
  `devnote:sidebar` localStorage hint (`src/lib/sidebar-hint.ts`). The hint exists because the workspace row
  in OPFS is only readable once the database opens: the startup shell reads it synchronously and reserves
  the same layout, and the loaded app writes it back on every change. Collapsed, the shell swaps to
  `COLLAPSED_SHELL_STYLE` (one full-height canvas row) instead of leaving an empty track, and the same
  single square logo toggle moves to the main docked pane's header (`mainPane`); never mount two
  `notes-toggle` controls at once. The startup shell has no sidebar when collapsed, and while expanded
  it reserves the same square logo control with the real wordmark inside it before the saved tabs.
- The shell has one base layout (`left`, notes beside the canvas) and Focus mode (`focus`). The
  `layout` field of the same hint is `left` or `focus` — `normalizeLayout` falls back to `left` for a
  hand-edited value and for the retired `right`, `three` and `top` modes — because the startup shell
  paints `data-layout` before the database opens. `shellColumns(width)` decides the one inline
  template (notes panel first, splitter, shrinkable canvas) and both surfaces call it; there is no
  per-layout shell override. Settings › Workspace offers a single ui-sdk `Toggle` (`Focus mode`,
  default look) that enters and leaves Focus mode, and the app owns the signal. A database reset
  deletes the workspace row and resets the hint's width and folder expansion, but keeps the rest of
  this hint, so the chosen mode survives it.
- Focus mode (`data-focus` on `.workspace-layout`, `src/components/note-panes.tsx`) shows only the
  active pane, centered between two equal gutters; every other pane stays mounted but is hidden by
  `.workspace-layout[data-focus] .pane:not([data-active])`. Entering Focus remembers whether the
  notes panel was open (`focusSidebarOpen` in the hint), collapses it (`chooseLayout('focus')` sets
  `collapsed` and writes both fields), so the canvas takes the window; the pinned logo can reopen the
  panel. Leaving Focus restores the panel from `focusSidebarOpen` — an open sidebar comes back open,
  one that was closed stays closed — and a manual toggle while Focus is on updates that remembered
  answer. Two symmetric splitters
  (`focus-splitter-left` / `focus-splitter-right`) flank it: dragging either changes the width by
  twice the pointer's travel from the center, so both sides move equally and the pane stays centered;
  the arrow keys mirror each handle (`ArrowLeft` grows the left handle, `ArrowRight` the right).
  The width is `focusWidth` in the same hint (pixels, at least `MIN_FOCUS_WIDTH` 320, default
  `DEFAULT_FOCUS_WIDTH` 720, no stored maximum), so the startup shell reserves the same centered
  box; the startup script applies it before the database opens. The centered pane also keeps the exit
  control clear: `FOCUS_EXIT_CLEARANCE` (48px: 2rem button + 0.5rem edge offset + 0.5rem gap)
  reserves the same band on both sides, so `fitFocusWidth`/`maxFocusWidth` cap the rendered width
  only against the measured canvas and both drag and keyboard clamp to it; it never lets the pane
  extend under `.focus-exit`, and the startup script uses the same `canvasWidth - 96` cap. The way out is the `focus-exit` × control
  in `<main class="shell">` (`src/components/notes-app.tsx`), pinned fixed to the window's top-right
  corner (`.focus-exit`, `top`/`right` `0.5rem`, `z-index` 100) above every pane and floating panel:
  pressing it calls `chooseLayout('left')`, restoring the base shell and hiding the control. It stays
  visible below `STACK_BELOW` too, where the focused geometry is dropped and widening applies Focus
  again. On desktop the Devnote logo toggle is pinned the same way at the window's top-left corner
  (`.focus-logo`, `top`/`left` `0.5rem`, `z-index` 100), mounted once: in Focus mode the open sidebar's
  `panel-leading` keeps a `2rem` `.panel-logo-spacer` and the collapsed pane header renders no toggle,
  so the fixed logo stays reachable even when the panel is hidden; the startup shell paints the same
  corner ghost. Stacked Focus instead uses the bottom-left `.mobile-logo` toggle and reserves no
  header spacer. Focus mode is also toggled by the `focus.toggle` command (`<leader>f`, View group)
  declared in `src/lib/commands.ts` and run through `chooseLayout`. A floating pane keeps its
  placement but hides its `minimize-pane` control while Focus mode is on.
- `useViewport` (`src/lib/use-viewport.ts`) is the one resize listener: it feeds the shell and the notes
  area and coalesces a resize burst into one measured frame. At or below `STACK_BELOW` (960px) it reports
  `stacked`: the shell is the full-height canvas (the narrow `@media (max-width: 60rem)` rule and
  `COLLAPSED_SHELL_STYLE`, no sidebar column), `data-stacked` marks it, and the sidebar splitter is not
  rendered. Never split below that width.
- Stacked, the notes panel is an offcanvas ui-sdk `Drawer` (`side="start"`) holding the same `<aside>`
  markup, controlled by a transient `mobileSidebarOpen` signal that starts closed and never writes the
  desktop `collapsed` hint. The single logo toggle is fixed at the window's bottom-left corner
  (`.mobile-logo`, `left: 0; bottom: 0`, `z-index: 100`) while the drawer is closed and in the panel
  row when open; stacked Focus uses that same bottom-left toggle instead of the desktop `.focus-logo`,
  and the pane header carries no toggle or logo spacer while stacked. Backdrop press, Escape, swipe,
  the panel close `×` and navigation that reveals canvas content (note, vault file, open-all, new note,
  Settings/Search, saved-workspace switch) close it, and crossing the breakpoint closes it; the startup
  shell and `STARTUP_HINT_SCRIPT` paint the same full-canvas stacked geometry with the fixed
  bottom-left ghost (`.shell[data-stacked] .mobile-logo`). Desktop keeps the resizable column and its
  persisted `collapsed` preference unchanged.
- Stacked touch screens open the drawer only from the fixed bottom-left `notes-toggle` control; there
  is no edge-swipe opener (on Chrome mobile the edge gesture could navigate back).
  `e2e/mobile-sidebar.spec.ts` keeps the toggle open/close paths, and the drawer no longer sets
  `preventEdgeSwipe` or changes the shell's overscroll behaviour. `.sidebar-drawer` keeps `overflow:
  visible` so ui-sdk's `drawer-content::after` rail covers the gap a drag past the open edge opens;
  clipping it exposed the page behind the shifted drawer. The swipe toward the closed edge still
  dismisses it; the mobile spec measures the covered strip and the swipe close.
- The note body's Tiptap context menu is a controlled `Menu` opened through `ContextMenuArea` with
  `presentation="auto"` and `class="note-menu"` (`note-panes.tsx`): desktop keeps the anchored popover,
  small touch screens get a bottom sheet with `.note-menu[data-presentation='sheet']` safe-area padding.
  On touch the note body behaves like the browser's own editable surface:
  `ContextMenuArea` runs with `touch="native"` (no `bindHold`, no `-webkit-touch-callout: none`,
  touch/pen `contextmenu` left unprevented) and `NoteEditor`'s contextmenu caret placement skips a
  touch press, so a long press selects words and opens the system menu. The stacked active pane header
  then carries the quiet `2rem` `ellipsis-vertical` button (`data-testid="note-menu-button"`,
  `t('note.menuButton')`, before the pane switcher) that opens the same menu as a sheet. The
  row/blank-list/logo menus keep their own `ContextMenuArea` controllers with the long-press hold,
  since those rows have no text to select.
- Stacked also renders one pane: `.workspace-layout[data-stacked] .pane:not([data-active])` hides the
  rest while keeping them mounted, and `Pane` geometry paints the active pane full canvas (no column
  share or floating fixed box). Pane/tab drag, resize, minimize and the tab menu's Float item are
  disabled while stacked; a floating placement paints as a normal full-height pane and returns to its
  saved geometry when wide. When there is more than one pane, the active header shows the quiet
  2rem `workspaces` pane switcher (`data-testid="pane-switcher"`), whose default anchored popover menu
  is a `MenuRadioGroup` listing panes in visual order (docked columns then floating) as
  `Pane {index}: {title}` (or `t('pane.empty')`), checks the active pane's radio item with
  `MenuItemIndicator` (the checked choice closes the menu) and calls `workspace.activate` for the
  chosen pane.
- The notes panel's chrome is two rows. The top row starts with the square Devnote logo toggle and
  ends with Settings and the panel's close on the right; the list row below holds the list controls —
  its two views All notes and Pinned, the note-search action and the saved-workspaces selector — with the status line pushed to its right end
  (`src/components/panel-tabs.tsx`, with the view action, actions and status from `notes-app.tsx`).
  The saved-workspaces selector belongs with the views, not with the panel's own chrome, and the close
  is the top row's last control. A folder is no longer created from the panel row:
  `New folder` lives on the blank list's context menu and `New subfolder` on a folder's own menu.
  The logo toggle is the chrome's single `notes-toggle`: a borderless `2rem` square around a
  `1.75rem` square logo, with the `panel-left` icon revealed over it on hover (fine pointer only) or
  `:focus-visible`,
  while the logo stays the resting face. Across the collapse the hover face carries to the remounted
  toggle only when the pointer still sits on its box (`data-hover`), snapping without the enter
  transition; a toggle remounted away from the pointer keeps the resting logo. Its tooltip names the
  action on hover/focus: the pointer sampler composes with the `TooltipTrigger` part handlers and the
  button ref lives on the trigger so ui-sdk can place the tooltip. Both views always exist:
  a tab has no close control, and a pointer drag on a tab reorders it. The three list-row controls —
  All notes, Pinned and the note-search action — share one `.panel-tab-group` and drag together: the
  hint's `tabs` order is `PanelItem[]` (`'all' | 'pinned' | 'search'`), `normalizeTabs` appends any
  missing control (an older `['all','pinned']` hint gets `search` appended, and a retired
  `workspaces` entry is dropped), and the drag reorders the row live while the group swallows the
  click a release emits. Right-clicking or hovering the
  collapsed logo (only while the panel is hidden; hover opens without stealing focus and closes
  after the pointer leaves both the logo and the column) opens a vertical ui-sdk menu aligned under
  the logo with the same icon controls: search, saved workspaces (with its saved-view submenu) and
  settings, workspaces stacked directly above settings. The leading cluster and
  the list row pull back by `-0.5rem` so
  their first controls land on the panel's gutter; the tabs follow the logo without their own pull-back.
  The top row sits on the pane header's `0.5rem` line, so the panel's chrome aligns with the note tabs
  and their close. Both rows keep the same `0.5rem` inline-end inset, so the close and the status line
  end on one line inside the panel's edge, never flush against the sidebar or drawer edge.
  `MIN_SIDEBAR` is `300` so the controls fit at the minimum width.
  The order and the current view live in the same `devnote:sidebar` hint, not the workspace row, so the
  startup shell paints the strip in place; `src/lib/panel-tabs.ts` normalizes a saved order. The Pinned
  view filters the live list; the status line stays in both.
- The status line shares the list row, pushed to its right end by `justify-content: space-between`:
  `.panel-status` in `src/styles/app.css` is the panel's secondary text, not a card — the store's own
  state word (muted, `--warning` when the store refuses), then `1 note` / `5 notes` in tabular numerals
  and a visually hidden sentence saying what the state means. It paints no shape and no frame.
  `data-testid="note-count"` wraps the bare number and `data-testid="status"` the line, so
  `e2e/app.spec.ts` still reads the count. It keeps the slot the startup shell paints its "loading"
  hint in, so the swap does not move the list.
- Settings lives in the notes panel's icon row, and its dialog is controlled by the app: `SettingsDialog` is
  mounted as a sibling of the sidebar and the canvas, never inside the panel's `<Show>` guard, because a
  collapsed panel takes its icon row away and the command menu is then the only way in — mounted there,
  `settings.open` and `shortcuts.open` open the dialog whether the panel is shown or not. The hidden import
  input sits with it, because the Data & Storage tab clicks it.
  `src/components/settings-dialog.tsx` holds three tabs on desktop
  — Workspace (language, the Focus mode toggle, open counts, Close all panes, saved workspaces), Keys (the keymap editor) and
  Data & Storage, which stacks the two sections in one panel: Data (export .zip, import .md/.zip,
  the last result) above Storage (the durability copy, note count, delete all notes and reset). In the
  compact sheet (`compact`, viewport width `<= 640px`), the Keys tab/panel and the Workspace layout
  Focus toggle are omitted; `openSettings('keys')` falls back to Workspace and the dialog returns to
  Workspace if the viewport shrinks while Keys is selected. It
  delegates every action; the reset is `resetNotesDatabase()` and it ends in a reload, because the
  running page holds live collections of the file it deleted.
## Folders

- A folder is a row in the `folders` collection (`{ id, name, parentId, order, createdAt }`);
  `Note.folderId` is the only link between a note and it, and `Note.order` is the note's
  place among its siblings. Both note fields are optional and additive, so a store opened
  before folders existed keeps painting the exact list it had: a note with no `order` sorts
  by `updatedAt` as it always did, and folders only exist once someone makes one. The
  collection is a new table at `schemaVersion: 1`; never bump an existing one — the
  persistence adapter throws on a mismatch and would take the collection with it.
- `src/lib/note-tree.ts` is the one tree. `buildTreeRows` paints a folder before the notes
  beside it, expands only what the view asked for, and reports `depth` per row; a folder
  whose parent chain loops paints at the root instead of hanging the walk, and a note naming
  a folder that is gone paints at the root too. `notesInFolder` collects a whole subtree in
  paint order. `canAdoptFolder` is the guard every move answers to.
- A folder row is `li.folder`, never `li.note`: `e2e/` counts note rows, so a folder that
  borrowed the class would change those counts. The folder's selectors are `folder`,
  `folder-toggle`, `folder-title`, `folder-rename` and `folder-context`. Its disclosure glyph is
  `chevron-right` while closed and `chevron-down` while open. The icons come from `icons.yaml` via
  the draw-icons CLI (`source/chevron-right.svg`, `source/chevron-down.svg`, built into `icons/`),
  never a hand-written SVG. `New folder` is the blank list's context-menu entry and `New subfolder`
  is the folder row's own menu entry.
- A folder name is trimmed and must survive the zip interchange: a leading dot (hidden on
  import), `/`, `\` or a control character is refused by `folderNameError`, because the
  name becomes a directory entry on export; so are a name longer than `MAX_FOLDER_NAME_LENGTH` (120)
  and a Windows reserved device name (`CON`, `PRN`, `AUX`, `NUL`, `COM1‑9`, `LPT1‑9`, with or without
  extension — `src/lib/file-names.ts`). `slugify` appends `-note` when a title's slug would be a
  reserved device name, so a created or exported note file also stays legal on Windows.
- Expansion is view state in the `devnote:sidebar` hint (`expandedFolders`), not in the
  workspace row: a toggle costs no database write and survives a reload. The app writes it
  as a patch, deleting a folder drops it and its subtree from the expansion, and an unknown
  id is ignored by the tree.
- `src/lib/folders.ts` owns the writes. Deleting a folder keeps everything it held: every
  note inside moves up to its parent keeping its own `order`, and child folders are
  re-parented after the siblings already there. A first drag materializes the destination
  group's `order` values once, in paint order — orders only, never `updatedAt`.
- The row menus are the keyboard path for what the drag will do. `Move to` lists
  `folderPath(...).join(' / ')` targets, omits the row's own current parent, never offers a
  folder its own subtree, and expands the destination after the move so the filed row does
  not vanish behind a collapsed parent.
- The row drag (`src/lib/row-drag.ts` bound with `bindDrag`) writes once, on release, through
  the same `moveNoteToFolder`/`moveFolderTo`/`reorderNotes`/`reorderFolders` the menus call.
  A folder's body is `inside` and its outer quarter is before/after; a note row splits at its
  midpoint. Reorder is **same-group only**; a note can also drop at the gap of another group's
  notes (the root or another folder), which moves it there in one write with that group's order
  — that is how a filed note leaves its folder. A folder changes group through a folder body,
  the root band past the last row, or `Move to…`. The Pinned view refuses the gesture, because
  renumbering a filtered subset would reorder rows the filter hides. Escape, a release with no
  target, or a press under the threshold writes nothing; during the gesture only the row's
  transform and the insertion line paint, and the boxes are measured once per press.
- "Open all in this pane" (`openNotesIn`, `src/lib/workspace.ts`) opens every note in the
  folder as a tab of one pane; there is no tab cap. A note already open elsewhere comes
  forward there instead of being cloned, so the one-tab-per-note invariant holds.
- The Pinned view stays a flat, folder-less list: folders are structure, pinning is a filter,
  and mixing them would move rows that filter never asked for.
- Export writes each note under `folderPath(...)`, and import reports each entry's directory
  as `ImportedNote.path`; the merge (`src/lib/import-notes.ts`) resolves it with
  `ensureFolderPath` and writes the note with that `folderId`, so a note the merge refuses as a
  duplicate adds no folder either; the front matter
  keys stay `id`, `title`, `pinned`, `updated`. Import never strips a wrapper folder:
  zipping the vault's own directory makes that directory the root, and deleting it moves
  everything up.
- A store recovery now ends and reopens `notes`, `workspace`, `folders` and
  `savedWorkspaces` together (`store-recovery.ts`): a crash of any of them kills
  the live queries built over the rest.

## Saved workspaces

- A saved workspace is a named copy of the view the workspace row holds:
  `WorkspaceSnapshot` (`src/lib/saved-workspaces.ts`) is its panes and tabs, the
  active tab per pane, the active pane, the columns and their shares, and the
  sidebar width. A floating panel keeps its placement (position, size, stacking,
  minimized and bottom-pinned state). Focus mode and the notes panel's collapsed
  state are view preferences in the sidebar hint, not part of a saved view.
- The local library keeps saved views in the `savedWorkspaces` collection
  (`notes-db.ts`, id `saved-workspaces`, `schemaVersion: 1`), an additive table
  beside `folders`. Never bump an existing collection's version. While a vault is
  connected they live in that vault's `.devnote/workspaces.json`
  (`VAULT_WORKSPACES_PATH`, `src/lib/vault/saved-workspaces.ts`), loaded at session
  restore into the additive `vault-saved-workspaces` table (`schemaVersion: 1`)
  and written through `vaultSavedWorkspacesChanged` (`vault/bridge.ts`) on every
  save/delete; connect/disconnect and Refresh reload, so switching vaults swaps
  the list. The file is `{ version: 1, workspaces: [...] }`; a missing or corrupt
  file reads as empty and each row is repaired by `normalizeSavedWorkspace`. Local
  saved views are not migrated into a vault: their note ids belong to the local
  library. `normalizeSavedWorkspace` repairs every row on load with the same
  normalizer as the workspace row.
- `snapshotOf` rebuilds the layout through `normalizeWorkspace`, so a saved row is
  a deep copy and later edits cannot mutate it. Saving takes a trimmed,
  non-empty name of at most `MAX_WORKSPACE_NAME` (60) characters; a duplicate name
  (case-insensitive) is refused rather than overwriting the saved view.
- Switching (`restoreSavedWorkspace`) rebuilds the workspace from the snapshot
  and runs `pruneMissingNotes` against the live note ids, so a note deleted since
  the save never reopens a missing tab. The restored sidebar width is also
  written to the `devnote:sidebar` hint for the next start. Switching does not
  change the saved row, and the live workspace never shares objects with it.
- `useWorkspace` exposes `saved()`, `saveCurrent(name)`, `switchSaved(id)` and
  `removeSaved(id)` over the `savedWorkspaces` collection. The Settings ›
  Workspace panel lists them newest first with their tab/pane/floating summary
  and Switch/Delete actions, using ui-sdk `Input`/`Button` inside the panel's
  `ScrollArea`. The notes panel's top row carries a `SavedWorkspacesControl`
  (`src/components/saved-workspaces-control.tsx`, testid `workspaces-selector`)
  directly beside Settings: a 2rem square with the drawn `workspaces` icon (four
  panes; heavy waiver recorded in `source/workspaces.svg`) that opens a ui-sdk
  menu listing the saved names (each switches to that view) plus
  `Save current view…`, which opens Settings › Workspace. The selector is not
  part of the reorderable list row; the hint's `tabs` order covers only All
  notes, Pinned and the note-search action (`PanelItem` is
  `'all' | 'pinned' | 'search'`). New folders stay reachable from the blank
  list's and a folder's own menu. `e2e/saved-workspaces.spec.ts` holds save, duplicate refusal, reload,
  switch, pruning, delete and the selector; `e2e/library.spec.ts` holds the
  selector's top-row place beside Settings and the tab group reorder.

## Commands and the keymap

- `src/lib/commands.ts` is the only catalog: id, name, section, default keys. The menu (`command-menu.tsx`),
  the registrations (`app-hotkeys.tsx`) and the editor (`keymap-settings.tsx`) all iterate `COMMAND_IDS`.
  A new action is one entry there plus its `run` in `notes-app.tsx`'s `actions` table.
- `@tanstack/solid-hotkeys` targets Solid 2, but its `defineAppHotkeys` needs the `const` type parameters of
  TypeScript 6 and this app is on 5.9. Stay on the plain path: `createHotkeys` with an accessor over
  `useKeymap().hotkeys()`, no `HotkeysProvider`. The library is also the one that spells keys for display and
  finds collisions; do not add a second keyboard layer (`ui-sdk`'s `shortcut` prop or `useShortcut`).
- Keys are stored as strings and validated at the boundary (`bindingError`, `leaderError`); `presetHotkeys`
  is the one place they become the library's `Hotkey` type, with the cast documented there.
- A preset keeps its leader and, per action, either a chord or the key after the leader. `<leader>n` is
  `[leader, 'n']`, so changing the leader moves every leader binding. The leader must carry a modifier:
  the engine checks only the first sequence step against text fields, so a bare-key leader would be typing
  in the editor. `src/lib/keymap.test.ts` and `e2e/keymap.spec.ts` keep both promises.
- Recorded keys come from `createHotkeyRecorder` with `maxSteps: Infinity` (leader sequences are recorded
  as sequences) and commit on Enter; `recordedBinding` strips the leader and lowercases single letters.
- `createHotkeys` registers with `LEADER_PREFIX_TIMEOUT` (5000ms, `commands.ts`) so the pending leader
  stays readable. The pending prefix is the bottom-center `Prefix mode` chip (`leader-hint.tsx`,
  `data-testid="leader-chip"`): `usePendingLeader` subscribes to the engine's active sequence views and
  maps them through `pendingLeaderKeys` (`src/lib/leader-hint.ts`), with no second key listener. The
  timeout clears it, any key that does not complete the sequence cancels it, and completing the command
  removes it at once. `src/lib/leader-hint.test.ts` and `e2e/keymap.spec.ts` hold the cases.
- The keymap lives in `localStorage` under `devnote:keymap` (`src/lib/keymap-storage.ts`), read
  synchronously like the sidebar hint. `normalizeKeymap` is what makes a denied, cleared or hand-edited
  store harmless: unknown commands are dropped, unreadable parts fall back to the shipped keys.
- The command menu is ui-sdk `Command` inside a `Dialog`; it never sets `CommandItem.shortcut`, and it passes
  `label` so the accessible name is the command's. The dialog draws the only frame: the `Command` gives its
  own border and background up by its class (`.command-palette`), so the search field, the list and the
  footer sit on one surface instead of a box inside a box.
- The notes palette (`note-search-menu.tsx`) is the command menu's twin for the notes themselves, opened by
  the `note.find` command (`Mod+P`, Palette group). It reuses the same `Dialog` + `Command` surface and
  `command-scroll` area, with `filter={false}`: `searchNotes` (`src/lib/note-search.ts`) owns matching and
  ranking (every query term, accent/case folding, title prefix over later title hit over body phrase over a
  fuzzy title subsequence; an empty query keeps the live list's order and lists every note).
  `noteText` reads searchable text straight from the ProseMirror JSON (paragraph inline runs kept
  contiguous, blocks and image alts spaced) and caches it per immutable body, so no editor/Tiptap code is
  needed. Each row carries the title, its folder path and a body snippet around the earliest match; Enter
  opens the note in the active pane. Opening either palette closes the other, and the query resets on every
  open. `e2e/note-search.spec.ts` covers the chord while an editor is focused, closed-note title/body
  lookup and the command-menu entry.
- Empty panes are buttons; `note.new` uses `createNote(paneId)`, which inserts and opens in that pane.

## Panels and columns

- The shell is two resizable columns by default and fills the window with no header row: the notes panel
  (identity row, view tabs and actions, status line, list, delete question) and the notes area, with
  `--splitter` of space between them. `Workspace.sidebar` is its width in pixels; the model keeps it at
  least `MIN_SIDEBAR` (`300`) and the view caps it (`maxSidebar`, 55% of the viewport) so the notes area
  never disappears. The splitter is `src/components/splitter.tsx`.
- `Workspace.columns` is a dynamic visual list, `{ id, width }[]`: whole percentages that add up to 100,
  at least `MIN_COLUMN` (16) each and at most `MAX_COLUMNS` (6). Each column holds exactly one pane; a
  fresh workspace has one column at 100%, which is why the two default panels are the notes panel and the
  canvas.
- The notes area always keeps one docked column (`keepMainPane`): an operation that would leave only
  floating panes adds an empty docked pane in a 100% column, and `normalizeWorkspace` repairs a saved row
  in that state. A floating panel is not a column, so the header of that pane is what a panel can aim at.
- The pane header has no control that closes a whole pane. Panes close as a consequence of the
  layout: a move that empties a pane closes it and its column, and closing a pane's last tab closes
  it too (`closeTab`); the only pane left resets to a fresh empty docked pane.
- `Workspace.panes[].placement` is model state: `{ kind: 'column', columnId }` or
  `{ kind: 'floating', x, y, z, width, height, minimized?, pinned? }`. Floating geometry is in **viewport**
  pixels. A floating panel dragged near the bottom edge snaps onto it while moving and pins on release
  (`snapsToBottom`, `BOTTOM_SNAP` 32px) as `pinned: 'bottom'` (`data-pinned="bottom"`): it
  keeps its x and width, anchors its bottom edge to the viewport bottom (`floatingBox`/`clampFloating`
  derive y from bounds), and dragging it up again clears the pin. Each column holds one
  pane and a docked pane never moves; a floating pane is born from a dragged tab
  (`moveTabToFloating`), moved by its header and resized by its edges and corners. A floating panel shows
  all eight resize handles; a bottom-pinned panel shows only top, left, right and the two top corners
  (`resizeFloatingBox`), and Focus mode hides the handles. `movePane` still models a swap
  between two columns, but the view only calls it to reposition a floating pane. Never edit the columns
  and a pane's placement separately: `dropColumnOf`, `fitWidths` and `refit` keep them in step.
- Only tabs move. A docked panel does not drag: it stays in its column. A tab drags on its own
  through `bindDrag`; a pane with tabs takes another tab on its **whole header** (`tabTargets()` hands
  the header to `stripAt` and the header carries the outline), and an empty pane has no strip to aim at,
  so for a tab its whole card is the target (`tabTargets()` hands the card to `stripAt` and the card
  carries the outline). A release on another
  pane's header joins it; dragged inside its own strip it reorders (a line marks the insertion point, and
  Ctrl+Shift+←/→ moves the focused tab); on the right edge of the notes area it opens a new column
  (`.drop-ghost` previews the width). A tab coming **from a floating panel** and dropped on another pane's
  body returns to that pane (the floating panel closes when it empties); anywhere else **inside the
  window** a tab leaves its pane and floats at the pointer, so a one-pane workspace can still detach and
  a release over the sidebar or the pane chrome lands instead of vanishing. A release **outside the window's
  client box** is no drop at all: no column, no pane, no float and no tab order change, so a drag that
  ends past the window's edge changes nothing. The window is the surface `clampFloating` uses too; the
  right edge stays the notes area's own band, so the sidebar never opens a column. A single-tab floating
  panel is its
  own title bar: dragging that tab moves and docks the panel instead of the note. The press carries a copy
  from `bindDragPreview` that reads as a floating panel from the first movement, while the original tab
  stays in the strip as a placeholder (`data-dragging`); the copy's `data-drop` names the release it would
  land on (`reorder`, `group`, `column`, `float`), so a tab says it started floating before the drop.
  Pressing anywhere on the tab except its close control starts the drag (a click still activates), and the
  copy is centered on the pointer and hangs `14px` below it, so it never hides what it is aimed at.
  Only a primary press starts a drag: the tab, the panel header, the resize handles and the splitter all ask
  `mayStartDrag` (`src/lib/pointer-press.ts`), because a second finger would run a drag of its own over the
  same hover state. `bindDrag`'s stop never calls `onEnd`, so every owner clears what a gesture painted
  when it unmounts — the splitter commits `null` and the pane drops the outline, the dock mark and the
  column ghost — and the wheel over a strip is dead while that pane drags a tab.
- The wheel over a pane's tab strip walks that pane's tabs, one tab per `40px` of travel and wrapping at
  both ends (`src/lib/tab-wheel.ts`: `wheelStep`, `stepTab`). A step activates the tab through
  `activateNote`, which already makes that pane the active one, and brings the new tab into view
  with `scrollIntoView({ inline: 'nearest' })`; a sideways gesture stays with the strip's own `overflow-x`
  and a gesture that cannot step is never `preventDefault`ed. The same reveal runs when the active tab
  changes by any path (a drop into another pane, a click, a reorder) and once more after a reorder, in
  the next frame, because the write reaches the row a microtask later.
- A strip with tabs ends with a `+` (`data-testid="new-tab"`, `aria-label="New note"`) that calls
  `onCreateNote(paneId)`, creating a note in that pane. Its CSS `order` keeps the end reorder line
  before it; an empty pane has no `+` because its centered `New note` button already asks for one.
- A tab's own right-click menu owns its Rename, its **Move to the main pane** and its **Open in a new pane**,
  plus **Float this note** only while the pane is docked, and, below a separator, its **Close**,
  **Close all other tabs** and **Close tabs to the right**. The pane header keeps no move control of its own.
  `closeTabsAfter` (`src/lib/workspace.ts`) keeps the anchor tab and the ones before it, and hands the pane
  to the anchor when the closing took the active tab; the item is disabled when nothing follows the tab.
  `closeOtherTabs` keeps only the anchor tab in that pane and makes it active, leaving other panes alone;
  the item is disabled when the pane holds just that tab.
  Both moves act on the tab that was right-clicked (never on whichever tab happens to be active). The main
  pane is the pane of the first docked column (`mainPane`): pinning merges the tab into that strip, and the
  emptied pane goes away with its column; it is disabled when the tab is already there or when no column is
  docked. A new pane births a column at the right edge (`moveTabToNewColumn`) and is disabled at
  `MAX_COLUMNS`. Rename swaps the tab name for a field in
  place and commits on blur (Enter and Escape both blur) through `renameNote`, so the draft stays local,
  `updatedAt` is never written, and the list does not reorder.
- A floating panel is the only panel that moves: its header is its one drag surface — no grip button and
  no dots — and it drags anywhere inside the viewport; every edge and corner resizes it (`resizeFloatingBox`,
  via `resizeFloating`), each handle moving only its named side while the opposite side stays fixed. A
  bottom-pinned panel keeps its bottom edge fixed and exposes only the top, left, right and top-corner
  handles; Focus mode hides all resize handles. Its target is a docked
  pane's **header band, never its body** (`panelTargets()` hands `panelTargetAt` the header band): when
  that pane has tabs the whole band joins them — its notes append to that strip, the panel closes
  (`groupPane`), and the one indicator is the header's outline, never a separate header dock outline;
  when the pane is empty the header's dock target fills that column. A tab strip is not a second dock
  target. Dropped on the right edge it docks as a new column at the end. Released anywhere else inside
  the window it stays floating where it was, and a release outside the window is no drop either — it
  docks nothing and opens no column. There is no empty notes area to capture on the way, because the
  workspace always keeps one docked column, so a lone panel fills the header of the pane that came back.
  It can be minimized (`minimizeFloating`, stored on the placement): `floatingBox` reports the header
  bar as its real height, so the drag and the render all clamp against 48px and a collapsed
  panel reaches the bottom edge. Collapsed, the bar is its tab strip: it names every tab the panel
  holds, the title label stands in only for a panel with no tabs, a press on one of those tabs moves
  the panel instead of detaching the note, and the strip scrolls sideways when the names outrun the
  bar. The bar's place is derived, never remembered: the view passes
  `collapseFloating(placement, bounds)`, which keeps the panel's x — and its right edge — and drops the
  bar onto the viewport's bottom edge when the panel's bottom rests on it, otherwise onto the panel's
  own top edge. Restore (`restoreFloating`) brings the stored size back at the place `clampFloating`
  allows for it, so a bar on the bottom edge grows the panel upward from there and collapsing again
  returns to the same bar; a viewport that grew in between keeps the panel where it is, because the
  rule reads the panel and the viewport, not a saved point.
  Never reparent a pane between containers: the pane is always a child of `.workspace-layout`, placed by
  its inline flex share and `order`, so its editor is never destroyed by a layout change.
- A drag is compositor-only: the pane moves by `transform: translate3d` under `will-change: transform`,
  at most one update per animation frame, and the model is written once on release. Never relayout the
  panes per pointer event; that is what makes a heavy editor (and a terminal, see Ghostty's native
  splits and GPU renderer) feel slow.
- A pane remembers the size it last had while floating (`lastFloat`), so a panel that goes to a column and
  back returns to its own size instead of the default.
- `clampFloating` is the only edge rule: it takes the bounds and the pane size, so the model stays pure.
  The view calls it while rendering, on drop and on resize, and a floating pane can never sit outside the
  viewport. Keep the pane `box-sizing: border-box` or the clamp overshoots by the border. `floatingBox`
  is the other half: it is the size the panel really shows, which is what a clamp must be given.
- An empty pane is a centered stack of three equal-width common buttons, fixed at `12rem` so the
  startup shell's ghosts match: they sit at `opacity: 0.7` and each shows its live keymap shortcut as a
  plain mono `BindingHint` at `0.6` further opacity. `New note` (`note.new`) creates an
  “Untitled” note with an empty document, opens it in that pane, and `NoteEditor` focuses it on mount;
  below it, `Search notes` (`note.find`) opens the notes palette (`showFind`, the same action as
  `note.find`) and `Settings` (`settings.open`) opens the settings dialog (`showSettings`). It carries no context menu: the note body's
  menu exists only while the pane holds a note, and that menu is the editor's (Format, Paragraph,
  Insert and the clipboard), never a list of pane actions.

## Filesystem vault

- A vault is a folder on disk chosen from Settings › Data & Storage (`src/lib/vault/session.ts`). It is desktop-only: a page served from the web never offers local folder access. `vaultAvailability()` returns `desktop` only when the Wails Go bindings are present and `none` otherwise, Settings › Data & Storage hides the Vault section unless it is `desktop`, and `restoreVaultSession` ignores and clears a legacy browser config. While one is active it replaces the library: the two additive collections `vault-notes` and `vault-folders` (`notes-db.ts`, `schemaVersion: 1`, same row types plus optional `vaultPath`) are what the app reads and writes, and the local `notes`/`folders` rows stay untouched until the vault is disconnected. Connect, disconnect and Refresh reload the page so the store opens over the chosen collections and every editor re-reads the folder.
- Wails implements `VaultBackend` (`src/lib/vault/backend.ts`) with Go bindings in `main.go` plus `/vault-file?path=…` from the asset server middleware (`http.ServeContent` gives Range support for video). `/vault-file` serves only the `vaultContentType` media allowlist — any other extension is refused with 404, never sniffed — and every served response carries `X-Content-Type-Options: nosniff` and `Content-Security-Policy: default-src 'none'`, so a vault file can never become a script-capable document on the app origin; `main_test.go` pins the refusal and headers. Desktop config stores the folder path in `localStorage`; Go remembers the root via `OpenVaultFolder`, which only accepts the root `PickVaultFolder` approved with the native dialog (recorded in the app-owned `os.UserConfigDir()/devnote/vault-root.json` the renderer cannot write), so a renderer cannot repoint the vault at an arbitrary directory.
- `src/lib/vault/sync.ts` scans the folder on init: every non-hidden `.md` is a note parsed with `parseMarkdown` (no front matter: file name title, filesystem mtime `updated`; the mtime fallback needs the third `parseMarkdown` argument) and converted with the shared Markdown manager; directories become folders; images/PDF/video become `VaultFile` entries in the session state, never rows in `notes`. Row ids stay stable via existing row for the path → front matter `id` → remembered `devnote:vault-ids` map → deterministic path hash (`vaultIdFor`); front matter duplicates fall back to the path id. Unreadable or unconvertible files are reported and left untouched, never kept as stale rows that an edit could overwrite.
- `src/lib/vault/bridge.ts` is the one write-through path: every disk operation goes through a serialized queue (`vaultWriteIdle()`), so a delete followed by an Undo ends with the file present. `notes-lifecycle.ts` (`createNote`, `saveDocument`, `renameNote`, `setPinned`, `deleteNote`, `restoreNote`), `folders.ts` (create/rename/delete/move folder, move note) and `import-notes.ts` call it when a vault is active. Files are the repo's front matter format (`toMarkdown`, keys `id,title,pinned,updated`); a rename changes the front matter title, not the file name; new notes use `slugify(title).md` with `-2` suffixes. Moving/renaming folders remaps descendant `vaultPath`s; deleting a folder moves its direct notes and child folders up (files/dirs never deleted). Manual note/folder reorder is local order only: it is not written to disk and external moves without front matter `id` get a new id. Hidden files inside a deleted folder keep the directory non-empty, so the removal fails and is reported; nothing hidden is deleted.
- Media files open in their own workspace tab with id `vault-file:<path>` (`isVaultFileTabId`/`vaultFileTabPath`): `note-panes.tsx` renders `VaultMediaView` (image `<img>`, PDF iframe, `<video controls>`) instead of `NoteEditor`, tab rename is hidden, and `deleteNote`/`switchSaved`/init pruning always include `vaultMediaTabIds()` so pruning never drops a media tab. Media URLs are `/vault-file?path=…`.
- Tiptap references: images use the existing `image` node with a vault-relative `src` (Markdown `![alt](path)`); `image-node-view.tsx` resolves relative sources via `vaultState()` and shows `image-missing` when the file is gone. Image `src` passes `classifyAssetSrc`/`allowedImageSrc` (`src/lib/vault/media.ts`) at the render boundary: vault paths resolve, `blob:` and raster `data:image/*` render, remote `http(s)`/protocol-relative sources are always blocked into an `image-remote-blocked` box and never requested or reach `<img src>`, and every other scheme (`javascript:`, `file:`, non-raster or SVG `data:`) is blocked into an `image-blocked` box. There is no remote-images preference, `Insert > Image` URL dialog or URL editing control: remote images are not offered or loaded. Video and PDF use `VaultFileNode` (`src/lib/vault-file-node.ts`): block atom `vaultFile {path, kind}`, rendered by `VaultFileWithNodeView` (`controls`, PDF iframe, header with `vault-file-open` that dispatches `devnote:open-vault-file`; `notes-app.tsx` listens and opens the tab). Markdown round-trips as Obsidian-compatible `![[path]]` through the extension's `markdownTokenizer`, `parseMarkdown` and `renderMarkdown` (only safe pdf/video paths tokenize; images stay `image`). Insert › File from vault… (`insert-vault-file` in `note-menu.ts` → `vault/insert-request.ts` → `VaultInsertDialog`) inserts the picked file; a selected atom node receives the new block after it via `insertContentAt(selection.to)`, never replaced. Image double-click opens the file tab too. Every user-facing string is in `en` and `es`; `vault-insert-dialog` puts `data-kind`/`data-path` on its `<li>` because ui-sdk `Button` accepts only defined data attributes.
- Importing an image from outside the vault: Insert › Image from file… (`insert-image-file` in `note-menu.ts`, action `requestImageFileInsert`) asks `VaultImageImport` (`src/components/vault-image-import.tsx`) to pick one image anywhere on disk, copy its bytes into the active vault's `assets/` folder and insert the vault-relative path as an `image` node. `src/lib/vault/image-import.ts` owns the rules: `importedImageName` keeps a supported image basename, strips path segments and unsafe characters; `uniqueVaultImagePath` adds `-2`, `-3` before the extension on case-insensitive collisions; `copyImageIntoVault` lists the vault, writes through `vaultImportImage` (`vault/bridge.ts`, same serialized queue and `vaultWriteError` reporting) and the component calls `syncActiveVault()` so the sidebar sees the file before inserting. The desktop picker is the Go `PickImageFile` binding (`main.go`, image filters, returns `{ name, data }` like `PickImportFile`, because WebView2 crashes on the HTML file input) and `VaultWriteBytes` takes base64 text; without the Go binding, `vault/image-pick.ts` falls back to a transient hidden `<input type="file" accept="image/*">` (`pickBrowserImage`, exercised by the e2e desktop-binding stub). Without an active vault the action shows a toast (`vault.imageNeedsVault`) and touches nothing; errors copy to a toast instead of inserting a broken image. Images dragged from outside the app onto the sidebar are imported the same way by `src/lib/vault/file-drop.ts` (`hasFileDrag` spots the external `Files` drag type, `importDroppedImages` copies every supported image into `assets/`, skips non-images and calls `syncActiveVault()`); the sidebar wears a dashed `data-file-drop` frame while a file is over it, and window-level `dragover`/`drop` handlers prevent the webview/browser from navigating to a dropped file anywhere outside the sidebar. The same toasts cover no vault, no image and a failed copy.
- Pasting a hex annotation summary: when a desktop vault is active and Wails exposes `ReadHexAnnotationImage`, `src/lib/hex-annotation-paste.ts` (`HexAnnotationPaste`, Tiptap paste plugin in `NoteEditor`; also called by the context-menu `Paste` path) parses `[hex-annotate duration · app “window” · …\\.hexannotation]` through `parseHexAnnotation` (`src/lib/hex-annotation.ts`), reads `contact-sheet.webp` via `src/lib/vault/hex-annotation-image.ts`, copies it into the vault's `assets/` with `copyImageIntoVault`/`syncActiveVault`, and inserts formatted nodes (heading paragraph, vault-relative `image`, optional `Cropped to:` and nested bullet list). The AI-facing `Open contact-sheet.webp…` line is dropped; a read/copy failure inserts the formatted text without the image and fires `HEX_ANNOTATION_ERROR_EVENT` for the app toast `hex.annotationError`. Without an active vault or binding (web build), the paste is left alone as plain text. Go `ReadHexAnnotationImage` (`main.go`) accepts only direct `<id>.hexannotation` folders under `os.UserCacheDir()/hex/annotations` and resolves `contact-sheet.webp` itself, rejecting traversal, nested paths and symlink escapes; `main_test.go` pins it.
- `src/components/vault-media-view.tsx` (`createVaultMediaUrl` effect keyed on `[path, vaultState]`) resolves URLs; missing/denied vault shows `vault-media-error`/`vault-insert-empty` copy instead of a broken element. Settings vault errors and `vaultWriteError` show as sidebar/Settings hints with test ids `vault-error`, `vault-banner`, `vault-status`, `vault-connect`, `vault-disconnect`, `vault-refresh`, `vault-reconnect`.
- `smoke`: `src/lib/vault/*.test.ts` (paths, config, desktop bindings, sync, media URLs, bridge), `main_test.go` (Go path safety, bindings, `/vault-file` Range/middleware), `e2e/vault.spec.ts` (Wails Go vault bindings mocked over an OPFS folder stub and `/vault-file` routed from it; edit/writeback, external refresh, media tabs, inserts, Markdown round trip, disconnect; fixtures `e2e/fixtures/vault-sample.{webm,pdf}`). Startup route stays free of these chunks (`pnpm build` entry has no Tiptap/fflate/SQLite/vault chunks; session is a separate lazy chunk).
- Live watching and external renames: while a vault is open, `src/lib/vault/watch.ts` polls `backend.list()` every `VAULT_WATCH_INTERVAL_MS` (2000 ms) comparing `vaultEntriesSignature` (`kind:path:mtime:size`). `sync.ts` receives `mediaStore` (`devnote:vault-media`, kind/mtime/size inventory) and `renamedMedia()` pairs vanished/added media files (exact kind+mtime+size first, unique kind+size fallback; ambiguous cases are left alone). Notes referencing an old path are rewritten via `relinkVaultReferences` (image `src`, `vaultFile` `path`) and written back to the `.md` before the row is published; a failed write keeps the old body and old inventory and reports a failure. `session.ts` runs the watcher, passes `workspace` to `restoreVaultSession`, and `relinkWorkspaceTabs` moves open `vault-file:` tabs (deduping and repairing active tabs); saved-workspace snapshots are not relinked. `VaultList` entries include `size`, and `Note`/`Folder` sync keeps the stored body when disk Markdown equals `documentToMarkdown(existing.body)` so our own autosave echo never replaces a richer editor body (image width/align). `NoteEditor` adopts an external body change only when the incoming JSON is not `lastSavedJson` and there are no unsaved local edits; `note-panes.tsx` reads the note row from `allNotes` first so row updates reach that effect.
- A vault file row in the sidebar shows its extension at the right end: `.vault-file-open` holds `.vault-file-name` (flexes) then `.vault-file-badge`; `sidebar-tree.test.ts` pins the order.
- Sidebar context menus on vault notes, folders and media rows offer **Show in File Explorer** (`action.showInExplorer`; only while the active desktop backend can reveal). `VaultBackend.reveal?` calls the Go `ShowVaultItem` binding, which resolves the vault-relative path through `resolveVaultPath` before `revealPath` (`reveal.go`): `explorer.exe /select,` on Windows, `open -R` on macOS and `xdg-open` on the parent folder elsewhere. `canRevealVaultItem`/`revealVaultItem` in `session.ts` guard active state and `isSafeVaultPath`; `e2e/vault.spec.ts` mocks the desktop bindings to check note, folder and media row menus.
- `smoke`: add `media-map.test.ts`, `relink.test.ts`, `watch.test.ts`, relink tests in `sync.test.ts`, and the third `e2e/vault.spec.ts` test (external rename updates sidebar, open note, `.md` and open media tabs without reloading; an in-page marker proves no navigation).
- Saved workspaces for the active vault live in `.devnote/workspaces.json` (`src/lib/vault/saved-workspaces.ts`): the hidden `.devnote` folder is skipped by `VaultList`/`walk`/the sync scan and the watcher, so it never becomes notes, folders or media and writing it triggers no resync. `isVaultConfigPath`/`isAllowedVaultPath` in `paths.ts` and `main.go` allow only that exact hidden file; `isSafeVaultPath` stays strict for everything else. External edits to the file are picked up on reload, not live-watched.
