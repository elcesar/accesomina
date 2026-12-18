import { useEffect, useState } from 'react'
import { api } from './api.js'
import { useAuth } from './auth.jsx'
import { useModuleAccess } from './module-access.jsx'

const rows = value => Array.isArray(value) ? value : []
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export function useEvidenceAvailability(workerOrWorkers) {
  const { session } = useAuth()
  const moduleAccess = useModuleAccess()
  const canVerify = moduleAccess.loading ? null : moduleAccess.isEnabled('trabajadores')
  const workers = Array.isArray(workerOrWorkers) ? workerOrWorkers : [workerOrWorkers].filter(Boolean)
  const ids = [...new Set(workers.flatMap(worker => rows(worker?.workerItems)).flatMap(item => [item?.fileId, ...rows(item?.files).map(file => file?.fileId)]).filter(id => typeof id === 'string' && uuid.test(id)).map(id => id.toLowerCase()))].sort()
  const key = JSON.stringify([session?.tenant?.id,session?.user?.id,canVerify,workers.map(worker=>worker?.id),ids])
  const [state,setState] = useState({key:'',files:{}})
  const [revision,setRevision] = useState(0)
  useEffect(()=>{
    const refresh=()=>setRevision(value=>value+1)
    window.addEventListener('focus',refresh)
    return ()=>window.removeEventListener('focus',refresh)
  },[])
  useEffect(()=>{
    let active=true
    setState({key,files:{}})
    if(canVerify === false) { setState({key,files:Object.fromEntries(ids.map(id=>[id,'forbidden']))});return ()=>{active=false} }
    if(canVerify === null)return ()=>{active=false}
    ;(async()=>{
      const files={}
      for(let i=0;i<ids.length && active;i+=100){
        const batch=ids.slice(i,i+100)
        try {
          const result=await api.get(`/files/evidence-availability?ids=${encodeURIComponent(batch.join(','))}`)
          for(const id of batch)files[id]=['available','unavailable','error','forbidden'].includes(result?.files?.[id]) ? result.files[id] : 'error'
        }
        catch (error) { for(const id of batch)files[id]=error?.status===403?'forbidden':'error' }
        if(active)setState({key,files:{...files}})
      }
    })()
    return ()=>{active=false}
  },[key,revision])
  return {files:state.key===key?state.files:{},canVerify,retry:()=>setRevision(value=>value+1)}
}

