import { useEffect, useRef } from 'react'
const stack: HTMLElement[] = []
const selectors = 'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'
const focusable = (root: HTMLElement) => Array.from(root.querySelectorAll<HTMLElement>(selectors)).filter(el => el.getClientRects().length > 0 && !el.closest('[inert]'))

/** Focus the dialog, trap Tab within the topmost dialog, and restore the
 * opener on dismiss. The shared model picker uses a portal above the dialog;
 * while it is open it is itself the active focus boundary. */
export function useDialogFocus(open: boolean) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const root = ref.current
    if (!open || !root) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    stack.push(root)
    const raf = requestAnimationFrame(() => (focusable(root)[0] ?? root).focus())
    const onTab = (event: KeyboardEvent) => {
      if (event.key !== 'Tab' || stack.at(-1) !== root) return
      const popup = document.querySelector<HTMLElement>('.model-picker-portal')
      const list = focusable(popup ?? root)
      const first = list[0] ?? root
      const last = list.at(-1) ?? root
      const current = document.activeElement
      if (!current || !list.includes(current as HTMLElement) || (event.shiftKey ? current === first : current === last)) {
        event.preventDefault(); (event.shiftKey ? last : first).focus()
      }
    }
    document.addEventListener('keydown', onTab, true)
    return () => {
      cancelAnimationFrame(raf)
      document.removeEventListener('keydown', onTab, true)
      const index = stack.lastIndexOf(root)
      if (index >= 0) stack.splice(index, 1)
      if (previous?.isConnected && previous.getClientRects().length) previous.focus()
    }
  }, [open])
  return ref
}
