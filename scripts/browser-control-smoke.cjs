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
 const profile=await mkdtemp(path.join(tmpdir(),'cmx-browser-test-'))
 app.setPath('userData',profile)
 const output=process.env.CMX_BROWSER_SHOTS||path.join(profile,'screenshots')
 await mkdir(output,{recursive:true})
 const server=createServer(async(req,res)=>{
  const requestPath=new URL(req.url,'http://127.0.0.1').pathname
  if(requestPath==='/browser-fixture'){res.writeHead(200,{'Content-Type':'text/html'});return res.end('<!doctype html><title>Local fixture</title><main><h1>Fixture site</h1><button id="action" onclick="document.querySelector(\'#result\').textContent=\'Clicked\'">Run fixture</button><p id="result">Waiting</p><label>Search <input id="q"></label><select id="choice"><option value="a">A</option><option value="b">B</option></select><input type="password" id="password"><input id="otp" autocomplete="one-time-code"><input id="card" autocomplete="cc-number"><a id="bad-link" href="javascript:void(0)">Unsafe link</a></main>')}
  const f=path.resolve(dist,'.'+(requestPath==='/'?'/index.html':requestPath))
  if(!f.startsWith(dist+path.sep)){res.writeHead(403);return res.end()}
  try{const data=await readFile(f);res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream'});res.end(data)}catch{res.writeHead(404);res.end()}
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const url='http://127.0.0.1:'+server.address().port
 const win=new BrowserWindow({show:false,width:1440,height:900,webPreferences:{offscreen:true,partition:'browser-smoke',webviewTag:true}})
 win.webContents.session.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!details.url.startsWith(url+'/')&&!details.url.startsWith('data:')&&!details.url.startsWith('blob:')}))
 const resize=(width,height)=>win.setContentSize(width,height)
 const js=code=>win.webContents.executeJavaScript(code)
 const wait=async(code,label)=>{for(let i=0;i<100;i++){if(await js(code))return;await sleep(100)}throw Error('Timed out: '+label)}
 const click=async(selector)=>{await wait(`!!document.querySelector(${JSON.stringify(selector)})`,selector);await js(`document.querySelector(${JSON.stringify(selector)}).click()`);await sleep(150)}
 const textClick=async(text,scope='document')=>{const code=`Array.from(${scope}.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)} && b.getClientRects().length)`;await wait(`!!(${code})`,text);await js(`(${code}).click()`);await sleep(150)}
 const shot=async name=>{await sleep(650);win.webContents.invalidate();await sleep(300);const image=await win.webContents.capturePage();writeFileSync(path.join(output,name+'.png'),image.toPNG())}
 const dialog=q=>`document.querySelector('[role="dialog"][aria-label="${q}"]')`
 try{
  console.log('Loading isolated renderer');await win.loadURL(url);console.log('Renderer loaded')
  await wait("!!window.electron && !!document.querySelector('#root button')",'mock renderer')
  const skip=await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Skip')?.textContent")
  if(skip)await textClick('Skip')
  await wait("!!document.querySelector('button[aria-label=\"Settings\"]')||!!document.querySelector('button[aria-label=\"Show sidebar\"]')",'navigation controls')


  await js(`(()=>{window.electron.llm.listModels=async()=>({ok:true,models:[{id:'fixture-local',name:'Fixture local',loaded:true,contextLength:32768}]});window.__browserReplies={};window.electron.browser.onCommand=cb=>{window.__browserCommand=cb;return()=>{delete window.__browserCommand}};window.electron.browser.sendResult=(id,result)=>window.__browserReplies[id]=result;})()`)
  if(!await js("!!document.querySelector('.home-viewport')"))await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim().startsWith('New chat')||b.getAttribute('aria-label')==='New chat').click()")
  await click('.home-browser-card')
  await wait(`!!document.querySelector('[aria-label="New session provider"]')`,'browser setup')
  await js(`(()=>{const e=document.querySelector('[aria-label="New session provider"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'lmstudio');e.dispatchEvent(new Event('change',{bubbles:true}));})()`)
  await wait("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Launch session'&&!b.disabled)",'launch available')
  // Record the actual renderer session ID from the mock API.
  await js("(()=>{const create=window.electron.session.create;window.electron.session.create=async opts=>{const r=await create(opts);window.__createdBrowserSession=r.session?.id||r.sessionId||r.id;return r}})()")
  await textClick('Launch session')
  await wait("!!document.querySelector('.browser-tabs-chrome') && !!window.__browserCommand && !!window.__createdBrowserSession",'browser session')
  const session=await js("window.__createdBrowserSession")
  const currentTab=()=>js("document.querySelector('[role=tab][aria-selected=true]').id.replace('browser-tab-','')")
  await wait("!!document.querySelector('[role=tab][aria-selected=true]')",'active tab')
  let tab=await currentTab()
  let commandNum=0
  const command=async(command, override={})=>{
    const id='fixture-'+ ++commandNum
    await js(`(()=>{window.__browserCommand(${JSON.stringify({id,sessionId:session,tabId:tab,...command,...override})});})()`)
    await wait(`!!window.__browserReplies[${JSON.stringify(id)}]`,id)
    return js(`window.__browserReplies[${JSON.stringify(id)}]`)
  }
  let r=await command({action:'tabs',operation:'list'});assert.equal(r.ok,true)
  r=await command({action:'tabs',operation:'open'});assert.equal(r.ok,true);const original=tab;tab=r.activeTabId;assert.notEqual(tab,original)
  r=await command({action:'tabs',operation:'switch',targetId:original});assert.equal(r.ok,true);tab=r.activeTabId
  assert.equal((await command({action:'tabs',operation:'list'},{tabId:'tab_unbound'})).ok,false)
  r=await command({action:'navigate',url:url+'/browser-fixture'});assert.equal(r.ok,true,JSON.stringify(r))
  r=await command({action:'inspect'});assert.equal(r.ok,true,JSON.stringify(r));assert.match(r.text,/#action/);assert.doesNotMatch(r.text,/#password/)
  r=await command({action:'click',selector:'#action'});assert.equal(r.ok,true)
  r=await command({action:'read'});assert.match(r.text,/Clicked/)
  r=await command({action:'type',selector:'#password',text:'synthetic'});assert.equal(r.ok,false)
  for(const selector of ['#otp','#card'])assert.equal((await command({action:'type',selector,text:'synthetic'})).ok,false)
  assert.equal((await command({action:'click',selector:'#bad-link'})).ok,false)
  r=await command({action:'type',selector:'#q',text:'fixture query'});assert.equal(r.ok,true)
  r=await command({action:'select',selector:'#choice',value:'b'});assert.equal(r.ok,true)
  r=await command({action:'bookmarks',operation:'save'});assert.equal(r.ok,true,JSON.stringify(r))
  r=await command({action:'bookmarks',operation:'save'});assert.match(r.text,/Already saved/)
  r=await command({action:'bookmarks',operation:'list'});const pins=JSON.parse(r.text).pins;assert.equal(pins.length,1);assert.equal(pins[0].url,url+'/browser-fixture')
  await click('[aria-label="Saved sites and collections"]')
  await wait("!!document.querySelector('.browser-pin')",'favorite visible in UI')
  assert.equal(await js("JSON.parse(localStorage.getItem('browser-spaces-v1')).pins.length"),1)
  await click('[aria-label="Close saved sites"]')
  await click('[aria-label="Show browser assistant"]')
  await click('[aria-label="Change chat permissions"]')
  assert.match(await js("document.querySelector('.studio-permission-popover').innerText"),/Routine browsing/)
  await shot('browser-permissions')
  await click('[role=radio]:nth-child(2)')
  await textClick('Enable routine browsing')
  await wait(`!!document.querySelector('[aria-label="Routine actions auto-approved; click to revoke"]')`,'trusted browser')
  await click('[aria-label="Routine actions auto-approved; click to revoke"]')
  await wait(`!!document.querySelector('[aria-label="Change chat permissions"]')`,'revoke')
  await click('[aria-label="Change chat permissions"]')
  await click('[role=radio]:nth-child(3)')
  assert.match(await js("document.querySelector('.studio-permission-warning').innerText"),/purchases/)
  await shot('browser-auto-permissions')
  await textClick('Enable browser auto approval')
  await wait(`!!document.querySelector('[aria-label="Browser actions auto-approved; click to revoke"]')`,'interactive browser auto')
  await click('[aria-label="Browser actions auto-approved; click to revoke"]')
  await wait(`!!document.querySelector('[aria-label="Change chat permissions"]')`,'browser auto revoke')
  r=await command({action:'bookmarks',operation:'remove',targetId:pins[0].id});assert.equal(r.ok,true)
  assert.equal(await js("JSON.parse(localStorage.getItem('browser-spaces-v1')).pins.length"),0)
  r=await command({action:'tabs',operation:'close',targetId:tab});assert.equal(r.ok,true)
  console.log('PASS: real local webview, scoped tab list/open/switch/close, browse inspect/click/type/select, password gate, persistent favorites, browser permission enable/revoke.')
 }catch(e){console.error(await js('JSON.stringify({width:innerWidth,height:innerHeight,body:document.body.innerText.slice(0,2400)})').catch(()=>''));await shot('debug-failure').catch(()=>{});throw e}finally{win.destroy();server.close()}
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)})
