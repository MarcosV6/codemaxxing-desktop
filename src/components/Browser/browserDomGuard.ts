import type { BrowserResult } from '../../types/browserControl'

export type DomAction =
  | { action: 'click'; selector?: string; text?: string }
  | { action: 'type'; selector: string; text: string; submit: boolean }
  | { action: 'select'; selector: string; value: string }
  | { action: 'inspect' }
  | { action: 'check-navigation'; url: string }
  | { action: 'check-history' }

type DomActionResult = { ok: true } | { ok: false; error: string }

/** Host-side check for direct navigation; also serialized into the guest for
 * link/form checks. This catches common explicit mutation URLs, not hidden
 * server behavior; ordinary search terms such as ?q=delete remain usable. */
export function browserNavigationRequiresManual(raw: string, base?: string): boolean {
  const normalize = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim()
  const action = /\b(?:delete|destroy|remove|erase|revoke|unsubscribe|subscribe|logout|signout|log out|sign out|send|submit|publish|approve|authorize|authorise|accept|confirm|purchase|buy|pay|transfer|withdraw|deposit|place order|complete order|cancel|reset|update|save)\b/
  try {
    const url = new URL(raw, base)
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) return true
    const path = normalize(decodeURIComponent(url.pathname + (url.hash ? '/' + url.hash.slice(1).split('?')[0] : '')))
    if (/(?:^|\/)(?:delete|destroy|remove|erase|revoke|unsubscribe|logout|signout|log out|sign out|send|submit|publish|approve|authorize|authorise|confirm|purchase|buy|pay|transfer|withdraw|deposit|place order|complete order|cancel order|cancel subscription)(?:\/|\s|\.|$)/.test(path)) return true
    // Check control-like query/hash parameters, never natural search text.
    const query = [...url.searchParams, ...new URLSearchParams(url.hash.slice(1).split('?').pop() || '')]
    for (const [k, v] of query) {
      const key = normalize(k)
      if (/^(?:action|operation|op|command|do|method|intent)$/.test(key) && action.test(normalize(v))) return true
      if (/^(?:delete|remove|send|submit|purchase|pay|logout|unsubscribe|confirm|approve|revoke)$/.test(key)) return true
    }
    return false
  } catch { return true }
}

/** Runs inside the active webview. Keep everything self-contained: only this
 * function and the serialized request are sent to the guest, never an arbitrary
 * model-written program. Resolve and inspect the actual control in the same
 * synchronous invocation as the action. This is defense in depth, not a proof
 * of website safety: arbitrary click handlers can have unexpected effects. */
