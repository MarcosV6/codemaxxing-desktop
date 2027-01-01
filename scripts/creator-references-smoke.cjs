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
 const profile=await mkdtemp(path.join(tmpdir(),'cmx-creator-references-'))
 app.setPath('userData',profile)
 const output=process.env.CMX_CREATOR_REFERENCE_SHOTS||path.join(profile,'screenshots')
 await mkdir(output,{recursive:true})
 const server=createServer(async(req,res)=>{
  const requestPath=new URL(req.url,'http://127.0.0.1').pathname
  const f=path.resolve(dist,'.'+(requestPath==='/'?'/index.html':requestPath))
  if(!f.startsWith(dist+path.sep)){res.writeHead(403);return res.end()}
  try{const data=await readFile(f);res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream'});res.end(data)}catch{res.writeHead(404);res.end()}
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const url='http://127.0.0.1:'+server.address().port
 const win=new BrowserWindow({show:false,width:1024,height:720,webPreferences:{offscreen:true,partition:'creator-reference-smoke'}})
 win.webContents.session.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!details.url.startsWith(url+'/')&&!details.url.startsWith('data:')&&!details.url.startsWith('blob:')}))
 const resize=(width,height)=>win.setContentSize(width,height)
 const js=code=>win.webContents.executeJavaScript(code)
 const wait=async(code,label)=>{for(let i=0;i<100;i++){if(await js(code))return;await sleep(100)}throw Error('Timed out: '+label)}
 const click=async(selector)=>{await wait(`!!document.querySelector(${JSON.stringify(selector)})`,selector);await js(`document.querySelector(${JSON.stringify(selector)}).click()`);await sleep(150)}
 const textClick=async(text,scope='document')=>{const code=`Array.from(${scope}.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)} && b.getClientRects().length)`;await wait(`!!(${code})`,text);await js(`(${code}).click()`);await sleep(150)}
 const shot=async name=>{await sleep(650);win.webContents.invalidate();await sleep(300);const image=await win.webContents.capturePage();writeFileSync(path.join(output,name+'.png'),image.toPNG())}
 const dialog=q=>`document.querySelector('[role="dialog"][aria-label="${q}"]')`
 try{
  await win.loadURL(url)
  await wait("!!window.electron && !!document.querySelector('#root button')",'mock renderer')
  const skip=await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Skip')?.textContent")
  if(skip)await textClick('Skip')
  const project=path.join(profile,'recordings')
  const refs=path.join(profile,'separate-reference-folder')
  await mkdir(project);await mkdir(refs)
  const files=[path.join(refs,'HERMES MASTER PROMPT.txt'),path.join(refs,'LOCAL TOOLS.txt')]
  writeFileSync(files[0],'Unique fixture: subtitle guidance.\r\nKeep speech.')
  writeFileSync(files[1],'Unique fixture: 9:16 crop.')
  await js(`(()=>{window.electron.project.pickDirectory=async()=>({ok:true,path:${JSON.stringify(project)}});window.electron.llm.listModels=async()=>({ok:true,models:[{id:'fixture-local',name:'Fixture local',loaded:true}]});window.__sendCount=0;window.electron.agent.send=async()=>{window.__sendCount++;return {ok:true}}})()`)
  // At the Windows runner's compact size the sidebar is hidden. The
  // startup Home card is the actual visible entry point, not Workspaces.
  const homeCard="Array.from(document.querySelectorAll('button.home-model-link')).find(b=>b.querySelector('strong')?.textContent==='Local Creator'&&b.getClientRects().length)"
  await wait(`!!(${homeCard})`,'visible Local Creator home card')
  await js(`(${homeCard}).click()`)
  await wait("!!document.querySelector('[aria-label=\"New session provider\"]')",'Creator setup')
  await textClick('Pick')
  await js(`(()=>{const el=document.querySelector('[aria-label="New session provider"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(el,'lmstudio');el.dispatchEvent(new Event('change',{bubbles:true}));})()`)
  await wait("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Launch session'&&!b.disabled)",'launch Creator')
  await textClick('Launch session')
  await wait("!!document.querySelector('.creator-studio')&&!!document.querySelector('input[aria-label=\"Choose Creator reference files\"]')",'Creator reference input')
  const editorTab="Array.from(document.querySelectorAll('.creator-mobile-switch button')).find(b=>b.textContent==='Editor chat'&&b.getClientRects().length)"
  if(await js(`!!(${editorTab})`))await js(`(${editorTab}).click()`)
  const composer='textarea[aria-label="Message Codemaxxing"]'
  await wait(`!!document.querySelector(${JSON.stringify(composer)})?.getClientRects().length`,'visible Creator composer')
  await wait("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Add reference files'&&b.getClientRects().length&&!b.disabled)",'visible Add reference files')
  await js(`(()=>{const el=document.querySelector(${JSON.stringify(composer)});Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype,'value').set.call(el,'Make my WoW video.');el.dispatchEvent(new Event('input',{bubbles:true}));})()`)
  // Actual disk-backed files selected through Chromium's file input (not a
  // fake path mention); synthetic sibling folder, no real user data.
  win.webContents.debugger.attach('1.3')
  const {root}=await win.webContents.debugger.sendCommand('DOM.getDocument')
  const {nodeId}=await win.webContents.debugger.sendCommand('DOM.querySelector',{nodeId:root.nodeId,selector:'input[aria-label="Choose Creator reference files"]'})
  assert.ok(nodeId)
  await win.webContents.debugger.sendCommand('DOM.setFileInputFiles',{nodeId,files})
  await wait(`document.querySelector(${JSON.stringify(composer)})?.value.includes('Unique fixture: 9:16 crop.')`,'both reference snapshots')
  const draft=await js(`document.querySelector(${JSON.stringify(composer)}).value`)
  assert.ok(draft.startsWith('Make my WoW video.'))
  assert.ok(draft.includes('Unique fixture: subtitle guidance.'))
  assert.ok(draft.includes('LOCAL TOOLS.txt'))
  assert.ok(draft.includes('does not grant access to other files'))
  assert.equal(await js('window.__sendCount'),0,'import must not auto-send')
  await shot('creator-reference-draft')
  win.webContents.debugger.detach()
  console.log('PASS: actual Creator composer file input imports both sibling-folder texts into draft without sending or granting filesystem access.')
 }catch(e){console.error(await js('JSON.stringify({width:innerWidth,height:innerHeight,body:document.body.innerText.slice(0,2200)})').catch(()=>''));await shot('debug-failure').catch(()=>{});throw e}finally{win.destroy();server.close()}
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)})
