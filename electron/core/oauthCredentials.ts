import { getCredential, saveCredential } from './auth.js'
import { refreshOpenAIPlanToken } from './openaiOAuth.js'
import { OAuthRefreshCoordinator } from './oauthSession.js'

export const oauthCredentials=new OAuthRefreshCoordinator({
  read:getCredential,write:saveCredential,
  refresh:(_provider,_token,credential)=>refreshOpenAIPlanToken(credential),
})