export function runGuardedBrowserDomAction(request: DomAction, urlGuard = browserNavigationRequiresManual): DomActionResult | unknown[] {
  const manual = (reason: string): DomActionResult => ({ ok: false, error: `Manual action required in the browser: ${reason}. Please act on the page yourself; do not try another selector to bypass this restriction.` })
  const fail = (error: string): DomActionResult => ({ ok: false, error })
  const visible = (el: Element): boolean => !!el && el.getClientRects().length > 0 && getComputedStyle(el).visibility !== 'hidden' && getComputedStyle(el).display !== 'none' && !el.matches(':disabled') && !el.closest('[inert],[aria-hidden="true"],[aria-disabled="true"]')
  const normalize = (s: string) => s.normalize('NFKD').replace(/\p{M}/gu, '').replace(/([A-Z])([A-Z][a-z])/g, '$1 $2').replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').toLowerCase().replace(/\s+/g, ' ').trim()
  const secret = /\b(?:password|passwd|passphrase|passcode|pwd|username|user name|login id|otp|one time(?: code| password)?|2fa|mfa|totp|sms code|(?:verification|authentication|security|recovery|access|auth|backup|login) code|pin(?: code| number)?|cvv2?|cvc2?|cvn|cid|cc(?: number| no| num)|ccnum|cardnumber|creditcard|verificationcode|securitycode|otpcode|card(?:holder| number| details| security| expiry| expiration| code)|credit card|debit card|expiry(?: date)?|expiration date|payment method|bank account|account number|routing number|iban|ssn|social security|(?:api|private|secret|access) key|(?:access|refresh|auth|session|bearer) token|secret token|seed phrase|contraseña|contrasena|codigo de verificacion|code de verification|mot de passe|passwort)\b/
  const consequential = /\b(?:pay(?:ment)?(?: now| today| bill| order| invoice)?|purchase|buy(?: now)?|place (?:an? |your )?order|complete (?:the |your )?order|checkout|check out|book now|reserve now|make reservation|bid(?: now)?|send(?: message| email| mail| money| invitation| reply)?|reply|publish|post(?: comment| message| review)?|submit(?: application| order)?|sign in|signin|log in|login|log out|logout|sign out|sign up|signup|register|authorize|authorise|grant access|allow access|approve|accept(?: terms| invitation)?|agree|verify|activate|deactivate|delete|remove|erase|destroy|revoke|unsubscribe|subscribe|cancel(?: order| subscription| account| reservation)?|reset|change password|update account|confirm|finish(?: setup)?|save(?: changes| settings| payment)?|transfer|withdraw|deposit|donate|upload|follow|unfollow|like|dislike|retweet|repost|rsvp|apply(?: now)?|comprar|pagar|enviar|eliminar|confirmar|publicar|guardar|iniciar sesion|cerrar sesion|accepter|acheter|payer|envoyer|supprimer|confirmer|publier|kaufen|bezahlen|senden|loschen|bestatigen|veroffentlichen)\b/
  const contextRisk = /\b(?:checkout|check out|payment|billing|credit card|debit card|purchase|place order|order confirmation|sign in|signin|log in|login|log out|logout|sign out|sign up|signup|authentication|security code|verification code|reset password|change password|forgot password|account settings|account security|account details|profile settings|edit profile|delete account|unsubscribe|subscription|compose(?: message| mail| email)?|send message|send email|new message|write a review|post comment|delete confirmation|confirm deletion|bank transfer)\b/
  const mutationUrl = (raw: string) => urlGuard(raw, location.href)
  const ariaText = (e: Element) => (e.getAttribute('aria-labelledby') || '').split(/\s+/).filter(Boolean).map(id => document.getElementById(id)?.textContent || '').join(' ')
  const labels = (e: Element) => 'labels' in e ? Array.from((e as HTMLInputElement).labels || []).map(l => l.innerText || l.textContent || '').join(' ') : ''
  const textParts = (e: Element) => [e.getAttribute('aria-label'), ariaText(e), labels(e), e.getAttribute('title'), e.getAttribute('placeholder'), e instanceof HTMLSelectElement ? '' : e instanceof HTMLElement ? e.innerText : e.textContent, e.querySelector('img[alt]')?.getAttribute('alt'), e instanceof HTMLInputElement && ['submit', 'button', 'reset'].includes(e.type) ? e.value : ''].filter((v): v is string => !!v && !!v.trim())
  const ownText = (e: Element) => textParts(e).join(' ')
  const metadata = (e: Element) => normalize([ownText(e), e.getAttribute('name'), e.id, e.getAttribute('autocomplete'), e.getAttribute('data-action'), e.getAttribute('data-testid'), e.getAttribute('data-test'), e.getAttribute('data-qa'), e.getAttribute('formaction')].filter(Boolean).join(' '))
  const secretField = (e: Element) => {
    const type = (e as HTMLInputElement).type || ''
    // Unlabeled, constrained numeric entry is commonly an OTP/PIN/card
    // challenge even when the site omits autocomplete or semantic names.
    const numericChallenge = e instanceof HTMLInputElement && ['numeric', 'decimal', 'tel'].includes(e.inputMode) && e.maxLength >= 3 && e.maxLength <= 19 && !ownText(e)
    return numericChallenge || ['password', 'file'].includes(type) || /\b(?:cc-[\w-]+|one-time-code|current-password|new-password|webauthn)\b/i.test(e.getAttribute('autocomplete') || '') || secret.test(metadata(e))
  }
  const interactive = 'a[href],button,input,textarea,select,[role="button"],[role="link"],[role="tab"],[role="checkbox"],[role="radio"],[role="switch"],summary'
  const owningForm = (el: Element): HTMLFormElement | null => (el as HTMLInputElement).form || el.closest('form')
  const controls = (form: HTMLFormElement): Element[] => Array.from(form.elements)
  const formContext = (form: HTMLFormElement) => normalize([form.id, form.getAttribute('name'), form.getAttribute('aria-label'), ariaText(form), form.getAttribute('title'), form.getAttribute('action'), form.querySelector('legend,h1,h2,h3')?.textContent].filter(Boolean).join(' '))
  const nearbyContext = (el: Element) => {
    const regions: string[] = []
    // Do not classify the whole page's content: a normal search can be next to
    // a login dialog or unrelated advertisement. Use only the containing region.
    for (let parent = el.parentElement, depth = 0; parent && depth < 5 && parent !== document.body; parent = parent.parentElement, depth++) {
      regions.push([parent.id, parent.getAttribute('aria-label'), ariaText(parent), parent.getAttribute('title'), parent.getAttribute('data-action')].filter(Boolean).join(' '))
      if (parent.matches('fieldset,form,[role="dialog"],dialog,[role="alertdialog"],section,[role="region"]')) {
        regions.push(parent.querySelector('legend,h1,h2,h3,[role="heading"]')?.textContent || '')
      }
    }
    return normalize(regions.join(' '))
  }
  const riskyContext = (el: Element) => {
    const form = owningForm(el)
    if (form && (contextRisk.test(formContext(form)) || controls(form).some(e => e !== el && !e.matches('input[type="hidden"]') && secretField(e)))) return true
    if (contextRisk.test(nearbyContext(el))) return true
    try { return contextRisk.test(normalize(document.title + ' ' + decodeURIComponent(location.pathname))) } catch { return true }
  }
  const searchField = (el: Element) => el instanceof HTMLInputElement && (el.type === 'search' || /^(?:q|query|search|search[-_]?query|keyword|keywords)$/i.test(el.name) || /\b(?:search|find|query|keyword)\b/.test(metadata(el)))
  const safeSearch = (el: Element): boolean => {
    const form = owningForm(el)
    if (secretField(el) || riskyContext(el)) return false
    if (!form) return searchField(el) || (/\bsearch\b/.test(normalize(ownText(el))) && !consequential.test(normalize(ownText(el))))
    const formMethod = el.getAttribute('formmethod') || form.method || 'get'
    const formAction = el.getAttribute('formaction') || form.getAttribute('action') || location.href
    if (formMethod.toLowerCase() !== 'get' || mutationUrl(formAction)) return false
    const formFields = controls(form)
    const textual = formFields.filter(e => e instanceof HTMLTextAreaElement || e instanceof HTMLInputElement && !['hidden', 'submit', 'button', 'reset', 'checkbox', 'radio'].includes(e.type))
    if (!textual.length || !textual.every(searchField)) return false
    const safeButton = (e: Element) => {
      // Search/submit are valid labels in a search-only form. A label that also
      // contains a consequential verb (e.g. 'Search and buy') is not.
      const d = metadata(e).replace(/\bsubmit\b/g, '')
      if (textParts(e).some(t => /\bsubmit\b/.test(normalize(t)) && !/^(?:submit|submit search|search submit)$/.test(normalize(t)))) return false
      return !consequential.test(d)
    }
    if (formFields.some(e => {
      if (secretField(e)) return true
      if (e instanceof HTMLInputElement && e.type === 'hidden') {
        const key = normalize(e.name)
        return /^(?:action|operation|op|command|do|method|intent)$/.test(key) && consequential.test(normalize(e.value)) || /^(?:delete|remove|send|purchase|pay|logout|unsubscribe|confirm|approve|revoke)$/.test(key)
      }
      if (e instanceof HTMLButtonElement || e instanceof HTMLInputElement && ['submit', 'button'].includes(e.type)) return !safeButton(e)
      return false
    })) return false
    if (!safeButton(el)) return false
    return true
  }
  const blockReason = (el: Element, action: 'click' | 'type' | 'select', submit = false): string | null => {
    if (secretField(el)) return 'credentials, verification codes, payment details, and files must be handled by you'
    if (riskyContext(el)) return 'this control belongs to an account, payment, messaging, or other sensitive workflow'
    if (action === 'type' || action === 'select') {
      if (submit && !safeSearch(el)) return 'only clearly identifiable search forms can be submitted automatically'
      // Editing inputs in a generic form is allowed, but sensitive fields and
      // contexts are not; do not type or change controls whose metadata itself
      // indicates an external/consequential action.
      if (consequential.test(metadata(el))) return 'this field indicates a consequential action'
      if (action === 'type' && !ownText(el).trim() && !searchField(el)) return 'this text field has no readable label to establish its purpose'
      return null
    }
    if (el.closest('a[href]') && mutationUrl(el.closest('a[href]')!.getAttribute('href') || '')) return 'this link is not an ordinary navigation or appears to trigger an action'
    const isSubmit = el instanceof HTMLButtonElement && el.type === 'submit' && !!owningForm(el) || el instanceof HTMLInputElement && el.type === 'submit'
    if (isSubmit) return safeSearch(el) ? null : 'only clearly identifiable search forms can be submitted automatically'
    if (!ownText(el).trim()) return 'this control has no readable label to establish its purpose'
    const description = metadata(el)
    // A clearly labeled search or filter action remains useful. No broad
    // exception (e.g. "Apply for job" is not a filter).
    const ordinaryFilter = textParts(el).every(t => /^(?:apply|remove|reset|clear) (?:all )?filters?$/.test(normalize(t))) && !consequential.test(description.replace(/\b(?:apply|remove|reset|clear) (?:all )?filters?\b/g, ''))
    if (consequential.test(description) && !ordinaryFilter) return 'this control appears to send, purchase, submit, change account data, or perform another consequential action'
    if (textParts(el).some(t => /^(?:continue|next|done|ok|yes|go|proceed)$/.test(normalize(t))) && (owningForm(el) || el.closest('[role="dialog"],dialog,[role="alertdialog"]'))) return 'this ambiguous form or dialog action requires direct review'
    return null
  }

  if (request.action === 'check-navigation') return mutationUrl(request.url) ? manual('this address appears to perform an action or is not an ordinary HTTP(S) address') : { ok: true }
  if (request.action === 'check-history') {
    // Navigation history does not expose the HTTP method of a stored request.
    // Never replay history from known sensitive pages or a visible challenge.
    if (mutationUrl(location.href) || contextRisk.test(normalize(document.title + ' ' + decodeURIComponent(location.pathname))) || Array.from(document.forms).some(form => visible(form) && (contextRisk.test(formContext(form)) || controls(form).some(e => visible(e) && secretField(e))))) return manual('history may replay a sensitive page or submission')
    return { ok: true }
  }
  if (request.action === 'inspect') {
    const path = (e: Element) => {
      if (e.id && document.querySelectorAll('#' + CSS.escape(e.id)).length === 1) return '#' + CSS.escape(e.id)
      const parts: string[] = []
      for (let p: Element | null = e; p && parts.length < 15; p = p.parentElement) {
        let n = 1, sibling = p.previousElementSibling
        while (sibling) { if (sibling.localName === p.localName) n++; sibling = sibling.previousElementSibling }
        parts.unshift(p.localName + ':nth-of-type(' + n + ')')
      }
      return parts.join(' > ')
    }
    return Array.from(document.querySelectorAll(interactive)).filter(e => visible(e) && !(e instanceof HTMLInputElement && e.type === 'hidden') && !secretField(e)).slice(0, 80).map(e => {
      const reason = blockReason(e, e instanceof HTMLSelectElement ? 'select' : e instanceof HTMLInputElement && !['submit', 'button', 'reset', 'checkbox', 'radio'].includes(e.type) || e instanceof HTMLTextAreaElement ? 'type' : 'click')
      return {
        selector: path(e), tag: e.localName, type: (e as HTMLInputElement).type || undefined, label: ownText(e).trim().slice(0, 140),
        // Avoid advertising action URLs and option values for manual controls.
        href: !reason && e.localName === 'a' ? e.getAttribute('href')?.slice(0, 512) : undefined,
        options: !reason && e instanceof HTMLSelectElement ? Array.from(e.options).slice(0, 25).map(o => ({ value: o.value.slice(0, 200), label: o.text.slice(0, 100) })) : undefined,
        manualOnly: reason ? true : undefined, reason: reason || undefined,
      }
    })
  }

  let matches: Element[]
  if (request.selector) {
    try { matches = Array.from(document.querySelectorAll(request.selector)).filter(visible) } catch { return fail('Invalid browser selector.') }
  } else if (request.action === 'click' && request.text?.trim()) {
    const needle = normalize(request.text)
    matches = Array.from(document.querySelectorAll(interactive)).filter(e => visible(e) && [e instanceof HTMLElement ? e.innerText : '', e.getAttribute('aria-label') || '', ariaText(e), e.getAttribute('title') || '', e instanceof HTMLInputElement && ['submit', 'button'].includes(e.type) ? e.value : ''].some(v => normalize(v) === needle))
  } else return fail('A browser selector or target description is required.')
  if (matches.length !== 1) return fail('No unique visible matching control.')
  const matched = matches[0]
  const el = request.action === 'click' ? matched.closest(interactive) : matched
  if (!(el instanceof HTMLElement) || !visible(el)) return manual('the selected element is not a recognized, visible interactive control')
  const reason = blockReason(el, request.action, request.action === 'type' && request.submit)
  if (reason) return manual(reason)

  if (request.action === 'click') {
    if (el instanceof HTMLInputElement && !['submit', 'button', 'checkbox', 'radio', 'reset'].includes(el.type)) return manual('clicking a text field is not an ordinary click action; use the text tool if appropriate')
    // Resetting a form may destroy user-entered data even if unlabeled.
    if ((el instanceof HTMLInputElement || el instanceof HTMLButtonElement) && el.type === 'reset') return manual('resetting a form can discard data')
    el.scrollIntoView({ block: 'center' })
    el.click()
  } else if (request.action === 'type') {
    if (!(el instanceof HTMLTextAreaElement) && !(el instanceof HTMLInputElement) || el.readOnly || (el instanceof HTMLInputElement && ['password', 'file', 'hidden', 'checkbox', 'radio', 'submit', 'button', 'reset', 'image'].includes(el.type))) return fail('No writable ordinary text field.')
    el.focus()
    const proto = el instanceof HTMLTextAreaElement ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype
    const desc = Object.getOwnPropertyDescriptor(proto, 'value')
    if (!desc?.set) return fail('This field cannot be typed into automatically.')
    desc.set.call(el, request.text)
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
    if (request.submit) {
      // A site's change handler may synchronously replace or reconfigure the
      // form. Re-check before triggering submission.
      if (!el.isConnected || !safeSearch(el)) return manual('the search form changed after typing, so submission was stopped')
      if (el.form) el.form.requestSubmit()
      else {
        const k = { key: 'Enter', code: 'Enter', keyCode: 13, which: 13, bubbles: true }
        el.dispatchEvent(new KeyboardEvent('keydown', k)); el.dispatchEvent(new KeyboardEvent('keyup', k))
      }
    }
  } else if (request.action === 'select') {
    if (!(el instanceof HTMLSelectElement)) return fail('No unique visible select with that enabled option.')
    const options = Array.from(el.options).filter(o => !o.disabled && !o.closest('optgroup[disabled]') && o.value === request.value)
    if (options.length !== 1) return fail('No unique visible select with that enabled option.')
    if (consequential.test(normalize(options[0].text + ' ' + options[0].value)) || secret.test(normalize(options[0].text + ' ' + options[0].value))) return manual('the selected option indicates a consequential action or sensitive data')
    el.value = request.value
    el.dispatchEvent(new Event('input', { bubbles: true }))
    el.dispatchEvent(new Event('change', { bubbles: true }))
  }
  return { ok: true }
}

export function guardedBrowserScript(request: DomAction): string {
  return `(${runGuardedBrowserDomAction.toString()})(${JSON.stringify(request)}, (${browserNavigationRequiresManual.toString()}))`
}

/** No truthy values accepted: only a structured, explicit result is valid. */
export function guardedBrowserResult(value: unknown): Pick<BrowserResult, 'ok' | 'error'> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return { ok: false, error: 'Browser action returned an unexpected result.' }
  const result = value as Record<string, unknown>
  if (result.ok === true) return { ok: true }
  return { ok: false, error: typeof result.error === 'string' ? result.error.slice(0, 500) : 'Browser action did not complete.' }
}
