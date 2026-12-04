import EmptyState from '../components/ui/EmptyState.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { includesSearch } from '../services/search.js'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate, useParams } from 'react-router-dom'
import { IconAlertTriangle, IconArrowLeft, IconBuilding, IconCheck, IconChevronRight, IconFileText, IconLoader2, IconMail, IconMapPin, IconPhone, IconPlus, IconRefresh, IconSearch, IconTrash, IconUser } from '@tabler/icons-react'
import { api } from '../services/api.js'
import { useAuth } from '../services/auth.jsx'
import { RutInput } from '../components/ui/RutInput.jsx'
import { VisibleFeedback } from '../components/ui/VisibleFeedback.jsx'
import { EmailInput } from '../components/ui/EmailInput.jsx'
import { validateEmail } from '../services/email-validation.js'
import { isValidRut } from '../services/rut.js'
import { comunasDeRegion, regionesChile } from '../config/chile-geography.js'
import { mergeCollections } from '../services/report-collections.js'
import { workerComplianceSummary } from '../services/worker-document-status.js'
import { saveClientWithRetry } from '../services/client-save.js'
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx'
import { useConfirmation } from '../services/useConfirmation.js'
import '../styles/clientes.css'
import '../styles/commercial-form-grid.css'

const CLIENT_ERRORS={
 INCOMPLETE_CLIENT:{title:'Falta información obligatoria',message:'No es posible guardar el cliente porque falta información requerida.',suggestion:'Revisa el nombre o razón social del cliente y vuelve a intentar.'},
 INVALID_CLIENT_RUT:{title:'RUT no válido',message:'El RUT ingresado no corresponde a un RUT chileno válido.',suggestion:'Revisa los números y especialmente el dígito verificador.'},
 DUPLICATE_CLIENT_RUT:{title:'RUT ya registrado',message:'Ya existe un cliente registrado con este RUT en esta cuenta.',suggestion:'Busca el cliente existente antes de crear un nuevo registro.'},
 DUPLICATE_CLIENT:{title:'Cliente ya registrado',message:'Ya existe un cliente con el mismo nombre y organización relacionada.',suggestion:'Busca el cliente existente antes de crear un nuevo registro.'},
 MODULE_VERSION_CONFLICT:{title:'La información cambió',message:'Los datos fueron modificados mientras estabas guardando el cliente.',suggestion:'Actualiza la información y vuelve a intentar guardar.'},
}
function clientError(code,fallback,overrides={}){const detail=CLIENT_ERRORS[code];if(detail)return{code,...detail,...overrides};return{code,title:'No pudimos guardar el cliente',message:fallback||'No fue posible guardar el cliente.',suggestion:'Revisa la información e intenta nuevamente.',...overrides}}
const emptyClient=()=>({nombre:'',mandante:'',rut:'',region:'',comuna:'',telefonoMandante:'',emailMandante:'',contacto:'',altura:'',sistema:'',observacion:'',estado:'activo',contactos:[],requisitos:[]})
const newId=()=>globalThis.crypto?.randomUUID?.()||`cliente-${Date.now()}-${Math.random().toString(16).slice(2)}`
const rows=value=>Array.isArray(value)?value:[]
const normalize=value=>String(value||'').trim().toLowerCase()
const initials=value=>String(value||'').trim().split(/\s+/).filter(Boolean).slice(0,2).map(part=>part[0]).join('').toUpperCase()||'—'
function SummaryField({label,value}){return <div className="nk-client-summary-field"><span>{label}</span><strong>{value??'Sin registrar'}</strong></div>}
const statusClass=value=>['activo','prospecto','inactivo'].includes(value)?value:'activo'
const isOpenOrder=order=>!['cerrado','finalizado','cancelado'].includes(String(order?.estado||'activo').toLowerCase())
const hasAlert=item=>/vencid|falt|rechaz|bloque|restring|no_apto|pendiente/.test(String(item?.estado||item?.resultado||'').toLowerCase())
const currentDocumentation=worker=>workerComplianceSummary(worker).percentage
function ContactForm({contacts,onAdd,disabled}){const[contact,setContact]=useState({nombre:'',cargo:'',telefono:'',email:''});const[error,setError]=useState(''),[emailError,setEmailError]=useState('');const change=key=>event=>{setError('');setContact(current=>({...current,[key]:event.target.value}))};function submit(){const nombre=contact.nombre.trim(),email=contact.email.trim(),validationError=validateEmail(email);if(nombre.length<3)return;setEmailError(validationError||'');if(validationError)return;const duplicated=rows(contacts).some(item=>(email&&normalize(item.email)===normalize(email))||(normalize(item.nombre)===normalize(nombre)&&normalize(item.telefono)===normalize(contact.telefono)));if(duplicated){setError('Este contacto ya está registrado para el cliente.');return}onAdd({...contact,id:newId(),nombre,cargo:contact.cargo.trim(),telefono:contact.telefono.trim(),email,tipo:'operativo'});setContact({nombre:'',cargo:'',telefono:'',email:''});setError('')}return <div><div className="nk-client-contact-form"><div className="nk-field"><label className="nk-label" htmlFor="nk-cliente-dato-1">Nombre</label><input id="nk-cliente-dato-1" aria-label="Nombre y apellido" className="nk-input" disabled={disabled} value={contact.nombre} onChange={change('nombre')} placeholder="Nombre y apellido"/></div><div className="nk-field"><label className="nk-label" htmlFor="nk-cliente-dato-2">Cargo</label><input id="nk-cliente-dato-2" aria-label="Cargo del contacto" className="nk-input" disabled={disabled} value={contact.cargo} onChange={change('cargo')} placeholder="Operaciones, compras..."/></div><div className="nk-field"><label className="nk-label" htmlFor="nk-cliente-dato-3">Teléfono</label><input id="nk-cliente-dato-3" aria-label="Teléfono del contacto" className="nk-input" disabled={disabled} value={contact.telefono} onChange={change('telefono')} placeholder="+56 9..."/></div><div className="nk-field"><label className="nk-label" htmlFor="client-contact-email">Correo</label><EmailInput id="client-contact-email" disabled={disabled} value={contact.email} error={emailError} onChange={value=>{setError('');setEmailError('');setContact(current=>({...current,email:value}))}} placeholder="contacto@empresa.cl"/></div><ActionButton disabledReason="Completa la información obligatoria y revisa las selecciones de este formulario para continuar." type="button" className="nk-button nk-button-secondary nk-client-contact-add" disabled={disabled||contact.nombre.trim().length<3} onClick={submit}><IconPlus size={15}/>Agregar contacto</ActionButton></div>{error&&<p className="nk-client-inline-error">{error}</p>}</div>}

