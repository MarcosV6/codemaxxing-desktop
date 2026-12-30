import { it, expect } from 'vitest'
import { isPreviewRequestAllowed, safePreviewUrl } from '../electron/core/previewSafety'
it('allows only credential-free loopback preview URLs and same-origin resources',()=>{
 expect(safePreviewUrl('http://localhost:5173/app')).toBe('http://127.0.0.1:5173/app')
 expect(safePreviewUrl('http://[::1]:8080/')).toBe('http://[::1]:8080/')
 for(const input of ['file:///tmp/secret','https://example.org','data:text/html,secret','javascript:alert(1)','http://user@localhost:3000','http://localhost.example.org','http://192.168.0.1']) expect(()=>safePreviewUrl(input)).toThrow()
 const origin='http://127.0.0.1:5173'
 expect(isPreviewRequestAllowed(origin+'/script.js',origin,false)).toBe(true)
 expect(isPreviewRequestAllowed('https://example.org/script.js',origin,false)).toBe(false)
 expect(isPreviewRequestAllowed('http://127.0.0.1:8888/',origin,true)).toBe(false)
 expect(isPreviewRequestAllowed('data:image/png,fixture',origin,false)).toBe(true)
 expect(isPreviewRequestAllowed('data:text/html,fixture',origin,true)).toBe(false)
})

import { checkPreviewUrl } from '../electron/core/previewSafety'
import { readFileSync } from 'node:fs'
it('allows the exact canonical preview URL in the renderer frame CSP',()=>{
  const html=readFileSync('index.html','utf8')
  const frame=html.match(/frame-src[^;]+/)?.[0]||''
  expect(frame).toContain('http://127.0.0.1:*')
  expect(frame).not.toMatch(/https?:\/\/\*[:; ]/)
})
it('checks actual server readiness without following off-device redirects',async()=>{
  const calls:string[]=[]
  const ok=await checkPreviewUrl('http://localhost:8000',async(url,options)=>{
    calls.push(String(url));expect(options?.redirect).toBe('manual')
    if(calls.length===1)return new Response(null,{status:302,headers:{Location:'/index.html'}})
    return new Response('ready')
  })
  expect(ok).toEqual({ok:true,url:'http://127.0.0.1:8000/index.html'})
  expect(calls).toHaveLength(2)
  const blocked=await checkPreviewUrl('http://localhost:8000',async()=>new Response(null,{status:302,headers:{Location:'https://example.org'}}))
  expect(blocked.ok).toBe(false)
  const bad=await checkPreviewUrl('http://localhost:8000',async()=>new Response(null,{status:503}))
  expect(bad.error).toContain('503')
})
it('reports IPv6-only previews instead of displaying a falsely successful blank frame',async()=>{
  let called=false
  const result=await checkPreviewUrl('http://[::1]:8000/',async()=>{called=true;return new Response('ready')})
  expect(called).toBe(false)
  expect(result.ok).toBe(false)
  expect(result.error).toContain('IPv4 loopback')
})
