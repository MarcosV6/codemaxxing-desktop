import React, { useState } from 'react'
import { useAppStore } from '../../store/appStore'
import { MessageCircle } from 'lucide-react'
import type { PendingAsk } from '../../store/appStore'

interface Props {
  ask: PendingAsk
}

export function AskUserPrompt({ ask }: Props) {
  const [reply, setReply] = useState('')
  const [busy,setBusy]=useState(false)
  const [error,setError]=useState('')
  const respondToAsk = useAppStore((s) => s.respondToAsk)

  const submit = async (value: string) => {
    if (!value.trim()||busy) return
    const stillPending=()=>{const current=useAppStore.getState().pendingAsk; return current?.sessionId===ask.sessionId&&current.askId===ask.askId}
    if(!stillPending())return
    setBusy(true);setError('')
    try{await respondToAsk(value.trim());if(stillPending())setError('Your reply was not accepted. Try again.')}
    catch{if(stillPending())setError('Could not send your reply. Try again.')}
    finally{setBusy(false)}
  }

  return (
    <div
      className="studio-ask-card studio-action-card animate-fade-in"
      style={{
        backgroundColor: 'color-mix(in srgb, var(--theme-primary) 5%, transparent)',
        border: '1px solid color-mix(in srgb, var(--theme-primary) 18%, transparent)',
        boxShadow: 'inset 3px 0 0 0 var(--theme-primary)',
      }}
    >
      <div className="flex items-center gap-2 mb-2">
        <MessageCircle size={13} style={{ color: 'var(--theme-primary)' }} />
        <span className="studio-action-label" style={{ color: 'var(--theme-primary)' }}>
          Your input is needed
        </span>
      </div>
      <div className="studio-ask-question" style={{ color: 'var(--theme-text)' }}>
        {ask.question}
      </div>

      {ask.options && ask.options.length > 0 ? (
        <div className="flex flex-wrap gap-2">
          {ask.options.map((opt, i) => (
            <button
              key={i}
              disabled={busy}
              onClick={() => void submit(opt)}
              className="studio-action-option focus-ring"
              style={{ backgroundColor: 'var(--theme-primary)', color: 'var(--theme-on-primary)' }}
            >
              {opt}
            </button>
          ))}
        </div>
      ) : (
        <form
          onSubmit={(e) => { e.preventDefault(); void submit(reply) }}
          className="studio-ask-form"
        >
          <input
            aria-label="Your answer"
            value={reply}
            onChange={(e) => setReply(e.target.value)}
            placeholder="Type your answer…"
            className="flex-1 text-[13px] px-3 py-2 rounded-md outline-none focus-ring"
            style={{
              backgroundColor: 'var(--theme-bg-raised)',
              color: 'var(--theme-text)',
              border: '1px solid var(--theme-hairline)',
            }}
          />
          <button
            type="submit"
            disabled={!reply.trim()||busy}
            className="px-3 py-1.5 rounded-md text-[12.5px] font-medium transition-colors disabled:opacity-40"
            style={{ backgroundColor: 'var(--theme-primary)', color: 'var(--theme-on-primary)' }}
          >
            {busy?'Sending…':'Reply'}
          </button>
        </form>
      )}
      {error&&<p className="studio-permission-warning" role="alert">{error}</p>}
    </div>
  )
}
