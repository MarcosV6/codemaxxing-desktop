export const BASALT_ENDPOINT = 'http://127.0.0.1:8080/v1'
export const BASALT_CONTEXTS = [8192,16384,32768,65536,131072,262144,524288,1048576] as const
export const BASALT_KV = ['int8','nvfp4','fp16'] as const
export const BASALT_EFFORT = ['default','none','low','medium','high','xhigh','max'] as const
export interface BasaltSettings {
  model: string
  context: number
  kv: typeof BASALT_KV[number]
  ramBudget: number
  vramReserve: number
  vision: boolean
  effort: typeof BASALT_EFFORT[number]
  idleUnload: number
}
export const BASALT_DEFAULTS: BasaltSettings = {model:'',context:131072,kv:'int8',ramBudget:10,vramReserve:768,vision:true,effort:'default',idleUnload:0}
export interface BasaltModel {path:string; name:string; size:number}
export interface BasaltSetup {supported:boolean; executable:string|null; models:BasaltModel[]; settings:BasaltSettings}
export interface BasaltStatus {
  state:'offline'|'starting'|'ready'|'unloaded'|'external'|'occupied'|'error'
  managed:boolean; model?:string; context?:number; loaded?:boolean; busy?:number; progress?:number; lastTps?:number; lastPrefill?:number; lastTokens?:number
  gpu?:{name:string;usedMiB:number;totalMiB:number;util:number;temperature:number}; ram:{usedGiB:number;totalGiB:number}
  error?:string; log?:string
}
export type BasaltResult = {ok:boolean;error?:string;setup?:BasaltSetup}
