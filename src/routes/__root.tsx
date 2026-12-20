import { HeadContent, Scripts, createRootRoute } from '@tanstack/solid-router'
import { HydrationScript } from '@solidjs/web'
import type * as Solid from '@solidjs/web'
import appCss from '~/styles/app.css?url'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { name: 'viewport', content: 'width=device-width, initial-scale=1' },
      // Light is the default browser/PWA chrome. Dark overrides it when the
      // device prefers dark, matching the app's --surface (#121212).
      { name: 'theme-color', content: '#ffffff' },
      {
        name: 'theme-color',
        content: '#121212',
        media: '(prefers-color-scheme: dark)',
      },
      { title: 'Devnote' },
    ],
    links: [
      { rel: 'stylesheet', href: appCss },
      { rel: 'manifest', href: '/manifest.webmanifest' },
      { rel: 'icon', type: 'image/png', sizes: '192x192', href: '/icons/icon-192.png' },
      { rel: 'apple-touch-icon', href: '/icons/icon-192.png' },
    ],
  }),
  shellComponent: RootDocument,
  errorComponent: (props) => (
    <div class="page">
      <p class="hint" data-testid="route-error">
        {String(props.error)}
      </p>
    </div>
  ),
})

function RootDocument(props: { children: Solid.JSX.Element }) {
  return (
    <html lang="en">
      <head>
        <meta charset="utf-8" />
        <HydrationScript />
      </head>
      <body>
        <HeadContent />
        {props.children}
        <Scripts />
      </body>
    </html>
  )
}
