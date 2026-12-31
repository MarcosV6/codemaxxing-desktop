/**
 * Google OAuth PKCE flow (Desktop-app loopback)
 *
 * One sign-in connects BOTH Gmail (REST API) and Google
 * Calendar (REST v3). Uses the user's own OAuth client (created free in
 * Google Cloud Console, "Desktop app" type) — the id/secret are pasted once
 * in advanced self-hosted builds, or supplied by the publisher at build time.
 * Google treats desktop client secrets as non-confidential.
 *
 * Mirrors anthropicOAuth.ts: loopback http server + shell.openExternal.
 * Difference: Google allows ANY loopback port for Desktop clients, so we
 * bind port 0 and use whatever the OS hands us — no fixed-port collisions.
 */

import { createServer } from 'http'
import { randomBytes, createHash } from 'crypto'
import { shell } from 'electron'
import { respondOAuthCallback } from './oauthCallbackPage.js'

const AUTHORIZE_URL = 'https://accounts.google.com/o/oauth2/v2/auth'
const TOKEN_URL = 'https://oauth2.googleapis.com/token'
const REVOKE_URL = 'https://oauth2.googleapis.com/revoke'
// Gmail modify = read, send and mark read; calendar.events = calendar event access.
const SCOPES = 'openid email https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/calendar.events'

function base64url(buf: Buffer): string {
  return buf.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=/g, '')
}

function generatePKCE(): { verifier: string; challenge: string } {
  const verifier = base64url(randomBytes(32))
  const challenge = base64url(createHash('sha256').update(verifier).digest())
  return { verifier, challenge }
}

// A returned scope list may be omitted when the granted scopes match the
// requested scopes. If it is present, honor any narrower grant.
export function hasGoogleWorkspaceScopes(scope: unknown): boolean {
  if (scope === undefined) return true
  if (typeof scope !== 'string') return false
  const granted = new Set(scope.split(/\s+/))
  return ['https://www.googleapis.com/auth/gmail.modify', 'https://www.googleapis.com/auth/calendar.events'].every(s => granted.has(s))
}

export interface GoogleTokens {
  email: string
  accessToken: string
  refreshToken: string
  /** epoch ms */
  expiresAt: number
}

export async function loginGoogleOAuth(
  clientId: string,
  clientSecret: string,
  onStatus?: (msg: string) => void,
): Promise<GoogleTokens> {
  const { verifier, challenge } = generatePKCE()
  const state = base64url(randomBytes(16))

  return new Promise((resolve, reject) => {
    let settled = false
    let exchanging = false
    const finish = (fn: () => void) => { if (!settled) { settled = true; clearTimeout(timer); server.close(); fn() } }
    // Don't leave a dangling server if the user abandons the browser tab.
    const timer = setTimeout(() => finish(() => reject(new Error('Google sign-in timed out (5 min) — try again.'))), 5 * 60_000)

    const server = createServer(async (req, res) => {
      const url = new URL(req.url ?? '/', 'http://127.0.0.1')
      if (url.pathname !== '/callback') { res.writeHead(404); res.end('Not found'); return }
      if (settled || exchanging) { res.writeHead(409); res.end('Sign-in already in progress'); return }

      const err = url.searchParams.get('error')
      const code = url.searchParams.get('code')
      const returnedState = url.searchParams.get('state')
      if (err || !code || returnedState !== state) {
        respondOAuthCallback(res, 'google', err ? 'denied' : !code ? 'missing-code' : 'state-mismatch')
        finish(() => reject(new Error(`Google sign-in failed: ${err ?? 'missing code/state'}`)))
        return
      }

      exchanging = true
      onStatus?.('Exchanging code for tokens…')
      try {
        const addr = server.address()
        const port = typeof addr === 'object' && addr ? addr.port : 0
        const tokenRes = await fetch(TOKEN_URL, {
          method: 'POST',
          signal: AbortSignal.timeout(20000),
          redirect: 'error',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            grant_type: 'authorization_code',
            client_id: clientId,
            client_secret: clientSecret,
            code,
            code_verifier: verifier,
            redirect_uri: `http://127.0.0.1:${port}/callback`,
          }),
        })
        if (!tokenRes.ok) throw new Error(`Google token exchange failed (${tokenRes.status}). Retry sign-in.`)
        const data = (await tokenRes.json()) as {
          access_token: string; refresh_token?: string; expires_in: number; scope?: string
        }
        if (!data.refresh_token) {
          // Happens when the consent screen was skipped (already granted) —
          // prompt=consent below should prevent it, but be explicit.
          throw new Error('Google did not return a refresh token. Remove the app at myaccount.google.com/permissions and sign in again.')
        }
        if (typeof data.access_token !== 'string' || !data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw new Error('Google returned incomplete sign-in credentials.')
        if (!hasGoogleWorkspaceScopes(data.scope)) throw new Error('Google did not grant both Gmail and Calendar access. Reconnect and review the requested permissions.')
        // Verify the identity with Google's own userinfo endpoint rather than
        // treating an unverified JWT payload or placeholder as an email address.
        const identity = await fetch('https://openidconnect.googleapis.com/v1/userinfo', {
          headers: { Authorization: `Bearer ${data.access_token}` },
          signal: AbortSignal.timeout(15000), redirect: 'error',
        })
        if (!identity.ok) throw new Error('Google could not verify the signed-in account.')
        const profile = await identity.json() as { email?: string; email_verified?: boolean }
        if (profile.email_verified !== true || typeof profile.email !== 'string' || !profile.email.includes('@')) throw new Error('Google did not return a verified email address.')
        const email = profile.email
        // A successful OAuth token is not proof that the project has enabled
        // both APIs. Read-only probes request only non-message/non-event
        // metadata and discard responses; no mailbox contents are fetched.
        onStatus?.('Checking Gmail and Calendar access…')
        await verifyGoogleServiceAccess(data.access_token)

        respondOAuthCallback(res, 'google', 'success')

        finish(() => resolve({
          email,
          accessToken: data.access_token,
          refreshToken: data.refresh_token!,
          expiresAt: Date.now() + data.expires_in * 1000,
        }))
      } catch (e: any) {
        respondOAuthCallback(res, 'google', 'exchange-failed')
        finish(() => reject(e))
      }
    })

    server.listen(0, '127.0.0.1', () => {
      const addr = server.address()
      const port = typeof addr === 'object' && addr ? addr.port : 0
      const params = new URLSearchParams({
        client_id: clientId,
        redirect_uri: `http://127.0.0.1:${port}/callback`,
        response_type: 'code',
        scope: SCOPES,
        state,
        code_challenge: challenge,
        code_challenge_method: 'S256',
        access_type: 'offline', // refresh token
        prompt: 'consent',      // force refresh_token even on re-auth
      })
      onStatus?.('Opening Google sign-in in your browser…')
      void shell.openExternal(`${AUTHORIZE_URL}?${params}`).catch(e => finish(() => reject(e)))
    })
    server.on('error', (e) => finish(() => reject(e)))
  })
}

