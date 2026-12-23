import { getCredential, saveCredential } from './auth.js'
import { refreshAnthropicOAuthToken } from './anthropicOAuth.js'
import { refreshOpenAIPlanToken } from './openaiOAuth.js'
import { OAuthRefreshCoordinator } from './oauthSession.js'

export const oauthCredentials=new OAuthRefreshCoordinator({
  read:getCredential,write:saveCredential,
  refresh:(provider,token,credential)=>provider==='openai'?refreshOpenAIPlanToken(credential):refreshAnthropicOAuthToken(token),
})
