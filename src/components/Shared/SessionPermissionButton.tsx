import { useEffect, useState } from 'react'
import { ShieldCheck, ShieldAlert } from 'lucide-react'
import { useAppStore } from '../../store/appStore'

export function SessionPermissionButton() {
  const session = useAppStore(s => s.activeSession)
  const id = session?.id
  const cwd = session?.cwd
  const [mode, setMode] = useState<'ask'|'trusted'>('ask')
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  useEffect(() => {
    let current = true
    setMode('ask'); setOpen(false); setError(''); setBusy(false)
    if (id) void window.electron.agent.getSessionPermission(id).then(r => {
      if (current && r.ok && r.mode) setMode(r.mode)
    }).catch(() => {})
    return () => { current = false }
  }, [id,cwd])
  if (!id) return null
  const creator = session?.mode === 'creator'
  const change = async (next: 'ask'|'trusted') => {
    setBusy(true); setError('')
    try {
      const r = await window.electron.agent.setSessionPermission(id,next)
      if (useAppStore.getState().activeSession?.id !== id) return
      if (r.ok) { setMode(r.mode ?? next); setOpen(false) }
      else setError(r.error || 'Could not change permission mode.')
    } catch { setError('Could not change permission mode.') }
    finally { setBusy(false) }
  }
  const trusted = mode === 'trusted'
  const Icon = trusted ? ShieldAlert : ShieldCheck
  return <div className="relative shrink-0">
    <button type="button" className="toolbar-chip focus-ring rounded-lg px-2 h-7 flex items-center gap-1 text-[11px]"
      style={{color:trusted?'var(--theme-warning)':'var(--theme-muted)',border:trusted?'1px solid var(--theme-warning)':undefined}}
      title={trusted?'Trusted edits enabled — click to revoke':'Permissions — ask before actions'}
      aria-label={trusted?'Trusted edits enabled; click to revoke':'Change chat permissions'} aria-expanded={open}
      disabled={busy} onClick={() => { if (trusted) void change('ask'); else setOpen(!open) }}>
      <Icon size={14}/><span className={trusted?'font-medium':'hidden md:inline'}>{trusted?'Trusted':'Ask'}</span>
    </button>
    {open && <div role="dialog" aria-label="Chat permissions" className="absolute bottom-full left-0 z-40 mb-2 w-64 rounded-xl p-3 shadow-xl"
      style={{backgroundColor:'var(--theme-bg-subtle)',border:'1px solid var(--theme-border)',color:'var(--theme-text)'}}>
      <div className="text-[13px] font-semibold">Permissions for this chat</div>
      <p className="text-[11px] mt-1 leading-relaxed" style={{color:'var(--theme-muted)'}}>
        Bypass repetitive approvals for safe, routine file edits in the current project only. Overwrites, shell commands, external actions and unsafe paths still ask. Resets when the app restarts or the folder changes.
      </p>
      {creator && <p className="text-[11px] mt-2" style={{color:'var(--theme-warning)'}}>Creator stays approval-gated.</p>}
      {error && <p role="alert" className="text-[11px] mt-2" style={{color:'var(--theme-error)'}}>{error}</p>}
      <div className="flex gap-2 mt-3">
        <button type="button" className="toolbar-chip p-2 text-[11px] rounded-lg" onClick={() => setOpen(false)}>Cancel</button>
        <button type="button" className="primary-action p-2 text-[11px] rounded-lg" disabled={busy||creator} onClick={() => void change('trusted')}>Trust edits in this chat</button>
      </div>
    </div>}
  </div>
}
