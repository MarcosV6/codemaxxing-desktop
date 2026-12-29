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
