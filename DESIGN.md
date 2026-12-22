# Design system

Read this before building or changing UI. It records decisions this project has
already made, so a change extends them instead of picking its own.

## Surfaces

- **No rounded corners. `border-radius` is `0` everywhere. Do not declare one at all.**
  Why: the target look is ui-sdk's default, which is square. Rounding one surface at a time is what made the app read as two different design systems in the first place.
  <!-- 2026-12-09: "ya veo cosas con rounded y cosas sin rounded" -->
  <!-- 2026-12-10: "no quiero border rounded para nada" -->

- **Pin `--ui-radius: 0` at `:root`.**
  Why: ui-sdk already defaults to `0`; pinning it records the intent and keeps the app square if that default ever changes upstream. With it pinned, no `border-radius` declaration is needed anywhere.
  <!-- 2026-12-10: "Me gusta el estilo defecto de ui sdk" -->

- **Pin `--ui-overlay` dark at `:root`: `light-dark(oklch(0 0 0 / 0.32), oklch(0 0 0 / 0.6))`.**
  Why: ui-sdk's default scrim is `light-dark(white / 0.7, black / 0.7)`, and white at 70% over this app's white surface is invisible, so a modal floats without separating from the page. It is a theme variable, not a part's resting look, so pinning it keeps the primitive rule below intact.
  <!-- 2026-12-10: the settings dialog opened with no visible backdrop; browser computed oklch(1 0 0 / 0.7) -->

  `src/styles/tokens.test.ts` fails if the pin is removed, or if any scrim carrying ui-sdk's white
  `oklch(1 0 0 / 0.7)` default comes back.

- **Two radius tokens, and nothing else: `var(--radius-pill)` and `var(--radius-row)`.** `--radius-pill`
  stays pill vocabulary; `--radius-row` (`0.375rem`) is the note/folder tree row's hover and selected
  surface, matching the sidebar reference. Every other radius is forbidden: it would read as a box
  that failed to be square. Neither token can be derived from `--ui-radius`: with the base pinned to
  `0`, `calc(var(--ui-radius) * 999)` computes to `0px`, so the derivation is a silent no-op.
  <!-- 2026-12-10: "Excepto para una eventual pill" -->
  <!-- 2026-12-10: browser computed 0px on the derived pill; the rule was broken by construction -->
  <!-- 2026-12-16: "Podrias recrear esto?" (rounded tree selection reference) -->

  The check in `src/styles/tokens.test.ts` enforces the pinned `0`, no other rounded corner, and the
  two tokens as the only exceptions.


## Alignment

- **One page gutter, `--gutter` (`1rem`), owns the left edge of the app.** The notes panel, the pane
  header and the editor surface all take their inset from it, so the panel's toggle, labels and the note
  text sit on the same vertical line. The tab title lost its own step for the same reason: it starts
  exactly where the note text does.
  Why: a control or title with a private inset sits off every line under it and the page reads as two
  grids. The pane's 1px edge is painted inset rather than declared as a layout border, so it draws the
  same frame without offsetting the header or editor; the collapsed logo toggle keeps the exact `x`/`y`
  it had in the sidebar instead of moving a pixel. The editor surface pads `--gutter` on all four sides
  like the page's start edge: a code block's frame ends on the same inset instead of running into the
  splitter, and the sticky header's negative `top` still equals that top gutter. `src/styles/layout.test.ts` holds it.
  <!-- 2026-12-13: "alinear header con los distintos padding para que los titulos e iconos esten bien alineados" -->
  <!-- 2026-12-16: "El codeblock queda como por fuera del espacio dedicado a tiptap." -->

- **The icon control is pulled back by its own inset.** A `2rem` box around its icon carries `0.5rem`
  on each side, so `.panel-leading` shifts the sidebar cluster by `-0.5rem` and `.pane-panel-toggle`
  shifts the collapsed logo toggle in the pane header by the same, landing the control on the gutter.
  Why: aligning the box leaves the visible control inside every text line it is supposed to answer to.
  The startup shell paints the same leading cluster with the single square logo control (the real
  wordmark inside it) before the icons load, so the swap to the real toggle never changes the row's
  height or the logo's position.

- **Gaps follow a hierarchy: `0.5rem` inside a pair, `0.75rem` between controls, `1rem` between
  groups.** The square logo toggle is the identity; the view tabs form the row's navigation; the
  actions sit at the right end of the same row. Collapsed, the logo moves into the pane header
  beside the note tabs; `.pane-panel-toggle`'s `0.75rem` end margin, together with the header's
  `0.5rem` gap and the strip's `-0.25rem` pull-back, keeps that `1rem` between the logo and the
  tabs instead of the quarter-rem that glued them to the identity switch.
  Why: one gap for everything flattens the row, so identity, views and actions read as peers.
  <!-- 2026-12-13: same request; the header had 0.5rem, 0.75rem and 1rem with no rule -->
  <!-- 2026-12-16: "dale un poco mas de aire a la derecha del logo devnote" -->

  `src/styles/layout.test.ts` fails if the gutter is not `1rem`, if the panel, pane header or editor
  stops using it, or if the icon's inset or the tab title's flush start goes away.

## Identity

- **The sidebar's identity is the square Devnote logo toggle.** `src/components/logo.tsx` inlines
  `src/assets/devnote-logo.svg`, the stacked DEV/NOTE mark the Livestore app draws, inside a `2rem`
  borderless square `.panel-logo-toggle` (the logo itself a `1.75rem` square box) at the start of the
  panel row, keeping only its background and `2rem` hit area.
  The logo is the control that opens and closes the notes panel: hovering on a fine pointer or focusing
  it swaps the wordmark for the `panel-left` icon in the same square (opacity on the motion tokens);
  the logo stays the resting face. There is no `<h1>` wrapper: the button carries `aria-label="Notes
  panel"` and the SVG keeps `role="img" aria-label="Devnote"` for a screen reader.
  Why: both apps are the same product and the wordmark is what identifies it; folding the panel toggle
  into the mark gives the identity one square control instead of a toggle beside a separate logo.
  <!-- 2026-12-13: "trae el logo de devnote que usamos en devnotelibestore para reemplazarlo en el header" -->
  <!-- 2026-12-14: "Que el logo devnote sea el que active o desactive el sidebar. El logo tiene que ser cuadrado. Cuando hago hover sobre el logo aparece el icon de sidebar" -->

  It is inlined rather than fetched as an image so the panel paints with the app instead of after one
  more request, and it lives outside `icons.yaml` because it is a copied brand asset, not a drawn glyph.

## Shell

- **The notes panel can be hidden, and hiding it drops its track.** `COLLAPSED_SHELL_STYLE`
  (`src/lib/sidebar-hint.ts`) rewrites the grid to one full-height `canvas` row, and the startup shell
  paints that same grid, so closing and reopening never leaves a dead gutter beside the canvas and never
  moves it. While collapsed the sidebar splitter is not rendered and the same single master toggle (the
  square Devnote logo) moves from the panel row into the main docked pane's header (`mainPane`); only
  one `notes-toggle` exists.
  Why: an empty column reads as a broken layout; the canvas owns the whole width instead, and the pane
  header is the fixed chrome that keeps the way back in reach.
  <!-- 2026-12-12: "Que el abrir o cerrar el panel con el listado de notas, este como icono a la header izquierda antes de devnote" -->

