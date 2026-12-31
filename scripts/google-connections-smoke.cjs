// Run with the real renderer build and an isolated mock-only browser.
// Usage: npm run build:app && electron scripts/google-connections-smoke.cjs
// For Linux headless: --ozone-platform=headless --ozone-override-screen-size=1440,900
const {app,BrowserWindow}=require('electron')
const {createServer}=require('node:http')
const {readFile,mkdir,mkdtemp}=require('node:fs/promises')
const {writeFileSync}=require('node:fs')
const {tmpdir}=require('node:os')
const path=require('node:path')
const assert=require('node:assert/strict')
const dist=path.resolve(__dirname,'../dist')
const mime={'.html':'text/html','.js':'text/javascript','.css':'text/css','.woff2':'font/woff2','.png':'image/png','.svg':'image/svg+xml'}
const sleep=ms=>new Promise(r=>setTimeout(r,ms))
async function run(){
 const profile=await mkdtemp(path.join(tmpdir(),'cmx-google-test-'))
 app.setPath('userData',profile)
 const output=process.env.CMX_GOOGLE_SHOTS||path.join(profile,'screenshots')
 await mkdir(output,{recursive:true})
 const server=createServer(async(req,res)=>{
  const requestPath=new URL(req.url,'http://127.0.0.1').pathname
  const f=path.resolve(dist,'.'+(requestPath==='/'?'/index.html':requestPath))
  if(!f.startsWith(dist+path.sep)){res.writeHead(403);return res.end()}
  try{const data=await readFile(f);res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream'});res.end(data)}catch{res.writeHead(404);res.end()}
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const url='http://127.0.0.1:'+server.address().port
 const win=new BrowserWindow({show:false,width:1440,height:900,webPreferences:{offscreen:true,partition:'google-smoke'}})
 win.webContents.session.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!details.url.startsWith(url+'/')&&!details.url.startsWith('data:')&&!details.url.startsWith('blob:')}))
 const js=code=>win.webContents.executeJavaScript(code)
 const wait=async(code,label)=>{for(let i=0;i<100;i++){if(await js(code))return;await sleep(100)}throw Error('Timed out: '+label)}
 const click=async(selector)=>{await wait(`!!document.querySelector(${JSON.stringify(selector)})`,selector);await js(`document.querySelector(${JSON.stringify(selector)}).click()`);await sleep(150)}
 const textClick=async(text,scope='document')=>{const code=`Array.from(${scope}.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)} && b.getClientRects().length)`;await wait(`!!(${code})`,text);await js(`(${code}).click()`);await sleep(150)}
 const shot=async name=>{await sleep(650);win.webContents.invalidate();await sleep(300);const image=await win.webContents.capturePage();writeFileSync(path.join(output,name+'.png'),image.toPNG())}
 try{
  console.log('Loading isolated renderer');await win.loadURL(url);console.log('Renderer loaded')
  await wait("!!window.electron && !!document.querySelector('#root button')",'mock renderer')
  const skip=await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Skip')?.textContent")
  if(skip)await textClick('Skip')
  await wait("!!document.querySelector('button[aria-label=\"Settings\"]')",'sidebar')


  // State changes here use synthetic IPC responses, never live credentials.
  await js(`(()=>{let configured=false,connected=false,cb=()=>{},firstImport=true; const status=()=>({ok:true,connected,email:connected?'test@example.invalid':null,hasClient:configured,importedClient:configured,emailConnected:connected,calendarConnected:connected,secureStorage:true});
    window.electron.google={status:async()=>status(),importClient:async()=>{if(firstImport){firstImport=false;return {ok:false,canceled:true}} configured=true;cb();return {ok:true}},forgetClient:async()=>{configured=false;cb();return {ok:true}},connect:async()=>{if(!configured)throw Error('No test client');connected=true;cb();return {ok:true}},disconnect:async()=>{connected=false;cb();return {ok:true}},onChanged:fn=>{cb=fn;return()=>{cb=()=>{}}}}})()`)
  await click('button[aria-label="Settings"]')
  await js(`Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim().startsWith('Connections')&&b.closest('nav')).click()`)
  const existsText=(txt)=>`Array.from(document.querySelectorAll('section[aria-label="Google account"] button')).find(b=>b.textContent.trim()===${JSON.stringify(txt)})`
  await wait(`!!(${existsText('Import Google desktop client')})`,'import button')
  assert.equal(await js(`(${existsText('Sign in with Google')}).disabled`),true)
  await shot('private-setup')
  await textClick('Import Google desktop client')
  assert.equal(await js(`(${existsText('Sign in with Google')}).disabled`),true)
  await textClick('Import Google desktop client')
  await wait(`!(${existsText('Sign in with Google')}).disabled`,'sign-in enabled')
  await shot('client-configured')
  await textClick('Sign in with Google')
  await wait("document.querySelector('section[aria-label=\"Google account\"]').innerText.includes('test@example.invalid')",'connected')
  await shot('connected')
  await textClick('Disconnect')
  await wait(`!!(${existsText('Remove')})`,'disconnected with client retained')
  await textClick('Remove')
  await wait(`!!(${existsText('Import Google desktop client')})`,'client removed')
  assert.equal(await js(`(${existsText('Sign in with Google')}).disabled`),true)
  console.log('PASS: private client import cancel, configured sign-in, connect, disconnect, remove; isolated mock IPC.')
 }catch(e){console.error(await js('JSON.stringify({width:innerWidth,height:innerHeight,body:document.body.innerText.slice(0,2400)})').catch(()=>''));await shot('debug-failure').catch(()=>{});throw e}finally{win.destroy();server.close()}
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)})
