import React, { useEffect, useState } from 'react'
import { Loader2, LogOut, ExternalLink, ChevronDown, CheckCircle2, ShieldCheck, FileUp } from 'lucide-react'

/** Shared connection card. The publisher supplies the installed-app client;
 * custom client credentials are an advanced option for self-hosted builds. */
export function GoogleConnectCard({ onConnected }: { onConnected: () => void }) {
  const [status, setStatus] = useState<Awaited<ReturnType<typeof window.electron.google.status>> | null>(null)
  const [advanced, setAdvanced] = useState(false)
  const [clientId, setClientId] = useState('')
  const [clientSecret, setClientSecret] = useState('')
  const [busy, setBusy] = useState(false)
  const [importing, setImporting] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const refresh = async () => {
    try { const r = await window.electron.google.status(); if (r.ok) setStatus(r); else setErr('Could not check Google connection.') }
    catch { setErr('Could not check Google connection.') }
  }
  useEffect(() => { void refresh(); return window.electron.google.onChanged(() => void refresh()) }, [])

  const connect = async (custom = false) => {
    setErr(null); setBusy(true)
    try {
      const r = await window.electron.google.connect(custom ? { clientId: clientId.trim(), clientSecret: clientSecret.trim() } : undefined)
      if (r.ok) { setClientId(''); setClientSecret(''); setAdvanced(false); await refresh(); onConnected() }
      else setErr(r.error || 'Sign-in failed. Try again.')
    } catch { setErr('Could not start Google sign-in. Try again.') }
    finally { setBusy(false) }
  }
  const disconnect = async () => {
    setBusy(true); setErr(null)
    try { const r = await window.electron.google.disconnect(); if (r.ok) { await refresh(); onConnected(); if(r.warning)setErr(r.warning) } else setErr(r.error || 'Could not disconnect Google.') }
    catch { setErr('Could not disconnect Google.') }
    finally { setBusy(false) }
  }
  const configureFile = async () => {
    setImporting(true); setErr(null)
    try {
      const r = await window.electron.google.importClient()
      if (r.ok) { setAdvanced(false); await refresh() }
      else if (!r.canceled) setErr(r.error || 'Could not import the client.')
    } catch { setErr('Could not open the client file picker.') }
    finally { setImporting(false) }
  }
  const forgetFile = async () => {
    setImporting(true); setErr(null)
    try {
      const r = await window.electron.google.forgetClient()
      if (r.ok) await refresh()
      else setErr(r.error || 'Could not remove the imported client.')
    } catch { setErr('Could not remove the imported client.') }
    finally { setImporting(false) }
  }
  const connected = status?.connected
  const fullyConnected = connected && status.emailConnected && status.calendarConnected
  const canSignIn = !!status?.hasClient && status.secureStorage
  return (
    <section className="flex flex-col gap-3 rounded-2xl p-4" style={{ backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }} aria-label="Google account">
      <div className="flex items-start gap-3">
        <div className="rounded-xl w-10 h-10 flex items-center justify-center shrink-0" style={{ backgroundColor: 'var(--theme-bg-raised)' }}><GoogleG /></div>
        <div className="flex-1 min-w-0">
          <h2 className="text-[14px] font-semibold" style={{color:'var(--theme-text)'}}>Google</h2>
          <p className="studio-caption">Gmail and Google Calendar</p>
          {connected && <div className="text-[12px] truncate" style={{color:'var(--theme-text)'}}>{status.email}</div>}
        </div>
        {fullyConnected && <span className="flex items-center gap-1 text-[11px]" style={{color:'var(--theme-primary)'}}><CheckCircle2 size={13}/> Connected</span>}
      </div>
      {connected ? <div className="flex flex-wrap gap-2">
        <span className="studio-action text-[11px]">{status.emailConnected ? 'Gmail connected' : 'Gmail not active'}</span>
        <span className="studio-action text-[11px]">{status.calendarConnected ? 'Calendar connected' : 'Calendar not active'}</span>
      </div> : <p className="text-[12px] leading-relaxed" style={{color:'var(--theme-muted)'}}>Sign in using your browser to connect your email and calendar. No mail server settings or app passwords needed.</p>}
      {!status ? <div className="studio-caption">Checking connection…</div> :
        !status.secureStorage ? <p className="studio-caption">Secure storage is unavailable. Enable your system credential storage before connecting.</p> :
        !status.hasClient ? <p className="studio-caption" role="status">Public Google sign-in isn't configured in this preview. If you have a test Desktop OAuth client, choose its JSON once to enable private sign-in.</p> : null}
      {!connected && status?.secureStorage && !status.hasClient && <button onClick={() => void configureFile()} disabled={busy || importing} className="studio-action justify-center disabled:opacity-40">
        {importing ? <Loader2 size={15} className="animate-spin"/> : <FileUp size={15}/>} {importing ? 'Choosing client…' : 'Import Google desktop client'}
      </button>}
      {!connected && status?.importedClient && <div className="flex items-center justify-between gap-2">
        <span className="studio-caption"><ShieldCheck size={13} className="inline"/> Private test client configured locally</span>
        <button disabled={busy || importing} onClick={() => void forgetFile()} className="studio-action text-[11px]">Remove</button>
      </div>}
      {!fullyConnected && <button onClick={() => void connect()} disabled={busy || importing || !canSignIn}
        className="w-full flex items-center justify-center gap-2.5 rounded-xl px-4 py-3 text-[13px] font-medium transition-colors hover:bg-white/5 disabled:opacity-50"
        style={{ backgroundColor:'var(--theme-bg-raised)', color:'var(--theme-text)', border:'1px solid var(--theme-border)' }}>
        {busy ? <Loader2 size={15} className="animate-spin"/> : <GoogleG/>}
        {busy ? 'Waiting for browser sign-in…' : connected ? 'Reconnect Google' : 'Sign in with Google'}
      </button>}
      {connected && <div className="flex gap-2">
        {fullyConnected && <button disabled={busy || importing || !canSignIn} onClick={() => void connect()} className="studio-action flex-1 justify-center">Reconnect</button>}
        <button disabled={busy || importing} onClick={() => void disconnect()} className="studio-action flex-1 justify-center"><LogOut size={13}/> Disconnect</button>
      </div>}
      <p className="flex items-start gap-1.5 text-[11px] leading-relaxed" style={{color:'var(--theme-muted)'}}><ShieldCheck className="shrink-0" size={14}/> Your account tokens stay in your computer's secure storage. Connecting Google grants Gmail and Calendar access; sending mail still requires confirmation. Ask about your inbox or calendar in any regular local chat or assistant, or select Google in the composer. Google conversations stay private and local-only; start a new chat for project edits, shell, web or cloud AI.</p>
      {!connected && <button onClick={() => setAdvanced(v => !v)} aria-expanded={advanced} className="text-left flex items-center gap-1.5 text-[11.5px]" style={{color:'var(--theme-muted)'}}><ChevronDown size={14} style={{transform:advanced?'rotate(180deg)':undefined}}/> Advanced: use your own OAuth client</button>}
      {!connected && advanced && <div className="flex flex-col gap-2 rounded-xl p-3" style={{border:'1px solid var(--theme-border)'}}>
        <p className="studio-caption">For developers and self-hosted builds only. Create a Desktop app OAuth client in <a href="https://console.cloud.google.com/apis/credentials" target="_blank" rel="noreferrer" className="underline">Google Cloud Console <ExternalLink size={10} className="inline"/></a>. Enable Gmail and Calendar APIs and configure consent. </p>
        <input value={clientId} onChange={e => setClientId(e.target.value)} aria-label="Google OAuth client ID" placeholder="Client ID (…apps.googleusercontent.com)" className="bg-transparent outline-none text-[12px] font-mono rounded-lg px-2.5 py-2" style={{color:'var(--theme-text)',border:'1px solid var(--theme-border)'}}/>
        <input value={clientSecret} onChange={e => setClientSecret(e.target.value)} aria-label="Google OAuth client secret" placeholder="Desktop client secret" type="password" className="bg-transparent outline-none text-[12px] font-mono rounded-lg px-2.5 py-2" style={{color:'var(--theme-text)',border:'1px solid var(--theme-border)'}}/>
        <button onClick={() => void connect(true)} disabled={busy || importing || !status?.secureStorage || !clientId.trim() || !clientSecret.trim()} className="studio-action justify-center disabled:opacity-40">Continue to Google</button>
      </div>}
      {err && <div role="alert" className="text-[11.5px] rounded-lg px-2.5 py-2" style={{color:'var(--theme-error)',border:'1px solid var(--theme-border)'}}>{err}</div>}
    </section>
  )
}

/** The four-color Google "G". */
function GoogleG() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden>
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  )
}
