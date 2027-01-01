import { homedir, tmpdir } from 'os'
import { basename, dirname, isAbsolute, join, resolve } from 'path'
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, writeFileSync } from 'fs'

const MARKER='CodeMaxxing isolated QA profile v1\n'
let initialized: string|undefined
const normalize=(p:string)=>process.platform==='win32'?p.toLowerCase():p
const same=(a:string,b:string)=>normalize(a)===normalize(b)

/** Opt-in storage isolation for installed-app QA, not a filesystem sandbox.
 * No Windows USERPROFILE redirection. Fail closed, never fall back to the
 * normal profile if the requested directory is invalid. */
export function isolatedProfileRoot():string|undefined {
  const requested=process.env.CMX_ISOLATED_PROFILE
  if(requested===undefined)return undefined
  if(initialized){if(!same(resolve(requested),initialized)&&!same(realpathSync(requested),initialized))throw Error('Isolated profile changed during this process.');return initialized}
  if(!isAbsolute(requested)||!/^cmx-isolated-[a-zA-Z0-9_-]+$/.test(basename(requested)))throw Error('Isolated QA requires an absolute cmx-isolated-* temp directory.')
  const stat=lstatSync(requested)
  if(!stat.isDirectory()||stat.isSymbolicLink())throw Error('Isolated QA directory must be a real directory.')
  const real=realpathSync(requested),temp=realpathSync(tmpdir())
  if(!same(dirname(real),temp)||!same(real,realpathSync(join(temp,basename(requested)))))throw Error('Isolated QA directory must be a direct child of the system temp directory.')
  const marker=join(real,'.cmx-isolated-profile')
  if(existsSync(marker)){
    const m=lstatSync(marker)
    if(!m.isFile()||m.isSymbolicLink()||readFileSync(marker,'utf8')!==MARKER)throw Error('Invalid isolated QA marker.')
  }else{
    if(readdirSync(real).length)throw Error('Choose a newly created empty QA directory.')
    writeFileSync(marker,MARKER,{flag:'wx',mode:0o600})
  }
  for(const name of ['data','chromium']){
    const dir=join(real,name)
    if(!existsSync(dir))mkdirSync(dir,{mode:0o700})
    const info=lstatSync(dir)
    if(!info.isDirectory()||info.isSymbolicLink()||!same(dirname(realpathSync(dir)),real))throw Error('Unsafe isolated QA subdirectory.')
  }
  initialized=real
  return real
}
export function configDirectory():string {
  const root=isolatedProfileRoot()
  return root?join(root,'data'):join(homedir(),'.codemaxxing-mac')
}
