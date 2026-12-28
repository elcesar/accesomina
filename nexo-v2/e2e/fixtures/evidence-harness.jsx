import React from 'react'
import {createRoot} from 'react-dom/client'
import {AuthProvider,useAuth} from '../../src/services/auth.jsx'
import {ModuleAccessProvider} from '../../src/services/module-access.jsx'
import {useEvidenceAvailability} from '../../src/services/use-evidence-availability.jsx'
const FILE='11111111-1111-4111-8111-111111111111'
const worker={id:'qa-same-worker',workerItems:[{fileId:FILE}]}
function Harness(){const {session,reload}=useAuth();const evidence=useEvidenceAvailability(worker);return <><button onClick={()=>reload()}>Cambiar sesión QA</button><div data-testid="tenant">{session?.tenant?.id||'sin sesión'}</div><div data-testid="availability">{evidence.files[FILE]||'pending'}</div></>}
createRoot(document.getElementById('root')).render(<AuthProvider><ModuleAccessProvider><Harness /></ModuleAccessProvider></AuthProvider>)
