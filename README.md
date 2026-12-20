# Devnote (Solid + ui-sdk)

A new take on Devnote built with Solid 2, TanStack Start, TanStack DB and [ui-sdk](https://ui-sdk.dev).

The section-by-section contract is in [docs/architecture.md](docs/architecture.md); the oracle
checklist record is in [docs/oracle-review.md](docs/oracle-review.md).

## Stack

| Piece | Version | Why |
| --- | --- | --- |
| `solid-js` / `@solidjs/web` | 2.0.5 | Solid 2. `@ui-sdk/solid` requires Solid 2. |
| `@tanstack/solid-start` | 2.0.0-rc.12 | The only TanStack Start line that accepts Solid 2. |
| `@tanstack/db` | 1.0.0-rc.1.7 | Collections, live queries, optimistic mutations. |
| `@tanstack/browser-db-sqlite-persistence` | 1.0.0-rc.1.7 | SQLite over OPFS in a worker. |
| `@journeyapps/wa-sqlite` | 2.0.11 | The SQLite WASM engine. |
| `@ui-sdk/solid` | 0.1.0-beta.25 | Unstyled, accessible components. |
| `@tiptap/core` / `@tiptap/starter-kit` | 3.35.2 | The editor. |
| `@tiptap/markdown` | 3.35.2 | Markdown parse/serialize, no editor needed. |
| `fflate` | 0.8.4 | Zip for export/import. |
| `vitest` | 5.x | Test runner. |
| `@tanstack/oracles` + `fast-check` | 0.0.1 / 4.x | Property-based oracles. |
| `vite` | 8.x | Required by both `@solidjs/vite-plugin` 3 and Start 2 RC. |

TanStack Start 1.x is Solid 1 only, so this project sits on the 2.0 RC line until it ships stable.

## Where data lives

Everything is in the browser. No server, no accounts, no sync.

- Collections live in memory (`@tanstack/db`), so reads and writes never wait on storage.
- The persistence adapter writes rows to `devnote.sqlite` in the origin's OPFS, from a worker.
- On startup the app asks for durable storage. Settings → Data & Storage reports whether the browser
  keeps the notes on disk (`persisted`) or whether data may be evicted (`best-effort` / `unsupported`)
  with a backup warning.
- Settings → Data & Storage has one destructive action: **Delete all notes and reset the database**. It
  asks first, then closes the one connection, removes `devnote.sqlite` and its journal/WAL/shm
  sidecars from OPFS, and reloads into an empty database. The reload is part of the reset: the page
  holding live collections of the deleted file must not keep running.
- While a vault is connected, its saved workspaces live with the vault in `.devnote/workspaces.json`
  (versioned JSON, hidden from the sidebar and the vault scan), so each vault keeps the views that
  reference its own notes. The local library keeps its saved workspaces in `devnote.sqlite`.

`@tanstack/solid-db` is Solid 1 only (it peers `solid-js ^1.9` and imports `solid-js/store`, which
Solid 2 dropped). `src/lib/use-live-rows.ts` is the Solid 2 adapter over the framework-agnostic core.

## Languages

The UI ships in English (the default) and Spanish. Each language lives in its own catalog under
`src/lib/i18n/` (`en.ts`, `es.ts`); the active locale is stored in `localStorage` under
`devnote:locale`, applies immediately across the app and updates `<html lang>`. Settings › Workspace
has the language selector, and every visible string, tooltip, placeholder, dialog, menu, command
name, error and the startup shell are translated; note and folder content stays as the user wrote
it. Adding a language is a new catalog plus its entry in the locale registry.

## Offline PWA

The production page build is installable and works offline. `public/manifest.webmanifest` supplies
the name, standalone display and icons (`public/icons/icon-{192,512}.png`), and paired `theme-color`
meta tags follow the app surface (`#ffffff` light, `#121212` dark); `scripts/pwa.mjs` runs
after `pnpm build` and generates `dist/client/sw.js` with a content-hashed cache of the shell, every
emitted chunk (including the lazily loaded editor, Markdown and SQLite chunks) and the manifest.
`src/lib/pwa.ts` registers the worker after the page loads, only in production and never inside the
Wails desktop window, which already serves local assets. The worker serves the cached shell when a
navigation is offline and refreshes the cached shell on each successful online navigation, so a new
build replaces the old cache on activate. Installation and service workers need a secure context
(`https://` or `localhost`).

## Deploying to Cloudflare Workers

`wrangler.jsonc` deploys the web build as an assets-only Worker: `pnpm build` emits
`dist/client` (including `index.html` copied from `_shell.html` and the generated
`sw.js`), and the Worker serves it with `not_found_handling: "single-page-application"`.
`npx wrangler deploy` uses that config directly instead of Wrangler's TanStack Start
autoconfiguration, which expects `@tanstack/react-start` rather than
`@tanstack/solid-start`.

## Desktop (Windows, offline)

Wails v2 wraps the built SPA in one Windows executable (`build/bin/devnote.exe`,
~14 MB) with the assets embedded; no server and no network. Build it with
`wails build -platform windows/amd64` (Go 1.26+, Node/pnpm and the Wails CLI are
required). It runs in WebView2 at `http://wails.localhost/`, a secure context,
so OPFS and the SQLite worker work unchanged; notes persist in the WebView2
user-data folder. The full contract is in [docs/desktop.md](docs/desktop.md).

## Shell

The notes panel's identity control is the square Devnote logo: clicking it hides or reopens the panel,
and it is the only `notes-toggle` control. The logo rests in a `2rem` square button; hovering on a fine
pointer or keyboard focus swaps the wordmark for the `panel-left` icon in the same square. Collapsed,
the same square control moves into the main pane header. Its right-click menu is available only while
the panel is collapsed: a vertical column of the search, saved-workspaces and settings icon actions
aligned under the logo, opened by right-clicking or hovering the logo, with workspaces above
settings. The startup shell reserves that single square logo
control with the real wordmark, the saved list controls and the two panel actions, so the handoff to
the app does not move the row.

## Workspace model

`src/lib/workspace.ts` keeps the open-editor layout as data, not as UI:

- `panes[]` in visual order. Each pane holds its tab strip (`notes[]`), the
  `activeNoteId` on screen, and a `placement`: a column or a floating panel with
  its viewport geometry and stacking order.
- `columns[]` is the visual list of column widths: whole percentages that add up
  to 100, at least `MIN_COLUMN` each, at most `MAX_COLUMNS`. Each column holds
  exactly one pane. A pane is never reparented between containers, so a layout
  change never destroys its editor.
- `activePaneId`.
- **One note occupies at most one tab of the whole workspace.** Opening an
  already-open note activates its tab; moving the tab to another pane is what
  relocates it, so two editors never write the same row.
- Opening a note never splits: it appends a tab to the active pane; there is no tab
  cap. A strip with tabs ends with a `+` that creates a note in that pane. Panes are
  born from a tab dropped on the right edge (`moveTabToNewColumn`) or from a tab
  detached to float; a move that empties its source closes it with its column, and
  closing the last tab of any pane closes that pane and its column (when it was the
  only pane, the workspace resets to one fresh empty docked pane).
- Only tabs move between panes. A floating panel moves and docks by its header,
  resizes from its edges and corners, minimizes to its bar, and snaps to and pins
  on the bottom edge when dragged near it; a panel dropped on an empty column
  fills it instead of opening another.
- An empty pane offers a centered stack of `New note`, `Search notes` and
  `Settings`, using the app's common buttons at low opacity with their live
  keyboard shortcuts shown beside the labels in a still fainter mono hint.
- Deleting a note asks first, then empties its pane instead of closing it
  (`deleteNote`), so the layout survives; the toast's Undo (`restoreNote`) puts the
  note back and reopens its tab in the pane it was in.
- "Close all" resets the workspace to a single empty pane. Zero panes is not a
  state the model allows: the next note would have nowhere to open, and every
  consumer would have to handle an empty list.
- On load, `normalizeWorkspace` repairs malformed rows and `pruneMissingNotes`
  clears tabs that point at notes which no longer exist. Normalizing an already
  valid row changes nothing, timestamp included, so a boot does not rewrite it.

The `Workspace` object persists as the singleton row in the same SQLite database.
Named copies of a view are saved in the `savedWorkspaces` collection locally, and
in `.devnote/workspaces.json` inside the vault while one is connected: each one
keeps the panes, tabs, active pane, columns, floating placement and sidebar width.
Saving in Settings → Workspace takes a trimmed name (duplicates are refused);
switching rebuilds the workspace from that snapshot and drops notes deleted since
the save. The panel's list row has a note-search action and a saved-workspaces selector beside All notes
and Pinned: the selector's menu lists the saved views, switches to one, or opens Settings to
save the current view, and both drag with the two view icons; the saved order is in
the `devnote:sidebar` hint. When the panel is collapsed, right-clicking or hovering the logo offers the
same search, saved-workspaces and settings icons stacked vertically under it. Focus mode and the panel's collapsed state stay view
preferences; leaving Focus restores the notes panel to whether it was open before
entering Focus.

Only one OPFS connection per page is allowed: opening `devnote.sqlite` twice throws
`OPFSWorkerRequestError`, so the app must keep using the singleton from `openNotesDatabase()`.

In development, `window.__devnote()` returns the opened database for inspection.

## The editor

A note's body is ProseMirror JSON (`JSONContent`), never Markdown: Markdown cannot express every
node, and storing it would lose formatting on the next save.

- `src/lib/editor-extensions.ts` owns the shared schema: `editorExtensions`, `CodeBlockNode` and
  `withNodeViews`. It has no Markdown parser dependency, so the editor chunk does not load
  `@tiptap/markdown` (or marked) when a note opens.
- `src/lib/editor-document.ts` adds `@tiptap/markdown`'s `MarkdownManager` on top of that list:
  `documentToMarkdown` / `markdownToDocument` need no editor instance or DOM, so export and import are
  pure and tested without a browser. `editorExtensions` is the single extension list shared by both;
  if they drift, a node the editor can create stops serializing. Bodies written by older builds were
  Markdown strings; they are converted on open by `normalizeBody`.
- Code block languages live in `src/lib/code-languages.ts` (metadata only); the tokenizer and its
  language definitions in `src/lib/code-highlight.ts` are imported on demand the first time a note
  actually holds a code block.
- Tables use `@tiptap/extension-table`'s nodes and commands on the shared list. GFM tables parse and
  serialize through the Markdown manager (column alignment included); the note context menu's
  `Insert > Table` adds a 3x3 table with a header row. Columns resize by dragging the cell's right edge
  (the width is kept on the cell's `colwidth` in the note JSON). `src/styles/app.css` styles the
  wrapper, cells, selection and resize handle with the app's tokens.
- The note context menu shows each action's editor shortcut as a ui-sdk hint (`Mod+B`, `Mod+Alt+1`,
  `Mod+Shift+8`, clipboard `Mod+V`/`Mod+C`/`Mod+Shift+V`) with `itemShortcuts={false}` so the data
  menu never registers those keys globally; ProseMirror and the browser own them.

`src/components/note-editor.tsx` creates one Tiptap instance per opened note, in the **component body**
over a detached host that the `ref` appends. `NotePanes` paints the loading surface for one frame and
only then mounts the lazy component, so the click that opened the note does not build ProseMirror in
the same task; hovering a note row or focusing it (and the New note paths) preloads the chunk. Every
open tab keeps its editor mounted and hidden, so switching tabs preserves undo history, cursor and
scroll instead of remounting; closing the tab unmounts the editor. Creating it in a ref callback, an
effect or `onSettled` throws in Solid 2; see *Custom node views in Solid 2* below. Saves are debounced
200 ms and flushed on unmount, so the last keystrokes are not lost when you close a tab.

`@tiptap/solid` does not exist and the community packages target Tiptap v2, so the editor talks to the
framework-agnostic `Editor` class directly.

### Custom node views in Solid 2

`src/components/image-node-view.tsx` renders a Solid component inside a ProseMirror node view. Solid 2
restricts where reactive roots may be created, and that shapes the code:

- The editor is built in the **component body** over a detached host element; the `ref` only appends
  that host to the page. Creating it in a ref callback, an effect or `onSettled` throws
  `PRIMITIVE_IN_FORBIDDEN_SCOPE` / `CLEANUP_IN_FORBIDDEN_SCOPE`.
- The node view creates its Solid root with `runWithOwner(null, () => render(...))`, because
  ProseMirror creates node views from a scope that forbids new roots.
- Signals written from promise callbacks (the boot signals, the pane's editor handle) opt into
  `ownedWrite`; without it Solid 2 rejects the write when a scope is active.
- The node view returns `stopEvent` and `ignoreMutation`, or ProseMirror types document text from the
  caption input and corrupts the node.
- `updateAttributes` reads the live node from `editor.state`, not the node captured at creation,
  which would write stale attributes back over later edits.

The note body's context menu is the image action area: the note is the content, so the actions
belong to it rather than the panel header. Remote `http(s)` image sources are never offered or
loaded — there is no image-URL dialog or preference — and an imported note that contains one renders
a blocked placeholder without making a request. Images that are allowed come from a vault file
(desktop) or embedded `data:`/`blob:` Markdown data, and render through the node view. Like a code
block, the image sits in a bordered frame with a sticky header and a padded content area. The header
carries the caption input, the width slider (25–100%, persisted on the node JSON; Markdown export
cannot express widths), the left/center/right alignment icons with tooltips, and the expand icon at
its right edge, so changing the image width never moves the controls. The expand icon opens the
image in a modal viewer built on the ui-sdk `Dialog`, with the caption shown under the image and
Escape, the close control or a backdrop press closing it. `Insert > Image from file…` picks an image
from anywhere on disk, copies its bytes into the active vault's `assets/` folder (with a `-2` suffix
when the name is taken) and inserts the vault-relative path; the vault is available only in the
Wails desktop build, so a page served from the web never offers local folder access. The desktop
build picks through a Go dialog and writes with `VaultWriteBytes`. Images dragged from the
operating system onto the sidebar are copied into the same `assets/` folder and appear in the
tree; the app stops the browser's default drop navigation.

When a desktop vault is active, pasting a `hex` annotation summary (`[hex-annotate … · … .hexannotation]`)
formats it into a heading paragraph, the capture's `contact-sheet.webp` copied into `assets/`, the
optional `Cropped to:` line and the timestamped observations as a nested bullet list. The Go
`ReadHexAnnotationImage` binding only reads the contact sheet of a direct `.hexannotation` bundle
under `%LocalAppData%\hex\annotations`; a web build or a desktop window without a vault pastes the
summary as plain text.

## Export format

Export produces one `.zip`:

```
devnote-2026-12-08.zip
├── devnote.json                 { format: "devnote", version: 1, exportedAt, notes }
├── primera-nota.md
└── otra-nota.md
```

Each note is Markdown with front matter, so it opens in any Markdown editor:

```md
---
id: 3f1c2f7a-...
title: "Primera nota: ¿qué?"
pinned: false
updated: 2026-12-08T12:00:00.000Z
---

The note body.
```

The file name is a slug of the title; `title` in front matter wins on import, so accents and
punctuation survive.

Import accepts a `.zip` or a single `.md`. It **merges**: notes whose `id` already exists are
skipped, notes without an `id` get a new one. Nothing is overwritten or deleted.

## Commands

```bash
pnpm install
pnpm dev        # http://localhost:3000
pnpm build      # static SPA bundle, prerendered shell, tsc --noEmit, then the PWA worker
pnpm typecheck
pnpm test       # vitest: unit tests + oracle laws
pnpm test:e2e   # Playwright browser tests against the production preview
pnpm preview    # serve the production build
```

`pnpm test:e2e` runs against `pnpm build`, never `pnpm dev`: the persisted writes, the chunk
split and the lazy editor only exist in the production bundle. A production-only bug once
stopped every write after the first because the build bundled `@tanstack/db` twice; see the
`@tanstack/db` note in `AGENTS.md`.

`pnpm dev` serves unbundled modules and is not a performance baseline. Measure
the production build with `pnpm build` and `pnpm preview` (Lighthouse included).

## Conventions

- Import ui-sdk components from their own entry (`@ui-sdk/solid/dialog`), never the package root.
- Keep `@ui-sdk/core`, `@tanstack/browser-db-sqlite-persistence` and `@journeyapps/wa-sqlite`
  out of Vite's dependency pre-bundling; all three rely on it (see `vite.config.ts`).
- Read `node_modules/@ui-sdk/solid/docs/llms.txt` before building UI. See `AGENTS.md`.
- Tests are excluded from `tsc`; run them with `pnpm test`.

## Verification

`pnpm test` runs two kinds of checks.

**Unit tests** pin behavior by example: Markdown round trips (front matter, CRLF, unclosed
delimiters, unknown keys), Markdown↔document conversion, zip export/import, note deletion, and the
workspace operations.

**Oracles** (`src/lib/*.oracle.test.ts`, `@tanstack/oracles` + `fast-check`) generate
histories against the real functions and judge them by law:

| Id | File | Promise |
| --- | --- | --- |
| `workspace.operations` | `workspace.oracle.test.ts` | open/activate/close/move/prune/normalize keep one pane, a live active pane, one tab per note, and each operation's own effect |
| `workspace.repair` | `workspace.oracle.test.ts` | any persisted JSON normalizes to a valid workspace, and normalizing it again changes nothing |
| `workspace.prune` | `workspace.oracle.test.ts` | pruning clears exactly the tabs of deleted notes and preserves the rest, the pane count and the active pane |
| `workspace.placement` | `workspace.oracle.test.ts` | a pane lives in exactly one column or floating place, columns trade, a tab opens a column, a detached tab floats |
| `workspace.boundaries` | `workspace.oracle.test.ts` | the splitter boundary is the sum of the columns before it, 0 before the first and the full width at the end |
| `workspace.new-column-width` | `workspace.oracle.test.ts` | the previewed right-edge column is exactly the one a tab move births, and 0 at the bound |
| `workspace.open-in-new-pane` | `workspace.oracle.test.ts` | opening in a new pane appends a column with just that note, moving it if it was open, and never clones it |
| `workspace.float-size` | `workspace.oracle.test.ts` | a floating pane keeps its resized size, stores it, and returns to it after a docking round trip |
| `workspace.column-fit` | `workspace.oracle.test.ts` | the repaired columns keep their proportions, and the first of the widest takes the rounding drift |
| `workspace.clamp` | `workspace.oracle.test.ts` | a floating pane never sits outside the viewport, a pane that fits does not move, and a bottom-pinned one lands on the viewport floor with its pin |
| `workspace.geometry` | `workspace.geometry.oracle.test.ts` | non-finite geometry is ignored and every finite split keeps whole percentages that add up to 100 |
| `workspace.floating-viewport` | `workspace.oracle.test.ts` | a panel on the viewport floor collapses onto it, restores upward from that edge, keeps its bar inside the viewport, and a drag to the floor pins it while a drag up unpins |
| `workspace.resize-edges` | `workspace.oracle.test.ts` | resizing from any side or corner moves only the named edges, keeps the panel inside the viewport and at least at the minimum size, and anchors a bottom-pinned panel to the floor |
| `sidebar-hint.focus-fit` | `sidebar-hint.oracle.test.ts` | the Focus mode pane renders a whole width at or above its minimum with no stored maximum, capped only by the canvas less the exit control's clearance on both sides, keeping a saved width that fits |
| `tab-pane.drops` | `tab-pane.oracle.test.ts` | reorder, tab drop, panel group, dock and empty-column fill do exactly what their destination promises |
| `database-reset` | `database-reset.oracle.test.ts` | a reset request is consumed once by the next load, deletes before opening, and a denied store neither records nor consumes one |
| `keymap` | `keymap.oracle.test.ts` | a saved keymap reads back as it was saved, and an unreadable store becomes the shipped keymap |
| `input.primary` | `input.oracle.test.ts` | only a primary press starts a drag or runs a command; a wheel press or second finger never does |
| `live-rows.mirror` | `use-live-rows.oracle.test.ts` | the rows accessor shows every row the collection holds through inserts, updates and deletes |
| `folders.reorder` | `folders.reorder.oracle.test.ts` | reordering one group keeps it dense, ignores ids outside it, and appends children a stale list forgot |
| `folders.writes` | `folders.writes.oracle.test.ts` | folder writes keep the forest acyclic, notes intact, and orders dense and unique |
| `note-tree.tree` | `note-tree.oracle.test.ts` | the expanded tree paints every row once, subtrees match `notesInFolder`, and collapsed folders hide only their subtree |
| `sidebar-tree.targets` | `sidebar-tree.oracle.test.ts` | Move to targets agree with the tree and adoption guard, labels are full paths, Root appears only when nested, and row keys ignore depth |
| `markdown.frontMatter` | `markdown.oracle.test.ts` | a note read back from Markdown is the same note (id, title, pin, updated) |
| `markdown.stability` | `markdown.oracle.test.ts` | a second pass through the editor's Markdown changes nothing |
| `markdown.legacy-body` | `markdown.oracle.test.ts` | a legacy Markdown body becomes a document, a document passes through, and garbage costs only the body |
| `markdown.raw-file` | `markdown.oracle.test.ts` | a raw Markdown file parses by its documented front matter, including ignored lines, unquoting and the date fallback |
| `markdown.constructs` | `markdown.oracle.test.ts` | every supported construct survives one pass through the editor |
| `editor.node-views` | `markdown.oracle.test.ts` | the node-view code block and image replace the plain extensions and nothing else |
| `export.round-trip` | `export.oracle.test.ts` | a vault survives a zip export and import with its identity, body, manifest, bare `.md` path and hidden folders ignored |
| `tab-drag.hint` | `tab-drag.oracle.test.ts` | the floating copy promises the drop that the release performs |
| `tab-drag.anchor` | `tab-drag.oracle.test.ts` | the copy is centered on the tab and hangs below the pointer |
| `tab-drag.boundary` | `tab-drag.oracle.test.ts` | the strip boundary maps a pointer to the insertion index the release uses |
| `pane-geometry.routing` | `pane-geometry.oracle.test.ts` | the pointer maps to the drop the view performs: strip, dock header, right edge, body or float |

Each property declares the states its law depends on and constructs a history that
enters them, and every driver records a production throw as an observation the law
rejects, so a crash is a failure rather than an unjudged gap.

`src/lib/notes-lifecycle.ts` wires deletion: `deleteNote` prunes the workspace before removing the
note, and is idempotent for a note that is not there. The sidebar asks first: one `createConfirm`
dialog in `src/components/notes-app.tsx` answers for the trash button and the row's menu item, and the delete
runs inside the confirming press. It must not run after the `await` the dialog returns: that lands in
the popup's close, where the collection can drop the publication that redraws the list, and the row
stays on screen until the next change or a reload.

Each oracle carries calibrations: a deliberately corrupted trace that the check must reject under the
named law. A passing suite therefore also proves the checks can fail.
