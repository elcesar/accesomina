import EmptyState from '../components/ui/EmptyState.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { includesSearch } from '../services/search.js'
import { localDate } from '../services/calendar-date.js'
import { useEffect, useMemo, useState } from 'react'
import { IconBriefcase, IconChevronDown, IconChevronUp, IconPlus, IconRefresh, IconSearch, IconX } from '@tabler/icons-react'
import { api } from '../services/api.js'
import { comunasDeRegion, regionesChile } from '../config/chile-geography.js'
import { EmailInput } from '../components/ui/EmailInput.jsx'
import { validateEmail } from '../services/email-validation.js'
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx'
import { useConfirmation } from '../services/useConfirmation.js'
import { useModuleAccess } from '../services/module-access.jsx'
import '../styles/prospectos.css'
import { opportunityRows, opportunityFields } from '../services/opportunity-collections.js'
import { RutInput } from '../components/ui/RutInput.jsx'
import { optionalHistoricalRut } from '../services/rut.js'

const rows=value=>Array.isArray(value)?value:[]
const READ_ONLY_REASON='Tu perfil de solo lectura no permite modificar información.'
const today=()=>localDate()
const newId=prefix=>globalThis.crypto?.randomUUID?.()||`${prefix}_${Date.now()}_${Math.random().toString(16).slice(2)}`
const STAGES=[['prospecto','Nuevo lead'],['contactada','Contactado'],['reunion','Reunión agendada'],['levantamiento','Levantamiento'],['propuesta','Propuesta enviada'],['negociacion','Negociación'],['ganada','Ganada'],['perdida','Perdida'],['pausa','En pausa']]
const TYPES=[['nuevo_cliente','Nuevo cliente'],['nuevo_contrato','Nuevo contrato'],['nuevo_servicio','Nuevo proyecto / servicio']]
const FOLLOW_TYPES=['llamada','correo','reunión','whatsapp','propuesta','acuerdo','tarea','observación']
const label=(items,value)=>items.find(([key])=>key===String(value||'').toLowerCase())?.[1]||value||'—'
const company=item=>item.company||item.empresa||item.razon||item.razonSocial||item.name||'Empresa sin nombre'
const contact=item=>item.contact||item.contacto||item.contactName||item.nombreContacto||'Sin contacto'
const amount=item=>Number(item.amount??item.monto??item.value??0)
const probability=item=>Number(item.probability??item.probabilidad??0)
const nextAction=item=>item.nextAction||item.proximaGestion||item.nextActionAt||item.proximaAccion||''
const stageOf=item=>{const stage=String(item.stage||item.etapa||'').toLowerCase();if(stage==='calificada'||stage==='calificado')return'levantamiento';if(stage==='contactado')return'contactada';return stage}
const typeOf=item=>({cliente:'nuevo_cliente',contrato:'nuevo_contrato',proyecto:'nuevo_servicio'}[String(item.type||item.tipo||'').toLowerCase()]||item.type||item.tipo||'')
const isOpen=item=>!['ganada','perdida'].includes(stageOf(item))
const money=(value,currency='CLP')=>{try{return new Intl.NumberFormat('es-CL',{style:'currency',currency:currency||'CLP',maximumFractionDigits:0}).format(Number(value||0))}catch{return`${currency||'CLP'} ${Number(value||0).toLocaleString('es-CL')}`}}
function score(item){let value=0;if(company(item)!=='Empresa sin nombre')value+=8;if(item.rut)value+=8;if(contact(item)!=='Sin contacto')value+=8;if(item.email||item.phone)value+=10;if(item.role||item.cargo)value+=5;if(item.region||item.commune||item.comuna)value+=5;if(item.industry)value+=6;if(item.service||item.servicio||item.need||item.notes)value+=10;if(amount(item)>0)value+=8;if(probability(item)>0)value+=5;if(item.expectedClose||item.cierreEstimado)value+=7;if(nextAction(item))value+=7;if(rows(item.documents).length)value+=7;if(rows(item.followUps).length)value+=7;if(['propuesta','negociacion','ganada'].includes(stageOf(item)))value+=7;return Math.min(100,value)}
function heat(item){const value=score(item);if(stageOf(item)==='ganada')return['Ganada','ok'];if(stageOf(item)==='perdida')return['Perdida','error'];if(nextAction(item)&&nextAction(item)<today()&&isOpen(item))return['Seguimiento vencido','error'];if(value>=80)return['Caliente','ok'];if(value>=50)return['Media','warn'];return['Débil','neutral']}
const empty=()=>({type:'nuevo_cliente',stage:'prospecto',company:'',rut:'',industry:'',source:'',service:'',need:'',contact:'',role:'',email:'',phone:'',amount:'',currency:'CLP',probability:20,expectedClose:'',nextAction:'',owner:'',clientId:'',contractId:'',region:'',commune:'',lossReason:'',notes:'',followUps:[],history:[]})
function normalize(item){item=opportunityFields(item);return{...empty(),...item,type:typeOf(item),stage:stageOf(item),company:company(item)==='Empresa sin nombre'?'':company(item),service:item.service||item.servicio||'',need:item.need||item.notes||item.notas||'',contact:contact(item)==='Sin contacto'?'':contact(item),amount:item.amount??item.monto??'',probability:item.probability??item.probabilidad??20,expectedClose:item.expectedClose||item.cierreEstimado||'',nextAction:nextAction(item),owner:item.owner||item.responsable||'',clientId:item.clientId||item.minaId||'',contractId:item.contractId||item.contratoId||'',commune:item.commune||item.comuna||'',lossReason:item.lossReason||'',followUps:rows(item.followUps),history:rows(item.history)}}
async function saveModule(reason,transform){const response=await api.get('/state'),state=response?.state||response||{},versions=response?.moduleVersions||{},current=opportunityRows(state),data=transform(current);await api.put('/state/modules',{reason,opportunityVersions:{prospectos:versions.prospectos??0,oportunidades:versions.oportunidades??0,opportunities:versions.opportunities??0},changes:{prospectos:{version:versions.prospectos??0,data}}})}

