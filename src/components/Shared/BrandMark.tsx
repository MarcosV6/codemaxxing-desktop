/**
 * The CodeMaxxing >_< identity. The same inward chevrons and underscore as
 * public/icon.png, drawn with currentColor to follow every application theme.
 * Use for branding, not in place of functional navigation icons.
 */
export function BrandMark({ size = 20 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 32 32" fill="none"
      stroke="currentColor" strokeWidth="3.5" strokeLinecap="round" strokeLinejoin="round"
      aria-hidden="true" focusable="false" data-brand-mark="codemaxxing">
      <path d="M4 10l7 6-7 6M28 10l-7 6 7 6M13 22h6" />
    </svg>
  )
}
