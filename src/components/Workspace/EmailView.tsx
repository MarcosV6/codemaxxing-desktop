import { useEffect, useState, useCallback, useRef, useMemo } from 'react'
import { useAppStore } from '../../store/appStore'
import { WorkspaceAssistant } from './WorkspaceAssistant'
import { GoogleConnectCard } from './GoogleConnectCard'
import './productivity-studio.css'
import { ResizeHandle } from '../Shared/Resizable'
import { useResizablePanel } from '../Shared/useResizablePanel'
import { PanelLeft, ArrowLeft, Loader2, RefreshCw, Send, Settings as Cog, PenSquare, Inbox, Search, Reply, Mail, CheckCircle2, X, ChevronDown, ShieldCheck } from 'lucide-react'

interface Msg { uid: number | string; from: string; fromName: string; subject: string; date: number; seen: boolean; snippet?: string }
interface FullMsg { uid: number | string; from: string; to: string; subject: string; date: number; text: string; seen?: boolean }
interface Account { email: string; imapHost: string; imapPort: number; smtpHost: string; smtpPort: number; passwordSet: boolean; authType?: 'google' | 'password' }

const initials = (name: string) => name.replace(/<.*>/, '').trim().split(/[\s@.]+/).slice(0,2).map(w=>w[0]?.toUpperCase()).join('') || 'M'
const displayName = (name: string) => name.replace(/<.*>/,'').trim().replace(/^"|"$/g,'') || name || 'Unknown sender'
const fmtDate = (ms: number) => (ms ? new Date(ms).toLocaleString(undefined, { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }) : '')

/**
 * Email as a full-page workspace: inbox list (left) → the open message / compose
 * / account setup (center), the agent assistant docked on the right. The open
 * message is reported to main so the agent's email_read targets it; email_send
 * goes through the connected Gmail API or configured SMTP account.
 */
