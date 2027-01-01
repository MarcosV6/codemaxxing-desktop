import { describe, expect, it, vi } from 'vitest'
import { createChatScheduleCapabilities } from '../electron/core/chatScheduleBridge'
import { scheduleProviderBinding } from '../electron/core/scheduledIdentity'
vi.mock('better-sqlite3', () => ({default:class {constructor(){throw Error('This bridge test must not access the database')}}}))
const create=vi.hoisted(()=>vi.fn((_name:string,_args:unknown,_ctx:unknown,approved:boolean)=>({ok:approved,message:approved?'Saved paused.':'Approval required',task:{id:'fixture'}})))
vi.mock('../electron/core/chatScheduleTools',()=>({
  CHAT_SCHEDULE_TOOLS:['schedule_list','schedule_create'].map(name=>({type:'function',function:{name,description:'Fixture',parameters:{type:'object'}}})),
  executeChatScheduleTool:create,
  previewChatScheduleTool:()=>({ok:true,message:'Create a paused schedule for review.'}),
}))
const base={session:{id:'test-session',cwd:'~',mode:'chat',provider:'basalt',model:'qwen4'},privateWorkspace:false,remote:false,baseUrl:'http://127.0.0.1:8080/v1',providerBinding:scheduleProviderBinding('basalt','http://127.0.0.1:8080/v1'),validate:()=>true,onChanged:vi.fn()}
describe('interactive schedule capability bridge',()=>{
  it('offers tools only to local interactive sessions, never remote, private, Creator or remote endpoints',()=>{
    expect(createChatScheduleCapabilities(base).map(t=>t.schema.function.name)).toEqual(['schedule_list','schedule_create'])
    for(const cfg of [{...base,privateWorkspace:true},{...base,remote:true},{...base,session:{...base.session,mode:'creator'}},{...base,session:{...base.session,provider:'openai'}},{...base,baseUrl:'https://example.com/v1'},{...base,baseUrl:'http://192.168.1.2:8080/v1'}])expect(createChatScheduleCapabilities(cfg)).toEqual([])
  })
  it('uses the captured scope, selected model and exact approval, and refreshes UI only after verified change',async()=>{
    const onChanged=vi.fn();let valid=true
    const extension=createChatScheduleCapabilities({...base,validate:()=>valid,onChanged})[1]
    expect(extension.preview?.({})).toMatchObject({ok:true})
    expect(await extension.execute({provider:'untrusted'}, {approved:false})).toMatchObject({ok:false})
    expect(onChanged).not.toHaveBeenCalled()
    expect(await extension.execute({provider:'untrusted'}, {approved:true})).toMatchObject({ok:true})
    expect(create).toHaveBeenLastCalledWith('schedule_create',{provider:'untrusted'},expect.objectContaining({scope:'session:test-session',provider:'basalt',model:'qwen4'}),true)
    expect(onChanged).toHaveBeenCalledExactlyOnceWith('fixture')
    valid=false
    expect(extension.preview?.({})).toMatchObject({ok:false});expect(await extension.execute({}, {approved:true})).toMatchObject({ok:false})
    expect(onChanged).toHaveBeenCalledTimes(1)
  })
})
