// Minimal, inert stdio MCP fixture. No desktop access, subprocesses or network.
import { createInterface } from 'node:readline'
import process from 'node:process'
const reader = createInterface({ input: process.stdin })
const envelope = { session_id:'fixture', generation_id:1, seq:1, command_id:'test', observation_id:1, scene_revision:1 }
reader.on('line', line => {
  const msg = JSON.parse(line)
  if (msg.id == null) return
  let result
  switch (msg.method) {
    case 'initialize': result = { protocolVersion: msg.params.protocolVersion, capabilities:{tools:{}}, serverInfo:{name:'deskdive',version:'0.5.0-fixture'} }; break
    case 'tools/list': result = { tools:['desktop_observe','desktop_act','session_status','session_stop'].map(name=>({name,inputSchema:{type:'object'}})) }; break
    case 'tools/call':
      if(msg.params.name === 'desktop_observe') result = { content:[{type:'text',text:JSON.stringify({envelope,width:1024,height:768})},{type:'image',mimeType:'image/jpeg',data:'/9j/2Q=='}] }
      else if(msg.params.name === 'session_stop') result = { content:[{type:'text',text:'{"state":"terminated"}'}],structuredContent:{state:'terminated'} }
      else result = { content:[{type:'text',text:'{"status":"executed"}'}] }
      break
    default: result = {}
  }
  process.stdout.write(JSON.stringify({jsonrpc:'2.0',id:msg.id,result})+'\n')
})
