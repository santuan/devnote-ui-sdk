export const MIN_IMAGE_WIDTH = 25
export const MAX_IMAGE_WIDTH = 100
export const IMAGE_WIDTH_STEP = 5

export type ImageAlign = 'left' | 'center' | 'right'

export const IMAGE_ALIGNS: readonly ImageAlign[] = ['left', 'center', 'right']

export function normalizeImageAlign(value: unknown): ImageAlign {
  return value === 'center' || value === 'right' || value === 'left' ? value : 'left'
}

export function clampImageWidth(value: number | null | undefined): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return MAX_IMAGE_WIDTH
  return Math.min(MAX_IMAGE_WIDTH, Math.max(MIN_IMAGE_WIDTH, Math.round(value)))
}
