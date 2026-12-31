/** Match the real Windows caption controls to the renderer's top surface.
 * Keep Electron/OS controls (including Windows Snap Layouts) rather than
 * recreating minimize/maximize/close as HTML buttons.
 */
export const INTEGRATED_CAPTION_HEIGHT = 52
export const COMPACT_CAPTION_HEIGHT = 32
export const BROWSER_CAPTION_HEIGHT = 40
export type CaptionStyle = { color: string; symbolColor: string; height: number }

function hexColor(value: unknown, fallback: string): string {
  return typeof value === 'string' && /^#[0-9a-f]{6}$/i.test(value) ? value.toLowerCase() : fallback
}

function luminance(color: string): number {
  const channels = [1, 3, 5].map(offset => {
    const v = parseInt(color.slice(offset, offset + 2), 16) / 255
    return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4
  })
  return .2126 * channels[0] + .7152 * channels[1] + .0722 * channels[2]
}

export function captionContrast(a: string, b: string): number {
  const x = luminance(a), y = luminance(b)
  return (Math.max(x, y) + .05) / (Math.min(x, y) + .05)
}

export function getCaptionStyle(themeKey: string | undefined, bg: unknown, text: unknown, compact: boolean, browser = false): CaptionStyle {
  const color = !browser && themeKey === 'codemaxxing' ? '#151d22' : hexColor(bg, '#171820')
  const preferred = hexColor(text, '#eeeeee')
  const symbolColor = captionContrast(color, preferred) >= 4.5 ? preferred :
    captionContrast(color, '#ffffff') >= captionContrast(color, '#000000') ? '#ffffff' : '#000000'
  return { color, symbolColor, height: browser ? BROWSER_CAPTION_HEIGHT : compact ? COMPACT_CAPTION_HEIGHT : INTEGRATED_CAPTION_HEIGHT }
}

export function validCaptionStyle(value: unknown): value is CaptionStyle {
  if (typeof value !== 'object' || value === null) return false
  const s = value as CaptionStyle
  return typeof s.color === 'string' && /^#[0-9a-f]{6}$/i.test(s.color) &&
    typeof s.symbolColor === 'string' && /^#[0-9a-f]{6}$/i.test(s.symbolColor) &&
    (s.height === INTEGRATED_CAPTION_HEIGHT || s.height === COMPACT_CAPTION_HEIGHT || s.height === BROWSER_CAPTION_HEIGHT)
}

/** Right-edge caption area, including DPI-dependent native controls. */
export function captionReserve(windowWidth: number, rect?: { x: number; width: number }): number {
  if (!rect || !Number.isFinite(rect.x) || !Number.isFinite(rect.width) || rect.width <= 0) return 150
  return Math.max(0, Math.ceil(windowWidth - rect.x - rect.width))
}
