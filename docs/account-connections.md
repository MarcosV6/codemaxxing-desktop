# Account connections (publisher setup)

CodeMaxxing users should not have to register a developer account or know their email server's ports. In Settings → Connections, Google uses the system browser and an installed-app OAuth client with PKCE. Tokens stay in encrypted OS-backed local storage. Existing personal Google clients and legacy accounts are preserved; manual protocols remain under Advanced.

## Enable Google in a distribution build

1. Register a Google Cloud project owned by CodeMaxxing. Configure its external OAuth consent screen with accurate branding, privacy policy, support information, and declared scopes.
2. Enable Gmail API and Google Calendar API. Create an OAuth client of type **Desktop app** (not Web application), with system browser + loopback redirect. For development, add only authorized test users. Do not bypass Google's verification.
3. Configure the distribution workflow's build environment using the **Desktop app** client fields:
   - `CODEMAXXING_GOOGLE_DESKTOP_CLIENT_ID`
   - `CODEMAXXING_GOOGLE_DESKTOP_CLIENT_SECRET`

The installed client secret is necessarily extractable from a distributed desktop executable; it is not a confidential server secret. Never substitute a web/server client secret. Don't commit credentials to source, log them, or expose account access/refresh tokens to the renderer. Builds without both fields display an accurate unavailable state, while authorized test users can import their Desktop app JSON using Settings → Connections → Import Google desktop client. This file is parsed in the main process; its two client fields are encrypted with OS secure storage and never returned to the renderer. No OAuth tokens or client credentials belong in GitHub. After importing, click Sign in with Google and grant the stated permissions. Disconnect removes account tokens, and Remove clears the separately imported client.

Google's current connection uses Gmail REST (`https://www.googleapis.com/auth/gmail.modify`: list/read, mark read, send) and Calendar REST (`https://www.googleapis.com/auth/calendar.events`: read and create events), plus openid/email for account identity. Gmail modify is restricted; calendar.events is sensitive. Register these exact scopes and complete required verification before public launch. Testing-mode refresh tokens may expire after seven days. Test with actual approved accounts including declined/partial consent, expired tokens, revoked permission, disconnect and account switching. Never claim approval or live authentication based on mocked tests.

- [Installed-app OAuth](https://developers.google.com/identity/protocols/oauth2/native-app)
- [Gmail scopes](https://developers.google.com/workspace/gmail/api/auth/scopes)
- [Restricted scope verification](https://developers.google.com/identity/protocols/oauth2/production-readiness/restricted-scope-verification)

## Microsoft and other connections

A Microsoft Entra public client registration supporting personal and organizational accounts and delegated Microsoft Graph mail/calendar permissions is required. Implement Graph-based inbox/read/send/calendar operations with PKCE, local token storage and disconnect/reconnect. No client secret should be shipped for a Microsoft public client. Tenant policies may require admin consent. Until that integration is implemented and tested, Settings shows Microsoft as planned, not a working login. Apple/custom servers can still use supported app-specific credentials under Advanced; do not advertise Apple account OAuth without an actual sanctioned API.

- [Microsoft desktop app registration](https://learn.microsoft.com/en-us/entra/identity-platform/scenario-desktop-app-registration)

## Built-in Plugins

Settings → Plugins includes opt-in public Wikipedia search, public GitHub repo/README lookup and the US National Weather Service. Each is a bounded read-only GET through the existing public-network guard; no arbitrary URLs, shell installation, credentials, or third-party writes. All are disabled by default. Normal chat and interactive coding/browser sessions can discover enabled tools; each external request retains the approval path. Disable immediately to block subsequent calls. Private-account connectors and general remote MCP OAuth are separate integrations, not implied by these public plugins.
