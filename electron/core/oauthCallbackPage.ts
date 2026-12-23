import type { ServerResponse } from 'node:http'

export type CallbackProvider = 'openai' | 'anthropic' | 'google' | 'openrouter'
export type CallbackOutcome = 'success' | 'missing-code' | 'state-mismatch' | 'denied' | 'exchange-failed'

const providerNames: Record<CallbackProvider, string> = {
  openai: 'ChatGPT',
  anthropic: 'Claude',
  google: 'Google',
  openrouter: 'OpenRouter',
}

const errorCopy: Record<Exclude<CallbackOutcome, 'success'>, string> = {
  'missing-code': 'The provider did not return an authorization code. Start a new sign-in from CodeMaxxing.',
  'state-mismatch': 'This sign-in request could not be verified. Start a new sign-in from CodeMaxxing.',
  'denied': 'Sign-in was cancelled or access was not granted. You can try again from CodeMaxxing.',
  'exchange-failed': 'The connection could not be completed. Return to CodeMaxxing to review the error and try again.',
}

/** Self-contained, local callback UI. Never put OAuth codes, state, tokens,
 * account details, or provider-supplied error strings into the HTML. */
export function renderOAuthCallbackPage(provider: CallbackProvider, outcome: CallbackOutcome): string {
  const name = providerNames[provider]
  const success = outcome === 'success'
  const heading = success ? "You're connected." : "Couldn't connect."
  const message = success
    ? (provider === 'google' ? 'Google authorization is complete. Return to CodeMaxxing to finish your email and calendar setup.' : `${name} sign-in is complete. You can return to your workspace in CodeMaxxing.`)
    : errorCopy[outcome]
  const status = success ? 'Connection successful' : 'Sign-in not completed'
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<meta name="referrer" content="no-referrer">
<meta name="color-scheme" content="dark">
<title>${success ? 'Connected' : 'Sign-in not completed'} | CodeMaxxing</title>
<style>
*{box-sizing:border-box}
:root{color-scheme:dark;--bg:#161b20;--panel:#1c242a;--border:#33454a;--text:#e9f1f0;--muted:#a3b1b7;--accent:#74e3bc;--secondary:#58cde7}
body{margin:0;min-height:100vh;display:grid;place-items:center;background:radial-gradient(ellipse at 77% 10%,#2a504a66,transparent 53%),radial-gradient(ellipse at 15% 87%,#1f43584d,transparent 48%),var(--bg);color:var(--text);font:15px/1.6 system-ui,-apple-system,"Segoe UI",sans-serif;padding:24px;isolation:isolate}
.orbits{position:fixed;inset:0;width:100%;height:100%;pointer-events:none;z-index:-1;opacity:.34}
main{width:min(100%,500px);border:1px solid var(--border);border-radius:24px;overflow:hidden;background:linear-gradient(147deg,#222f32,#1b2329 40%,#1b2329);box-shadow:0 26px 90px #0007;position:relative}
main::before{content:"";height:3px;position:absolute;left:0;right:0;top:0;background:linear-gradient(90deg,var(--accent),var(--secondary))}
header{padding:22px 30px;border-bottom:1px solid #34444b;display:flex;align-items:center;gap:10px;font-size:14px;font-weight:650}
.mark{width:35px;height:35px;display:grid;place-items:center;border:1px solid #41635d;border-radius:10px;background:#24423d;color:var(--accent)}
header small{margin-left:auto;font-size:10px;letter-spacing:.13em;font-weight:500;color:var(--muted);text-transform:uppercase}
.content{padding:38px 30px 32px}
.status-line{display:inline-flex;align-items:center;gap:7px;font-size:11px;font-weight:650;letter-spacing:.07em;text-transform:uppercase;color:var(--accent)}
.status-line::before{content:"";width:7px;height:7px;border-radius:50%;background:currentColor;box-shadow:0 0 12px currentColor}
.symbol{display:grid;place-items:center;width:52px;height:52px;border:1px solid #456b5d;border-radius:17px;color:var(--accent);background:#25433d;margin:22px 0 18px}
h1{font:400 clamp(32px,7vw,43px)/1.1 Georgia,"Times New Roman",serif;letter-spacing:-.045em;margin:0 0 13px}
p{margin:0;color:var(--muted);line-height:1.65}
.provider{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:23px 0 0;padding:13px 15px;border:1px solid #36464c;border-radius:11px;background:#151d22}
.provider span{color:var(--muted);font-size:12px}.provider strong{font-size:13px;font-weight:600;color:var(--text)}
footer{background:#131a20;border-top:1px solid #34444b;padding:19px 30px;display:flex;gap:12px;align-items:flex-start}
footer svg{flex-shrink:0;margin-top:3px;color:var(--accent)}
footer strong{font-size:13px;display:block;font-weight:600}footer p{font-size:12px;margin-top:2px}
.failure{--accent:#f0a0ad;--secondary:#e6c78a}.failure .symbol{color:var(--accent);border-color:#754c57;background:#422b34}
@media(max-width:420px){body{padding:16px}main{border-radius:18px}header,.content,footer{padding-left:22px;padding-right:22px}header small{display:none}.content{padding-top:29px}}
</style>
</head>
<body class="${success ? 'success' : 'failure'}">
<svg class="orbits" viewBox="0 0 1440 900" preserveAspectRatio="xMidYMid slice" fill="none" aria-hidden="true">
<g transform="translate(1050 185) rotate(-19)" stroke="#74e3bc" stroke-width="1">
<ellipse rx="305" ry="125" opacity=".38"/><ellipse rx="254" ry="104" opacity=".32"/><ellipse rx="205" ry="84" opacity=".26"/>
<ellipse rx="330" ry="145" transform="rotate(32)" stroke-dasharray="5 10" opacity=".35"/>
<circle cx="254" cy="0" r="4" fill="#74e3bc"/><circle cx="-155" cy="75" r="3" fill="#58cde7"/>
</g>
</svg>
<main>
<header><span class="mark"><svg viewBox="0 0 32 32" width="24" height="24" fill="none" stroke="currentColor" stroke-width="3.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10l7 6-7 6M28 10l-7 6 7 6M13 22h6"/></svg></span>CodeMaxxing<small>Account connection</small></header>
<section class="content">
<div class="status-line">${status}</div>
<div class="symbol" aria-hidden="true"><svg viewBox="0 0 24 24" width="28" height="28" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${success ? '<path d="m5 12 4 4L19 6"/>' : '<path d="M12 7v5m0 4h.01"/><circle cx="12" cy="12" r="9"/>'}</svg></div>
<h1>${heading}</h1>
<p>${message}</p>
<div class="provider"><span>Sign-in provider</span><strong>${name}</strong></div>
</section>
<footer><svg viewBox="0 0 24 24" width="19" height="19" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="13" rx="2"/><path d="M8 21h8m-4-3v3"/></svg><div><strong>Return to the desktop app</strong><p>${success ? 'You can safely close this browser tab.' : 'Close this tab, then try again in CodeMaxxing.'}</p></div></footer>
</main>
</body>
</html>`
}

export function respondOAuthCallback(res: ServerResponse, provider: CallbackProvider, outcome: CallbackOutcome): void {
  const status = outcome === 'success' ? 200 : outcome === 'exchange-failed' ? 500 : 400
  res.writeHead(status, {
    'Content-Type': 'text/html; charset=utf-8',
    'Cache-Control': 'no-store',
    'Connection': 'close',
    'Referrer-Policy': 'no-referrer',
    'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
  })
  res.end(renderOAuthCallbackPage(provider, outcome))
}
