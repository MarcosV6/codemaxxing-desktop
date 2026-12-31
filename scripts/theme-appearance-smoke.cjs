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
 const profile=await mkdtemp(path.join(tmpdir(),'cmx-theme-test-'))
 app.setPath('userData',profile)
 const output=process.env.CMX_THEME_SHOTS||path.join(profile,'screenshots')
 await mkdir(output,{recursive:true})
 const server=createServer(async(req,res)=>{
  const requestPath=new URL(req.url,'http://127.0.0.1').pathname
  const f=path.resolve(dist,'.'+(requestPath==='/'?'/index.html':requestPath))
  if(!f.startsWith(dist+path.sep)){res.writeHead(403);return res.end()}
  try{const data=await readFile(f);res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream'});res.end(data)}catch{res.writeHead(404);res.end()}
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const url='http://127.0.0.1:'+server.address().port
 const win=new BrowserWindow({show:false,width:1440,height:900,webPreferences:{offscreen:true,partition:'theme-smoke'}})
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
  await wait("!!document.querySelector('button[aria-label=\"Settings\"]')",'sidebar')

  await js(`(()=>{Object.defineProperty(navigator,'platform',{value:'Win32',configurable:true});const overlay=new EventTarget();Object.defineProperty(overlay,'visible',{value:true});overlay.getTitlebarAreaRect=()=>({x:0,width:innerWidth-148,height:40});Object.defineProperty(navigator,'windowControlsOverlay',{value:overlay,configurable:true});window.electron.window.captionStyle=async()=>({ok:true});})()`)
  const home=()=>wait("!!document.querySelector('.home-viewport .launcher-backdrop')",'home artwork')
  const setTheme=async(name,key,style)=>{
    await click('button[aria-label="Settings"]')
    await textClick('Appearance')
    await wait('document.querySelectorAll(".theme-gallery-card").length===11','11 theme choices')
    await click('.theme-gallery-card[aria-label="'+name+'"]')
    await wait('document.documentElement.dataset.themeKey==='+JSON.stringify(key),'theme updated')
    await click('[aria-label="Close settings"]')
    await home()
    assert.equal(await js("document.querySelector('.home-viewport .launcher-backdrop').dataset.launcherStyle"),style)
  }
  const background=async(name,expected)=>{
    await click('[aria-label="Settings"]')
    await textClick('Backgrounds')
    await click('.theme-gallery-card[aria-label="'+name+'"]')
    await click('[aria-label="Close settings"]')
    assert.equal(await js("document.querySelector('.home-viewport .launcher-backdrop').dataset.launcherStyle"),expected)
  }
  if(!await js("!!document.querySelector('.home-viewport')"))await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim().startsWith('New chat')||b.getAttribute('aria-label')==='New chat').click()")
  await home()
  for(const [name,key,style] of [['Sapphire','sapphire','signal'],['Light','light','daybreak'],['Paper','paper','vellum'],['High Contrast Light','high-contrast-light','minimal'],['Rune','rune','signal']]){
    await setTheme(name,key,style)
    await shot(key+'-home')
    if(key==='light'||key==='paper'){
      await resize(975,750);await sleep(350)
      await shot(key+'-compact')
      assert.equal(await js("document.documentElement.scrollWidth<=innerWidth"),true)
      await resize(1440,900);await sleep(300)
    }
  }
  await click('button[aria-label="Settings"]');await textClick('Backgrounds')
  await click('[aria-label="Slow ambient motion"]')
  await click('[aria-label="Close settings"]')
  for(const [name,key,style,selector] of [['Sapphire','sapphire','signal','.signal-field'],['Light','light','daybreak','.daybreak-field'],['Paper','paper','vellum','.vellum-field'],['Ember','ember','aurora','.aurora-field']]){
    await setTheme(name,key,style)
    const element=`document.querySelector('.home-viewport ${selector}')`
    await wait(`getComputedStyle(${element}).animationName!=='none'`,'motion '+key)
    const initial=await js(`getComputedStyle(${element}).transform`)
    await sleep(1000)
    assert.notEqual(await js(`getComputedStyle(${element}).transform`),initial,key+' artwork actually moves')
    await js("(()=>{Object.defineProperty(document,'hidden',{value:true,configurable:true});document.dispatchEvent(new Event('visibilitychange'))})()")
    await wait(`getComputedStyle(${element}).animationPlayState==='paused'`,'motion pauses hidden '+key)
    await js("(()=>{Object.defineProperty(document,'hidden',{value:false,configurable:true});document.dispatchEvent(new Event('visibilitychange'))})()")
    await wait(`getComputedStyle(${element}).animationPlayState==='running'`,'motion resumes '+key)
  }
  await click('[aria-label="Settings"]');await textClick('Backgrounds')
  await click('[aria-label="Slow ambient motion"]')
  await click('[aria-label="Close settings"]')
  assert.equal(await js("getComputedStyle(document.querySelector('.home-viewport .aurora-field')).animationName"),'none')
  console.log('PASS: optional motion visible in Signal, Light, Paper and Aurora; pauses while hidden and off by default.')
  await setTheme('Light','light','daybreak')
  await background('Minimal','minimal')
  await setTheme('Paper','paper','minimal')
  await background('Match theme','vellum')
  await click('button[aria-label="Settings"]');await textClick('Appearance')
  await shot('theme-gallery')
  await textClick('Backgrounds')
  assert.equal(await js(`document.querySelector('.theme-gallery-card[aria-label="Match theme"] .launcher-backdrop').dataset.launcherStyle`),'vellum')
  await shot('paper-backgrounds')
  await click('[aria-label="Close settings"]')
  await js("(()=>{window.electron.llm.listModels=async()=>({ok:true,models:[{id:'fixture-local',name:'Fixture local',loaded:true,contextLength:32768}]})})()")
  await click('.home-browser-card')
  await wait(`!!document.querySelector('[aria-label="New session provider"]')`,'browser session setup')
  await js(`(()=>{const e=document.querySelector('[aria-label="New session provider"]');Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype,'value').set.call(e,'lmstudio');e.dispatchEvent(new Event('change',{bubbles:true}));})()`)
  await wait("Array.from(document.querySelectorAll('button')).some(b=>b.textContent.trim()==='Launch session'&&!b.disabled)",'browser launch is available')
  await textClick('Launch session')
  await wait("!!document.querySelector('.browser-tabs-chrome')",'browser tabs')
  if(!await js("!!document.querySelector('.browser-newtab .launcher-backdrop')"))await click('button[aria-label="New tab"]')
  await wait("!!document.querySelector('.browser-newtab .launcher-backdrop')",'new browser tab')
  assert.equal(await js("!!document.querySelector('.browser-caption-integrated')"),true)
  assert.equal(await js("!!document.querySelector('.windows-drag-lane')"),false)
  const bounds=await js("(()=>{const strip=document.querySelector('.browser-caption-integrated'), plus=strip.querySelector('.browser-add-tab');return {top:strip.getBoundingClientRect().top,height:strip.getBoundingClientRect().height,right:plus.getBoundingClientRect().right,reserve:innerWidth-148,drag:getComputedStyle(strip).getPropertyValue('-webkit-app-region'),button:getComputedStyle(plus).getPropertyValue('-webkit-app-region')}})()")
  assert.equal(bounds.top,0);assert.equal(bounds.height,40);assert.ok(bounds.right<bounds.reserve)
  for(let i=0;i<7;i++)await click('button[aria-label="New tab"]')
  await resize(975,750);await sleep(350)
  assert.ok(await js("document.querySelector('.browser-add-tab').getBoundingClientRect().right < innerWidth-148"))
  assert.ok(await js("(()=>{const active=document.querySelector('.browser-horizontal-tab.is-active'),strip=document.querySelector('.browser-horizontal-tabs'); if(!active)return false;const a=active.getBoundingClientRect(),b=strip.getBoundingClientRect();return a.left>=b.left-2&&a.right<=b.right+2})()"),'active tab remains visible after resize')
  await shot('paper-browser-compact')
  assert.equal(await js("document.querySelector('.browser-newtab .launcher-backdrop').dataset.launcherStyle"),'vellum')
  await shot('paper-browser')
  console.log('PASS: curated theme entry, 5 Home styles, compact light layouts, explicit backdrop survives theme change, gallery and browser artwork.')
 }catch(e){console.error(await js('JSON.stringify({width:innerWidth,height:innerHeight,body:document.body.innerText.slice(0,2200)})').catch(()=>''));await shot('debug-failure').catch(()=>{});throw e}finally{win.destroy();server.close()}
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)})
