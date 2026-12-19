import { createSignal } from 'solid-js'
import { en, type MessageKey } from './en'
import { es } from './es'
import type { I18nParams, Message } from './messages'

export { en, es }
export type { I18nParams, Message, MessageKey }

export const LOCALES = ['en', 'es'] as const
export type Locale = (typeof LOCALES)[number]

/** English is the default; nothing is negotiated from the browser. */
export const DEFAULT_LOCALE: Locale = 'en'
export const LOCALE_STORAGE_KEY = 'devnote:locale'

/** Language names are shown in their own language, never translated. */
export const LOCALE_LABELS: Record<Locale, string> = {
  en: 'English',
  es: 'Español',
}

const CATALOGS: Record<Locale, Record<MessageKey, Message>> = { en, es }

function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALES as readonly string[]).includes(value)
}

/** An unknown or hand-edited value falls back to English. */
export function normalizeLocale(value: unknown): Locale {
  if (typeof value !== 'string') return DEFAULT_LOCALE
  const trimmed = value.trim().toLowerCase()
  if (isLocale(trimmed)) return trimmed
  const base = trimmed.split(/[-_]/)[0] ?? ''
  return isLocale(base) ? base : DEFAULT_LOCALE
}

function storage(): Storage | null {
  try {
    return globalThis.localStorage ?? null
  } catch {
    // A browser that denies the store throws on the property read itself.
    return null
  }
}

export function readLocale(): Locale {
  const store = storage()
  if (!store) return DEFAULT_LOCALE
  try {
    return normalizeLocale(store.getItem(LOCALE_STORAGE_KEY))
  } catch {
    return DEFAULT_LOCALE
  }
}

export function writeLocale(next: Locale): void {
  const store = storage()
  if (!store) return
  try {
    store.setItem(LOCALE_STORAGE_KEY, normalizeLocale(next))
  } catch {
    // A denied store only costs the preference; the active locale still applies.
  }
}

const [localeSignal, setLocaleSignal] = createSignal<Locale>(readLocale(), {
  ownedWrite: true,
})

/** The active locale; reading it from JSX makes the text follow a switch. */
export const locale = localeSignal

function applyDocumentLang(value: Locale): void {
  if (typeof document === 'undefined') return
  document.documentElement.lang = value
}

// The startup shell imports this module before paint, so the document language
// matches a stored Spanish preference from the first render.
applyDocumentLang(localeSignal())

export function setLocale(next: Locale): void {
  const value = normalizeLocale(next)
  setLocaleSignal(value)
  writeLocale(value)
  applyDocumentLang(value)
}

export function formatMessage(message: Message, params?: I18nParams): string {
  if (typeof message === 'function') return message(params ?? {})
  if (!params) return message
  return message.replace(/\{(\w+)\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined ? match : String(value)
  })
}

/** Look up a message in an explicit locale (used by tests). */
export function translate(
  target: Locale,
  key: MessageKey,
  params?: I18nParams,
): string {
  const catalog = CATALOGS[target] ?? en
  const message = catalog[key] ?? en[key]
  return formatMessage(message, params)
}

/**
 * Translate a catalog key in the active locale. A missing catalog entry falls
 * back to English, never to the raw key.
 */
export function t(key: MessageKey, params?: I18nParams): string {
  const catalog = CATALOGS[localeSignal()] ?? en
  const message = catalog[key] ?? en[key]
  return formatMessage(message, params)
}
