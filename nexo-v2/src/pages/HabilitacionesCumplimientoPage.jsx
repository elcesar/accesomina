import { useOperationalCalendar } from '../services/use-operational-calendar.jsx'
import { COMPLIANCE_FILTERS, COMPLIANCE_STATES, complianceStatus } from '../services/semantic-status.js'
import EmptyState from '../components/ui/EmptyState.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { includesSearch } from '../services/search.js'
import { useEffect, useMemo, useState } from 'react'
import { IconCircleCheck, IconPlus, IconRefresh, IconSearch, IconX } from '@tabler/icons-react'
import { api } from '../services/api.js'
import '../styles/contractors-secondary.css'

const asRows = value => Array.isArray(value) ? value : []
const REQUIREMENTS = ['Laboral', 'Previsional', 'Seguridad', 'Seguro', 'Cliente']

function legacyCompliance(company) {
  const source = [company.f30, company.f301, company.cotizaciones, company.seguro]
  const valid = source.filter(Boolean).length
  return { id:`legacy-${company.id}`, subcontratoId:company.id, valid, total:4, missing:4-valid, compliance:COMPLIANCE_STATES.none, legacy:true }
}

function HabilitacionDialog({ companies, onClose, onSaved }) {
  const [form, setForm] = useState({ subcontratoId:'', requisito:'Laboral', estado:'sin_informacion', vence:'', responsable:'', observacion:'' })
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  async function save(e){
    e.preventDefault(); if(!form.subcontratoId || saving) return
    setSaving(true); setError('')
    try{
      const response = await api.get('/state'); const state = response?.state || response || {}; const version = response?.moduleVersions?.habilitaciones ?? 0
      const record = { id:`hab_${Date.now()}`, ...form, createdAt:new Date().toISOString() }
      await api.put('/state/modules',{ reason:'Habilitación de contratista registrada', changes:{ habilitaciones:{ version, data:[...asRows(state.habilitaciones), record] } } })
      onSaved()
    }catch(c){ setError(c.message || 'No fue posible guardar la habilitación.') } finally { setSaving(false) }
  }
  return <div className="nk-dialog-backdrop" onMouseDown={onClose}><form className="nk-dialog" onSubmit={save} onMouseDown={e=>e.stopPropagation()}><header className="nk-dialog-header"><div><h2 className="nk-dialog-title">Nueva habilitación</h2><p className="nk-contractor-subtle">Registra un requisito de cumplimiento para una empresa colaboradora.</p></div><button className="nk-icon-button" type="button" onClick={onClose}><IconX size={18}/></button></header><div className="nk-dialog-body"><div className="nk-contractor-form-grid"><div className="nk-field nk-contractor-wide"><label className="nk-label" htmlFor="nk-habilitacionescumplimiento-1">Empresa</label><select id="nk-habilitacionescumplimiento-1" className="nk-select" required value={form.subcontratoId} onChange={e=>setForm({...form,subcontratoId:e.target.value})}><option value="">Seleccionar empresa</option>{companies.map(c=><option key={c.id} value={c.id}>{c.razon||c.nombre}</option>)}</select></div><div className="nk-field"><label className="nk-label" htmlFor="nk-habilitacionescumplimiento-2">Requisito</label><select id="nk-habilitacionescumplimiento-2" className="nk-select" value={form.requisito} onChange={e=>setForm({...form,requisito:e.target.value})}>{REQUIREMENTS.map(x=><option key={x}>{x}</option>)}</select></div><div className="nk-field"><label className="nk-label" htmlFor="nk-habilitacionescumplimiento-3">Estado</label><select id="nk-habilitacionescumplimiento-3" className="nk-select" value={form.estado} onChange={e=>setForm({...form,estado:e.target.value})}><option value="sin_informacion">Sin información</option><option value="vigente">Vigente</option><option value="por_vencer">Por vencer</option><option value="no_habilitado">No habilitado</option></select></div><div className="nk-field"><label className="nk-label" htmlFor="nk-habilitacionescumplimiento-4">Vencimiento</label><input id="nk-habilitacionescumplimiento-4" className="nk-input" type="date" value={form.vence} onChange={e=>setForm({...form,vence:e.target.value})}/></div><div className="nk-field"><label className="nk-label" htmlFor="nk-habilitacionescumplimiento-5">Responsable</label><input id="nk-habilitacionescumplimiento-5" className="nk-input" value={form.responsable} onChange={e=>setForm({...form,responsable:e.target.value})}/></div><div className="nk-field nk-contractor-wide"><label className="nk-label" htmlFor="nk-habilitacionescumplimiento-6">Observación</label><textarea id="nk-habilitacionescumplimiento-6" className="nk-textarea" rows="3" value={form.observacion} onChange={e=>setForm({...form,observacion:e.target.value})}/></div></div>{error&&<p className="nk-form-error">{error}</p>}</div><footer className="nk-dialog-footer"><button className="nk-button nk-button-secondary" type="button" onClick={onClose}>Cancelar</button><ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-primary" disabled={saving}>{saving?'Guardando…':'Guardar'}</ActionButton></footer></form></div>
}