- **On stacked widths the notes panel is an offcanvas drawer and the canvas owns one pane.** At or
  below `STACK_BELOW` (`960px`) the panel is a controlled ui-sdk `Drawer` (`side="start"`, backdrop,
  focus trap and inert page) holding the same sidebar markup; its open state is transient, starts
  closed and never writes the desktop `collapsed` hint. The single Devnote logo toggle is pinned fixed
  to the window's bottom-left corner (`.mobile-logo`, `left: 0; bottom: 0`, `z-index` 100) while the
  drawer is closed — within thumb reach instead of the top pane header — and sits in the panel row
  while open; stacked Focus uses that same bottom-left toggle instead of the desktop top-left logo,
  so there are never two `notes-toggle` controls and the active header reserves no logo box. Backdrop
  press, Escape, swipe, the panel's close `×` and navigation that reveals canvas content (a note,
  vault file, open-all, new note, Settings/Search, saved-workspace switch) close it, and crossing
  the breakpoint closes it. The startup shell paints the same full-height canvas with the same
  fixed bottom-left ghost. Stacked shows only
  the active pane, filling the canvas; inactive panes stay mounted so their editors keep undo,
  cursor and scroll. When there is more than one pane, the active header carries a `workspaces`
  pane-switcher with a default anchored popover menu: a radio group listing each pane by number and
  active note title, with the active pane checked through `MenuRadioItem`/`MenuItemIndicator`, and
  choosing a pane activates it and closes the menu. Stacked disables pane/tab drag, resize, minimize and floating
  geometry and hides the tab menu's Float item; the saved column/floating layout returns when wide.
  Why: an offcanvas panel gives the one visible pane the full screen, and stacking panes one below
  the other spends the phone's height on chrome and leaves neither editor comfortable to read.
  <!-- 2026-12-20: "la version mobile deberia tener un layouts que el sidebar aparece offcanvas" / "Tampoco esta resuelto como hacemos con las multiples panes. Pero que se abra una abajo de la otra no resulta del todo ideal." -->
  <!-- 2026-12-22: "Por ahora vamos a poner un boton en mobile, fixed left bottom 0 para abrir el sidebar sin que llevar el dedo hasta arriba de todo" -->

- **The stacked drawer opens from the logo toggle only; there is no edge-swipe opener.** The earlier
  left-edge swipe state machine, its document-level non-passive touch listeners, the shell's
  `overscroll-behavior-x: none`, the drawer's `preventEdgeSwipe` and the menu's `canHold` gate were
  removed: the gesture fought vertical scroll, text selection and the OS edge navigation, and did not
  feel reliable on the phones it targeted (on Chrome mobile the gesture often triggers browser back).
  The fixed bottom-left `notes-toggle` on stacked remains the single opener, with the drawer's own
  dismissal paths (backdrop, Escape, close control, navigation and ui-sdk swipe) intact.
  Why: opening the panel should not compete with the platform's own edge gestures or the note editor;
  an explicit control is predictable and works on every device.
  <!-- 2026-12-20: "saquemos la logica del swipe para abrir el sidebar. No esta funcionando correctamente." -->

- **The stacked drawer keeps its own surface over the gap a drag past the open edge opens.** ui-sdk
  paints a `drawer-content::after` rail (`6rem` wide at `right: 100%`, `background: inherit`) for that
  gap; `.sidebar-drawer` keeps `overflow: visible` so the rail is not clipped, while the aside still
  scrolls itself. The ui-sdk swipe toward the closed edge stays enabled and dismisses the drawer.
  Why: clipping the content cut the rail off and the strip exposed the pane and backdrop behind the
  shifted panel while the finger dragged. `src/styles/layout.test.ts` holds the rule and
  `e2e/mobile-sidebar.spec.ts` measures the covered strip during a drag and the swipe close.
  <!-- 2026-12-21: "El sidebar en mobile se puede hacer un swipe para cerrarla. Si lo arrastro hacia la derecha aparece un espacio. Me gusta que haya un swipe para cerrar." -->

- **Storage durability has no shell chrome.** `ensurePersistentStorage()` resolves asynchronously and its
  answer is the copy in Settings › Data & Storage; `Home` passes that signal through to the dialog and no header
  renders it. The shell has no top bar and no badge, so nothing above the panel can grow or shift when
  the answer lands.

- **The startup shell may only paint boxes the loaded app will fill with the same measure.** Its panel
  rows reserve the single square logo control with the real wordmark inside it, the saved-workspaces
  selector and the two panel actions in the top row, and the two view tabs plus note search in the
  saved order on the list row, using the real controls' boxes, so the swap never
  changes the row's height or the panel's width; anything that guesses a different measure makes the
  swap read as a jump. The canvas reserves the loaded app's single active empty pane: the same frame,
  the same `3rem` header height even with no tabs (a tab's own height plus the header's padding and
  edge), the centered `New note`, `Search notes` and `Settings` buttons (their labels keep the real
  measures while hidden), the collapsed desktop shell's header carrying the same `2rem` logo toggle,
  and stacked's fixed bottom-left mobile toggle ghost; the status line says `Loading notes…`,
  measured to the same 112.5px slot as `ready · 0 notes`. A small inline script in the shell applies the saved
  hint (layout, width, collapse, stacked flag, tab order, view and language) while the prerendered markup is
  parsed, before the first frame.
  `src/styles/layout.test.ts` holds the gutter, the leading cluster's inset and the logo measure;
  `src/styles/panel-tabs.test.ts` holds the ghost row; `src/styles/skeleton.test.ts` holds the pane
  frame, the empty button and the hint script.

- **The shell has one base layout and Focus mode.** The base rule is one row (`sidebar shell-handle
  canvas`) with the notes panel on the left; `Focus` keeps that shell and shows only the active pane,
  centered in the canvas between two equal gutters with a symmetric splitter on each side. Entering
  Focus collapses the notes panel (`collapsed` in the hint becomes true), so the canvas takes the
  window; the pinned logo can still reopen it. Entering Focus stores whether the sidebar was open in
  `focusSidebarOpen`; leaving Focus restores that state, and toggling the panel while focused updates
  the remembered answer. Dragging either splitter changes the pane's width by
  twice the travel from the center, so both sides move equally and the pane stays centered; the width
  is `focusWidth` in the same hint, so the first paint reserves the same box. `focusWidth` has a
  minimum (`320`) and no stored maximum; only the measured canvas bounds it. The centered pane also
  accounts for the exit control on the right: `FOCUS_EXIT_CLEARANCE` (48px: 2rem button + 0.5rem edge
  offset + 0.5rem gap) keeps that band clear on both sides, so the pane never extends under the
  top-right `×` and never exceeds the canvas less `96px`. The layout choice is a view preference in
  the startup hint, and Settings › Workspace offers a single ui-sdk `Toggle` (`Focus mode`, default
  look) rather than a layout picker. The way out of Focus mode is the `×` control pinned fixed to the
  window's top-right corner (`.focus-exit`, `top`/`right` `0.5rem`, `z-index` 100), above every pane
  and floating panel; pressing it returns to the base shell. The Devnote logo toggle is pinned fixed
  to the top-left corner (`.focus-logo`, `top`/`left` `0.5rem`, `z-index` 100) and mounted once in
  Focus mode: the open sidebar keeps its `2rem` `.panel-logo-spacer` slot and the pane header omits
  its header toggle, so the logo stays at that corner even when the panel is collapsed. Stacked Focus
  instead uses the bottom-left `.mobile-logo` toggle and drops the header spacer. The earlier
  `Notes right`, `Three panes` and `Notes on top` modes are retired: their saved hints fall back to
  the base shell.
  Why: Focus mode is a centered canvas view over the one shell, not a separate grid; closing the
  sidebar on entry gives the pane the whole window while the pinned logo keeps the panel one press
  away, and the only width limit is the clearance the exit control needs.
  <!-- 2026-12-13: "En Settings Workspace ... Agreguemos uno para distintos layouts. Al menos 3." -->
  <!-- 2026-12-14: "quita el notes on top / crea un modo de 3 panes, una central mas grande en el medio" -->
  <!-- 2026-12-15: "Vamos a crear un modo focus o zen. Es un modo donde tengo un solo activo en el medio un panel. Puedo arrastrarlo simetricamente, muevo el spliiter y se mueven ambos equitativamente." -->
  <!-- 2026-12-15: "Que quede solo el modo focus. Una vez dentro no tengo forma de salir. La cruz deberia de cerrar modo focus deberia estar arriba de todo a la derecha." -->
  <!-- 2026-12-15: "Que el panel en modo focus considere que tiene un boton de cerrar a la derecha. Que no llegue a estar abajo de ese cerrar" -->
  <!-- 2026-12-15: "en modo focus el logo queda arriba de todo a la izquierda" -->
  <!-- 2026-12-16: "QUe el modo focus cierre el sidebar al activarse. Saquemosle el max width que tiene el pane en modo focus. Solo quiero el minimo espacio necesario para que no pise la x de cerrar modo focus" -->

  `src/styles/layout.test.ts` holds the shell geometry, the panel's single gutter and the narrow rule
  that wins over a chosen layout; `src/lib/sidebar-hint.test.ts` holds the hint and the templates;
  `src/lib/workspace.test.ts` holds the three-pane preset.

