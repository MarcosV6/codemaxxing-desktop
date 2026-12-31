// Installed-app OAuth client credentials identify the application, not the user.
// Desktop client secrets cannot be confidential in a distributed binary. Never
// use a server/web client secret here. Actual account tokens stay in OS storage.
export interface GoogleClientConfig { clientId: string; clientSecret: string }
declare const __CODEMAXXING_GOOGLE_CLIENT_ID__: string | undefined
declare const __CODEMAXXING_GOOGLE_CLIENT_SECRET__: string | undefined

export function normalizeGoogleClient(input?: Partial<GoogleClientConfig> | null): GoogleClientConfig | null {
  const clientId = input?.clientId?.trim() || ''
  const clientSecret = input?.clientSecret?.trim() || ''
  if (!clientId.endsWith('.apps.googleusercontent.com') || !clientSecret) return null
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