export default function ClientesPage({createMode=false}){
 const{session}=useAuth();const{clientId}=useParams();const navigate=useNavigate();const canEdit=session?.user?.role!=='consulta'
const confirmation = useConfirmation()
 const firstClientFieldRef = useRef(null)
const [clientSaveError, setClientSaveError] = useState(null)
const [clientEmailError, setClientEmailError] = useState('')
const [clientRutServerError, setClientRutServerError] = useState('')
const [clientRutValidationRequested, setClientRutValidationRequested] = useState(false)
 const[response,setResponse]=useState(null),[selectedId,setSelectedId]=useState(null),[draft,setDraft]=useState(emptyClient),[newRequirement,setNewRequirement]=useState(''),[requirementError,setRequirementError]=useState(''),[creating,setCreating]=useState(createMode),[loading,setLoading]=useState(true),[saving,setSaving]=useState(false),[message,setMessage]=useState(''),[messageTone,setMessageTone]=useState(''),[search,setSearch]=useState(''),[statusFilter,setStatusFilter]=useState('')
 async function load(){setLoading(true);setMessage('');setMessageTone('');try{setResponse(await api.get('/state'))}catch{setMessage('No fue posible cargar los clientes. Revisa tu conexión e inténtalo nuevamente.');setMessageTone('error')}finally{setLoading(false)}}
 useEffect(()=>{load()},[])
 useEffect(() => {
   if (creating && !loading && canEdit) firstClientFieldRef.current?.focus()
 }, [creating, loading, canEdit])
 const state=response?.state||response||{}
 const clients=useMemo(()=>mergeCollections(state,'minas','clientes'),[state.minas,state.clientes])
 const visibleClients=useMemo(()=>{const term=search.trim().toLowerCase();return clients.filter(client=>{const matchesStatus=!statusFilter||(client.estado||'activo')===statusFilter;if(!matchesStatus)return false;if(!term)return true;return[client.nombre,client.mandante,client.rut,client.region,client.comuna].filter(Boolean).some(value=>includesSearch(String(value), term))})},[clients,search,statusFilter])
 const selected=clients.find(client=>String(client.id)===String(selectedId))||null
 const contracts=useMemo(()=>rows(state.contratos),[state.contratos]);const orders=useMemo(()=>mergeCollections(state,'mantenciones','proyectos'),[state.mantenciones,state.proyectos]);const workers=useMemo(()=>rows(state.trabajadores),[state.trabajadores]);const assignments=useMemo(()=>rows(state.asignaciones),[state.asignaciones]);const alerts=useMemo(()=>rows(state.alertas),[state.alertas]);const workerById=useMemo(()=>new Map(workers.map(item=>[String(item.id),item])),[workers])
 useEffect(()=>{if(creating){if(selectedId!==null)setSelectedId(null);return}if(!clients.length){setSelectedId(null);setDraft(emptyClient());return}if(clientId){const requested=clients.find(client=>String(client.id)===String(clientId));if(!requested){setSelectedId(null);setDraft(emptyClient());setMessage('El cliente solicitado no existe o ya no está disponible.');setMessageTone('error');return}if(String(requested.id)!==String(selectedId))setSelectedId(requested.id);setDraft({...emptyClient(),...requested,contactos:rows(requested.contactos),requisitos:rows(requested.requisitos)});return}if(selectedId){const current=clients.find(client=>String(client.id)===String(selectedId));if(current){setDraft({...emptyClient(),...current,contactos:rows(current.contactos),requisitos:rows(current.requisitos)});return}}setSelectedId(null);setDraft(emptyClient())},[clients,selectedId,creating,clientId])
 const relatedContracts=selected?contracts.filter(item=>String(item.minaId)===String(selected.id)):[];const relatedOrders=selected?orders.filter(item=>String(item.minaId)===String(selected.id)):[];const relatedAssignments=selected?assignments.filter(item=>relatedOrders.some(order=>String(order.id)===String(item.mantId))):[];const relatedWorkers=[...new Map(relatedAssignments.map(item=>{const worker=workerById.get(String(item.trabId));return worker?[String(worker.id),worker]:null}).filter(Boolean)).values()];const workerIds=new Set(relatedWorkers.map(worker=>String(worker.id)));const pendingAlerts=selected?alerts.filter(item=>String(item.minaId||item.clientId||'')===String(selected.id)||workerIds.has(String(item.workerId||item.trabId||item.personaId||''))).length+relatedWorkers.reduce((total,worker)=>total+rows(worker.workerItems).filter(hasAlert).length,0):0;const averageDocumentation=relatedWorkers.length?Math.round(relatedWorkers.reduce((total,worker)=>total+currentDocumentation(worker),0)/relatedWorkers.length):0;const update=key=>event=>setDraft(current=>({...current,[key]:event.target.value}));const updateRegion=event=>setDraft(current=>({...current,region:event.target.value,comuna:''}));const comunas=comunasDeRegion(draft.region);
 const selectClient=id=>{setCreating(false);setSelectedId(id);setRequirementError('');setMessage('');setMessageTone('');navigate(`/app/clientes/${encodeURIComponent(id)}`)}
 const closeDetail=()=>{setCreating(false);setSelectedId(null);setDraft(emptyClient());navigate('/app/clientes')}
async function save(event) {
  event.preventDefault()
  setClientSaveError(null)
  setClientRutServerError('')
  setClientRutValidationRequested(true)

  const originalEmail = selected?.emailMandante ?? ''
  const emailChanged = creating || draft.emailMandante !== originalEmail
  const emailError = emailChanged ? validateEmail(draft.emailMandante) : null

  setClientEmailError(emailError || '')

  const clientRutInvalid = Boolean(draft.rut.trim()) && !isValidRut(draft.rut)
  if (clientRutInvalid) return

  if (!canEdit || draft.nombre.trim().length < 2) {
    setClientSaveError(clientError('INCOMPLETE_CLIENT'))
    return
  }

  if (emailError) {
    setClientSaveError({
      title: 'Correo no válido',
      message: emailError,
      suggestion: 'Corrige el correo central antes de guardar.'
    })
    return
  }

  setSaving(true)
  setMessage('')
  setMessageTone('')

  try {
    const outcome = await saveClientWithRetry(api, {
      draft,
      creating,
      selectedId,
      createId: newId
    })

    if (outcome.duplicate) {
      setClientSaveError(clientError('DUPLICATE_CLIENT'))
      return
    }

    const {
      response: latestResponse,
      state: latestState,
      saved,
      result
    } = outcome

    const next = creating
      ? [...mergeCollections(latestState, 'minas', 'clientes'), saved]
      : mergeCollections(latestState, 'minas', 'clientes').map(item =>
          String(item.id) === String(saved.id) ? saved : item
        )

    setResponse({
      ...latestResponse,
      state: {
        ...latestState,
        minas: next
      },
      moduleVersions: {
        ...(latestResponse?.moduleVersions || {}),
        ...result.moduleVersions
      }
    })

    setSelectedId(saved.id)
    setCreating(false)
    setDraft(saved)

    navigate(`/app/clientes/${encodeURIComponent(saved.id)}`, {
      replace: true
    })

    setMessage(
      creating
        ? 'Cliente creado y disponible para contratos y órdenes de servicio.'
        : 'Cambios guardados con trazabilidad.'
    )
    setMessageTone('ok')
  } catch (error) {
    if (error.code === 'INVALID_CLIENT_RUT') {
      setClientRutServerError('Ingresa un RUT chileno válido o deja el campo vacío.')
      return
    }
    setClientSaveError(clientError(error.code, error.message))
  } finally {
    setSaving(false)
  }
}

const addContact = contact =>
  setDraft(current => ({
    ...current,
    contactos: [...rows(current.contactos), contact]
  }))

const removeContact = contact =>
  confirmation.ask({
    title: 'Eliminar contacto',
    description: `Se quitará a ${contact.nombre} de la ficha. Guarda los cambios del cliente para conservar esta modificación.`,
    confirmLabel: 'Eliminar contacto',
    variant: 'danger',
    onConfirm: () =>
      setDraft(current => ({
        ...current,
        contactos: rows(current.contactos).filter(
          item => item.id !== contact.id
        )
      }))
  })
 function addRequirement(){const name=newRequirement.trim();if(!name)return;if(rows(draft.requisitos).some(item=>normalize(item.nombre)===normalize(name))){setRequirementError('Este requisito ya está configurado para el cliente.');return}setDraft(current=>({...current,requisitos:[...rows(current.requisitos),{id:newId(),nombre:name,estado:'pendiente'}]}));setNewRequirement('');setRequirementError('')}
 const removeRequirement=requirement=>confirmation.ask({title:'Quitar requisito',description:`Se quitará “${requirement.nombre}” de la ficha. Guarda los cambios del cliente para conservar esta modificación.`,confirmLabel:'Quitar requisito',variant:'danger',onConfirm:()=>setDraft(current=>({...current,requisitos:rows(current.requisitos).filter(item=>item.id!==requirement.id)}))})
 return <section className="nk-client-page">
  <header className="nk-client-header"><div><h1>{creating ? 'Nuevo cliente' : 'Clientes'}</h1><p>Vista consolidada de clientes, contratos, órdenes de servicio y personas vinculadas.</p></div><div className="nk-actions nk-client-header-actions"><ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary" type="button" onClick={load} disabled={loading}><IconRefresh size={16}/>Actualizar</ActionButton></div></header>
  {message&&<div className={`nk-client-feedback ${messageTone}`}><span>{message}</span></div>}
  {clientSaveError&&<VisibleFeedback className="nk-client-feedback error nk-client-save-error"><strong>{clientSaveError.title}</strong><span>{clientSaveError.message}</span>{clientSaveError.suggestion&&<span className="nk-client-save-error-suggestion"><strong>Cómo corregirlo:</strong> {clientSaveError.suggestion}</span>}</VisibleFeedback>}
  {!creating&&!selected&&<><div className="nk-client-guide"><IconBuilding size={18}/><span>Consulta desde cada cliente sus contratos, órdenes de servicio, personas, requisitos y actividad relacionada.</span></div><section className="nk-client-catalog-filters nk-card"><div className="nk-search nk-client-search"><IconSearch size={16}/><input value={search} onChange={event=>setSearch(event.target.value)} placeholder="Buscar cliente..." aria-label="Buscar cliente"/></div><select className="nk-select" value={statusFilter} onChange={event=>setStatusFilter(event.target.value)} aria-label="Filtrar clientes por estado"><option value="">Todos los estados</option><option value="activo">Activos</option><option value="prospecto">Prospectos</option><option value="inactivo">Inactivos</option></select><span className="nk-badge nk-badge-none">{visibleClients.length}/{clients.length}</span></section><section className="nk-client-card-grid">{loading?<div className="nk-card nk-client-list-empty">Cargando clientes…</div>:clients.length===0?<div className="nk-card nk-client-list-empty"><EmptyState objectLabel="clientes registrados" description="Usa + Cliente en el encabezado para crear el primero." /></div>:visibleClients.length===0?<div className="nk-card nk-client-list-empty"><EmptyState objectLabel="clientes" filtered description="Ajusta los filtros o limpia la búsqueda para ver más resultados." /></div>:visibleClients.map(client=>{const clientOrders=orders.filter(item=>String(item.minaId)===String(client.id));const clientWorkers=[...new Map(assignments.filter(item=>clientOrders.some(order=>String(order.id)===String(item.mantId))).map(item=>{const worker=workerById.get(String(item.trabId));return worker?[String(worker.id),worker]:null}).filter(Boolean)).values()];const documentation=clientWorkers.length?Math.round(clientWorkers.reduce((total,worker)=>total+currentDocumentation(worker),0)/clientWorkers.length):0;return <article key={client.id} className="nk-client-card nk-card"><div className="nk-client-card-head"><IconBuilding size={20}/><span className={`nk-client-card-status ${statusClass(client.estado)}`}>{client.estado||'activo'}</span></div><button type="button" className="nk-client-card-open" onClick={()=>selectClient(client.id)}><strong>{client.nombre}</strong><small>{[client.mandante,client.comuna||client.region].filter(Boolean).join(' · ')||'Sin organización relacionada'}</small></button><div className="nk-client-card-chips">{client.altura!==''&&client.altura!==undefined&&<span>{Number(client.altura).toLocaleString('es-CL')} msnm</span>}{client.sistema&&<span>{client.sistema}</span>}</div><div className="nk-client-card-stats"><span><b>{clientWorkers.length}</b> personas</span><span><b>{clientOrders.length}</b> órdenes</span><span><b>{documentation}%</b> documentación vigente</span></div></article>})}</section></>}
  {(creating||selected)&&<><button type="button" className="nk-client-back" onClick={closeDetail}><IconArrowLeft size={16}/>Volver a Clientes</button><form className="nk-client-workspace nk-card" onSubmit={save}><div className="nk-client-workspace-head"><div><p className="nk-client-kicker">{creating?'Nuevo cliente':'Ficha del cliente'}</p><h2>{creating?'Registra la relación comercial':draft.nombre||'Cliente sin nombre'}</h2><p>{creating?'Completa lo esencial; podrás ampliar la ficha después.':'Los cambios se conservan con historial dentro de la empresa.'}</p></div>{canEdit&&<ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-primary" disabled={saving}>{saving?<IconLoader2 className="nk-client-spin" size={16}/>:<IconCheck size={16}/>} {saving ? 'Guardando…' : creating ? 'Guardar cliente' : 'Guardar cambios'}</ActionButton>}</div>
  <div className="nk-commercial-form-grid"><div className="nk-field nk-commercial-span-2"><label className="nk-label" htmlFor="client-name">Nombre o razón social</label><input id="client-name" ref={firstClientFieldRef} name="nombre" className="nk-input" required disabled={!canEdit} value={draft.nombre} onChange={update('nombre')}/></div><div className="nk-field nk-commercial-span-2"><label className="nk-label" htmlFor="client-related-organization">Organización relacionada</label><input id="client-related-organization" name="mandante" className="nk-input" disabled={!canEdit} value={draft.mandante} onChange={update('mandante')}/></div><div className="nk-field"><label className="nk-label" htmlFor="client-rut">RUT</label><RutInput id="client-rut" name="rut" validateOnBlur disabled={!canEdit} value={draft.rut} error={clientRutServerError || undefined} validationRequested={clientRutValidationRequested} onChange={value=>{setClientRutServerError('');setDraft(current=>({...current,rut:value}))}}/></div><div className="nk-field"><label className="nk-label" htmlFor="client-status">Estado</label><select id="client-status" name="estado" className="nk-select" disabled={!canEdit} value={draft.estado} onChange={update('estado')}><option value="activo">Activo</option><option value="prospecto">Prospecto</option><option value="inactivo">Inactivo</option></select></div><div className="nk-field"><label className="nk-label" htmlFor="client-region">Región</label><select id="client-region" name="region" className="nk-select" disabled={!canEdit} value={draft.region} onChange={updateRegion}><option value="">Seleccionar región</option>{draft.region&&!regionesChile.includes(draft.region)&&<option value={draft.region}>{draft.region}</option>}{regionesChile.map(region=><option key={region} value={region}>{region}</option>)}</select></div><div className="nk-field"><label className="nk-label" htmlFor="client-commune">Comuna</label><select id="client-commune" name="comuna" className="nk-select" disabled={!canEdit||!draft.region} value={draft.comuna} onChange={update('comuna')}><option value="">{draft.region?'Seleccionar comuna':'Primero selecciona una región'}</option>{draft.comuna&&!comunas.includes(draft.comuna)&&<option value={draft.comuna}>{draft.comuna}</option>}{comunas.map(comuna=><option key={comuna} value={comuna}>{comuna}</option>)}</select></div><div className="nk-field nk-commercial-span-2"><label className="nk-label" htmlFor="client-central-phone"><IconPhone size={14}/> Teléfono central</label><input id="client-central-phone" name="telefonoMandante" className="nk-input" disabled={!canEdit} value={draft.telefonoMandante} onChange={update('telefonoMandante')}/></div><div className="nk-field nk-commercial-span-2"><label className="nk-label" htmlFor="client-central-email"><IconMail size={14}/> Correo central</label><EmailInput id="client-central-email" name="emailMandante" disabled={!canEdit} value={draft.emailMandante} error={clientEmailError} normalizeOnBlur={!(Boolean(selected)&&draft.emailMandante===(selected?.emailMandante??'')&&Boolean(validateEmail(draft.emailMandante)))} onChange={value=>{setClientEmailError('');setDraft(current=>({...current,emailMandante:value}))}} placeholder="contacto@empresa.cl"/></div><div className="nk-field nk-commercial-span-2"><label className="nk-label" htmlFor="client-contact-person">Contraparte principal</label><input id="client-contact-person" aria-label="Nombre de la contraparte" name="contacto" className="nk-input" disabled={!canEdit} value={draft.contacto} onChange={update('contacto')} placeholder="Nombre de la contraparte"/></div><div className="nk-field"><label className="nk-label" htmlFor="client-altitude">Altura de operación (msnm)</label><input id="client-altitude" aria-label="Altura de operación en metros sobre el nivel del mar" name="altura" className="nk-input" type="number" min="0" disabled={!canEdit} value={draft.altura} onChange={update('altura')} placeholder="Ej.: 3.200"/></div><div className="nk-field"><label className="nk-label" htmlFor="client-access-system">Sistema de acceso del cliente</label><input id="client-access-system" name="sistema" className="nk-input" disabled={!canEdit} value={draft.sistema} onChange={update('sistema')} placeholder="Ej.: SIGA"/></div><div className="nk-field nk-commercial-wide"><label className="nk-label" htmlFor="client-notes">Condiciones y observaciones</label><textarea id="client-notes" name="observacion" className="nk-textarea" disabled={!canEdit} value={draft.observacion} onChange={update('observacion')} rows="3"/></div></div>
  {!creating&&<><section className="nk-client-summary"><SummaryField label="Personas vinculadas" value={relatedWorkers.length}/><SummaryField label="Órdenes de servicio activas" value={relatedOrders.filter(isOpenOrder).length}/><SummaryField label="Documentación vigente registrada" value={`${averageDocumentation}%`}/><SummaryField label="Alertas pendientes" value={pendingAlerts}/></section><section className="nk-client-360"><div className="nk-client-360-title"><div><p className="nk-client-kicker">Ficha 360 cliente</p><h3>{draft.nombre}</h3><p>{[draft.mandante,draft.comuna||draft.region,draft.altura!==''&&draft.altura!==undefined?`${Number(draft.altura).toLocaleString('es-CL')} msnm`:null,draft.sistema].filter(Boolean).join(' · ')||'Completa el contexto operativo del cliente.'}</p></div>{Number(draft.altura)>=3000&&<span className="nk-badge nk-badge-warn"><IconAlertTriangle size={15}/>Requiere aptitud para altura geográfica</span>}</div><div className="nk-client-360-grid"><article><strong>Contacto del cliente</strong><SummaryField label="Contraparte" value={draft.contacto}/><SummaryField label="Teléfono" value={draft.telefonoMandante}/><SummaryField label="Sistema de acceso" value={draft.sistema}/></article><article><strong>Personas vinculadas</strong>{relatedWorkers.length?<div className="nk-client-worker-list">{relatedWorkers.slice(0,5).map(worker=><button type="button" key={worker.id} className="nk-client-person" aria-label={`Abrir ficha de ${worker.nombre||'persona'}`} onClick={()=>navigate(`/app/trabajadores/${encodeURIComponent(worker.id)}`)}><span className="nk-client-person-avatar" aria-hidden="true">{initials(worker.nombre)}</span><span className="nk-client-person-copy"><span className="nk-client-person-name">{worker.nombre||'Persona sin nombre'}</span><span className="nk-client-person-rut">{worker.rut||'Sin RUT'}</span></span><span className="nk-client-person-context">{worker.cargo||worker.especialidad||'Sin cargo'} · {currentDocumentation(worker)}% documentación vigente</span></button>)}{relatedWorkers.length>5&&<span>+ {relatedWorkers.length-5} personas adicionales</span>}</div>:<div className="nk-client-empty-copy"><EmptyState title="Todavía no hay personas vinculadas. Asigna personas desde la orden de servicio correspondiente." /></div>}</article></div></section></>}
  <section className="nk-client-section"><header><div><h3><IconUser size={17}/>Contactos y responsables</h3><p>Personas que participan en la relación comercial u operativa.</p></div></header><ContactForm contacts={draft.contactos} disabled={!canEdit} onAdd={addContact}/><div className="nk-client-contact-list">{rows(draft.contactos).length?rows(draft.contactos).map(contact=><article key={contact.id}><div><strong>{contact.nombre}</strong><span>{[contact.cargo,contact.telefono,contact.email].filter(Boolean).join(' · ')||'Sin información complementaria'}</span></div>{canEdit&&<button type="button" className="nk-icon-button" aria-label={`Eliminar contacto ${contact.nombre}`} onClick={()=>removeContact(contact)}><IconTrash size={16}/></button>}</article>):<p className="nk-client-empty-copy">Agrega contactos para asignar responsables y comunicarte desde la operación.</p>}</div></section>
  <section className="nk-client-section"><header><div><h3><IconFileText size={17}/>Requisitos del cliente</h3><p>Documentos, condiciones o validaciones que se aplican a sus contratos y órdenes.</p></div></header><div className="nk-client-requirement-add"><input aria-label="Nuevo requisito documental del cliente" className="nk-input" disabled={!canEdit} value={newRequirement} onChange={event=>{setNewRequirement(event.target.value);setRequirementError('')}} onKeyDown={event=>{if(event.key==='Enter'){event.preventDefault();addRequirement()}}} placeholder="Ej.: Certificado de seguro vigente"/><ActionButton disabledReason={!canEdit ? "Tu perfil no permite realizar esta acción. Solicita ayuda al administrador de tu empresa." : "Ingresa un requisito antes de agregarlo."} type="button" className="nk-button nk-button-secondary" disabled={!canEdit||!newRequirement.trim()} onClick={addRequirement}><IconPlus size={15}/>Agregar</ActionButton></div>{requirementError&&<p className="nk-client-inline-error">{requirementError}</p>}<div className="nk-client-tags">{rows(draft.requisitos).map(item=><span key={item.id} className="nk-badge nk-badge-none">{item.nombre}{canEdit&&<button type="button" aria-label={`Quitar requisito ${item.nombre}`} onClick={()=>removeRequirement(item)}>×</button>}</span>)}{!rows(draft.requisitos).length&&<div className="nk-client-empty-copy"><EmptyState title="Todavía no hay requisitos adicionales configurados." /></div>}</div></section>
  {!creating&&<section className="nk-client-section"><header><div><h3><IconMapPin size={17}/>Relación operativa</h3><p>Vínculos que alimentan la ejecución, el cumplimiento y los reportes.</p></div></header><div className="nk-client-relations"><article><strong>Contratos</strong>{relatedContracts.length?relatedContracts.slice(0,4).map(item=><button key={item.id} type="button" className="nk-client-relation-link" onClick={()=>navigate(`/app/contratos/${encodeURIComponent(item.id)}`)}><span><b>{item.numero||item.nombre||'Contrato sin nombre'}</b>{item.numero&&item.nombre&&<small>{item.nombre}</small>}</span><IconChevronRight size={16} aria-hidden="true"/></button>):<div><EmptyState title="Todavía no hay contratos vinculados." /></div>}{relatedContracts.length>4&&<small>+ {relatedContracts.length-4} contratos adicionales</small>}</article><article><strong>Órdenes de servicio</strong>{relatedOrders.length?relatedOrders.slice(0,4).map(item=><button type="button" className="nk-client-relation-link" key={item.id} onClick={()=>navigate(`/app/servicios/${encodeURIComponent(item.id)}`)}><span><b>{item.codigo||item.nombre||'Orden sin nombre'}</b>{item.codigo&&item.nombre&&<small>{item.nombre}</small>}</span><IconChevronRight size={16} aria-hidden="true"/></button>):<div><EmptyState title="Todavía no hay órdenes de servicio vinculadas." /></div>}{relatedOrders.length>4&&<small>+ {relatedOrders.length-4} órdenes adicionales</small>}</article></div></section>}
  </form></>}
  <ConfirmDialog {...confirmation.dialogProps}/>
 </section>
}
