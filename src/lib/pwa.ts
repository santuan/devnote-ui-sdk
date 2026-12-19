/**
 * The web page build registers a service worker so the installed app and every
 * lazily loaded chunk keep working offline. The Wails desktop window already
 * serves its own local assets, so it is skipped there.
 */

function isDesktopShell(): boolean {
  const go = (globalThis as { go?: { main?: { App?: unknown } } }).go
  return go?.main?.App !== undefined && go.main.App !== null
}

/** Whether this runtime should register the offline worker. */
export function shouldRegisterServiceWorker(): boolean {
  return (
    import.meta.env.PROD &&
    !isDesktopShell() &&
    typeof navigator !== 'undefined' &&
    'serviceWorker' in navigator
  )
}

/**
 * Registers `/sw.js` once the page has loaded, so precaching the assets never
 * competes with the first paint. Registration is an enhancement: a missing or
 * refused worker leaves the app exactly as it was.
 */
export function registerServiceWorker(): void {
  if (!shouldRegisterServiceWorker()) return
  const register = () => {
    void navigator.serviceWorker.register('/sw.js', { scope: '/' }).catch(() => undefined)
  }
  if (typeof document !== 'undefined' && document.readyState !== 'complete') {
    window.addEventListener('load', register, { once: true })
    return
  }
  register()
}