function OpportunityDialog({opportunity,clients,contracts,onClose,onSaved}){
const {readOnly}=useModuleAccess()
const [initialForm] = useState(() =>
  opportunity ? normalize(opportunity) : empty()
)
const [form, setForm] = useState(initialForm)
const [saving, setSaving] = useState(false)
const [error, setError] = useState('')
const [emailError, setEmailError] = useState('')
const [rutTouched, setRutTouched] = useState(false)
const [rutServerError, setRutServerError] = useState('')
const discardConfirmation = useConfirmation()
const isDirty = useMemo(() => JSON.stringify(form) !== JSON.stringify(initialForm), [form, initialForm])

function requestClose() {
  if (saving) return
  if (!isDirty) { onClose(); return }
  discardConfirmation.ask({
    title: 'Descartar cambios sin guardar',
    description: 'Hay información de esta oportunidad que aún no se ha guardado. Si cierras ahora, se perderá.',
    confirmLabel: 'Descartar cambios',
    cancelLabel: 'Seguir editando',
    variant: 'danger',
    onConfirm: onClose,
  })
}

const rutResult = optionalHistoricalRut(form.rut, {
  hasPrevious: Boolean(opportunity?.id),
  previousValue: opportunity?.rut
})

const rutError =
  rutServerError || (rutTouched ? rutResult.error : null) || ''

const focusRut = () =>
  requestAnimationFrame(() =>
    document.getElementById('opportunity-rut')?.focus()
  )

const clientContracts = contracts.filter(
  item =>
    !form.clientId ||
    String(item.minaId || item.clientId || '') === String(form.clientId)
)

const comunas = comunasDeRegion(form.region)

const updateRegion = event =>
  setForm(current => ({
    ...current,
    region: event.target.value,
    commune: ''
  }))

// Compatibilidad con correos históricos inválidos sin modificar
const originalEmail = opportunity?.email ?? opportunity?.correo ?? ''

const historicalEmailUnchanged =
  Boolean(opportunity) &&
  form.email === originalEmail &&
  Boolean(validateEmail(originalEmail))

async function save(event) {
  event.preventDefault()

  if (readOnly || !form.company.trim() || saving) return

  setError('')
  setRutTouched(true)
  setRutServerError('')

  // Validación del RUT
  if (rutResult.error) {
    focusRut()
    return
  }

  // Validación del correo electrónico
  const nextEmailError = historicalEmailUnchanged
    ? null
    : validateEmail(form.email)

  setEmailError(nextEmailError || '')

  if (nextEmailError) return

  setSaving(true)

  try {
    const record = {
      ...(opportunity || {}),
      ...form,
      id: opportunity?.id || newId('opp'),
      company: form.company.trim(),
      rut: rutResult.value,
      amount: Number(form.amount || 0),
      probability: Number(form.probability || 0),
      updatedAt: new Date().toISOString(),
      createdAt: opportunity?.createdAt || new Date().toISOString()
    }

    record.score = score(record)

    await saveModule(
      opportunity
        ? 'Oportunidad comercial actualizada'
        : 'Oportunidad comercial registrada',
      current =>
        opportunity
          ? current.map(item =>
              String(item.id) === String(opportunity.id)
                ? record
                : item
            )
          : [...current, record]
    )

    onSaved()
  } catch (cause) {
    if (cause.code === 'INVALID_OPPORTUNITY_RUT') {
      setRutServerError(cause.message)
      focusRut()
    } else if (cause.code === 'INVALID_OPPORTUNITY_EMAIL') {
      setEmailError(
        cause.message || 'El correo electrónico no es válido.'
      )
    } else {
      setError(
        cause.message || 'No fue posible guardar la oportunidad.'
      )
    }
  } finally {
    setSaving(false)
  }
}
 return <><div className="nk-dialog-backdrop" onMouseDown={event=>{if(event.target===event.currentTarget)requestClose()}}><form className="nk-dialog nk-opportunity-dialog" role="dialog" aria-modal="true" aria-labelledby="nk-opportunity-dialog-title" onSubmit={save} onMouseDown={event=>event.stopPropagation()}>
  <header className="nk-dialog-header"><div><h2 id="nk-opportunity-dialog-title" className="nk-dialog-title">{opportunity?'Editar oportunidad':'Nueva oportunidad'}</h2><p className="nk-opportunity-subtle">Registra primero lo esencial de la oportunidad y completa el seguimiento comercial.</p></div><button className="nk-icon-button" type="button" onClick={requestClose} aria-label="Cerrar"><IconX size={18}/></button></header>
  <div className="nk-dialog-body"><p className="nk-opportunity-dialog-note">Los campos de Cliente y Contrato son opcionales. La oportunidad puede existir antes de formalizar la relación comercial.</p>
   <section className="nk-opportunity-section nk-opportunity-section-primary"><div className="nk-opportunity-section-header"><div><strong>Oportunidad</strong><span>Información principal para identificar y calificar el negocio.</span></div></div><div className="nk-opportunity-form-grid">
    <label className="nk-field nk-opportunity-wide nk-opportunity-field-emphasis"><span className="nk-label">Empresa</span><input className="nk-input" required autoFocus value={form.company} onChange={e=>setForm({...form,company:e.target.value})}/></label>
    <label className="nk-field"><span className="nk-label">Tipo</span><select className="nk-select" value={form.type} onChange={e=>setForm({...form,type:e.target.value})}>{!form.type&&<option value="" disabled>Sin tipo (histórico)</option>}{TYPES.map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label>
    <label className="nk-field nk-opportunity-field-emphasis"><span className="nk-label">Servicio de interés</span><input className="nk-input" value={form.service} onChange={e=>setForm({...form,service:e.target.value})}/></label>
    <label className="nk-field nk-opportunity-wide nk-opportunity-field-emphasis"><span className="nk-label">Necesidad / dolor detectado</span><textarea className="nk-textarea" rows="2" value={form.need} onChange={e=>setForm({...form,need:e.target.value})}/></label>
   </div></section>
   <section className="nk-opportunity-section"><div className="nk-opportunity-section-header"><div><strong>Contacto</strong><span>Persona con quien se gestiona la oportunidad.</span></div></div><div className="nk-opportunity-form-grid">
    <label className="nk-field"><span className="nk-label">Contacto</span><input className="nk-input" value={form.contact} onChange={e=>setForm({...form,contact:e.target.value})}/></label><label className="nk-field"><span className="nk-label">Cargo</span><input className="nk-input" value={form.role} onChange={e=>setForm({...form,role:e.target.value})}/></label><label className="nk-field"><span className="nk-label">Correo electrónico</span><EmailInput id="opportunity-email" value={form.email} error={emailError} normalizeOnBlur={!historicalEmailUnchanged} onChange={value=>{setEmailError('');setForm({...form,email:value})}} placeholder="contacto@empresa.cl"/></label><label className="nk-field"><span className="nk-label">Teléfono</span><input className="nk-input" value={form.phone} onChange={e=>setForm({...form,phone:e.target.value})}/></label>
   </div></section>
   <section className="nk-opportunity-section"><div className="nk-opportunity-section-header"><div><strong>Gestión comercial</strong><span>Etapa, responsable, valor y próximas acciones del pipeline.</span></div></div><div className="nk-opportunity-form-grid">
    <label className="nk-field"><span className="nk-label">Etapa</span><select className="nk-select" value={form.stage} onChange={e=>setForm({...form,stage:e.target.value})}>{!form.stage&&<option value="" disabled>Sin etapa (histórico)</option>}{STAGES.map(([key,value])=><option key={key} value={key}>{value}</option>)}</select></label><label className="nk-field"><span className="nk-label">Responsable</span><input className="nk-input" value={form.owner} onChange={e=>setForm({...form,owner:e.target.value})}/></label>
    <div className="nk-opportunity-wide nk-opportunity-grid-money"><label className="nk-field"><span className="nk-label">Monto</span><input className="nk-input" type="number" min="0" value={form.amount} onChange={e=>setForm({...form,amount:e.target.value})}/></label><label className="nk-field"><span className="nk-label">Moneda</span><select className="nk-select" value={form.currency} onChange={e=>setForm({...form,currency:e.target.value})}><option>CLP</option><option>USD</option><option>UF</option></select></label><label className="nk-field"><span className="nk-label">Probabilidad %</span><input className="nk-input" type="number" min="0" max="100" value={form.probability} onChange={e=>setForm({...form,probability:e.target.value})}/></label></div>
    <label className="nk-field"><span className="nk-label">Cierre estimado</span><input className="nk-input" type="date" value={form.expectedClose} onChange={e=>setForm({...form,expectedClose:e.target.value})}/></label><label className="nk-field nk-opportunity-field-emphasis"><span className="nk-label">Próxima gestión</span><input className="nk-input" type="date" value={form.nextAction} onChange={e=>setForm({...form,nextAction:e.target.value})}/></label>{form.stage==='perdida'&&<label className="nk-field nk-opportunity-wide"><span className="nk-label">Motivo de pérdida</span><input className="nk-input" value={form.lossReason} onChange={e=>setForm({...form,lossReason:e.target.value})}/></label>}
   </div></section>
   <section className="nk-opportunity-section nk-opportunity-section-secondary"><div className="nk-opportunity-section-header"><div><strong>Información adicional</strong><span>Contexto de segmentación, ubicación y vínculos existentes.</span></div></div><div className="nk-opportunity-form-grid">
    <div className="nk-field"><label className="nk-label" htmlFor="opportunity-rut">RUT (opcional)</label><RutInput id="opportunity-rut" maxLength={20} value={form.rut} formatOnBlur={false} error={rutError} aria-invalid={Boolean(rutError)} onBlur={()=>setRutTouched(true)} onChange={value=>{setRutServerError('');setForm(current=>({...current,rut:value}))}}/></div><label className="nk-field"><span className="nk-label">Industria</span><input className="nk-input" value={form.industry} onChange={e=>setForm({...form,industry:e.target.value})}/></label><label className="nk-field"><span className="nk-label">Origen</span><input className="nk-input" value={form.source} onChange={e=>setForm({...form,source:e.target.value})}/></label><label className="nk-field"><span className="nk-label">Región</span><select className="nk-select" value={form.region} onChange={updateRegion}><option value="">Seleccionar región</option>{form.region&&!regionesChile.includes(form.region)&&<option value={form.region}>{form.region}</option>}{regionesChile.map(region=><option key={region} value={region}>{region}</option>)}</select></label><label className="nk-field"><span className="nk-label">Comuna o ciudad</span><select className="nk-select" value={form.commune} disabled={!form.region} onChange={e=>setForm({...form,commune:e.target.value})}><option value="">{form.region?'Seleccionar comuna o ciudad':'Primero selecciona una región'}</option>{form.commune&&!comunas.includes(form.commune)&&<option value={form.commune}>{form.commune}</option>}{comunas.map(comuna=><option key={comuna} value={comuna}>{comuna}</option>)}</select></label>
    <label className="nk-field"><span className="nk-label">Cliente existente</span><select className="nk-select" value={form.clientId} onChange={e=>setForm({...form,clientId:e.target.value,contractId:''})}><option value="">Sin cliente asociado</option>{clients.map(item=><option key={item.id} value={item.id}>{item.razon||item.nombre||item.name||item.id}</option>)}</select></label><label className="nk-field"><span className="nk-label">Contrato existente</span><select className="nk-select" value={form.contractId} onChange={e=>setForm({...form,contractId:e.target.value})}><option value="">Sin contrato asociado</option>{clientContracts.map(item=><option key={item.id} value={item.id}>{item.codigo||item.numero||item.nombre||item.id}</option>)}</select></label><label className="nk-field nk-opportunity-wide"><span className="nk-label">Notas</span><textarea className="nk-textarea" rows="3" value={form.notes} onChange={e=>setForm({...form,notes:e.target.value})}/></label>
   </div></section>{error&&<p className="nk-form-error">{error}</p>}
  </div><footer className="nk-dialog-footer"><button className="nk-button nk-button-secondary" type="button" onClick={requestClose}>Cancelar</button><ActionButton disabledReason={readOnly?READ_ONLY_REASON:"Espera mientras se completa la operación en curso."} className="nk-button nk-button-primary" disabled={readOnly||saving} data-readonly-mutation>{saving?'Guardando…':'Guardar oportunidad'}</ActionButton></footer>
 </form></div><ConfirmDialog {...discardConfirmation.dialogProps} /></>
}

function FollowDialog({opportunity,onClose,onSaved}){
 const {readOnly}=useModuleAccess()
 const[type,setType]=useState('llamada'),[detail,setDetail]=useState(''),[date,setDate]=useState(today()),[owner,setOwner]=useState(opportunity.owner||''),[saving,setSaving]=useState(false)
 async function save(event){event.preventDefault();if(readOnly||!detail.trim()||saving)return;setSaving(true);try{const entry={id:newId('of'),type,date,detail:detail.trim(),owner:owner.trim(),at:new Date().toISOString()};await saveModule('Gestión comercial registrada',current=>current.map(item=>String(item.id)===String(opportunity.id)?{...item,followUps:[entry,...rows(item.followUps)],updatedAt:new Date().toISOString()}:item));onSaved()}finally{setSaving(false)}}
 return <div className="nk-dialog-backdrop" onMouseDown={onClose}><form className="nk-dialog nk-follow-dialog" onSubmit={save} onMouseDown={e=>e.stopPropagation()}><header className="nk-dialog-header"><div><h2 className="nk-dialog-title">Bitácora · {company(opportunity)}</h2><p className="nk-opportunity-subtle">Seguimiento comercial de la oportunidad.</p></div><button className="nk-icon-button" type="button" onClick={onClose}><IconX size={18}/></button></header><div className="nk-dialog-body"><div className="nk-opportunity-form-grid"><label className="nk-field"><span className="nk-label">Tipo de gestión</span><select className="nk-select" value={type} onChange={e=>setType(e.target.value)}>{FOLLOW_TYPES.map(value=><option key={value}>{value}</option>)}</select></label><label className="nk-field"><span className="nk-label">Fecha</span><input className="nk-input" type="date" value={date} onChange={e=>setDate(e.target.value)}/></label><label className="nk-field nk-opportunity-wide"><span className="nk-label">Detalle</span><textarea className="nk-textarea" required rows="3" value={detail} onChange={e=>setDetail(e.target.value)}/></label><label className="nk-field"><span className="nk-label">Responsable</span><input className="nk-input" value={owner} onChange={e=>setOwner(e.target.value)}/></label></div><div className="nk-follow-list">{rows(opportunity.followUps).map(item=><div key={item.id||item.at}><strong>{item.type||'gestión'} · {item.date||String(item.at||'').slice(0,10)}</strong><span>{item.detail}</span><small>{item.owner||''}</small></div>)}{!rows(opportunity.followUps).length&&<div className="nk-opportunity-subtle"><EmptyState title="Todavía no hay gestiones registradas." /></div>}</div></div><footer className="nk-dialog-footer"><button className="nk-button nk-button-secondary" type="button" onClick={onClose}>Cerrar</button><ActionButton disabledReason={readOnly?READ_ONLY_REASON:"Espera mientras se completa la operación en curso."} className="nk-button nk-button-primary" disabled={readOnly||saving} data-readonly-mutation>Registrar gestión</ActionButton></footer></form></div>
}

export default function ProspectosPage(){
 const {readOnly}=useModuleAccess()
 const confirmation=useConfirmation()
 const[response,setResponse]=useState(null),[loading,setLoading]=useState(true),[error,setError]=useState(''),[query,setQuery]=useState(''),[typeFilter,setTypeFilter]=useState('todos'),[stageFilter,setStageFilter]=useState('todos'),[industryFilter,setIndustryFilter]=useState(''),[heatFilter,setHeatFilter]=useState(''),[regionFilter,setRegionFilter]=useState(''),[communeFilter,setCommuneFilter]=useState(''),[more,setMore]=useState(false),[editing,setEditing]=useState(null),[following,setFollowing]=useState(null),[convertingId,setConvertingId]=useState('')
 async function load(){setLoading(true);setError('');try{setResponse(await api.get('/state'))}catch(cause){setError(cause.message||'No fue posible cargar oportunidades.')}finally{setLoading(false)}}
 useEffect(()=>{load()},[])
 const state=response?.state||response||{},opportunities=opportunityRows(state).map(normalize),clients=rows(state.minas).length?rows(state.minas):rows(state.clientes),contracts=rows(state.contratos)
 const unique=mapper=>[...new Set(opportunities.map(mapper).filter(Boolean))].sort(),industries=unique(item=>item.industry),regions=unique(item=>item.region),communes=unique(item=>item.commune||item.comuna)
 const filtered=useMemo(()=>{const text=query.trim().toLowerCase();return opportunities.filter(item=>{const temperature=heat(item)[0];return(!text||[company(item),contact(item),item.service,item.need,item.rut,item.owner].some(value=>includesSearch(String(value||''), text)))&&(typeFilter==='todos'||item.type===typeFilter)&&(stageFilter==='todos'||stageOf(item)===stageFilter)&&(!industryFilter||item.industry===industryFilter)&&(!regionFilter||item.region===regionFilter)&&(!communeFilter||(item.commune||item.comuna)===communeFilter)&&(!heatFilter||(heatFilter==='hot'?temperature==='Caliente':heatFilter==='medium'?temperature==='Media':heatFilter==='weak'?temperature==='Débil':temperature==='Seguimiento vencido'))})},[opportunities,query,typeFilter,stageFilter,industryFilter,heatFilter,regionFilter,communeFilter])
 const summary=filtered.reduce((acc,item)=>{acc.total++;if(isOpen(item)){acc.gross+=amount(item);acc.weighted+=amount(item)*probability(item)/100;if(nextAction(item)&&nextAction(item)<today())acc.overdue++}if(heat(item)[0]==='Caliente')acc.hot++;return acc},{total:0,gross:0,weighted:0,overdue:0,hot:0})
 async function advance(item){if(readOnly)return;const index=STAGES.findIndex(([key])=>key===stageOf(item)),next=STAGES[Math.min(5,Math.max(0,index+1))]?.[0]||'contactada',at=new Date().toISOString(),entry={id:newId('of'),type:'cambio_etapa',date:today(),detail:`Etapa cambiada de ${label(STAGES,stageOf(item))} a ${label(STAGES,next)}`,owner:item.owner||'',at};await saveModule('Etapa comercial actualizada',current=>current.map(row=>String(row.id)===String(item.id)?{...row,stage:next,score:score({...row,stage:next}),history:[...rows(row.history),{at,action:'cambio_etapa',from:stageOf(item),to:next}],followUps:[entry,...rows(row.followUps)],updatedAt:at}:row));load()}
 function requestConversion(item){
  if(readOnly||stageOf(item)!=='ganada'||item.convertedId||convertingId)return
  const kind=typeOf(item)
  if(kind==='nuevo_contrato'&&!item.clientId){setError('Para convertir esta oportunidad en contrato, primero asocia un cliente existente.');return}
  if(kind==='nuevo_servicio'&&!item.contractId){setError('Para convertir esta oportunidad en Orden de servicio, primero asocia un contrato existente.');return}
  const target=kind==='nuevo_cliente'?'Cliente':kind==='nuevo_contrato'?'Contrato':'Orden de servicio'
  confirmation.ask({title:'Convertir oportunidad',description:`Se convertirá “${company(item)}” en ${target}. Esta acción mantiene la trazabilidad con la oportunidad.`,confirmLabel:`Convertir a ${target}`,onConfirm:()=>convert(item)})
 }
 async function convert(item){
  if(readOnly)throw new Error(READ_ONLY_REASON)
  if(convertingId)return
  const kind=typeOf(item),target=kind==='nuevo_cliente'?'Cliente':kind==='nuevo_contrato'?'Contrato':'Orden de servicio'
  setConvertingId(item.id);setError('')
  try{
   const latest=await api.get('/state'),latestState=latest?.state||latest||{},versions=latest?.moduleVersions||{},prospects=opportunityRows(latestState),at=new Date().toISOString(),id=newId(kind==='nuevo_cliente'?'cliente':kind==='nuevo_contrato'?'contrato':'os'),changes={}
   let clientId=item.clientId||'',contractId=item.contractId||''
   if(kind==='nuevo_cliente'){
    const mines=rows(latestState.minas)
    if(item.rut&&mines.some(row=>String(row.rut||'').replace(/[^0-9k]/gi,'').toLowerCase()===String(item.rut).replace(/[^0-9k]/gi,'').toLowerCase()))throw new Error('Ya existe un cliente con el mismo RUT.')
    const client={id,nombre:company(item),mandante:'',rut:item.rut||'',region:item.region||'',comuna:item.commune||item.comuna||'',telefonoMandante:item.phone||'',emailMandante:item.email||'',observacion:item.need||item.notes||'',estado:'activo',contactos:contact(item)!=='Sin contacto'?[{id:newId('contacto'),nombre:contact(item),cargo:item.role||'',telefono:item.phone||'',email:item.email||'',tipo:'comercial'}]:[],requisitos:[],createdFromLead:item.id,createdAt:at,updatedAt:at}
    changes.minas={version:Number(versions.minas||0),data:[...mines,client]};clientId=id
   }else if(kind==='nuevo_contrato'){
    const currentContracts=rows(latestState.contratos),client=rows(latestState.minas).find(row=>String(row.id)===String(item.clientId));if(!client)throw new Error('El cliente asociado ya no existe.')
    const numero=`OPP-${String(Date.now()).slice(-8)}`
    const contract={id,numero,nombre:item.service||`Contrato · ${company(item)}`,minaId:item.clientId,estado:'activo',inicio:today(),termino:item.expectedClose||'',monto:amount(item),moneda:item.currency||'CLP',observacion:item.need||item.notes||'',createdFromLead:item.id,createdAt:at,updatedAt:at}
    changes.contratos={version:Number(versions.contratos||0),data:[...currentContracts,contract]};contractId=id
   }else{
    const currentContracts=rows(latestState.contratos),contract=currentContracts.find(row=>String(row.id)===String(item.contractId));if(!contract)throw new Error('El contrato asociado ya no existe.')
    clientId=item.clientId||contract.minaId||contract.clientId||'';if(!clientId)throw new Error('El contrato asociado no tiene cliente.')
    const projects=rows(latestState.mantenciones),order={id,nombre:item.service||`Servicio · ${company(item)}`,minaId:clientId,contratoId:item.contractId,inicio:today(),termino:item.expectedClose||'',estado:'activo',descripcion:item.need||item.notes||'',monto:amount(item),moneda:item.currency||'CLP',createdFromLead:item.id,createdAt:at,updatedAt:at}
    changes.mantenciones={version:Number(versions.mantenciones||0),data:[...projects,order]}
   }
   const updatedProspects=prospects.map(row=>String(row.id)===String(item.id)?{...row,clientId:clientId||row.clientId||'',contractId:contractId||row.contractId||'',convertedId:id,convertedType:kind,convertedAt:at,updatedAt:at,followUps:[{id:newId('of'),type:'conversion',date:today(),detail:`Oportunidad convertida a ${target}`,owner:row.owner||'',at},...rows(row.followUps)]}:row)
   changes.prospectos={version:Number(versions.prospectos||0),data:updatedProspects}
   await api.put('/state/modules',{reason:`Oportunidad ganada convertida a ${target}`,changes});await load()
  }catch(cause){throw new Error(cause.message||'No fue posible convertir la oportunidad.')}finally{setConvertingId('')}
 }
 return <div className="nk-opportunity-page">
  <header className="nk-opportunity-header"><div><h1>Prospectos y oportunidades</h1><p>Gestiona el embudo comercial, score, seguimiento y próxima acción antes de convertir una oportunidad.</p></div><div className="nk-actions"><button className="nk-button nk-button-secondary" onClick={load}><IconRefresh size={15}/>Actualizar</button><ActionButton className="nk-button nk-button-primary" type="button" disabled={readOnly} disabledReason={READ_ONLY_REASON} data-readonly-mutation onClick={()=>setEditing({})}><IconPlus size={15}/>Nueva oportunidad</ActionButton></div></header>
  {error&&<div className="nk-opportunity-feedback error">{error}</div>}
  <section className="nk-card nk-opportunity-filter-card"><div className="nk-opportunity-toolbar"><label className="nk-search"><IconSearch size={16}/><input aria-label="Buscar empresa, contacto o servicio" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar empresa, contacto o servicio"/></label><select aria-label="Filtrar por tipos" className="nk-select" value={typeFilter} onChange={e=>setTypeFilter(e.target.value)}><option value="todos">Todos los tipos</option>{TYPES.map(([key,value])=><option key={key} value={key}>{value}</option>)}</select><select aria-label="Filtrar por etapas" className="nk-select" value={stageFilter} onChange={e=>setStageFilter(e.target.value)}><option value="todos">Todas las etapas</option>{STAGES.map(([key,value])=><option key={key} value={key}>{value}</option>)}</select><button className="nk-button nk-button-secondary" type="button" onClick={()=>setMore(value=>!value)}>Más filtros {more?<IconChevronUp size={14}/>:<IconChevronDown size={14}/>}</button></div>{more&&<div className="nk-opportunity-more-filters"><select aria-label="Filtrar por industrias" className="nk-select" value={industryFilter} onChange={e=>setIndustryFilter(e.target.value)}><option value="">Todas las industrias</option>{industries.map(value=><option key={value}>{value}</option>)}</select><select aria-label="Filtrar por temperatura" className="nk-select" value={heatFilter} onChange={e=>setHeatFilter(e.target.value)}><option value="">Toda temperatura</option><option value="hot">Calientes</option><option value="medium">Media</option><option value="weak">Débil</option><option value="late">Seguimiento vencido</option></select><select aria-label="Filtrar por regiones" className="nk-select" value={regionFilter} onChange={e=>setRegionFilter(e.target.value)}><option value="">Todas las regiones</option>{regions.map(value=><option key={value}>{value}</option>)}</select><select aria-label="Filtrar por comunas" className="nk-select" value={communeFilter} onChange={e=>setCommuneFilter(e.target.value)}><option value="">Todas las comunas</option>{communes.map(value=><option key={value}>{value}</option>)}</select></div>}</section>
  <section className="nk-opportunity-summary"><article><strong>{loading?'…':summary.total}</strong><span>Oportunidades</span></article><article><strong>{loading?'…':money(summary.gross)}</strong><span>Pipeline bruto</span></article><article><strong>{loading?'…':money(summary.weighted)}</strong><span>Pipeline ponderado</span></article><article><strong>{loading?'…':summary.hot}</strong><span>Calientes</span></article><article><strong>{loading?'…':summary.overdue}</strong><span>Gestiones vencidas</span></article></section>
  {!loading&&<section className="nk-card nk-kanban-card"><div className="nk-kanban-head"><div><strong>Embudo comercial visual</strong><span>Prioriza oportunidades por score y próxima gestión.</span></div></div><div className="nk-kanban">{STAGES.filter(([key])=>key!=='pausa').map(([key,value])=>{const list=filtered.filter(item=>stageOf(item)===key);return <div className="nk-kanban-column" key={key}><header><strong>{value}</strong><span>{list.length}</span></header><small>{money(list.reduce((total,item)=>total+amount(item),0))}</small>{list.slice(0,8).map(item=>{const temperature=heat(item);return <article key={item.id}><strong>{company(item)}</strong><p>{item.service||item.need||'Sin necesidad'}</p><div><span className={`nk-heat nk-heat-${temperature[1]}`}>{temperature[0]}</span><span>{score(item)}/100</span></div><small>Próx: {nextAction(item)||'sin fecha'}</small><footer><button type="button" onClick={()=>setFollowing(item)}>Bitácora</button>{isOpen(item)&&stageOf(item)!=='pausa'&&<ActionButton type="button" data-readonly-mutation disabled={readOnly} disabledReason={READ_ONLY_REASON} onClick={()=>advance(item)}>Avanzar</ActionButton>}{stageOf(item)==='ganada'&&!item.convertedId&&<ActionButton type="button" data-readonly-mutation onClick={()=>requestConversion(item)} disabled={readOnly||convertingId===item.id} disabledReason={readOnly?READ_ONLY_REASON:"Espera mientras se convierte esta oportunidad."}>Convertir</ActionButton>}</footer></article>})}{!list.length&&<div className="nk-opportunity-subtle"><EmptyState title="Todavía no hay oportunidades." /></div>}</div>})}</div></section>}
  <section className="nk-card nk-opportunity-table-card">{loading?<div className="nk-empty"><IconBriefcase size={30}/><p className="nk-empty-title">Cargando oportunidades…</p></div>:!filtered.length?<div className="nk-empty"><div className="nk-empty-title"><EmptyState title="Todavía no hay oportunidades." /></div></div>:<div className="nk-table-wrapper"><table className="nk-table nk-opportunity-table"><caption className="nk-visually-hidden">Oportunidades</caption><thead><tr><th scope="col">Empresa / oportunidad</th><th scope="col">Tipo</th><th scope="col">Contacto</th><th scope="col">Etapa / score</th><th scope="col">Monto / prob.</th><th scope="col">Próxima gestión</th><th scope="col">Acciones</th></tr></thead><tbody>{filtered.map(item=>{const temperature=heat(item);return <tr key={item.id}><td><strong>{company(item)}</strong><div className="nk-opportunity-subtle">{item.service||item.need||'Sin necesidad definida'}{item.industry?` · ${item.industry}`:''}{item.source?` · ${item.source}`:''}</div>{(item.dataQuality?.missingType||item.dataQuality?.missingStage)&&<div className="nk-opportunity-subtle">Información histórica incompleta: {[item.dataQuality?.missingType&&'tipo',item.dataQuality?.missingStage&&'etapa'].filter(Boolean).join(' y ')} pendiente de regularizar.</div>}</td><td>{label(TYPES,typeOf(item))}</td><td>{contact(item)}<div className="nk-opportunity-subtle">{item.role||item.email||'—'}</div></td><td><span className={`nk-heat nk-heat-${temperature[1]}`}>{temperature[0]}</span><div className="nk-opportunity-subtle">{label(STAGES,stageOf(item))} · {score(item)}/100{item.convertedId?' · Convertida':''}</div></td><td><strong>{money(amount(item),item.currency)}</strong><div className="nk-opportunity-subtle">{probability(item)}% · pond. {money(amount(item)*probability(item)/100,item.currency)}</div></td><td className={nextAction(item)&&nextAction(item)<today()&&isOpen(item)?'nk-opportunity-overdue':''}>{nextAction(item)||'Sin fecha'}<div className="nk-opportunity-subtle">{item.owner||'Sin responsable'} · {rows(item.followUps).length} gestiones</div></td><td><div className="nk-row-actions"><button className="nk-button nk-button-secondary nk-button-small" type="button" onClick={()=>setFollowing(item)}>Bitácora</button><button className="nk-button nk-button-secondary nk-button-small" type="button" onClick={()=>setEditing(item)}>Abrir</button>{stageOf(item)==='ganada'&&!item.convertedId&&<ActionButton disabledReason={readOnly?READ_ONLY_REASON:"Espera mientras se convierte esta oportunidad."} className="nk-button nk-button-primary nk-button-small" type="button" disabled={readOnly||convertingId===item.id} data-readonly-mutation onClick={()=>requestConversion(item)}>{convertingId===item.id?'Convirtiendo…':'Convertir'}</ActionButton>}</div></td></tr>})}</tbody></table></div>}</section>
  {editing!==null&&<OpportunityDialog opportunity={editing.id?editing:null} clients={clients} contracts={contracts} onClose={()=>setEditing(null)} onSaved={()=>{setEditing(null);load()}}/>}{following&&<FollowDialog opportunity={following} onClose={()=>setFollowing(null)} onSaved={()=>{setFollowing(null);load()}}/>}
  <ConfirmDialog {...confirmation.dialogProps}/>
 </div>
}
