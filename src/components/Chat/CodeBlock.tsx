import React, { useState, useCallback } from 'react'
import { Copy, Check, Code2 } from 'lucide-react'

interface CodeBlockProps {
  children?: React.ReactNode
  /** Language class — rehype-highlight writes `language-ts hljs` etc. */
  languageClass?: string
  /** Raw code for the copy button. We extract this from children on mount
   *  because the rehype-highlighted tree is a nest of spans. */
  rawText: string
}

function prettyLang(cls: string): string {
  // Input like "language-ts hljs" → "ts"
  const m = cls.match(/language-([a-z0-9+#-]+)/i)
  return m ? m[1] : ''
}

/** Fenced code block with a hover-revealed copy button and a tiny language
 *  badge. Renders inside a <pre> from react-markdown so we keep the native
 *  scroll / selection behavior.
 *
 *  Memoized: rawText is stable for any given fenced block in a finished
 *  message, so historical CodeBlocks don't re-run on every streaming token. */
export const CodeBlock = React.memo(CodeBlockInner)

function CodeBlockInner({ children, languageClass = '', rawText }: CodeBlockProps) {
  const [copied, setCopied] = useState(false)

  const onCopy = useCallback(async () => {
    try {
      if (window.electron?.clipboard) {
        await window.electron.clipboard.writeText(rawText)
      } else if (navigator.clipboard) {
        await navigator.clipboard.writeText(rawText)
      }
      setCopied(true)
      setTimeout(() => setCopied(false), 1400)
    } catch {
      /* ignore — cheaper than a toast for a non-critical action */
    }
  }, [rawText])

  const lang = prettyLang(languageClass)

  return (
    <div className="studio-code-block relative group">
      <div className="code-surface studio-code-surface relative overflow-hidden">
        <div
          className="studio-code-header"
          style={{
            color: 'var(--theme-muted)',
            borderBottom: '1px solid var(--theme-hairline)',
            backgroundColor: 'color-mix(in srgb, var(--theme-bg-raised) 60%, transparent)',
          }}
        >
          <span className="studio-code-language"><Code2 size={15}/>{lang || 'Plain text'}</span>
          <button
            onClick={onCopy}
            className="studio-copy-message focus-ring"
            title={copied ? 'Copied!' : 'Copy code'}
          >
            {copied ? <Check size={11} /> : <Copy size={11} />}
            <span className="normal-case tracking-normal">{copied ? 'Copied' : 'Copy'}</span>
          </button>
        </div>
        <pre className="studio-code-pre overflow-x-auto m-0">
          {children}
        </pre>
      </div>
    </div>
  )
}