## Motion

- **Extend `--ease-*` and `--duration-*` from `src/styles/app.css`. Never write a `cubic-bezier()` or a bare `ms` inline.**
  Why: *inferred* — a parallel curve is invisible in code review and drifts from the rest of the UI.
  <!-- 2026-12-09: "dale" (approving the motion token scale) -->

- **`ease-in` is never used.** It delays the first frame, which is the frame people watch. Use `--ease-out` for anything entering or reacting, `--ease-in-out` for movement across the screen, `--ease` for hover and color changes.
  <!-- 2026-12-09: part of the approved token scale -->

  The scale, with the purpose each rung exists for. A rung with no consumer yet is declared vocabulary: reach for it instead of writing a literal.

  | Token | Value | Purpose |
  | --- | --- | --- |
  | `--ease` | `cubic-bezier(0.25, 0.1, 0.25, 1)` | hover and colour changes |
  | `--ease-out` | `cubic-bezier(0.23, 1, 0.32, 1)` | anything entering or reacting — the default |
  | `--ease-in-out` | `cubic-bezier(0.77, 0, 0.175, 1)` | an element moving across the screen |
  | `--ease-drawer` | `cubic-bezier(0.32, 0.72, 0, 1)` | a drawer or sheet sliding in |
  | `--duration-press` | 120 ms | press feedback on a control we own |
  | `--duration-quick` | 150 ms | exits, and small state changes |
  | `--duration-ui` | 200 ms | dropdowns, popovers, and dialogs |
  | `--duration-overlay` | 300 ms | a drawer or sheet that crosses the screen |

- **Duration follows travel distance, not the element's category.** A centered dialog that scales from `0.96` covers almost no distance, so it stays at `--duration-ui` (200 ms). A drawer that slides a full screen takes `--duration-overlay` (300 ms).
  Why: modals are allowed 200–500 ms, and the faster end of that range reads as more responsive. The longer value has to be earned by distance, not by the surface being an overlay.
  <!-- 2026-12-10: dialog duration reviewed against the modal range; 200 ms kept -->

  `src/styles/motion.test.ts` holds the scale: it fails if a rung disappears, if a raw duration or curve appears outside these definitions, if `ease-in` appears, or if anything animates with `transition: all`.

- **Reduced motion removes movement, not feedback.** Gate the mechanism itself, keep opacity and colour transitions. Do not blanket-zero every duration.
  <!-- 2026-12-09: part of the approved token scale -->

## Components

- **ui-sdk primitives keep their default appearance. Do not change the resting look: no radius, background, border colour, shadow, colour, font weight or transform on a `[data-slot=...]` selector.**
  Why: the default is the target look. Overriding a primitive one property at a time is how the app drifts into two design systems, which is the problem the radius rules above exist to fix.
  <!-- 2026-12-10: "Me gusta el estilo defecto de ui sdk" -->
  <!-- 2026-12-10: "que quede ui sdk default" -->

- **Animate a popup through its own state hooks: `data-starting-style` and `data-ending-style`. Animate only `opacity` and `scale`/`transform` there, with the motion tokens.**
  Why: those attributes are the hook ui-sdk documents for entry and exit, and the element stays mounted until the exit finishes. Motion on the resting selector would animate a component while it sits idle, which is the thing the rule above forbids.
  <!-- 2026-12-10: the settings dialog animates its entry and exit this way -->

  `src/styles/tokens.test.ts` enforces the split: a resting part may not take appearance properties or motion, and a state selector may take only opacity and transform.

- **The notes panel's chrome is two rows: the identity control and the panel's own actions above, the
  list controls and the store status below.** The top row starts with the square Devnote logo toggle
  and ends with the saved-workspaces selector, Settings and the panel's close on the right, the close
  outermost, with the selector directly beside Settings. The list row holds All notes, Pinned and the
  note-search action on the panel gutter, with the status line pushed to its right end by
  `justify-content: space-between`. The saved-workspaces selector belongs with the panel's own chrome,
  next to Settings: the list controls sit in their own hierarchy, separate from the identity and from
  the selector, Settings and the close.
  A tab is a `2rem` square with an `aria-label` and no close control: both views always exist, so a drag
  changes their order and nothing else. The order and the current view are view preferences kept with
  the panel's width in the startup hint, and the startup shell paints both rows in the same order and
  measure. The current tab takes `--ink` on its glyph and border, the state the pane's active tab
  already uses. The Pinned view filters the same live list, and the status line stays in both. The two
  rows close the sidebar's gutter inset to `0.5rem`, the pane header's own, so the panel's chrome sits on
  the line of the note tabs and their close; the leading cluster and the list row pull back by `-0.5rem`
  for their first controls, and both rows keep the same `0.5rem` inline-end inset, so the close and the
  status line end on one line inside the panel's edge. Settings is the cog glyph, the panel's close the `×`, and the
  saved-workspaces selector sits as a `2rem` square in the top row beside Settings with the drawn
  `workspaces` icon whose menu lists the saved workspaces and `Save current view…` (opens
  Settings › Workspace). The two view controls and note search drag together to reorder the row; the
  order is part of the same `devnote:sidebar` hint (`tabs`, where `search` is a `PanelItem`, and a
  retired `workspaces` entry is dropped), and an older hint appends the missing controls in default
  order. With the panel collapsed, right-clicking or hovering the logo opens a vertical `Menu` aligned
  under the logo with those icon actions (search, saved workspaces with its saved-view submenu,
  settings), workspaces stacked directly above settings; hover opens without focus and closes once the
  pointer leaves the logo and menu, while the panel is open the logo keeps the native context menu. New
  folder is no longer a panel button; it stays on the blank list's context menu and `New subfolder` on
  a folder's own menu.
  Why: the panel's chrome was a second header, and the two views and search are the only questions
  people ask of the list. A tab that can be closed would be a mode the list can enter and never leave.
  The saved-workspaces selector switches the whole view, so it belongs beside Settings in the panel's
  own chrome instead of travelling with the list tabs; folders are structure created where the list
  is, and the status belongs on that row because it answers the list, not the panel.
  <!-- 2026-12-13: "Tambien tenga pestañas. Pero van a ser de un solo icono. No se pueden cerrar con x pero si reordenar. Ahi van a ir a la izquierda un icono para ver el listado de notas otro de pinned. A la derecha justify between va a ir el settings solo icono." -->
  <!-- 2026-12-13: "Move el cerrar a la derecha del settings. Modifica el settings por un cog." / "Que las pestañas queden alineadas con las pestañas de notas y su cerrar" -->
  <!-- 2026-12-14: "Ahora new folder, pinned y list vayan en una jerarquia distinta al logo, settings y sidebar close" -->
  <!-- 2026-12-21: "Fíjate este padding." (hex annotate, panel close in the stacked drawer) -->
  <!-- 2026-12-14: "ready · 3 notes va en la misma fila que los botones de ver lista, pinned o add folder. Los iconos a la izq y el texto a la derecha j between" -->
  <!-- 2026-12-16: "si hago boton derecho en el logo cuando el sidebar esta apagado ... El de workscape que vaya a la izqu de settings ... El de la busqueda de notas es draggeable como pinned. Solo cuando el sidebar este apagado" -->
  <!-- 2026-12-16: "que queden posicionados uno debajo del otro en vertical alineado al logo devnote" -->
  <!-- 2026-12-16: "que se abra en hover tambien" -->
  <!-- 2026-12-18: "Quiero mover el boton de cambiar el workspace al lado del de settings. Cuando el sidebar esa abierto" -->

