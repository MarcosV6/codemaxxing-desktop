export const weekdays=['Sunday','Monday','Tuesday','Wednesday','Thursday','Friday','Saturday']
export const recurringOptions=[['daily','Daily'],['weekdays','Weekdays'],['weekly','Weekly'],['hourly','Hourly'],['frequent','Every 15 minutes'],['custom','Advanced / custom cron']] as const
export function recurrence(value:string) {
  if(value==='*/15 * * * *') return {kind:'frequent',time:'09:00',day:'1'}
  if(value==='0 * * * *') return {kind:'hourly',time:'09:00',day:'1'}
  const m=/^(\d{1,2}) (\d{1,2}) \* \* (\*|1-5|[0-7])$/.exec(value)
  if(!m||Number(m[1])>59||Number(m[2])>23)return {kind:'custom',time:'09:00',day:'1'}
  return {kind:m[3]==='*'?'daily':m[3]==='1-5'?'weekdays':'weekly',time:`${m[2].padStart(2,'0')}:${m[1].padStart(2,'0')}`,day:/^[0-7]$/.test(m[3])?String(Number(m[3])%7):'1'}
}
export function recurrenceCron(kind:string,time:string,day:string) {
  if(kind==='custom')return ''
  if(kind==='frequent') return '*/15 * * * *'
  if(kind==='hourly') return '0 * * * *'
  const [h,m]=time.split(':').map(Number)
  return `${m} ${h} * * ${kind==='daily'?'*':kind==='weekdays'?'1-5':day}`
}
export function localInput(value:string) {const d=new Date(value);return Number.isNaN(d.getTime())?'':new Date(d.getTime()-d.getTimezoneOffset()*60000).toISOString().slice(0,16)}
/** Preview common schedules only, matching the backend's local calendar day
 * construction. Custom cron and invalid DST local times are not guessed. */
export function schedulePreview(form:{once:boolean;date:string;schedule:string},now=new Date()):Date[] {
  if(form.once) {
    const d=new Date(form.date)
    return !Number.isNaN(d.getTime())&&d>now&&localInput(d.toISOString())===form.date?[d]:[]
  }
  const repeat=recurrence(form.schedule)
  if(repeat.kind==='custom')return []
  const hits:Date[]=[]
  const base=new Date(now);base.setHours(12,0,0,0)
  for(let day=0;day<30&&hits.length<3;day++){
    const d=new Date(base);d.setDate(base.getDate()+day)
    if(repeat.kind==='weekdays'&&(d.getDay()===0||d.getDay()===6))continue
    if(repeat.kind==='weekly'&&d.getDay()!==Number(repeat.day))continue
    const [hour,minute]=repeat.time.split(':').map(Number)
    const hours=repeat.kind==='hourly'||repeat.kind==='frequent'?Array.from({length:24},(_,i)=>i):[hour]
    const minutes=repeat.kind==='hourly'?[0]:repeat.kind==='frequent'?[0,15,30,45]:[minute]
    for(const h of hours)for(const m of minutes){const candidate=new Date(d);candidate.setHours(h,m,0,0);if(candidate>now&&candidate.getHours()===h&&candidate.getMinutes()===m&&hits.length<3)hits.push(candidate)}
  }
  return hits
}
