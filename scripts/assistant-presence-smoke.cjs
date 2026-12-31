// Run with the real renderer build and an isolated mock-only browser.
// Usage: npm run build:app && electron scripts/ux-navigation-smoke.cjs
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
 const profile=await mkdtemp(path.join(tmpdir(),'cmx-assistant-test-'))
 app.setPath('userData',profile)
 const output=process.env.CMX_ASSIST_SHOTS||path.join(profile,'screenshots')
 await mkdir(output,{recursive:true})
 const server=createServer(async(req,res)=>{
  const requestPath=new URL(req.url,'http://127.0.0.1').pathname
  const f=path.resolve(dist,'.'+(requestPath==='/'?'/index.html':requestPath))
  if(!f.startsWith(dist+path.sep)){res.writeHead(403);return res.end()}
  try{const data=await readFile(f);res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream'});res.end(data)}catch{res.writeHead(404);res.end()}
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const url='http://127.0.0.1:'+server.address().port
 const win=new BrowserWindow({show:false,width:1440,height:900,webPreferences:{offscreen:true,partition:'assistant-smoke'}})
 win.webContents.session.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!details.url.startsWith(url+'/')&&!details.url.startsWith('data:')&&!details.url.startsWith('blob:')}))
 const resize=(width,height)=>win.setContentSize(width,height)
 const js=code=>win.webContents.executeJavaScript(code)
 const wait=async(code,label)=>{for(let i=0;i<100;i++){if(await js(code))return;await sleep(100)}throw Error('Timed out: '+label)}
 const click=async(selector)=>{await wait(`!!document.querySelector(${JSON.stringify(selector)})`,selector);await js(`document.querySelector(${JSON.stringify(selector)}).click()`);await sleep(150)}
 const textClick=async(text,scope='document')=>{const code=`Array.from(${scope}.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)} && b.getClientRects().length)`;await wait(`!!(${code})`,text);await js(`(${code}).click()`);await sleep(150)}
 const shot=async name=>{await sleep(650);win.webContents.invalidate();await sleep(300);const image=await win.webContents.capturePage();writeFileSync(path.join(output,name+'.png'),image.toPNG())}
 const shotFast=async name=>{win.webContents.invalidate();await sleep(125);const image=await win.webContents.capturePage();writeFileSync(path.join(output,name+'.png'),image.toPNG())}
 const dialog=q=>`document.querySelector('[role="dialog"][aria-label="${q}"]')`
 try{
  console.log('Loading isolated renderer');await win.loadURL(url);console.log('Renderer loaded')
  await wait("!!window.electron && !!document.querySelector('#root button')",'mock renderer')
  const skip=await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Skip')?.textContent")
  if(skip)await textClick('Skip')
  await wait("!!document.querySelector('button[aria-label=\"Settings\"]')",'sidebar')

  const fill=async(selector,value)=>js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});if(!el)throw Error('missing field');const proto=el instanceof HTMLTextAreaElement?HTMLTextAreaElement.prototype:HTMLInputElement.prototype;Object.getOwnPropertyDescriptor(proto,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`)
  await js("(()=>{window.electron.llm.listModels=async()=>({ok:true,models:[{id:'fixture-local',name:'Fixture local',loaded:true,contextLength:32768}]})})()")
  await textClick('Assistants')
  await textClick('Create assistant')
  await wait("!!document.querySelector('.personal-editor input')",'assistant editor')
  await fill('.personal-editor input[placeholder="e.g. Rune, IT coach"]','Rune')
  await fill('.personal-editor textarea','Help me organize my day and research questions.')
  await click('[aria-label="Moon"]')
  await click('[aria-label="Iris"]')
  await click('[aria-label="Assistant model"]')
  await wait(`!!document.querySelector('[aria-label="Provider"]')`,'provider picker')
  await js(`(()=>{const e=document.querySelector('[aria-label="Provider"]');if(e.value==='lmstudio')return;Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'lmstudio');e.dispatchEvent(new Event('change',{bubbles:true}));})()`)
  await click('[aria-label="Use Fixture local"]')
  assert.equal(await js("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Save assistant'&&!b.disabled)"),true)
  await textClick('Save assistant')
  await wait("!!document.querySelector('.assistant-presence-badge') && !!document.querySelector('.assistant-roster-row')",'new assistant chat and sidebar')
  assert.equal(await js("document.querySelector('.assistant-roster-name').textContent"),'Rune')
  assert.equal(await js("document.querySelector('.assistant-roster-row').getAttribute('aria-current')"),'page')
  assert.equal(await js("Array.from(document.querySelectorAll('.session-row')).some(e=>e.textContent.includes('Rune'))"),false,'primary assistant chat should not duplicate sidebar history')
  assert.equal(await js("!!document.querySelector('.chat-welcome-mark')"),false,'no duplicate welcome avatar')
  const sessionId=await js("(async()=>{const r=await window.electron.session.list();return r.sessions.find(s=>s.assistant_name==='Rune').id})()")
  await shot('assistant-ready')
  await click('.assistant-presence-badge')
  await wait("!!document.querySelector('.assistant-presence-detail')",'activity details')
  assert.match(await js("document.querySelector('.assistant-presence-detail').innerText"),/Current activity[\s\S]*Ready/)
  await shot('assistant-hover')
  await js("document.querySelector('.assistant-presence-badge').dispatchEvent(new KeyboardEvent('keydown',{key:'Escape',bubbles:true}))")
  await fill('textarea[aria-label="Message Codemaxxing"]','Find a few ideas for tomorrow')
  await js(`(()=>{const e=document.querySelector('textarea[aria-label="Message Codemaxxing"]');e.dispatchEvent(new KeyboardEvent('keydown',{key:'Enter',bubbles:true}));})()`)
  await wait("document.querySelector('.assistant-presence-state')?.textContent.includes('Thinking')",'thinking state')
  await shotFast('assistant-thinking')
  await wait("document.querySelector('.assistant-presence-state')?.textContent.includes('Searching the web')",'tool activity')
  await shotFast('assistant-working')
  await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim().startsWith('New chat')).click()")
  await wait("!!document.querySelector('.home-viewport')",'switch away while working')
  assert.match(await js("document.querySelector('.assistant-roster-row').innerText"),/Active/)
  await click('[aria-label="Open assistant Rune"]')
  await wait("!!document.querySelector('.assistant-presence-badge')",'return to same assistant')
  assert.equal(await js("(async()=>{const r=await window.electron.session.list();return r.sessions.filter(s=>s.assistant_name==='Rune').length})()"),1)
  assert.equal(await js("(async()=>{const r=await window.electron.session.list();return r.sessions.find(s=>s.assistant_name==='Rune').id})()"),sessionId)
  await wait("document.querySelector('.assistant-presence-state')?.textContent.includes('Finished')",'completion state')
  await shot('assistant-finished')
  await resize(975,750);await sleep(300)
  assert.equal(await js("document.documentElement.scrollWidth<=innerWidth"),true)
  await shot('assistant-compact')
  console.log('PASS: create/pin assistant, persistent chat identity, real stream status, background activity, reopen same session, compact layout.')
 }catch(e){console.error(await js('JSON.stringify({width:innerWidth,height:innerHeight,body:document.body.innerText.slice(0,2400)})').catch(()=>''));await shot('debug-failure').catch(()=>{});throw e}finally{win.destroy();server.close()}
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)})