- **The Devnote logo toggle is the panel's master control, and never has two mounts.** Expanded, the
  `2rem` square logo sits first in the panel's own row; collapsed, the same square logo control moves
  into the main docked pane's header (`mainPane`), with the pane gutter's pull-back. Hovering it on a
  fine pointer or focusing it swaps the resting wordmark for the `panel-left` icon in the same square.
  Across the collapse the hover face carries to the remounted control only while the pointer is still
  over its box, snapping without the enter transition; a remount away from the pointer keeps the resting
  logo. Its label stays "Notes panel" while the tooltip names the action ("Show notes panel" / "Hide notes
  panel"), and the pressed state carries open/closed, the way the pin carries its own. The compact `×`
  at the row's right end (after the saved-workspaces selector and Settings) stays as a second, nearby close.
  Why: panel visibility belongs with the panel's identity control, and the pane header is the one piece
  of fixed chrome left when the sidebar is hidden.
  <!-- 2026-12-12: "Que el abrir o cerrar el panel con el listado de notas, este como icono a la header izquierda antes de devnote" -->

- **The notes panel's status line is secondary text, not a card: the store's own state word, then the
  note count.** It takes `.hint`'s muted tone and the panel's gutter, and wears no frame, no fill, no
  shape and no rule above it. The word is the visible state and the only colour the line spends: it
  takes `--warning` when the store refuses (`error`, `crashed`), and stays muted for `ready` and the
  still-coming states, so a healthy panel is all secondary text and nothing is painted green to say
  "fine". The count reads `1 note` / `5 notes` in tabular numerals, and a visually hidden sentence
  spells out what the store's own word means. The line shares the list row, on its right end, and keeps
  the slot the startup shell paints its "loading" hint in, at the same width.
  Why: the line printed raw store vocabulary — `ready · 5 notes` — with nothing to read at a glance and
  a count that jittered as notes arrived; the square mark that first answered it was itself the noise
  the panel was trying to lose, so the word carries the state and its one colour.
  <!-- 2026-12-13: "mejorar el listado de ready · 5 notes ... que quede lindo y usable, sin tantos bordes" -->
  <!-- 2026-12-13: "Sacale los dos cuadraditos, en cada item y al lado del ready · 5 notes" -->

  `src/styles/tokens.test.ts` holds it: no frame, no mark, the warning colour on the word when it
  refuses, a tabular count, the plural and the hidden meaning.

- **An icon is drawn with `draw-icons` from `icons.yaml` and rendered through `<Icon name="…" />`.**
  `src/components/icons/source/` is the truth and `src/components/icons/*.svg` is built from it. The DNA
  matches ui-sdk's own glyphs — 24 grid, stroke 2, square caps, sharp corners — because that is what its
  buttons are drawn for, and the pair sits in the same row. An icon-only control keeps its `aria-label`
  (it also squares the ui-sdk button) and is wrapped in `<Tooltip>`: the tooltip is its description, so
  never also set `title`, which would show a second, native tooltip. The one hand-rolled exception is
  the tab close, which is not a ui-sdk part and sizes its own glyph.
  Why: a word inside a 32 px control reads as a box of text; the icon says the same thing in the space
  the row has.
  <!-- 2026-12-11: "Reemplaza por iconos las palabras, pin, delete, move, close, minimize." -->

- **A pinned note is painted on the pin glyph, never on the row.** When a note is pinned its
  pushpin fills in, and the row itself wears no frame at all (see the note list rule below), so
  there is no container to redraw. The pin and trash controls are small (`1.5rem`) borderless glyph
  buttons in `.note-actions`, hidden at rest and revealed on row hover or focus-within; on touch they
  stay out of hit testing and the row menu carries Pin/Unpin and Delete.
  Why: a border around the whole row emphasises the container instead of the action that changed, and
  it competes with the title for attention the pressed control already owns.
  <!-- 2026-12-12: "cuando esta pin que se pinte el icono en lugar de ponerle un borde a todo el item del listado de notas" -->

  `src/styles/tokens.test.ts` fails if a pinned selector frames the row, or if the glyph stops filling.

- **A control that reads as a name stays hand-rolled: `.note-title`, its inline rename field, the pane
  tab and the pane tab's rename field.**
  They reset to bare text because a ui-sdk Button always renders a box, and a title has to read as a
  label inside its row. They keep only a focus ring, plus the accent on the current item — behaviour
  rather than chrome.
  Why: a boxed button as the title of every note reads as an action instead of a name, and the row
  already carries the actions on the right.
  <!-- 2026-12-10: audit listed it as the last hand-written control; resolved as an exception -->
  <!-- 2026-12-10: the pane tab strip joins the same class (labels, not actions) -->

- **A tab is as wide as its name needs, and the strip spaces tabs apart.** There is no minimum width:
  a short title does not stretch to a measure of its own. `0.5rem` separates one tab from the next, so
  the close of a tab reads as its own control instead of a divider before the next name. The tab carries
  `0.25rem` of its own inset on both sides, so its surface has air around the name; the strip pulls back
  by that same step (`margin-inline-start: -0.25rem`), so the first name still starts on the gutter where
  the note text does. The underline owns that air. The name may grow to `12rem` and then truncates, and
  its tooltip says the full name and what a drag does. The tab's text and close are centred on the
  strip's height.
  Why: after the minimum measure was removed, the old `0.125rem` strip gap put a tab's × closer to the
  next name than to its own, and the strip read as one run of words; without a left inset the hover
  surface sat flush against the first letter. Same air inside the pair, more space between controls.
  <!-- 2026-12-11: "dale un minimo de ancho a cada pestaña para que tenga mas aire entre el nombre y el cerrar" -->
  <!-- 2026-12-14: the minimum measure was removed; the gap and the tooltip carry the air now -->
  <!-- 2026-12-14: "Le falta un poco de padding left a la pestaña, porque el fondo queda pegado a la primera letra" -->

  A double press on the tab's name opens the same inline rename field the tab menu opens, and the field
  takes the focus. `src/styles/panes.test.ts` holds the measure, the double press and the tooltips.

- **A tab strip has no cap, ends with a quiet `+` when it holds tabs, and closing its last tab closes
  its pane.** Opening a note appends to the strip; the `+` (`data-testid="new-tab"`,
  `aria-label="New note"`, wrapped in a `Tooltip`) calls `onCreateNote(paneId)`, so the note lands in
  that pane, and its `order: 1` keeps the drag end-insertion line right before it. Its hit box is
  `1.25rem` like the close's, with a `0.875rem` mark, no border or background. An empty pane has no `+`
  because its centered `New note` button already asks for one. Closing the last tab of any pane closes
  that pane and its column; when it was the only pane, the workspace resets to one fresh empty docked
  pane.
  Why: the cap used to silently replace the active tab, and the strip offered no way to start another
  note without leaving it; the last tab is the pane's only content in a floating panel, so it goes with
  the pane.
  <!-- 2026-12-16: "Si cierro y no quedan pestañas se cierra el pane" -->
  <!-- 2026-12-16: "Al final de cada grupo de pestaña, pero al ladigo agrega un + para crear una nueva nota" -->

- **An empty pane offers the app's common buttons in a centered, equal-width stack: New note,
  Search notes, Settings.** Each is ui-sdk's `Button`, stretched to a fixed `12rem` measure
  (`max-width: calc(100% - 2 * var(--gutter))`) so the startup shell's ghost frames keep the same
  boxes once the live keymap's shortcuts arrive. The three sit at `opacity: 0.7`, and each carries a
  plain `BindingHint` for its command (`note.new`, `note.find`, `settings.open`) in the mono face at
  `0.6` further opacity, so a short chord reads beside the label without becoming another keycap row.
  `.pane-empty` / `.pane-empty-action` add no other chrome of their own: `flex: none`, no local
  frame, colour or type. New note creates a note in that pane, Search notes opens the notes palette,
  and Settings opens the settings dialog.
  Why: from an empty pane the user can start writing, find an existing note or change settings without
  hunting the sidebar or the command palette, while every control stays quiet until looked at and
  says which keys reach it.
  <!-- 2026-12-13: "que el new note cuando no hay nada seleccionado sea mas bien un boton centrado mas que un boton gigante" -->
  <!-- 2026-12-13: "Que no tenga border dotted, que tenga border foreground" -->
  <!-- 2026-12-14: "Que solo sea un boton comun de 'new note'" — the local frame and the hint line are gone; the common button took their place -->
  <!-- 2026-12-16: "Abajo del boton de nueva nota. Que aparezca un boton search notes" / "abajo otro boton de settings" -->

  `src/styles/panes.test.ts` holds it.

- **The note body is one context-menu area, and it is the editor's menu: there is no persistent toolbar.**
  A right-click in a note (or Shift+F10 from the editor) opens the ui-sdk menu at the pointer:
  `Format >` (marks), `Paragraph >` (blocks), `Insert >` (image, table, horizontal rule), then `Paste`, `Copy`
  and `Paste as plain text`. Each item that has an editor binding shows its shortcut hint through
  ui-sdk (`mod+b`, `mod+i`, `mod+shift+s`, `mod+e`, `mod+alt+0..3`, `mod+shift+8/7`, `mod+shift+b`,
  `mod+alt+c`, and the clipboard's `mod+v/c/shift+v`); actions without a Tiptap binding show none.
  The data menu sets `itemShortcuts={false}`, so the hints are display-only: Tiptap's keymap and the
  browser own those keys, and a closed menu mounted per pane never registers them globally. The
  caret first moves to the pointed position, unless the point is inside the selection, so a mark
  applies where it was asked for and `Copy` still sees the selected text. A
  tab's own menu owns its Rename, its Move to the main pane and its Open in a new pane, Float while the
  pane is docked, Close, Close all other tabs and Close tabs to the right; the header keeps only the panel's own controls
  (tabs and, on a floating panel, Minimize), never a control that closes the whole pane.
  Why: the actions belong to the text they act on, and a toolbar row would spend a line of the note's
  width on controls used in bursts; the header is the floating panel's chrome, which moves and
  minimizes it. A tab is the thing that moves between columns, so its move reads better under the tab
  than in a header button that guessed which tab was meant.
  <!-- 2026-12-11: "remove el insert image y que este en un contextual menu" -->
  <!-- 2026-12-13: "hacer que la toolbar este dentro de un contextual menu dentro del tiptap" / "Format > Paragrah > Insert > paste copy paste as plain text" -->
  <!-- 2026-12-16: "Vamos a sacar el boton de cerrar panes enteras" -->

- **A table belongs to the note's text column, not to a second design.** Tiptap's table nodes render
  as a `.tableWrapper` that scrolls wide tables sideways instead of widening the pane, a square grid of
  `1px solid var(--line)` cells, and a header row tinted with `color-mix(in oklch, var(--ink) 4%,
  transparent)`; a selected cell takes the 9% mix. Cell paragraphs carry no margin, so a row is its text,
  not a paragraph box. Columns resize by dragging the right edge of a cell: the pointer turns into
  `col-resize`, the `.column-resize-handle` marks the border with `var(--accent)`, and the width lives
  in each cell's `colwidth` (the table scrolls among its columns when it outgrows the wrapper).
  A cell range (`CellSelection`) keeps the text at `var(--ink)`: ProseMirror hides the native
  selection while the cells paint the selected surface, so the app `::selection` colour must not turn
  one cell's letters surface-coloured on the grey mix. `Insert > Table` creates a 3x3 table with one
  header row and column alignment follows GFM (`:---`, `:---:`, `---:`), which `markdown.test.ts`
  keeps; the table's style lives in `src/styles/app.css` under `.ProseMirror`.
  Why: the note is the same document whether it holds paragraphs, code or a grid, so the grid reads
  with the same line and ink tokens and no rounded corners; scrolling inside the wrapper keeps a wide
  table from pushing the editor's splitter or pane body. The stock Markdown renderer pads a table with
  surrounding newlines, so `TableNode` trims them and blocks join with the manager's one blank line.
  <!-- 2026-12-16: "Tenemos para agregar el soporte para tiptap tablas" -->

- **A code block's header carries its file name, its copy action and its language.**
  The name is editable on its basename only; a non-editable suffix prints the extension the selected
  language maps to (`main` + `.ts` reads `main.ts`, no basename reads `snippet.txt`), and a language
  with no natural extension falls back to `txt`. The field commits on blur/Enter from a local draft,
  never per keystroke, and the fence's info string carries the displayed name (`title="main.ts"`) so it
  survives export/import. The ui-sdk `Combobox` is a value trigger that opens a search popover:
  `ComboboxTrigger` shows the current language, the `ComboboxInput` lives inside `ComboboxContent`
  above the scrolling list (cleared on each open), `autoHighlight` lets Enter choose the first
  match, and the active language is marked with a `ComboboxItemIndicator` check. Desktop anchors the
  popover and caps the list at `18rem`; small touch screens use `presentation="auto"` as a bottom
  sheet with a bounded height and the input in its header. `modal={false}` keeps the page non-inert
  (an inert page rebuilds the editor node view and closes the picker) and the content renders into
  `document.body` so ProseMirror never sees the popup DOM. Choosing one writes the node's
  `language`, which Markdown reads and writes as the fence name (Plain text means no fence name at
  all, never ```` ```plaintext ````); closing without choosing returns focus to the trigger. An
  icon-only copy control (`aria-label` and a `Tooltip`) sits before the language control: it writes
  the block's exact text and answers on its own wrapper (`data-copied`) by swapping its copy glyph
  for a check for a couple of seconds, then returns the focus to the editor. The header is sticky to the editor surface's scrollport, so a long
  block never scrolls its name, copy and language away.
  Highlighting is TanStack Highlight's synchronous tokenizer, painted as `th-*` inline decorations from
  the block's own text — view-only, never stored; the syntax hues are the package's GitHub light/dark
  pair as `--th-*` variables, so the tokens follow `prefers-color-scheme`. The block's own plane and its
  base text are not theme values: they are `--surface` and `--ink`, the app's tokens, because a surface
  and a foreground are UI colours and the highlighter only paints syntax. The package's own
  `--th-background` and `--th-token` are not copied. The two elements follow the plane: `pre` and `code`
  paint no fill of their own, and `.code-block code` gives ui-sdk's inline `code` chip back its
  `--ui-muted` fill and padding, so the code is the block's text on the block's surface — unlayered
  rules win over the `components` layer, which is what makes that possible.
  Why: the language is a property of the block, not of the app, so its controls belong inside the
  block, and the extension is derived from that language so the name never repeats it. The language is
  chosen by typing because two letters find it faster than scanning two dozen labels. A decoration
  leaves `Note.body` untouched, so a highlight can never change what is saved or exported, and one
  state attribute carries the copy confirmation instead of a second glyph. Copying the theme's surface
  gave the app a second white and, in the dark scheme, a GitHub panel (#0d1117, #c9d1d9) on a surface
  that is #121212/#f2f2f2: a code block that belonged to the highlighter instead of the note.
  <!-- 2026-12-13: "Tambien me gustaria usar syntax highlight de tanstack" / answer to the selector question: "Selector dentro del bloque" -->
  <!-- 2026-12-13: "agregarle a cada codeblock, un title. Me gustaria que al final del nombre tome la extension utilizada. Agrega un copy to clipboard y un combobox para seleccionar lenguajes" -->
  <!-- 2026-12-14: "El codeblock tiene un fondo el codigo que esta fuera del sistema de diseño de tokens de colores. En especial background y foreground" -->
  <!-- 2026-12-21: "El comportamiento de [Image 1] es raro que ocupe tanto. Tampoco me gusta que sea un input en lugar de un trigger con el valor. Que sea mas un combobox pero con el serach dentro del popcontent. Probemos como seaia con el presentacional en mobile" -->

  `src/styles/tokens.test.ts` holds it: the block's background and colour, the sticky header's surface,
  the plain token, and the absence of a copied `--th-background`/`--th-token`.


- **A row of the note list is its own context area, and its rename is inline.** A right-click on the row
  opens that note's menu: Open, Open in a new pane, Rename, Pin/Unpin, Move to and Delete (the same
  question the trash button asks). Rename swaps the title for a bare field in place and keeps the draft local; the note is
  written when the field loses focus — Enter and Escape both blur, and blur is what commits — and the open
  tabs, which read the live row, retitle on that commit and never per keystroke. A rename leaves
  `updatedAt` alone, so the list does not reorder under the pointer that just left it.
  Why: the list is where notes are managed, so its actions belong to the row instead of a header, and a
  keystroke-by-keystroke write would retitle every tab while a half-typed name flickers.
  <!-- 2026-12-12: "Agrega un boton derecho contextual sobre el item del listado de notas" / "va a tener el eliminar, abrir, abrir en una pane, y renombrar (va a ser inline y acepta el cambio con click afuera, recien ahi se actualizaria las pestañas)" -->

- **Sidebar row menus open as bottom sheets on small touch screens.** The note, folder and vault-file
  row menus (and the blank-list and collapsed-logo menus) pass `presentation="auto"`: a small touch
  screen shows a ui-sdk bottom sheet, while desktop keeps the anchored context menu. On the logo sheet
  the icon-only actions gain their visible `.panel-logo-label` text (hidden in the anchored column), so
  a phone sheet reads as labelled rows instead of bare squares. The saved-workspaces selector menu is
  the exception: it keeps ui-sdk's default grouped popover at every width, with no `presentation` and
  no sheet class. Because ui-sdk always keeps `MenuContextTrigger` menus as popovers, rows open a
  controlled `Menu` through `ContextMenuArea` (`src/components/context-menu-area.tsx`): right-click/pen
  opens at the pointer, the keyboard context-menu key anchors to the row, and touch long press uses
  `bindHold`, mirroring ui-sdk's context trigger. The note body's Tiptap menu uses the same controlled
  `presentation="auto"` pattern (`class="note-menu"`). The sheet-safe-area rules in `src/styles/app.css`
  (`.sidebar-menu[data-presentation='sheet']` and `.note-menu[data-presentation='sheet']`) add only the
  phone's bottom safe-area inset;
  `--available-height`, `--sheet-backdrop` and the sheet's drag `translate` stay ui-sdk's.
  Why: row actions should sit under the thumb on a phone instead of in a tiny menu anchored to a
  row that may be at the screen's edge, while a mouse keeps the familiar context-menu position.
  <!-- 2026-12-20: "En el sidebar, que los contextual menu de cada item del listado de notas se abra como bottom." -->

- **The list's blank space is a context menu too: New note and New folder.** A right-click outside
  the rows (including a fresh library with no notes) opens those two actions at the pointer; a row and
  the scrollbar keep their own targets. New note runs the `note.new` command in the active pane, and
  New folder creates a root folder whose name is edited inline, the same inline rename a folder's
  `New subfolder` uses. The panel chrome keeps no folder button; the saved-workspaces selector lives
  beside Settings.
  Why: the empty list is where a new library starts, and the blank area had no action of its own.
  <!-- 2026-12-14: "en el sidebar, donde no haya notas creadas, contextual menu para crear carpeta, o crear nota" -->

- **A row of the note list is quiet text on the panel's gutter, never a box.** Rows are separated by
  the list's `0.125rem` gap and their own padding; no row's resting look declares a border, a
  background or a shadow. The list itself has no end gutter: its ui-sdk `ScrollArea` (`notes-scroll`)
  owns the scrolling lane and edge fade, like Settings › Keys. It pulls back by `-0.5rem` like the
  toolbar controls so row surfaces align with the toolbar boxes, and the rows pad that half-rem back
  so folders, notes and icons still start on the panel gutter; their end padding keeps controls clear
  of the overlay thumb while the hover surface reaches the splitter. The title takes the row's free width (`min-width: 0`) and truncates with an
  ellipsis, so a long name never pushes the pin and the trash out, and the note's age lives in the
  title's **tooltip** (`<time datetime>` with `relativeTime`, "Edited 12m ago") instead of a second
  line. A primary click anywhere on the row opens the note; the pin, the trash, the title's own press
  and the rename field keep their own press. The row actions appear only on hover or keyboard focus,
  with no border or fill of their own, and never crowd the name. The pointer gets a surface mixed from `--ink` (5% on hover
  behind a fine pointer, 9% on `:active`); the focus ring stays on the name. Open state is carried by
  the text: a closed note's name is `--muted`, a note any pane holds is `--ink`, and the active pane's
  note also takes `font-weight: 600` and the selected row surface (an `8%` ink mix on the row, shaped
  by `--radius-row`). The pin still carries pinned on its glyph alone.
  Why: every note was a bordered card separated by a `0.75rem` gap — a list of containers instead of
  a list of names — and it could not answer the one question someone asks of it while working in
  another pane: which of these are already open. Weight alone cannot separate three states in the
  system face (many of its weights collapse to 400 and 700), so colour carries open against closed in
  the pane tabs' own muted/ink language, and weight singles out the active note; no glyph, no mark.
  The age moved into the tooltip for the same reason: a second line doubled every row to say something
  nobody reads on every glance, and a tooltip says it when asked.
  <!-- 2026-12-13: "Ahora si vas a mejorar el listado de notas en el sidebar?" -->
  <!-- 2026-12-13: "mejorar ... que quede lindo y usable, sin tantos bordes" -->
  <!-- 2026-12-13: "Sacale los dos cuadraditos, en cada item y al lado del ready · 5 notes" -->
  <!-- 2026-12-13: "Que el click sea en todo el item (menos pinned y delete), Que la hora de la ultima edicion sea un tooltip" -->

  `src/styles/tokens.test.ts` holds it: no frame on `.note` or `.note-row`, the gated hover surface,
  the truncating title, the age as the title's tooltip with no `.note-time` line, the whole-row click
  and the state painted on the text with no shape; `src/lib/relative-time.test.ts` holds the age ladder.

- **Folder rows and note rows share one height, one depth step, one indent guide and one quiet
  selection pill.** The note title resets ui-sdk's tooltip-trigger button height to `auto`, so it
  keeps its 21px line height instead of the tooltip trigger's 2rem control; both rows take `min-height:
  2.25rem` (the note's 1.5rem actions plus its block padding), so a folder row between notes never
  reads shorter. The depth step is `1.25rem` — the `1rem` disclosure plus its `0.25rem` gap — so a
  child note starts exactly on its folder's name and a folder's disclosure lines up with note text at
  its own depth. The disclosure paints `chevron-right` while collapsed and `chevron-down` while
  expanded (drawn from `icons.yaml` through the draw-icons CLI). Every
  row below the root draws one vertical `--line` guide per ancestor at that ancestor's disclosure
  centre (`1rem` + `1.25rem` steps) with a repeating gradient, overlapping the list gap by `1px` so
  the line reads continuous. The active note takes the tree's selected surface (`8%` ink mix,
  `--radius-row`).
  Why: the tree interpolates folder rows between note rows, so a leaked 2rem button height or a step
  smaller than the disclosure breaks the silent column and the row rhythm; chevrons and guides carry
  the hierarchy without extra weight, and the selected pill answers which note is on screen.
  <!-- 2026-12-16: "Ahora fijate porque pixel perfect no hay en las notas cuando tiene una + o - de carpeta." -->
  <!-- 2026-12-16: "En lugar del mas y el menos, pone una carpeta abierta o cerrada" -->
  <!-- 2026-12-16: "Podrias recrear esto?" (chevron tree, indent guides and selected row) -->

  `src/styles/tokens.test.ts` holds the title height, the shared minimum, the depth step, the guide
  gradient and the row radius; `e2e/folders.spec.ts` measures a folder and its filed note in the
  browser.

- **Deleting a note leaves a toast with Undo, and its progress bar runs out with the toast's timer.**
  The app mounts one ui-sdk `ToastRegion` at the bottom end from its own `createToaster()` queue. The
  confirming press takes a plain copy of the row before `deleteNote` lands and shows `Deleted “…”` with a
  `ToastAction` Undo and a `ToastProgress` bar; Undo calls `restoreNote` with that copy so the row returns
  with its body, folder, pin and order, and reopens its tab in the pane it was in (or the active pane if
  that pane went away meanwhile). A refused delete dismisses the toast and keeps the existing failure
  line. The toast and its bar keep ui-sdk's default square look; no app CSS wraps them.
  Why: deletion is destructive and the Undo window needs a visible sense of how much time is left, while
  the bar is tied to `--toast-duration` so hovering or focusing the toast pauses both the timer and the
  bar together.
  <!-- 2026-12-16: "Agrega un toast para cuando se elimina una nota. Ponele un boton de undo para recuperarlo. Ponele un progress" -->

- **The command menu is one surface, not a box inside a box.** The dialog draws the frame; the ui-sdk
  `Command` inside gives up its own border and background by its own class (`.command-palette`), the way
  the scroll area already does, so the search field, the list and the footer sit on one plane.
  Composition decides the border; typography, colours and spacing stay ui-sdk's.
  Why: two nested frames of the same weight read as two systems and stole the contrast the search field
  needs; the palette is the dialog, not a card inside one.
  <!-- 2026-12-13: "no me gusta que sea una caja denttro de otra" -->

  `src/components/command-menu.test.ts` holds the class and the flattening.

- **Only pass `data-*` attributes ui-sdk defines to its parts.** The known set is whatever `@ui-sdk/core`'s stylesheets read, plus `data-testid` and `data-name` (the marker ui-sdk's docs recommend for elements of your own).
  Why: an attribute ui-sdk does not read is silently dropped, so it looks like a setting and does nothing. `data-size="sm"` did exactly that on two buttons before this rule existed.
  <!-- 2026-12-10: audit found data-size="sm" was a no-op -->

  Its check is `src/styles/parts.test.ts`.

- **A pane header wraps, never contains.** A narrow column wraps its actions under the title with
  `flex-wrap` instead of squeezing the title to nothing, and neither the header nor the pane declares a
  `container-type` context: it would make the pane the containing block for a floating panel's viewport
  geometry, and without a container query it buys nothing.
  Why: the header's own width is the question, and the pane's box is the one thing a floating layout
  cannot afford to re-anchor.
  `src/styles/panes.test.ts` holds both halves.

- **Hover is a pointer state: gate it behind `@media (hover: hover) and (pointer: fine)`.** An ungated
  `:hover` sticks after a tap on a touch screen and reads as the current item.

- **A splitter is the only chrome between two columns: it owns `--splitter` of space and draws the one
  line.** The sidebar/notes boundary and every notes-column boundary use the same
  `src/components/splitter.tsx`, and no neighbour declares its own border. The preview of a column a tab
  would open is `.drop-ghost`: a dashed rectangle painted above the panes that never takes a pointer.
  Why: two parallel dividers five pixels apart read as a mistake, and a drop that is invisible before the
  release leaves the user guessing where the column will appear.
  <!-- 2026-12-11: "también es un splitter… si suelgo dentro de eso se crea un nuevo splitter a la derecha" -->

- **Only tabs move; a docked panel is not draggable.** A floating panel is the one panel a gesture
  repositions, and its header is the whole drag surface: no grip button, no dots.
  <!-- 2026-12-14: "saca el button pane-grip ... cuando está flotando" -->
  A tab dropped anywhere outside its own strip, another pane's header and the right edge
  detaches the note as a floating panel; on another pane's header it joins its tabs; inside its own strip
  it reorders, with a line marking where it will land (Ctrl+Shift+←/→ from the keyboard); on the right
  edge it opens a column. An empty pane has no strip to aim at — its line collapses — so its whole card
  is the join target and carries the drop outline. A floating panel dropped on a docked pane's header
  band joins that pane's tabs when it has them (one header outline, never a second header dock outline),
  or fills
  the column when that pane is empty; over a body it stays floating, and the right edge docks a new
  column at the end. A floating panel's
  Minimize collapses it to its header bar, which keeps its title and a Restore control.
  *A dragged tab carries a copy that reads as a floating panel from the first movement, its strip shows
  the tab as a placeholder for the length of the drag, and the copy is centered on the pointer and hangs
  a little below it; the copy tints for the drop it would land on. The whole tab is the drag handle, except
  its close control.*
  Why: panel-level dragging made the dots compete with the strip for the same press, and moving a whole
  panel is a bigger decision than moving one note. Without the copy, a tab looks unchanged until the drop
  writes the model, so "it started floating" is invisible while the finger is down.
  <!-- 2026-12-11: "no debería poder mover más el grip dots… arrastrar pestañas para sacarlas" -->
  <!-- 2026-12-11: "que sea drageable por todo el viewport… tambien me gustaria poder minimizarlo" -->
  <!-- 2026-12-11: "no tengo manera de volver a arrastrarlo a una pane" -->
  <!-- 2026-12-11: "quiero poder reordenar las pestañas" / "no puedo agregar una flotante a un grupo de pestañas" -->
  <!-- 2026-12-11: "La misma no se indica como que empezo a flotar hasta que la suelto." -->

- **A floating panel resizes from every side and corner, and snaps to the bottom edge when dragged
  near it.** Once the panel's bottom edge comes within `BOTTOM_SNAP` (32px) of the viewport bottom the
  drag pulls it onto the floor while the pointer stays in that zone, and the release pins it there; the
  zone is the same pure `snapsToBottom` rule in both places. A bottom-pinned panel is a layout
  placement, not note pinning: it keeps its x and width,
  anchors its bottom edge to the viewport bottom, and drops its bottom resize handles so only top, left
  and right (and the top corners) resize it. An unpinned panel exposes all eight handles. Focus mode
  hides the resize handles of a floating active pane.
  Why: a panel parked on the bottom edge cannot grow below it, so offering a bottom handle would lie;
  every other edge still has room to move. The snap zone is magnetic so the pin does not require
  placing the last pixel of the panel on the edge.
  <!-- 2026-12-15: "Cuando muevo un floating hasta abajo de todo. Quiero que quede como pinned pero en el sentido de layout, no en el sentido de pinear nota. CUando eso sucede puedo redimencionar de arriba, izquierda o derecha. Cuando esta floating quiero redimenzionarlo de todos los lados y corners" -->
  <!-- 2026-12-15: "si el pane activo es flotante, en Focus mode que se oculten los corners" -->
  <!-- 2026-12-15: "Cuando estoy acercando un floating al bottom. Puede hacer un simil snap?" -->

- **A release outside the notes layout is no drop.** A tab or a floating panel let go past the notes area's
  own box changes nothing: no column opens, no note floats off the screen, nothing docks or closes, and a
  tab keeps its place. Inside the layout the old routing stands: a tab off every strip, every body and the
  right edge still floats, and a panel over a body still stays floating.
  Why: a drag that ends past the window's edge is a gesture the user ended by leaving the surface. The old
  edge rule read any x past its band as the right band, so those coordinates opened a column at the far
  right and left the source pane empty.
  <!-- 2026-12-13: "release fuera de la ventana no debe crear un pane" -->

- **The wheel over a tab strip walks that pane's tabs: one tab per `40px` of travel, wrapping at both
  ends, always toward the tab the strip's own order puts next.** The gesture is the strip's, so a step
  also makes that pane the active one, and the tab it lands on is scrolled into view with
  `scrollIntoView({ inline: 'nearest' })` when the strip overflows. A sideways gesture
  (`|deltaX| > |deltaY|`) is the strip's own `overflow-x` scroll and stays with it, and a gesture that
  cannot step — one tab, a horizontal swipe, travel below the threshold — is never `preventDefault`ed.
  One tab per event however big the notch: a 400px event is one request, never three. Click, drag,
  rename, the tab's menu, Ctrl+Shift+←/→ and touch are untouched.
  Why: the strip sits beside the desktop's own tab bars, where the wheel is how you walk it, and stepping
  the active tab is the whole point of pointing at a tab you cannot see the front of. One tab per notch
  keeps a fast flick from skipping past the tab the eye followed.
  <!-- 2026-12-13: "Si hago scroll sobre las pestañas, me gustaria que se modifique la activa? Como esta en las pestañas de herdr en linux, que hacen esa magia.." -->

  `src/lib/tab-wheel.ts` holds the maths (`wheelStep`, `stepTab`); `src/lib/tab-wheel.test.ts` holds the
  step, the wrap and the fallback.

## Command menu and keymap

- **The notes palette reuses the command menu's surface and searches the notes themselves.** `note.find`
  (`Mod+P`, listed under Palette as Search notes) opens a second `Command` in the same `Dialog` composition
  (`Search notes`), whose rows carry the note title, its folder path and a first body snippet. `searchNotes`
  owns matching and ranking — every query term, accent and case folding, title prefix before a later title
  hit before a body phrase before a fuzzy title subsequence — and the component sets `filter={false}` so
  ui-sdk does not re-filter the ranked results. Enter opens the highlighted note in the active pane; opening
  either palette closes the other so two dialogs never stack, and the query resets on each open. The body
  text comes from the ProseMirror JSON through `noteText`, cached by body identity, keeping the palette free
  of editor dependencies. The snippet is muted under the title and path; the row paints no new box and uses
  the app's existing square, quiet surfaces.
  Why: searching notes is the command menu's twin for content, so it should share the frame, search field,
  scroll area and keyboard behavior, while matching stays in a pure, tested function rather than inheriting
  the command palette's fuzzy filter. `src/lib/note-search.test.ts` holds the matching and ranking, and
  `e2e/note-search.spec.ts` holds the chord, title/body results and the command-menu entry.

- **One catalog declares every action, and both the menu and the keyboard read it.** `src/lib/commands.ts`
  holds each command's id, name, section and the keys it ships with; the menu, the registrations and the
  keymap editor all iterate that list, so a new action is one entry and never a second registry. A row shows
  the keys the user actually has, not the shipped ones.
  Why: two lists drift, and the second one is the one that goes stale. The menu is also the discovery
  surface, so an action with no shortcut still has to appear.

- **The leader is a stored variable, not a prefix inside a string.** A preset keeps the leader chord and,
  per action, only the key after it (`<leader>n` stores `n`), and the engine receives the sequence
  `[leader, …keys]`. Changing the leader rewrites every leader binding at once.
  Why: that is what nvim's `mapleader` means — one value the mappings refer to — and it is the only form
  where `<leader>` stays `<leader>` after a change.

- **A leader must carry a modifier (`Mod+Space` by default).** The engine judges only the first step of a
  sequence against text fields, so a bare-key leader is swallowed by the editor while a note has focus and
  becomes unusable exactly where the user writes. With a modifier the leader fires over the editor, and the
  key that completes the sequence is consumed by the match instead of being typed.
  <!-- 2026-12-13: "Me gusta la idea de nvim de tenga un leader +" / "Que tambien se pueda configurar el leader" -->

- **A pending leader names its mode in a quiet bottom-center chip, and the wait is long enough to read
  it.** `usePendingLeader` reads the hotkey engine's active sequence registrations through
  `pendingLeaderKeys` and paints `Prefix mode` (`data-testid="leader-chip"`, `role="status"`) while
  any sequence holds a pending prefix; there is no second key listener. `createHotkeys` uses
  `LEADER_PREFIX_TIMEOUT` (5s) instead of the engine's one-second default, so the chip does not flash
  and vanish. The chip takes no pointer events, paints a light surface with dark ink regardless of the
  color scheme, and disappears when the next key completes or cancels the sequence, or the timeout
  expires.
  Why: a leader sequence has a visible waiting state; the engine already knows the matched steps, so
  the UI only reflects them instead of intercepting keys.

- **A saved keymap is a list of named presets, and the last one cannot be deleted.** Each preset is a
  complete keymap (leader plus every binding), stored in `localStorage` under `devnote:keymap`; switching
  presets never merges two maps. A binding that would collide is refused with the name of the action that
  owns the keys, so a saved keymap is always free of collisions.
  Why: presets exist to try another layout without losing the one that works, and a silent collision would
  leave one of the two actions unreachable with no way to tell which.

- **One scroll area is the only scroller, and its frame is the composition's call.** The palette's list and
  the keymap panel sit inside ui-sdk's `ScrollArea`; the list keeps its own overflow off (ui-sdk reveals the
  highlighted command by walking to the nearest scrollable ancestor, so the scroll area is what moves), and
  the scroll area's border is dropped where it would draw a third frame inside a `Command` inside a
  `Dialog`. The bottom fade reads the part's own `--scroll-area-overflow-y-end`, so it disappears exactly
  when the content ends.
  Why: the native bar reads as the operating system inside a square, quiet surface, and two scrollers would
  disagree about which one the keyboard and the wheel move.
  <!-- 2026-12-13: "El scroll nativo reemplazarlo por otro lindo" -->

- **Settings is as wide as its widest section, and its height is fixed.** The dialog is `46rem` (the keymap
  rows carry a name, its keys and two controls) and `26rem` tall for every section, so switching tabs never
  relayouts the dialog; the Keys and Workspace sections scroll inside that box (`.settings-scroll`), using
  the same scroll-area surface as the keymap. The Workspace section stacks the layout toggle, Panes and
  Saved workspaces with `.settings-workspace`; a saved row is quiet text with its summary under the name
  and ui-sdk buttons at the end, and only the form uses an `Input`.
  Why: a fixed height was already the recorded decision, and the keymap is what now defines the width.
  Data and Storage share one **Data & Storage** tab as two stacked sections — export/import first, then
  durability, note count and the reset — leaving three tabs (Workspace, Keys, Data & Storage) instead of
  four; the two sections are separated by `.settings-sections`. On small touch screens the dialog becomes
  a bottom sheet with horizontal tabs and only Workspace and Data & Storage: the Keys tab and the
  Workspace layout Focus toggle are desktop-only (`compact`, viewport width `<= 640px`) and a keys request
  falls back to Workspace.
  <!-- 2026-12-16: "en settings, agrupa data y storage en una sola pestaña" -->
  <!-- 2026-12-20: "En settings. Workspace layout focus mode no tiene que estar en mobile. Tampoco keys." -->

  The Workspace panel opens with the app's language section: a labelled ui-sdk `SegmentedControl`
  listing each language in its own name (`English`, `Español`), above the layout, Panes and Saved
  workspaces sections. The control is the same setting everywhere because the locale is app state, not
  a workspace preference; its three-tab Settings home keeps it reachable while the notes panel is
  collapsed. English is the default and the Spanish tab label for the third Settings tab is
  `Almacenamiento`.
  <!-- 2026-12-16: "en lugar de datos y almacenamiento que diga almacenamiento" -->

- **A keycap is the only place a shortcut is written.** `.binding-key` paints it, `createFormatForDisplay`
  writes the platform's spelling (`Ctrl+K`, `⌘K`), and a leader binding reads `<leader>` followed by its own
  key. The palette never passes ui-sdk's `shortcut` prop: there is one shortcut engine, and a second one on
  the same keys would fire twice.
  Why: obeyed keys and displayed keys must come from the same source, or the menu lies.

  It is set in `--font-mono` (a promise `tabular-nums` already made for digits only), and the keymap
  editor's keys hold one measure, `minmax(6rem, max-content)`, ended against the controls. Why: a
  shortcut is read a character at a time and compared down a column — in the text face `Ctrl+K` and
  `Ctrl+/` were different widths, and an `auto` column let every group start somewhere else, so the
  chips stepped 38 px between a chord and `<leader>` + key. The palette already right-aligns its
  keycaps, so the editor follows that instead of inventing a second alignment; a chord wider than the
  measure still takes the room it needs, because a clipped shortcut lies about itself.
  <!-- 2026-12-13: "emprolijar mas al tab num y el ancho que no es mono space de los atajos de teclado en settings" -->

  `src/lib/keymap.test.ts` holds the model: the shipped keymap is collision-free, a leader change rewrites
  the sequences, and a rebind that collides is refused. `src/styles/keymap.test.ts` holds the keycap's
  face and the keys column.
