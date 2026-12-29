import { useEffect } from 'react'
import { useAppStore } from './store/appStore'
import { Layout } from './components/Layout/Layout'

export function App() {
  const init = useAppStore((s) => s.init)
  const initialized = useAppStore((s) => s.initialized)
  const initError = useAppStore((s) => s.initError)
  const openPreview = useAppStore((s) => s.openPreview)

  useEffect(() => {
    void init()
  }, [init])

  // Agent → renderer: open_preview / screenshot_preview surface a URL in the
  // Preview panel so the user sees what the agent is looking at.
  useEffect(() => {
    return window.electron?.preview?.onOpen?.(({ sessionId, url }) => {
      if (useAppStore.getState().activeSessionId === sessionId) openPreview(url)
    })
  }, [openPreview])

  // Browser-open events are handled only by appStore's session-checked listener.
  if (!initialized) {
    return (
      <div className="h-screen w-screen flex items-center justify-center text-sm font-mono"
           style={{ backgroundColor: 'var(--theme-bg, #0a0a0f)', color: 'var(--theme-muted, #9AA5CE)' }}>
        {initError ? <div role="alert" className="max-w-lg p-6 text-center space-y-3"><h1 className="text-base font-semibold">CodeMaxxing could not initialize</h1><p>{initError}</p><button onClick={()=>void init()} className="primary-action px-4 py-2 rounded-lg">Retry startup</button><p>Your saved data has not been reset.</p></div> : 'Starting codemaxxing…'}
      </div>
    )
  }

  return <Layout />
}
