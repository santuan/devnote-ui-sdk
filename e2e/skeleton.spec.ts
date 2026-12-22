import { expect, test, type Page } from '@playwright/test'

// The startup shell paints before the database chunk arrives. These tests stop
// that chunk at the network gate, measure the skeleton's boxes, then let the
// loaded app take its place and require the same boxes at every width and shell
// state. They run against `pnpm preview` (see playwright.config.ts).

type Box = { x: number; y: number; width: number; height: number }

const round = (value: number) => Math.round(value * 10) / 10

async function boxFor(page: Page, selector: string): Promise<Box | null> {
  const locator = page.locator(selector)
  for (let index = 0; index < (await locator.count()); index += 1) {
    const box = await locator.nth(index).boundingBox()
    if (!box) continue
    return {
      x: round(box.x),
      y: round(box.y),
      width: round(box.width),
      height: round(box.height),
    }
  }
  return null
}

async function measure(page: Page) {
  return {
    sidebar: await boxFor(page, '.shell > .sidebar'),
    status: await boxFor(page, '.panel-status'),
    canvas: await boxFor(page, '.canvas'),
    workspace: await boxFor(page, '.workspace-layout'),
    pane: await boxFor(page, '.pane'),
    header: await boxFor(page, '.pane > .pane-header'),
    panes: await boxFor(page, '.pane > .pane-panels'),
    empty: await boxFor(page, '.pane .pane-empty'),
    paneToggle: await boxFor(page, '.pane > .pane-header button'),
    mobileLogo: await boxFor(page, '.mobile-logo button'),
  }
}

async function compareSkeletonWithLoaded(
  page: Page,
  options: { hint?: Record<string, unknown> } = {},
) {
  if (options.hint) {
    await page.addInitScript(
      (hint) => localStorage.setItem('devnote:sidebar', JSON.stringify(hint)),
      options.hint,
    )
  }
  let release!: () => void
  const gate = new Promise<void>((resolve) => {
    release = resolve
  })
  await page.route(/\/assets\/notes-db-[^/]*\.js$/, async (route) => {
    await gate
    await route.continue()
  })
  await page.goto('/')
  await expect(page.locator('.pane-skeleton')).toBeVisible()
  await expect(page.getByTestId('db-loading')).toHaveText('Loading notes…')
  const skeleton = await measure(page)
  release()
  await expect(page.locator('.pane-skeleton')).toHaveCount(0, { timeout: 15_000 })
  await expect(page.locator('.pane-empty')).toBeVisible()
  const loaded = await measure(page)
  expect(skeleton).toEqual(loaded)
}

const defaultHint = {
  width: 320,
  collapsed: false,
  tabs: ['all', 'pinned'],
  view: 'all',
  layout: 'left',
  expandedFolders: [],
}

test('the skeleton sizes to the loaded empty pane on desktop', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await compareSkeletonWithLoaded(page)
})

test('the skeleton sizes to the loaded stacked shell on a phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await compareSkeletonWithLoaded(page)
  await expect(page.locator('.mobile-logo [data-testid="notes-toggle"]')).toBeVisible()
})

test('the skeleton collapses and keeps the pane header toggle', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await compareSkeletonWithLoaded(page, { hint: { ...defaultHint, collapsed: true } })
  await expect(page.locator('.sidebar')).toHaveCount(0)
  await expect(page.getByTestId('notes-toggle')).toBeVisible()
})

test('the skeleton paints the saved Focus mode before the app loads', async ({ page }) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await compareSkeletonWithLoaded(page, { hint: { ...defaultHint, layout: 'focus' } })
  await expect(page.locator('main.shell')).toHaveAttribute('data-layout', 'focus')
  expect(await page.locator('.workspace-layout').getAttribute('data-focus')).toBe('')
  await expect(page.locator('.focus-logo')).toBeVisible()
})
