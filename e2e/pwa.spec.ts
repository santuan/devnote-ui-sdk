import { expect, test } from '@playwright/test'
import { createNote } from './notes'

// The production page build registers `/sw.js` and precaches the shell, every
// emitted chunk and the manifest. Turning the browser offline then proves that
// the installed page and its lazily loaded editor/database chunks still run.
test.use({ serviceWorkers: 'allow' })

test('the page build reloads and edits notes with the network off', async ({ page, context }) => {
  await page.goto('/')
  await expect(page.locator('.pane-empty')).toBeVisible()
  await expect(page).toHaveTitle('Devnote')

  const manifest = await page.evaluate(async () => {
    const response = await fetch('/manifest.webmanifest')
    return (await response.json()) as {
      name: string
      display: string
      start_url: string
      icons: Array<{ src: string; sizes: string }>
    }
  })
  expect(manifest).toMatchObject({
    name: 'Devnote',
    display: 'standalone',
    start_url: '/',
  })
  expect(manifest.icons.map((icon) => icon.src)).toContain('/icons/icon-512.png')
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute(
    'href',
    '/manifest.webmanifest',
  )

  await page.evaluate(async () => {
    await navigator.serviceWorker.ready
    if (!navigator.serviceWorker.controller) {
      await new Promise<void>((resolve) => {
        navigator.serviceWorker.addEventListener('controllerchange', () => resolve(), {
          once: true,
        })
      })
    }
  })

  await context.setOffline(true)
  await page.reload()
  await expect(page.locator('.pane-empty')).toBeVisible()
  await createNote(page, 'Offline note')
  await expect(page.locator('.pane-panel:not([data-inactive]) .ProseMirror')).toBeVisible()
  await expect(page.getByTestId('note-title').filter({ hasText: 'Offline note' })).toBeVisible()
})
