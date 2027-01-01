// Only the signed-in user's inbox, message body, read label and send are exposed.
// No arbitrary API paths, deletion, attachment retrieval, or automatic send retry.
import nodemailer from 'nodemailer'
import { simpleParser } from 'mailparser'

const BASE = 'https://gmail.googleapis.com/gmail/v1/users/me/messages'
const MAX_RESPONSE = 12 * 1024 * 1024
type Header = { name: string; value: string }
type GmailMessage = { id: string; internalDate?: string; labelIds?: string[]; snippet?: string; payload?: { headers?: Header[] }; raw?: string }
function messageId(id: unknown): string {
  if (typeof id !== 'string' || !/^[a-zA-Z0-9_-]{1,160}$/.test(id)) throw Error('Invalid Gmail message ID.')
  return id
}

async function readBoundedJson<T>(res: Response): Promise<T> {
  if (Number(res.headers.get('content-length')) > MAX_RESPONSE) throw Error('Email is too large to open in CodeMaxxing.')
  if (!res.body) throw Error('Google returned an empty response.')
  const reader = res.body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > MAX_RESPONSE) throw Error('Email is too large to open in CodeMaxxing.')
      chunks.push(value)
    }
  } finally { await reader.cancel().catch(() => {}) }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as T
}

export class GmailApi {
  constructor(private token: string, private assertCurrent: () => void = () => {}) {}
  private async request<T>(path: string, body?: unknown): Promise<T> {
    this.assertCurrent()
    const res = await fetch(BASE + path, {
      method: body === undefined ? 'GET' : 'POST', redirect: 'error',
      headers: { Authorization: 'Bearer ' + this.token, ...(body === undefined ? {} : {'Content-Type': 'application/json'}) },
      ...(body === undefined ? {} : {body: JSON.stringify(body)}),
      signal: AbortSignal.timeout(25000),
    })
    this.assertCurrent()
    if (!res.ok) {
      if (res.status === 401 || res.status === 403) throw Error('Gmail access was denied. Reconnect Google in Settings → Connections and review permissions.')
      if (res.status === 404) throw Error('Gmail message not found.')
      throw Error('Gmail request failed (' + res.status + '). Try refreshing.')
    }
    const result = await readBoundedJson<T>(res)
    this.assertCurrent()
    return result
  }

  async list(limit: number) { return (await this.listPage(limit)).messages }

  async listPage(limit: number, opts: { folder?: string; query?: string; pageToken?: string } = {}) {
    const maxResults = Number.isFinite(limit) ? Math.min(50, Math.max(1, Math.floor(limit))) : 25
    const params = new URLSearchParams({labelIds: opts.folder === 'sent' ? 'SENT' : 'INBOX', maxResults: String(maxResults)})
    if (typeof opts.query === 'string' && opts.query.trim()) params.set('q', opts.query.trim().slice(0, 512))
    if (typeof opts.pageToken === 'string' && opts.pageToken.length <= 2048) params.set('pageToken', opts.pageToken)
    const data = await this.request<{messages?: {id: string}[]; nextPageToken?: string}>('?' + params)
    const ids = (data.messages ?? []).slice(0, maxResults).map(m => messageId(m.id))
    const messages = []
    // Bound concurrent calls; Google list only returns opaque IDs.
    for (let i = 0; i < ids.length; i += 5) {
      const batch = await Promise.all(ids.slice(i, i + 5).map(async id => {
        const msg = await this.request<GmailMessage>('/' + id + '?format=metadata&metadataHeaders=From&metadataHeaders=To&metadataHeaders=Subject')
        const header = (name: string) => msg.payload?.headers?.find(h => h.name.toLowerCase() === name)?.value || ''
        const from = header(opts.folder === 'sent' ? 'to' : 'from')
        return {uid:id, from, fromName:from, snippet:msg.snippet || '', subject:header('subject') || '(no subject)', date:Number(msg.internalDate)||0, seen:!(msg.labelIds ?? []).includes('UNREAD')}
      }))
      messages.push(...batch)
    }
    return {messages:messages.sort((a,b) => b.date-a.date), nextPageToken:data.nextPageToken ?? null}
  }

  async get(uid: unknown, markRead = true) {
    const id = messageId(uid)
    const msg = await this.request<GmailMessage>('/' + id + '?format=raw')
    if (typeof msg.raw !== 'string' || !/^[A-Za-z0-9_=-]+$/.test(msg.raw)) throw Error('Gmail returned an invalid message.')
    const parsed = await simpleParser(Buffer.from(msg.raw, 'base64url'), {skipHtmlToText: false, skipTextToHtml: true})
    this.assertCurrent()
    let seen = !(msg.labelIds ?? []).includes('UNREAD')
    if (!seen && markRead) {
      try { await this.request('/' + id + '/modify', {removeLabelIds:['UNREAD']}); seen = true }
      catch { this.assertCurrent() /* read is still useful even if marking read failed */ }
    }
    return {uid:id, from:parsed.from?.text||'', to: Array.isArray(parsed.to) ? parsed.to.map(a=>a.text).join(', ') : parsed.to?.text||'', subject:parsed.subject||'(no subject)', date:Number(msg.internalDate)||parsed.date?.getTime()||0, text:parsed.text||'', seen}
  }

  async send(from: string, opts: {to: string; subject: string; text: string}) {
    if (!opts.to.trim() || /[\r\n]/.test(opts.to) || /[\r\n]/.test(opts.subject)) throw Error('Enter a valid recipient and subject.')
    // Use the local MIME encoder only: no SMTP, file loads, or URL fetching.
    const transport = nodemailer.createTransport({streamTransport:true, buffer:true, newline:'windows', disableFileAccess:true, disableUrlAccess:true})
    const result = await transport.sendMail({from, to:opts.to, subject:opts.subject, text:opts.text})
    if (!Buffer.isBuffer(result.message)) throw Error('Could not encode email.')
    const sent = await this.request<{id?:string}>('/send', {raw:result.message.toString('base64url')})
    if (!sent.id) throw Error('Gmail did not confirm delivery; check Sent before retrying.')
  }
}
