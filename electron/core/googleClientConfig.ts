// Installed-app OAuth client credentials identify the application, not the user.
// Desktop client secrets cannot be confidential in a distributed binary. Never
// use a server/web client secret here. Actual account tokens stay in OS storage.
export interface GoogleClientConfig { clientId: string; clientSecret: string }
declare const __CODEMAXXING_GOOGLE_CLIENT_ID__: string | undefined
declare const __CODEMAXXING_GOOGLE_CLIENT_SECRET__: string | undefined

export function normalizeGoogleClient(input?: Partial<GoogleClientConfig> | null): GoogleClientConfig | null {
  const clientId = typeof input?.clientId === 'string' ? input.clientId.trim() : ''
  const clientSecret = typeof input?.clientSecret === 'string' ? input.clientSecret.trim() : ''
  if (!/^[A-Za-z0-9_-]+\.apps\.googleusercontent\.com$/.test(clientId) || !clientSecret || clientSecret.length > 512 || /\s/.test(clientSecret)) return null
  return { clientId, clientSecret }
}

export function packagedGoogleClient(): GoogleClientConfig | null {
  return normalizeGoogleClient({
    clientId: typeof __CODEMAXXING_GOOGLE_CLIENT_ID__ === 'string' ? __CODEMAXXING_GOOGLE_CLIENT_ID__ : '',
    clientSecret: typeof __CODEMAXXING_GOOGLE_CLIENT_SECRET__ === 'string' ? __CODEMAXXING_GOOGLE_CLIENT_SECRET__ : '',
  })
}

// Never combine a supplied ID with an unrelated stored or packaged secret.
export function resolveGoogleClient(
  supplied: Partial<GoogleClientConfig> | undefined,
  stored: Partial<GoogleClientConfig> | null,
  packaged: GoogleClientConfig | null,
): GoogleClientConfig | null {
  if (supplied) return normalizeGoogleClient(supplied)
  // Retain existing self-hosted accounts instead of silently migrating them.
  return normalizeGoogleClient(stored) ?? normalizeGoogleClient(packaged)
}

/** Accept only Google's installed/desktop client export, not web, service
 * account, or signed-in user credentials. Ignore unrelated metadata; URLs
 * used by the OAuth implementation are hard-coded to Google. */
export function parseGoogleDesktopClientJson(raw: string): GoogleClientConfig {
  if (raw.length > 65536) throw new Error('Choose the Google Desktop app client JSON (64 KB or smaller).')
  let data: any
  try { data = JSON.parse(raw.replace(/^\uFEFF/, '')) } catch { throw new Error('This is not a valid Google OAuth client JSON file.') }
  if (!data || typeof data !== 'object' || !data.installed || data.web || data.type || data.access_token || data.refresh_token ||
      data.installed.access_token || data.installed.refresh_token) {
    throw new Error('Choose the Desktop app OAuth client JSON, not web credentials, account tokens, or a service account key.')
  }
  const client = normalizeGoogleClient({ clientId: data.installed.client_id, clientSecret: data.installed.client_secret })
  if (!client) throw new Error('The file does not contain a valid Google Desktop OAuth client ID and client secret.')
  return client
}
