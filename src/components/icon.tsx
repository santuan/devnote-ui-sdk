import type { JSX } from '@solidjs/web'
import alignCenter from './icons/align-center.svg?raw'
import alignLeft from './icons/align-left.svg?raw'
import alignRight from './icons/align-right.svg?raw'
import check from './icons/check.svg?raw'
import chevronDown from './icons/chevron-down.svg?raw'
import chevronRight from './icons/chevron-right.svg?raw'
import chevronUp from './icons/chevron-up.svg?raw'
import cog from './icons/cog.svg?raw'
import copy from './icons/copy.svg?raw'
import ellipsisVertical from './icons/ellipsis-vertical.svg?raw'
import expand from './icons/expand.svg?raw'
import folderOpen from './icons/folder-open.svg?raw'
import list from './icons/list.svg?raw'
import panelLeft from './icons/panel-left.svg?raw'
import pencil from './icons/pencil.svg?raw'
import plus from './icons/plus.svg?raw'
import pushpin from './icons/pushpin.svg?raw'
import search from './icons/search.svg?raw'
import trash from './icons/trash.svg?raw'
import workspaces from './icons/workspaces.svg?raw'
import x from './icons/x.svg?raw'

// The geometry is authored with draw-icons and built into `./icons/*.svg`; the
// presentation below is the DNA from `icons.yaml` (24 grid, stroke 2, square
// caps, sharp corners), the same one ui-sdk's own glyphs use. Only the paths are
// inlined: a real <svg> child is what a ui-sdk button sizes and squares up.
const built = {
  'align-center': alignCenter,
  'align-left': alignLeft,
  'align-right': alignRight,
  check,
  'chevron-down': chevronDown,
  'chevron-right': chevronRight,
  'chevron-up': chevronUp,
  cog,
  copy,
  'ellipsis-vertical': ellipsisVertical,
  expand,
  'folder-open': folderOpen,
  list,
  'panel-left': panelLeft,
  pencil,
  plus,
  pushpin,
  search,
  trash,
  workspaces,
  x,
} satisfies Record<string, string>

export type IconName = keyof typeof built

/** A built SVG carries its presentation on the root; only its geometry is reused. */
function geometry(source: string): string {
  return source.replace(/^[\s\S]*?<svg[^>]*>/, '').replace(/<\/svg>\s*$/, '')
}

/** A decorative glyph: the control around it owns the accessible name. */
export function Icon(props: { name: IconName; class?: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      stroke-width="2"
      stroke-linecap="square"
      stroke-linejoin="miter"
      aria-hidden="true"
      class={props.class}
      innerHTML={geometry(built[props.name])}
    />
  )
}