export async function verifyGoogleServiceAccess(accessToken: string): Promise<void> {
  const probes = [
    ['Gmail', 'https://gmail.googleapis.com/gmail/v1/users/me/messages?maxResults=1&fields=resultSizeEstimate'],
    ['Google Calendar', 'https://www.googleapis.com/calendar/v3/calendars/primary/events?maxResults=1&fields=kind'],
  ] as const
  for (const [label, url] of probes) {
    const response = await fetch(url, {
      headers: { Authorization: `Bearer ${accessToken}` },
      signal: AbortSignal.timeout(15000), redirect: 'error',
    })
    await response.body?.cancel().catch(() => {})
    if (!response.ok) throw new Error(`${label} access could not be verified (${response.status}). Check the enabled Google API and granted permissions, then reconnect.`)
  }
}

export async function refreshGoogleToken(
  clientId: string,
  clientSecret: string,
  refreshToken: string,
): Promise<{ accessToken: string; expiresAt: number }> {
  const res = await fetch(TOKEN_URL, {
    method: 'POST', signal: AbortSignal.timeout(20000), redirect: 'error',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'refresh_token',
      client_id: clientId,
      client_secret: clientSecret,
      refresh_token: refreshToken,
    }),
  })
  if (!res.ok) throw new Error(`Google token refresh failed (${res.status}). Reconnect in Settings → Connections.`)
  const data = (await res.json()) as { access_token: string; expires_in: number; scope?: string }
  if (typeof data.access_token !== 'string' || !data.access_token || !Number.isFinite(data.expires_in) || data.expires_in <= 0) throw Error('Google returned incomplete refresh credentials. Reconnect Google.')
  if (!hasGoogleWorkspaceScopes(data.scope)) throw Error('Google access changed. Reconnect and review Gmail and Calendar permissions.')
  return { accessToken: data.access_token, expiresAt: Date.now() + data.expires_in * 1000 }
}

/** Best-effort revocation on disconnect. */
export async function revokeGoogleToken(token: string): Promise<boolean> {
  try {
    const response = await fetch(REVOKE_URL, { method: 'POST', headers: {'Content-Type':'application/x-www-form-urlencoded'}, body: new URLSearchParams({token}), signal: AbortSignal.timeout(15000), redirect: 'error' })
    await response.body?.cancel().catch(() => {})
    return response.ok
  } catch { return false }
}
