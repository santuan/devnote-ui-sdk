import type { JSX } from '@solidjs/web'
import source from '../assets/devnote-logo.svg?raw'

// The sidebar's identity mark: the stacked DEV/NOTE wordmark the Livestore app
// draws. It is a brand asset copied from that app, not a glyph authored with
// draw-icons, so it stays out of `icons.yaml` and `./icons`; only its geometry
// is reused, the same way `Icon` reuses the built SVGs. Inlined here instead of
// fetched as an image, because the panel paints on the first frame.
const geometry = source
  .replace(/^[\s\S]*?<svg[^>]*>/, '')
  .replace(/<\/svg>\s*$/, '')

/** The wordmark is the app's name, so the element carries it and stays decorative to nothing else. */
export function Logo(props: { class?: string }): JSX.Element {
  return (
    <svg
      viewBox="0 0 384 311.02"
      role="img"
      aria-label="Devnote"
      class={props.class}
      innerHTML={geometry}
    />
  )
}
