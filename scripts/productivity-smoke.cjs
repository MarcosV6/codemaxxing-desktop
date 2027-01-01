// Run with the real renderer build and an isolated mock-only browser.
// Usage: npm run build:app && electron scripts/productivity-smoke.cjs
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
 const profile=await mkdtemp(path.join(tmpdir(),'cmx-productivity-test-'))
 app.setPath('userData',profile)
 const output=process.env.CMX_PRODUCTIVITY_SHOTS||path.join(profile,'screenshots')
 await mkdir(output,{recursive:true})
 const server=createServer(async(req,res)=>{
  const requestPath=new URL(req.url,'http://127.0.0.1').pathname
  const f=path.resolve(dist,'.'+(requestPath==='/'?'/index.html':requestPath))
  if(!f.startsWith(dist+path.sep)){res.writeHead(403);return res.end()}
  try{const data=await readFile(f);res.writeHead(200,{'Content-Type':mime[path.extname(f)]||'application/octet-stream'});res.end(data)}catch{res.writeHead(404);res.end()}
 })
 await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve))
 const url='http://127.0.0.1:'+server.address().port
 const win=new BrowserWindow({show:false,width:1440,height:900,webPreferences:{offscreen:true,partition:'productivity-smoke'}})
 win.webContents.session.webRequest.onBeforeRequest((details,callback)=>callback({cancel:!details.url.startsWith(url+'/')&&!details.url.startsWith('data:')&&!details.url.startsWith('blob:')}))
 const resize=(width,height)=>win.setContentSize(width,height)
 const js=code=>win.webContents.executeJavaScript(code)
 const wait=async(code,label)=>{for(let i=0;i<100;i++){if(await js(code))return;await sleep(100)}throw Error('Timed out: '+label)}
 const click=async(selector)=>{await wait(`!!document.querySelector(${JSON.stringify(selector)})`,selector);await js(`document.querySelector(${JSON.stringify(selector)}).click()`);await sleep(150)}
 const textClick=async(text,scope='document')=>{const code=`Array.from(${scope}.querySelectorAll('button')).find(b=>b.textContent.trim()===${JSON.stringify(text)} && b.getClientRects().length)`;await wait(`!!(${code})`,text);await js(`(${code}).click()`);await sleep(150)}
 const shot=async name=>{await sleep(650);win.webContents.invalidate();await sleep(300);const image=await win.webContents.capturePage();writeFileSync(path.join(output,name+'.png'),image.toPNG())}
 // CI runners may clamp the initial window to 1024px. Exercise the same
 // navigation a user sees at that size, not a hidden desktop-only control.
 const visible=selector=>`!!Array.from(document.querySelectorAll(${JSON.stringify(selector)})).find(b=>b.getClientRects().length)`
 const openWorkspace=async(label)=>{
   const direct=`button[aria-label="${label}"]`
   if(await js(visible(direct))){await click(direct);return}
   if(!await js(visible('nav[aria-label="Workspace navigation"]')))await click('button[aria-label="Show sidebar"]')
   if(!await js(`Array.from(document.querySelectorAll('nav button')).some(b=>b.textContent.trim()===${JSON.stringify(label)}&&b.getClientRects().length)`))await textClick('Workspaces')
   await textClick(label)
 }
 const ensureMailbox=async()=>{
   if(!await js(visible('.mail-row'))) {
     await click('.productivity-bar .studio-list-toggle')
     await wait(visible('.mail-row'),'visible mail list')
   }
 }
 try{
  await win.loadURL(url)
  await wait("!!window.electron && !!document.querySelector('#root button')",'mock renderer')
  const skip=await js("Array.from(document.querySelectorAll('button')).find(b=>b.textContent.trim()==='Skip')?.textContent")
  if(skip)await textClick('Skip')
  await wait("!!document.querySelector('button[aria-label=\"Settings\"]')||!!document.querySelector('button[aria-label=\"Show sidebar\"]')",'navigation controls')
  await js(String.raw`(()=>{let folder='inbox',events=[],calls=[];window.__fixtureCalls=calls;
  const day=(n,h=9)=>{const d=new Date();return new Date(d.getFullYear(),d.getMonth(),d.getDate()+n,h).getTime()};
  const messages=[{uid:'1',from:'Avery <avery@example.invalid>',fromName:'Avery Morgan',subject:'Design review — Friday',date:Date.now()-3600000,seen:false,snippet:'The new review deck is ready.'},{uid:'2',from:'newsletter@example.invalid',fromName:'Studio Weekly',subject:'Weekly design notes',date:Date.now()-87000000,seen:true,snippet:'A few useful ideas for the team.'},{uid:'3',from:'Jordan <jordan@example.invalid>',fromName:'Jordan Kim',subject:'Coffee next week?',date:Date.now()-90000000,seen:false,snippet:'Let’s catch up on the new project.'}];
  window.electron.email={getAccount:async()=>({ok:true,account:{email:'demo@example.invalid',authType:'google',passwordSet:false,imapHost:'',imapPort:993,smtpHost:'',smtpPort:465}}),list:async opts=>{calls.push(['list',opts]);folder=opts.folder;return {ok:true,messages:folder==='sent'?[{...messages[1],uid:'sent1',subject:'Sent fixture'}]:messages.filter(m=>!opts.query||m.subject.toLowerCase().includes(opts.query.toLowerCase()))}},get:async uid=>({ok:true,message:{...messages.find(m=>m.uid===uid)||messages[0],to:'demo@example.invalid',text:'Hi there,\n\nThe design review is ready. Could you take a quick look before Friday?\n\nThanks,\nAvery',seen:true}}),send:async opts=>{calls.push(['send',opts]);return {ok:true}},setActive:()=>{}};
  events=[{summary:'Design review',start:day(0,10),end:day(0,11),location:'Studio',calendar:'Google'},{summary:'Team standup',start:day(1,9),end:day(1,10),location:'',calendar:'Google'},{summary:'Project planning',start:day(3,14),end:day(3,16),location:'Meeting room',calendar:'Google'},{summary:'Out of office',start:day(5,0),end:day(6,0),allDay:true,location:'',calendar:'Google'}];
  window.electron.calendar={getAccount:async()=>({ok:true,account:{url:'google',username:'demo@example.invalid',passwordSet:false,authType:'google'}}),events:async opts=>{calls.push(['events',opts]);return{ok:true,events:events.filter(e=>e.start<opts.end&&e.end>opts.start)}},add:async opts=>{calls.push(['add',opts]);events.push({...opts,calendar:'Google'});return{ok:true}},setEvents:()=>{},onChanged:()=>()=>{}};
 })()`)
 const setInput=async(selector,value)=>js(`(()=>{const el=document.querySelector(${JSON.stringify(selector)});Object.getOwnPropertyDescriptor(el.tagName==='TEXTAREA'?HTMLTextAreaElement.prototype:HTMLInputElement.prototype,'value').set.call(el,${JSON.stringify(value)});el.dispatchEvent(new Event('input',{bubbles:true}));})()`)
 await openWorkspace('Email')
 await wait("!!document.querySelector('.mail-row')",'mail rows')
 await ensureMailbox()
 await click('.mail-row')
 await wait("!!document.querySelector('.mail-reader-body')",'message reader')
 await shot('01-email')
 await click('[aria-label="Open workspace assistant"]')
 await wait("document.querySelector('.studio-assistant').getClientRects().length>0",'open email assistant')
 await shot('01b-email-assistant')
 await click('[aria-label="Close workspace assistant"]')
 await ensureMailbox()
 await textClick('Unread')
 assert.equal(await js("document.querySelectorAll('.mail-row').length"),1)
 await textClick('All')
 await setInput('[aria-label="Search mail"]','weekly')
 await js("document.querySelector('.mail-search').requestSubmit()")
 await wait("document.querySelectorAll('.mail-row').length===1 && document.querySelector('.mail-row').textContent.includes('Weekly')",'server search')
 await click('[aria-label="Clear search"]')
 await wait("document.querySelectorAll('.mail-row').length===3",'clear search')
 await textClick('Sent')
 await wait("document.querySelector('.mail-row')?.textContent.includes('Sent fixture')",'sent')
 await textClick('Inbox')
 await wait("document.querySelectorAll('.mail-row').length===3",'return inbox')
 await ensureMailbox()
 await click('.mail-row')
 await wait("!!document.querySelector('.mail-reader-body')",'reader')
 await textClick('Reply')
 await wait("!!document.querySelector('.mail-compose-sheet textarea')",'reply')
 await setInput('.mail-compose-sheet textarea','Thanks for the heads-up.')
 await shot('02-compose')
 await textClick('Send',"document.querySelector('.mail-compose-sheet')")
 await wait("document.querySelector('.productivity-notice')?.textContent.includes('sent')",'send receipt')
 assert.equal(await js("window.__fixtureCalls.filter(c=>c[0]==='send').length"),1)
 await click('[aria-label="Exit email workspace"]')
 await openWorkspace('Calendar')
 await wait("document.querySelectorAll('.calendar-cell').length===42 && !!document.querySelector('.calendar-chip')",'month grid')
 await shot('03-calendar-month')
 await textClick('Week')
 await wait("document.querySelectorAll('.calendar-cell').length===7",'week grid')
 await shot('04-calendar-week')
 await textClick('Agenda')
 await wait("!!document.querySelector('.calendar-agenda-section')",'agenda')
 await shot('05-calendar-agenda')
 await textClick('New event')
 await wait("!!document.querySelector('.calendar-editor input')",'event editor')
 await setInput('.calendar-editor input','Fixture meeting')
 await shot('06-create-event')
 await textClick('Save event')
 await wait("document.querySelector('.productivity-notice')?.textContent.includes('added')",'event receipt')
 assert.equal(await js("window.__fixtureCalls.filter(c=>c[0]==='add').length"),1)
 await textClick('Month')
 await resize(1024,720)
 await sleep(350)
 await shot('07-calendar-compact')
 assert.equal(await js("document.documentElement.scrollWidth<=innerWidth"),true)
 // A connected account is available in an ordinary chat, without leaving
 // the user in the Email/Calendar workspace. Use synthetic status only.
 await resize(1440,900)
 await js("void(window.electron.google.status=async()=>({ok:true,connected:true,emailConnected:true,calendarConnected:true}))")
 await click('[aria-label="Exit Calendar"]')
 if(await js("!!document.querySelector('#home-prompt')")){await setInput('#home-prompt','What do I have in February?');await click('[aria-label="Open chat with draft"]');if(await js("document.body.innerText.includes('Launch session')"))await textClick('Launch session')}
 await wait("!!document.querySelector('.studio-composer-textarea')",'ordinary chat composer')
 await wait("!!document.querySelector('button[title=\"Use connected Gmail and Calendar in this chat\"]')",'Google connection button')
 await click('button[title="Use connected Gmail and Calendar in this chat"]')
 await wait("document.querySelector('.studio-composer-textarea').value.startsWith('@google ')",'explicit connection request')
 assert.equal(await js("document.body.innerText.includes('Select a local model before accessing Gmail or Calendar.')||document.body.innerText.includes('This request makes the conversation private and local-only.')"),true)
 await shot('08-chat-google')
 console.log('PASS: inbox reader, unread filter, Gmail search, sent view, reply/send, calendar month/week/agenda, create, responsive layout. Synthetic fixture only.')
 }catch(e){console.error(await js('JSON.stringify({width:innerWidth,height:innerHeight,body:document.body.innerText.slice(0,2200)})').catch(()=>''));await shot('debug-failure').catch(()=>{});throw e}finally{win.destroy();server.close()}
}
app.whenReady().then(run).then(()=>app.exit(0)).catch(e=>{console.error(e);app.exit(1)})
