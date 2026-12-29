import { createHash } from 'crypto'
import type { AuthCredential } from './auth.js'

/** Account binding is non-secret metadata plus a one-way API-key fingerprint.
 * OAuth refresh rotates access tokens but preserves registration identity. */
export function scheduleProviderBinding(provider:string,baseUrl:string,cred?:AuthCredential):string {
  const method=cred?.method ?? 'local-default'
  const identity=cred?.method==='oauth'
    ? [cred.oauthClientId||'',cred.oauthSubject||'',cred.createdAt]
    : cred ? [cred.createdAt,createHash('sha256').update(cred.apiKey||'').digest('hex')] : []
  return createHash('sha256').update(JSON.stringify([provider,(cred?.baseUrl||baseUrl).replace(/\/+$/,''),method,...identity])).digest('hex')
}
export function scheduleIdentityMatches(binding:string|null|undefined,provider:string,baseUrl:string,cred?:AuthCredential):boolean {
  // Older jobs selected a provider but did not record which identity was
  // approved. Only default uncredentialed local endpoints are unambiguous.
  if(!binding)return !cred&&['lmstudio','ollama'].includes(provider)
  return binding===scheduleProviderBinding(provider,baseUrl,cred)
}
