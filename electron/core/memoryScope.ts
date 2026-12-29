import { homedir } from 'os'
import { resolve, normalize } from 'path'
import { realpathSync } from 'fs'

function localPath(path: string):string {
  if(path==='~')path=homedir()
  let value=normalize(resolve(path||homedir()))
  try { value=realpathSync(value) } catch { /* project may be offline */ }
  return process.platform==='win32'?value.toLowerCase():value
}
/** Only a named assistant shares its own history across chats. Ordinary
 * conversations are isolated; coding/browser project sessions share memory
 * only within an explicitly selected non-home project. Existing path-scoped
 * project memories remain available, but old home/global memories do not
 * silently migrate into unrelated chats or cloud assistants. */
export function sessionMemoryScope(session:{id:string;cwd:string;mode?:string;assistant_id?:string|null}):string {
  if(session.assistant_id)return 'assistant:'+session.assistant_id
  const cwd=localPath(session.cwd)
  if(session.mode==='code'&&cwd!==localPath(homedir()))return cwd
  return 'session:'+session.id
}