export default function HabilitacionesCumplimientoPage(){
  const operationalCalendar = useOperationalCalendar()

  const [response,setResponse]=useState(null),[loading,setLoading]=useState(true),[creating,setCreating]=useState(false),[query,setQuery]=useState(''),[statusFilter,setStatusFilter]=useState('todos'),[error,setError]=useState('')
  async function load(){setLoading(true);setError('');try{setResponse(await api.get('/state'))}catch(c){setError(c.message||'No fue posible cargar habilitaciones.')}finally{setLoading(false)}}
  useEffect(()=>{load()},[])
  const state=response?.state||response||{}, companies=asRows(state.subcontratos), canonical=asRows(state.habilitaciones)
  const byCompany=new Map(companies.map(c=>[String(c.id),c]))
  const grouped = useMemo(()=>companies.map(company=>{
    const items=canonical.filter(x=>String(x.subcontratoId||x.terceroId)===String(company.id))
    if(!items.length && !canonical.length) return {...legacyCompliance(company),company,items:[]}
    const outcomes = items.map(item => complianceStatus({ outcome: item.estado, expiresOn: item.vence }))
    const total=items.length, valid=outcomes.filter(x=>x.key==='ok').length, missing=total-valid
    // Sin antecedentes no se debe declarar a la empresa habilitada.
    const compliance = !total ? COMPLIANCE_STATES.none
      : outcomes.some(x=>x.key==='error') ? COMPLIANCE_STATES.error
      : outcomes.some(x=>x.key==='none') ? COMPLIANCE_STATES.none
      : outcomes.some(x=>x.key==='warn') ? COMPLIANCE_STATES.warn
      : COMPLIANCE_STATES.ok
    return {id:company.id,subcontratoId:company.id,company,items,total,valid,missing,compliance}
  }),[companies,canonical,operationalCalendar])
  const filtered=grouped.filter(row=>{const t=query.trim().toLowerCase();return(!t||[row.company?.razon,row.company?.nombre,row.company?.rut].some(v=>includesSearch(String(v||''), t)))&&(statusFilter==='todos'||row.compliance.key===statusFilter)})
  const summary={total:grouped.length,ok:grouped.filter(x=>x.compliance.key==='ok').length,pending:grouped.filter(x=>x.compliance.key==='warn').length,blocked:grouped.filter(x=>x.compliance.key==='error').length,unknown:grouped.filter(x=>x.compliance.key==='none').length,requirements:canonical.length}
  return <div className="nk-contractor-page"><header className="nk-contractor-header"><div><h1>Habilitaciones y cumplimiento</h1><p>Control de requisitos laborales, previsionales, seguridad, seguros y exigencias particulares del cliente.</p></div><div className="nk-actions"><button className="nk-button nk-button-secondary" onClick={load}><IconRefresh size={15}/>Actualizar</button><ActionButton disabledReason="Completa la información obligatoria y revisa las selecciones de este formulario para continuar." className="nk-button nk-button-primary" onClick={()=>setCreating(true)} disabled={!companies.length}><IconPlus size={15}/>Nueva habilitación</ActionButton></div></header>{error&&<div className="nk-contractor-feedback error">{error}</div>}<section className="nk-contractor-summary"><article><strong>{loading?'…':summary.total}</strong><span>Empresas</span></article><article><strong>{loading?'…':summary.ok}</strong><span>Vigentes</span></article><article><strong>{loading?'…':summary.pending}</strong><span>Por vencer</span></article><article><strong>{loading?'…':summary.requirements}</strong><span>Requisitos registrados</span></article></section><section className="nk-card"><div className="nk-contractor-toolbar nk-contractor-toolbar-2"><label className="nk-search"><IconSearch size={16}/><input aria-label="Buscar empresa o RUT" value={query} onChange={e=>setQuery(e.target.value)} placeholder="Buscar empresa o RUT"/></label><select aria-label="Filtrar por estados" className="nk-select" value={statusFilter} onChange={e=>setStatusFilter(e.target.value)}><option value="todos">Todos los estados</option>{COMPLIANCE_FILTERS.map(({key,label})=><option key={key} value={key}>{label}</option>)}</select></div></section><section className="nk-card nk-contractor-table-card">{loading?<div className="nk-empty nk-contractor-empty"><IconCircleCheck size={30}/><p className="nk-empty-title">Cargando cumplimiento…</p></div>:!filtered.length?<div className="nk-empty nk-contractor-empty"><div className="nk-empty-title"><EmptyState title="Todavía no hay empresas." /></div></div>:<div className="nk-table-wrapper"><table className="nk-table"><caption className="nk-visually-hidden">Habilitaciones de contratistas</caption><thead><tr><th scope="col">Empresa externa</th><th scope="col">Base documental</th><th scope="col">Pendientes</th><th scope="col">Estado</th><th scope="col">Detalle</th></tr></thead><tbody>{filtered.map(row=>{const pct=row.total?Math.round(row.valid/row.total*100):0;return <tr key={row.id}><td><strong>{row.company?.razon||row.company?.nombre}</strong><div className="nk-contractor-subtle">{row.company?.rut||'Sin RUT'}</div></td><td><div className="nk-compliance-meter"><div><strong>{row.valid}/{row.total}</strong><span>{pct}%</span></div><div className="nk-compliance-track"><span style={{width:`${pct}%`}}/></div></div></td><td>{row.missing}</td><td><span className={`nk-badge ${row.compliance.cls}`}>{row.compliance.label}</span></td><td>{row.items?.length?<div className="nk-requirement-list">{row.items.slice(0,3).map(item=><span key={item.id} className={`nk-badge ${complianceStatus({outcome:item.estado,expiresOn:item.vence}).cls}`}>{item.requisito||item.tipo||'Requisito'}</span>)}</div>:<span className="nk-contractor-subtle">Base histórica</span>}</td></tr>})}</tbody></table></div>}</section>{creating&&<HabilitacionDialog companies={companies} onClose={()=>setCreating(false)} onSaved={()=>{setCreating(false);load()}}/>}</div>
}
