import { useEffect,useState } from 'react'
import type { AssistantProfile } from '../types/electron'

export function useAssistantDirectory(){
  const [profiles,setProfiles]=useState<AssistantProfile[]>([])
  useEffect(()=>{
    let live=true,version=0
    const reload=async()=>{const token=++version;try{const r=await window.electron.assistants.list();if(live&&token===version&&r.ok)setProfiles(r.profiles??[])}catch{/* directory remains available */}}
    void reload()
    window.addEventListener('cmx-assistant-identity',reload);window.addEventListener('focus',reload)
    return()=>{live=false;window.removeEventListener('cmx-assistant-identity',reload);window.removeEventListener('focus',reload)}
  },[])
  return profiles
}