export function EmailView({ onNewSession }: { onNewSession: () => void }) {
  const close = useAppStore((s) => s.closeEmail)
  const activeSessionId = useAppStore((s) => s.activeSessionId)

  const [account, setAccount] = useState<Account | null>(null)
  const [view, setView] = useState<'inbox' | 'setup' | 'compose'>('inbox')
  const [messages, setMessages] = useState<Msg[]>([])
  const [loadingList, setLoadingList] = useState(false)
  const [openMsg, setOpenMsg] = useState<FullMsg | null>(null)
  const [loadingMsg, setLoadingMsg] = useState(false)
  const [err, setErr] = useState<string | null>(null)
  const [f, setF] = useState({ email: '', password: '', imapHost: '', imapPort: 993, smtpHost: '', smtpPort: 465 })
  const [savingAcct, setSavingAcct] = useState(false)
  const [c, setC] = useState({ to: '', subject: '', text: '' })
  const [sending, setSending] = useState(false)
  const [listOpen, setListOpen] = useState(false)
  const [folder, setFolder] = useState<'inbox' | 'sent'>('inbox')
  const [query, setQuery] = useState('')
  const [submittedQuery, setSubmittedQuery] = useState('')
  const [unreadOnly, setUnreadOnly] = useState(false)
  const [pageToken, setPageToken] = useState<string | null>(null)
  const [notice, setNotice] = useState('')
  const [accountLoading, setAccountLoading] = useState(true)
  const [selected, setSelected] = useState<number|string|null>(null)
  const listRequest = useRef(0)
  const messageRequest = useRef(0)
  const queryRef = useRef({folder: 'inbox' as 'inbox'|'sent', query:''})
  const sendLock = useRef(false)
  const accountGeneration = useRef(0)
  const left = useResizablePanel({ storageKey: 'email-list', defaultWidth: 330, min: 250, max: 480, dock: 'left' })

  const loadList = useCallback(async (append?: string) => {
    const generation = accountGeneration.current
    const request = ++listRequest.current
    setLoadingList(true); setErr(null)
    if (!append) setPageToken(null)
    try {
      const r = await window.electron.email.list({ limit: 50, ...queryRef.current, ...(append ? {pageToken:append} : {}) })
      if (generation !== accountGeneration.current || request !== listRequest.current) return
      if (r.ok) {
        setMessages(prev => append ? [...new Map([...prev,...(r.messages||[])].map(m=>[m.uid,m])).values()] : r.messages || [])
        setPageToken(r.nextPageToken || null)
      } else setErr(r.error || 'Failed to load inbox')
    } catch { if(generation===accountGeneration.current && request===listRequest.current) setErr('Could not load mail. Try refreshing.') }
    finally { if(generation===accountGeneration.current && request===listRequest.current) setLoadingList(false) }
  }, [])

  useEffect(() => {
    const reloadAccount = async () => {
      const generation = ++accountGeneration.current
      ++messageRequest.current; ++listRequest.current
      setAccountLoading(true); setOpenMsg(null); setSelected(null); setMessages([]); setErr(null); setNotice(''); setLoadingList(false); setLoadingMsg(false); setAccount(null); setView('setup')
      setC({to:'',subject:'',text:''}); setFolder('inbox'); setQuery(''); setSubmittedQuery(''); setUnreadOnly(false); setPageToken(null); queryRef.current={folder:'inbox',query:''}
      window.electron.email.setActive(null)
      try {
        const r = await window.electron.email.getAccount()
        if(generation !== accountGeneration.current) return
        const acct = r.ok ? r.account : null
        setAccount(acct)
        if (acct) { setF((p) => ({ ...p, email: acct.email, password: '', imapHost: acct.imapHost, imapPort: acct.imapPort, smtpHost: acct.smtpHost, smtpPort: acct.smtpPort })); setView('inbox'); void loadList() }
      } catch { if(generation===accountGeneration.current) setErr('Could not check your email connection.') }
      finally { if(generation===accountGeneration.current) setAccountLoading(false) }
    }
    void reloadAccount()
    const unsubscribe = window.electron.google.onChanged(() => void reloadAccount())
    // Increment the latest generation intentionally, invalidating pending reads.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    return () => { ++accountGeneration.current; unsubscribe() }
  }, [loadList])

  const selectFolder = (next: 'inbox'|'sent') => {
    ++messageRequest.current; setLoadingMsg(false); setOpenMsg(null); setSelected(null); setFolder(next); setQuery('');setSubmittedQuery('');setUnreadOnly(false);setView('inbox');setMessages([])
    queryRef.current={folder:next,query:''}; void loadList()
  }
  const search = (value:string) => {
    setSubmittedQuery(value.trim())
    if(account?.authType==='google') {
      ++messageRequest.current;setLoadingMsg(false);setOpenMsg(null);setSelected(null);setMessages([])
      queryRef.current={folder,query:value.trim()};void loadList()
    }
  }
  const displayed = useMemo(()=>messages.filter(m=>(!unreadOnly||!m.seen) && (account?.authType==='google'||!submittedQuery||[m.from,m.fromName,m.subject].some(v=>v.toLowerCase().includes(submittedQuery.toLowerCase())))),[messages,unreadOnly,submittedQuery,account?.authType])
  const draftExists = !!(c.to||c.subject||c.text)
  const compose = () => { ++messageRequest.current;setLoadingMsg(false);setView('compose');setErr(null);setListOpen(false) }

  // report the open message so the agent's email_read targets it
  useEffect(() => {
    window.electron.email.setActive(account && view !== 'setup' ? { sessionId: activeSessionId, account: account.email, ...(view === 'inbox' && openMsg ? { uid: openMsg.uid, from: openMsg.from, to: openMsg.to, subject: openMsg.subject, text: openMsg.text } : {}) } : null)
    return () => window.electron.email.setActive(null)
  }, [openMsg, account, activeSessionId, view])

  const saveAccount = async () => {
    setSavingAcct(true)
    try { const saved = await window.electron.email.saveAccount(f); if(!saved.ok){setErr('error' in saved && typeof saved.error==='string'?saved.error:'Could not connect account');return} const r = await window.electron.email.getAccount(); setAccount(r.ok ? r.account : null); setView('inbox'); queryRef.current={folder:'inbox',query:''};setFolder('inbox');setQuery('');setSubmittedQuery('');void loadList() }
    catch { setErr('Could not save this account.') } finally { setSavingAcct(false) }
  }
  const openMessage = async (uid: number | string) => {
    setListOpen(false); setView('inbox'); setSelected(uid); setErr(null);setNotice('')
    const generation = accountGeneration.current, request=++messageRequest.current
    setLoadingMsg(true); setOpenMsg(null)
    try { const r = await window.electron.email.get(uid); if(generation !== accountGeneration.current || request !== messageRequest.current) return; if (r.ok && r.message) { setOpenMsg(r.message); setMessages((prev) => prev.map((m) => (m.uid === uid ? { ...m, seen: r.message?.seen ?? true } : m))) } else setErr(r.error || 'Could not read message') }
    catch { if(generation===accountGeneration.current && request===messageRequest.current) setErr('Could not read the message. Try again.') }
    finally { if(generation===accountGeneration.current && request===messageRequest.current) setLoadingMsg(false) }
  }
  const send = async () => {
    if (!c.to.trim() || !account || sendLock.current) return
    const generation=accountGeneration.current
    sendLock.current=true;setSending(true); setErr(null)
    try { const r = await window.electron.email.send({...c,expectedAccount:account.email}); if(generation!==accountGeneration.current)return; if (r.ok) { setC({ to: '', subject: '', text: '' }); setView('inbox');setNotice('Message sent.');if(folder==='sent')void loadList() } else setErr(r.error || 'Send failed') }
    catch { if(generation===accountGeneration.current)setErr('Delivery could not be confirmed. Check Sent before retrying.') }
    finally { sendLock.current=false;setSending(false) }
  }

  const field = (label: string, value: string | number, onChange: (v: string) => void, type = 'text', placeholder = '') => (
    <label className="flex flex-col gap-1 text-[11.5px]" style={{ color: 'var(--theme-muted)' }}>
      {label}
      <input type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} className="bg-transparent outline-none text-[12.5px] rounded-lg px-2.5 py-2" style={{ color: 'var(--theme-text)', backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }} />
    </label>
  )

  const iconBtn = 'productivity-icon'

  return (
    <div className="workspace-studio productivity-studio flex-1 flex overflow-hidden">
      <aside className="studio-list mail-list relative flex flex-col shrink-0 h-full" data-open={listOpen} style={{width:left.width}}>
        <ResizeHandle handleProps={left.handleProps} label="inbox" />
        <div className="mail-heading"><div className="productivity-kicker"><Mail size={14}/> Mail workspace</div><div className="flex items-center justify-between gap-2"><h1>Email</h1><button className="studio-list-close productivity-icon" onClick={()=>setListOpen(false)} aria-label="Close inbox"><X size={17}/></button></div></div>
        {account && <>
          <div className="mail-account"><span className="account-avatar">{initials(account.email)}</span><div className="min-w-0"><strong>{account.authType==='google'?'Google Mail':'Connected mailbox'}</strong><small title={account.email}>{account.email}</small></div><button onClick={()=>{setView('setup');setListOpen(false)}} className={iconBtn} title="Account settings" aria-label="Account settings"><Cog size={15}/></button></div>
          <button onClick={compose} className="productivity-primary mail-compose"><PenSquare size={16}/>{draftExists?'Resume draft':'New message'}</button>
          <div className="mail-folders">
            <button data-active={folder==='inbox'} onClick={()=>selectFolder('inbox')}><Inbox size={16}/> Inbox</button>
            {account.authType==='google'&&<button data-active={folder==='sent'} onClick={()=>selectFolder('sent')}><Send size={15}/> Sent</button>}
          </div>
          <form onSubmit={e=>{e.preventDefault();search(query)}} className="mail-search"><Search size={15}/><input aria-label="Search mail" placeholder={account.authType==='google'?'Search mail':'Filter recent mail'} value={query} onChange={e=>setQuery(e.target.value)}/>{query&&<button type="button" onClick={()=>{setQuery('');search('')}} aria-label="Clear search"><X size={13}/></button>}</form>
          <div className="mail-list-tools"><button data-active={!unreadOnly} onClick={()=>setUnreadOnly(false)}>All</button>{folder==='inbox'&&<button data-active={unreadOnly} onClick={()=>setUnreadOnly(true)}>Unread</button>}<span className="flex-1"/><button title="Refresh mail" aria-label="Refresh mail" onClick={()=>void loadList()} disabled={loadingList}><RefreshCw size={14} className={loadingList?'animate-spin':''}/></button></div>
        </>}
        <div className="flex-1 min-h-0 overflow-y-auto mail-message-list">
          {loadingList && !messages.length ? <div className="productivity-empty"><Loader2 size={20} className="animate-spin"/><p>Loading mail…</p></div> : account && !displayed.length ? <div className="productivity-empty"><Inbox size={25}/><p>{err?'Mail unavailable':submittedQuery||unreadOnly?'No matching messages':folder==='sent'?'No sent messages':'You’re all caught up'}</p><small>{err?'Use Refresh to try again.':submittedQuery?'Try a different search.':'New messages will appear here.'}</small></div> : displayed.map(m=>(
            <button key={m.uid} onClick={()=>void openMessage(m.uid)} className="mail-row" data-selected={selected===m.uid} data-unread={!m.seen}>
              <span className="mail-avatar">{initials(m.fromName||m.from)}</span><span className="mail-row-copy"><span className="mail-sender"><strong>{displayName(m.fromName||m.from)}</strong><small>{fmtDate(m.date)}</small></span><span className="mail-subject">{m.subject}</span>{m.snippet&&<span className="mail-snippet">{m.snippet}</span>}</span>{!m.seen&&<i className="unread-dot"/>}
            </button>
          ))}
          {pageToken&&<button disabled={loadingList} className="studio-action mail-load-more" onClick={()=>void loadList(pageToken)}><ChevronDown size={14}/> {loadingList?'Loading…':'Load more'}</button>}
        </div>
        {account&&<div className="mail-list-footer">{displayed.length} {displayed.length===1?'message':'messages'} shown{account.authType!=='google'?' · Latest 50':''}</div>}
      </aside>
      <div className="studio-content flex-1 flex flex-col min-w-0">
        <div className="productivity-bar"><button onClick={()=>setListOpen(v=>!v)} className="studio-list-toggle studio-action" aria-expanded={listOpen}><PanelLeft size={16}/> Mail</button><div className="min-w-0 flex-1"><span className="productivity-kicker">Workspace / Email</span><h2>{view==='compose'?'New message':view==='setup'?'Account settings':folder==='sent'?'Sent':'Inbox'}</h2></div>{account&&<button onClick={compose} className="productivity-primary mail-compact-compose"><PenSquare size={15}/><span>{draftExists?'Draft':'Compose'}</span></button>}<button onClick={close} className="productivity-icon" aria-label="Exit email workspace" title="Back"><ArrowLeft size={16}/></button></div>
        {err && <div role="alert" className="productivity-alert">{err}<button onClick={()=>setErr(null)} aria-label="Dismiss error"><X size={14}/></button></div>}
        {notice&&<div role="status" className="productivity-notice"><CheckCircle2 size={15}/>{notice}<button onClick={()=>setNotice('')} aria-label="Dismiss notification"><X size={14}/></button></div>}
        {accountLoading ? <div className="productivity-empty flex-1"><Loader2 size={22} className="animate-spin"/><p>Checking your connection…</p></div> : view === 'setup' ? (
          <div className="flex-1 overflow-y-auto p-6">
            <div className="max-w-[460px] mx-auto space-y-3">
              {/* The easy path: one Google sign-in connects email AND calendar. */}
              <GoogleConnectCard onConnected={() => {}} />
              <details className="rounded-xl p-3 space-y-3" style={{border:'1px solid var(--theme-border)'}}><summary className="cursor-pointer text-[12px]" style={{color:'var(--theme-muted)'}}>Advanced: connect a mail server manually</summary>
              <div className="text-[12.5px] mb-1" style={{ color: 'var(--theme-muted)' }}>For legacy/custom email accounts only. For Outlook and Microsoft 365, OAuth support requires a registered Microsoft application and is not available yet. Use an app password only if your provider supports it.</div>
              {/* provider presets — one click fills the server plumbing */}
              <div className="grid grid-cols-2 gap-2">
                {([
                  { name: 'Gmail', imapHost: 'imap.gmail.com', imapPort: 993, smtpHost: 'smtp.gmail.com', smtpPort: 465, help: 'https://myaccount.google.com/apppasswords', helpLabel: 'Create a Google app password (needs 2-step verification)' },
                  { name: 'iCloud', imapHost: 'imap.mail.me.com', imapPort: 993, smtpHost: 'smtp.mail.me.com', smtpPort: 587, help: 'https://appleid.apple.com/account/manage', helpLabel: 'Create an Apple app-specific password' },
                ] as const).map((p) => {
                  const active = f.imapHost === p.imapHost
                  return (
                    <button
                      key={p.name}
                      onClick={() => setF({ ...f, imapHost: p.imapHost, imapPort: p.imapPort, smtpHost: p.smtpHost, smtpPort: p.smtpPort })}
                      className="px-2 py-2 rounded-lg text-[12px] font-medium transition-colors"
                      style={{
                        border: active ? '1px solid var(--theme-primary)' : '1px solid var(--theme-border)',
                        backgroundColor: active ? 'color-mix(in srgb, var(--theme-primary) 10%, transparent)' : 'transparent',
                        color: active ? 'var(--theme-primary)' : 'var(--theme-text)',
                      }}
                    >
                      {p.name}
                    </button>
                  )
                })}
              </div>
              {(() => {
                const preset = [
                  { imapHost: 'imap.gmail.com', help: 'https://myaccount.google.com/apppasswords', label: 'Gmail needs an app password — create one here (requires 2-step verification)' },
                  { imapHost: 'imap.mail.me.com', help: 'https://appleid.apple.com/account/manage', label: 'iCloud needs an app-specific password — create one here' },
                ].find((p) => p.imapHost === f.imapHost)
                return preset ? (
                  <a href={preset.help} target="_blank" rel="noreferrer" className="block text-[11.5px] underline underline-offset-2" style={{ color: 'var(--theme-primary)' }}>
                    {preset.label} ↗
                  </a>
                ) : null
              })()}
              {field('Email address', f.email, (v) => setF({ ...f, email: v }), 'email', 'you@example.com')}
              {field(account?.passwordSet ? 'Password (leave blank to keep current)' : 'Password / app password', f.password, (v) => setF({ ...f, password: v }), 'password', '••••••••')}
              <div className="grid grid-cols-2 gap-3">
                {field('IMAP host', f.imapHost, (v) => setF({ ...f, imapHost: v }), 'text', 'imap.gmail.com')}
                {field('IMAP port', f.imapPort, (v) => setF({ ...f, imapPort: Number(v) || 993 }), 'number')}
                {field('SMTP host', f.smtpHost, (v) => setF({ ...f, smtpHost: v }), 'text', 'smtp.gmail.com')}
                {field('SMTP port', f.smtpPort, (v) => setF({ ...f, smtpPort: Number(v) || 465 }), 'number')}
              </div>
              <div className="flex items-center gap-2 pt-1">
                <button onClick={saveAccount} disabled={savingAcct || !f.email || !f.imapHost || !f.smtpHost} className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium disabled:opacity-40" style={{ backgroundColor: 'var(--theme-primary)', color: 'var(--theme-on-primary)' }}>{savingAcct ? <Loader2 size={13} className="animate-spin" /> : null} Save &amp; connect</button>
                {account && <button onClick={() => setView('inbox')} className="px-3 py-2 rounded-lg text-[12px]" style={{ color: 'var(--theme-muted)', border: '1px solid var(--theme-border)' }}>Cancel</button>}
              </div>
              </details>

            </div>
          </div>
        ) : view === 'compose' ? (
          <div className="studio-scroll flex-1 overflow-y-auto p-5">
            <div className="mail-compose-sheet max-w-[720px] mx-auto space-y-3">
              <button onClick={() => setView('inbox')} className="flex items-center gap-1 text-[11.5px] mb-1" style={{ color: 'var(--theme-muted)' }}><ArrowLeft size={12} /> Inbox</button>
              <h2 className="studio-subheading">New message</h2><p className="studio-caption">From {account?.email}. Review the recipient and message before sending. Unsent drafts remain in this workspace while it is open.</p>{field('To', c.to, (v) => setC({ ...c, to: v }), 'email', 'recipient@example.com')}
              {field('Subject', c.subject, (v) => setC({ ...c, subject: v }))}
              <label className="flex flex-col gap-1 text-[11.5px]" style={{ color: 'var(--theme-muted)' }}>Message
                <textarea value={c.text} onChange={(e) => setC({ ...c, text: e.target.value })} className="bg-transparent outline-none resize-none text-[12.5px] rounded-lg px-2.5 py-2 min-h-[320px]" style={{ color: 'var(--theme-text)', backgroundColor: 'var(--theme-bg-subtle)', border: '1px solid var(--theme-border)' }} />
              </label>
              <button onClick={send} disabled={sending || !c.to.trim()} className="flex items-center gap-1.5 px-3 py-2 rounded-lg text-[12px] font-medium disabled:opacity-40" style={{ backgroundColor: 'var(--theme-primary)', color: 'var(--theme-on-primary)' }}>{sending ? <Loader2 size={13} className="animate-spin" /> : <Send size={13} />} Send</button>
            </div>
          </div>
        ) : (
          <div className="flex-1 overflow-y-auto p-6 min-w-0">
            {loadingMsg ? (
              <div className="flex items-center gap-2 text-[12px] opacity-60"><Loader2 size={13} className="animate-spin" /> Loading…</div>
            ) : openMsg ? (
              <article className="mail-reader">
                <div className="productivity-kicker">{folder==='sent'?'Sent message':'Message'}</div>
                <h2>{openMsg.subject}</h2>
                <div className="mail-reader-header"><span className="mail-avatar large">{initials(openMsg.from)}</span><div className="min-w-0 flex-1"><strong>{displayName(openMsg.from)}</strong><small>{openMsg.from}</small><small>To: {openMsg.to}</small></div><time>{fmtDate(openMsg.date)}</time></div>
                <div className="mail-reader-body">{openMsg.text||'This message has no plain-text content.'}</div>
                <div className="mail-reader-actions">{folder==='inbox'&&<button onClick={()=>{if(draftExists){compose();return}setC({to:openMsg.from,subject:/^re:/i.test(openMsg.subject)?openMsg.subject:"Re: "+openMsg.subject,text:""});compose()}} className="studio-action"><Reply size={16}/> {draftExists?"Resume draft":"Reply"}</button>}<span><ShieldCheck size={13}/> Plain text · external content blocked</span></div>
              </article>
            ) : (
              <div className="productivity-empty h-full"><div className="productivity-empty-icon"><Mail size={32}/></div><h3>Your inbox, in focus</h3><p>Choose a message to read, reply, or work through it with your local assistant.</p><button className="studio-action studio-list-toggle" onClick={()=>setListOpen(true)}><Inbox size={15}/> Open mailbox</button></div>
            )}
          </div>
        )}
      </div>

      {/* right: docked assistant */}
      <WorkspaceAssistant focusMode onNewSession={onNewSession} hint={openMsg && view === "inbox" ? "Selected email · local models only" : "Email · local models only"} />
    </div>
  )
}
