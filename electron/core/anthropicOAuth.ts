// Compatibility handlers intentionally never request or import Claude subscription
// tokens. Anthropic's official CLI manages its own authentication.
import { CLAUDE_SUBSCRIPTION_NOTICE } from './oauthSession.js'
import type { AuthCredential } from './auth.js'
export async function loginAnthropicOAuth(): Promise<AuthCredential> {
  throw new Error(CLAUDE_SUBSCRIPTION_NOTICE)
}
