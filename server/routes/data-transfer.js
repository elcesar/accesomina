import { operationalDay, normalizeOperationalTimeZone } from '../../shared/operational-date.js';
import { assignmentWriteDay } from '../operational-write-day.js';
import { Router } from 'express';
import { enteringAccreditation } from '../accreditation-guard.js';
import crypto from 'node:crypto';
import multer from 'multer';
import Papa from 'papaparse';
import { withTenant } from '../db.js';
import { allowRoles } from '../middleware.js';
import { appendAudit } from '../audit.js';
import { boundedImportIssues, createImportDiagnostics, csvDataRowLines, csvFileIssues, csvParseIssues, csvTenantIssues, globalImportIssue } from '../import-diagnostics.js';
import {
  assertWorkerDocumentFileReferences,
  changedWorkerDocuments,
} from '../worker-document-evidence.js';
import { sanitizeJson, validateTenantState } from '../validation.js';
import { assertModuleAccess, filterAccessibleModules } from '../module-access.js';
import { canonicalizeOpportunityState, OPPORTUNITY_COLLECTIONS, opportunityRows, opportunityFields } from '../../shared/opportunity-domain.js';
import { lockSubscriptionForWrite } from '../subscription-access.js';
import { csvExportShape, csvFormatVersion, csvDownloadName, clientReferenceExporter, normalizeCsvAliases, remapDiagnosticColumns } from '../transfer-schema.js';
import { assertSubscriptionWorkerCapacity, lockSubscriptionTenant } from '../subscriptions.js';
import { planOperationalZoneUpdate } from '../operational-zone-policy.js';
import {
  canonicalWorkerAfp,
  canonicalWorkerCommune,
  canonicalWorkerHealth,
  canonicalWorkerRegion,
  canonicalWorkerSpecialty,
  workerImportType,
  workerImportValue,
} from '../../shared/worker-import-policy.js';

export const dataTransferRouter=Router();
export const BACKUP_FORMAT='nexo-klar-backup';
export const LEGACY_BACKUP_FORMAT='accesomina-backup';
dataTransferRouter.use(allowRoles('domian_admin','client_admin'));
const upload=multer({storage:multer.memoryStorage(),limits:{fileSize:10*1024*1024,files:1}});
// A CSV import never creates an assignment. Availability therefore starts as
// "disponible", while the category and high-flow intent remain separate fields.
function importedWorkerRow(row) {
  const category = workerImportType(row?.tipo);
  const birthDate = workerImportValue(row, 'nacimiento', ['fecha_nacimiento', 'fecha_de_nacimiento']).value;
  const regionInput = workerImportValue(row, 'region').value;
  const communeInput = workerImportValue(row, 'comuna', ['ciudad']).value;
  const region = canonicalWorkerRegion(regionInput) || regionInput || '';
  const commune = canonicalWorkerCommune(region, communeInput) || communeInput || '';
  return {
    id: `t_${crypto.randomUUID()}`,
    nombre: row.nombre,
    rut: row.rut,
    nacimiento: birthDate || '',
    region,
    ciudad: commune,
    tipo: category?.tipo || '',
    employmentProfile: category?.employmentProfile || '',
    cargo: row.cargo || '',
    rol: row.rol || '',
    especialidad: canonicalWorkerSpecialty(row.especialidad) || row.especialidad || '',
    tel: row.telefono || row.tel || '',
    email: row.email || '',
    afp: canonicalWorkerAfp(row.afp) || row.afp || '',
    salud: canonicalWorkerHealth(row.salud) || row.salud || '',
    disponibilidad: category?.disponibilidad || 'disponible',
    mineras: [],
    bloqueado: false,
    workerItems: [],
    epp: pendingImportedHelmet(),
  };
}
// Trusted CSV/backup boundary: historical worker without decision remains pending.
const pendingImportedHelmet=()=>({casco:'',helmet:{applicability:'unknown',legacyImport:true}});
function markTrustedLegacyHelmetImport(worker,ids){
 if(!worker||typeof worker!=='object'||Array.isArray(worker))return worker;
 const epp=worker.epp&&typeof worker.epp==='object'&&!Array.isArray(worker.epp)?worker.epp:{};
 const existing=epp.helmet&&typeof epp.helmet==='object'&&!Array.isArray(epp.helmet)?epp.helmet:null;
 if(existing&&String(existing.applicability||'').trim().toLowerCase()!=='unknown')return worker;
 if(worker.id)ids.add(String(worker.id));
 return {...worker,epp:{...epp,helmet:{...(existing||{}),applicability:'unknown',legacyImport:true}}};
}
export const definitions={
  trabajadores:{module:'trabajadores',headers:['nombre','rut','nacimiento','telefono','email','region','comuna','tipo','cargo','rol','especialidad','afp','salud'],required:['nombre','rut'],map:importedWorkerRow},
  minas:{module:'minas',headers:['nombre','mandante','region','altura','sistema','contacto'],required:['nombre'],map:(r)=>({id:`mi_${crypto.randomUUID()}`,nombre:r.nombre,mandante:r.mandante||'',region:r.region||'',altura:Number(r.altura)||0,sistema:r.sistema||'Propio',contacto:r.contacto||'',color:'#f07d36'})},
  contratos:{module:'contratos',headers:['nombre','numero','minera','tipo','inicio','termino','estado','alcance'],required:['nombre','numero','minera'],map:(r,state)=>({id:`c_${crypto.randomUUID()}`,nombre:r.nombre,numero:r.numero,minaId:resolveId(state.minas,r.minera),tipo:r.tipo||'permanente',inicio:r.inicio||'',termino:r.termino||'',estado:r.estado||'activo',alcance:r.alcance||''})},
  mantenciones:{module:'mantenciones',headers:['nombre','minera','contrato','tipo','area','inicio','termino','personal_requerido','estado'],required:['nombre','minera'],map:(r,state)=>({id:`mn_${crypto.randomUUID()}`,nombre:r.nombre,minaId:resolveId(state.minas,r.minera),contratoId:resolveId(state.contratos,r.contrato),tipo:r.tipo||'servicio',area:r.area||'',inicio:r.inicio||'',termino:r.termino||'',personalReq:Number(r.personal_requerido)||0,estado:r.estado||'planificada',especialidades:[],zonas:[]})},
  vehiculos:{module:'vehiculos',headers:['tipo','nombre','patente','serie','propiedad','vencimiento_arriendo','operador','mineras','permiso_circulacion','revision_tecnica','seguro','autorizacion_minera','certificacion','estado'],required:['tipo','nombre'],map:(r,state)=>({id:`ve_${crypto.randomUUID()}`,tipo:r.tipo,nombre:r.nombre,patente:r.patente||'',serie:r.serie||'',propiedad:r.propiedad||'propio',arriendoVence:r.vencimiento_arriendo||r.arrendado_hasta||'',operadorId:resolveId(state.trabajadores,r.operador),minaIds:splitRefs(state.minas,r.mineras),permisoCirculacion:r.permiso_circulacion||'',revisionTecnica:r.revision_tecnica||'',seguro:r.seguro||'',autorizacionMinera:r.autorizacion_minera||'',certificacion:r.certificacion||'',estado:r.estado||'operativo'})},
  hoteles:{module:'hoteles',headers:['nombre','direccion','ciudad','contacto','telefono','email','piezas','camas_por_pieza','mineras'],required:['nombre','ciudad'],map:(r,state)=>({id:`h_${crypto.randomUUID()}`,nombre:r.nombre,direccion:r.direccion||'',ciudad:r.ciudad,contacto:r.contacto||'',telefono:r.telefono||'',email:r.email||'',piezas:Number(r.piezas)||0,camasPorPieza:Number(r.camas_por_pieza)||1,minaIds:splitRefs(state.minas,r.mineras)})},
  turnos:{module:'turnos',headers:['trabajador','proyecto','fecha','regimen','turno','ingreso','salida','horas','asistencia'],required:['trabajador','proyecto','fecha'],map:(r,state)=>({id:`tj_${crypto.randomUUID()}`,trabId:resolveId(state.trabajadores,r.trabajador),mantId:resolveId(state.mantenciones,r.proyecto),fecha:r.fecha,regimen:r.regimen||'7x7',turno:r.turno||'día',ingreso:r.ingreso||'',salida:r.salida||'',hh:Number(r.horas)||0,asistencia:r.asistencia||'presente'})},
  credenciales:{module:'credenciales',headers:['trabajador','minera','tipo','numero','emision','vence','zona','campamento','estado'],required:['trabajador','minera','numero'],map:(r,state)=>({id:`cr_${crypto.randomUUID()}`,trabId:resolveId(state.trabajadores,r.trabajador),minaId:resolveId(state.minas,r.minera),tipo:r.tipo||'digital',numero:r.numero,emision:r.emision||'',vence:r.vence||'',zona:r.zona||'',campamento:r.campamento||'no',estado:r.estado||'pendiente'})},
  subcontratos:{module:'subcontratos',headers:['razon_social','rut','contrato','responsable','servicios','estado','f30','f301','cotizaciones','observacion'],required:['razon_social','rut'],map:(r,state)=>({id:`sc_${crypto.randomUUID()}`,razon:r.razon_social,rut:r.rut,contratoId:resolveId(state.contratos,r.contrato),responsable:r.responsable||'',servicios:r.servicios||'',estado:r.estado||'vigente',f30:r.f30||'',f301:r.f301||'',cotizaciones:r.cotizaciones||'',personal:0,observacion:r.observacion||''})},
  epp:{module:'eppDeliveries',headers:['trabajador','proyecto','epp_id','epp','cantidad','talla','condicion','estado_entrega','fecha_entrega','proxima_reposicion','lote_serie','observacion'],required:['trabajador','epp_id','epp','fecha_entrega'],map:(r,state)=>({id:`epp_${crypto.randomUUID()}`,workerId:resolveId(state.trabajadores,r.trabajador),mantId:resolveId(state.mantenciones,r.proyecto),itemId:r.epp_id,itemName:r.epp,qty:Number(r.cantidad)||1,size:r.talla||'Sin talla registrada',condition:r.condicion||'no_registrada',deliveryStatus:r.estado_entrega||'entregado',deliveredAt:r.fecha_entrega,nextReplacement:r.proxima_reposicion||'',lotSerial:r.lote_serie||'',notes:r.observacion||''})},
  documentos:{module:'documentosImportados',headers:['entidad_tipo','entidad','tipo_documento','numero','emisor','emision','vencimiento','estado','observacion'],required:['entidad_tipo','entidad','tipo_documento'],map:(r)=>({id:`doc_${crypto.randomUUID()}`,entityType:r.entidad_tipo,entityId:r.entidad,documentType:r.tipo_documento,documentNumber:r.numero||'',issuer:r.emisor||'',issuedAt:r.emision||'',expiresAt:r.vencimiento||'',status:r.estado||'cargado',observations:r.observacion||''})},
  oportunidades:{module:'prospectos',headers:['tipo','empresa','rut','servicio','contacto','cargo','email','telefono','etapa','monto','moneda','probabilidad','cierre_estimado','proxima_gestion','responsable','cliente','contrato','notas'],required:['tipo','empresa','etapa'],map:(r,state)=>({id:`opp_${crypto.randomUUID()}`,type:r.tipo,company:r.empresa,rut:r.rut||'',service:r.servicio||'',contact:r.contacto||'',role:r.cargo||'',email:r.email||'',phone:r.telefono||'',stage:r.etapa,amount:Number(r.monto)||0,currency:r.moneda||'CLP',probability:Number(r.probabilidad)||0,expectedClose:r.cierre_estimado||'',nextAction:r.proxima_gestion||'',owner:r.responsable||'',clientId:resolveId(state.minas,r.cliente),contractId:resolveId(state.contratos,r.contrato),notes:r.notas||'',documents:[],history:[],createdAt:new Date().toISOString()})}
};
function resolveId(rows,value){const key=String(value||'').trim().toLowerCase();return (rows||[]).find(x=>String(x.id)===value||String(x.nombre||x.numero||'').trim().toLowerCase()===key)?.id||String(value||'');}
function splitRefs(rows,value){return String(value||'').split(/[;,]/).map(x=>{const key=x.trim();return (rows||[]).find(row=>String(row.id)===key)?.id||resolveId(rows,key);}).filter(Boolean);}
async function moduleRows(client,tenantId,lock=false){const result=await client.query(`SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 ${lock?'FOR UPDATE':''}`,[tenantId]);return result.rows;}
const aggregate=rows=>Object.fromEntries(rows.map(x=>[x.module_key,x.data]));
const importValidationResponse=allIssues=>({error:'IMPORT_VALIDATION_FAILED',persisted:false,...boundedImportIssues(allIssues)});
const sendImportValidation=(res,issues,columnNames={})=>res.status(400).json(remapDiagnosticColumns(importValidationResponse(issues),columnNames));
export function csvRows(type,state){const rows=type==='oportunidades'?opportunityRows(state).map(opportunityFields):state[definitions[type].module]||[],ref=(list,id)=>(list||[]).find(x=>String(x.id)===String(id))?.nombre||id||'',clientRefs=clientReferenceExporter(state.minas);if(type==='trabajadores')return rows.map(x=>({nombre:x.nombre,rut:x.rut,nacimiento:x.nacimiento||'',telefono:x.tel,email:x.email,region:x.region||'',comuna:x.ciudad||'',tipo:x.employmentProfile||x.tipo||'',cargo:x.cargo,rol:x.rol,especialidad:x.especialidad,afp:x.afp,salud:x.salud}));if(type==='minas')return rows.map(x=>({nombre:x.nombre,mandante:x.mandante,region:x.region,altura:x.altura,sistema:x.sistema,contacto:x.contacto}));if(type==='contratos')return rows.map(x=>({nombre:x.nombre,numero:x.numero,minera:ref(state.minas,x.minaId),tipo:x.tipo,inicio:x.inicio,termino:x.termino,estado:x.estado,alcance:x.alcance}));if(type==='mantenciones')return rows.map(x=>({nombre:x.nombre,minera:ref(state.minas,x.minaId),contrato:ref(state.contratos,x.contratoId),tipo:x.tipo,area:x.area,inicio:x.inicio,termino:x.termino,personal_requerido:x.personalReq,estado:x.estado}));if(type==='vehiculos')return rows.map(x=>({tipo:x.tipo,nombre:x.nombre,patente:x.patente,serie:x.serie,propiedad:x.propiedad,vencimiento_arriendo:x.arriendoVence||x.arriendoFin||x.arrendadoHasta||'',operador:ref(state.trabajadores,x.operadorId),mineras:clientRefs(x.minaIds),permiso_circulacion:x.permisoCirculacion,revision_tecnica:x.revisionTecnica,seguro:x.seguro,autorizacion_minera:x.autorizacionMinera,certificacion:x.certificacion,estado:x.estado}));if(type==='hoteles')return rows.map(x=>({nombre:x.nombre,direccion:x.direccion,ciudad:x.ciudad,contacto:x.contacto,telefono:x.telefono,email:x.email,piezas:x.piezas,camas_por_pieza:x.camasPorPieza,mineras:clientRefs(x.minaIds)}));if(type==='turnos')return rows.map(x=>({trabajador:ref(state.trabajadores,x.trabId),proyecto:ref(state.mantenciones,x.mantId),fecha:x.fecha,regimen:x.regimen,turno:x.turno,ingreso:x.ingreso,salida:x.salida,horas:x.hh,asistencia:x.asistencia}));if(type==='credenciales')return rows.map(x=>({trabajador:ref(state.trabajadores,x.trabId),minera:ref(state.minas,x.minaId),tipo:x.tipo,numero:x.numero,emision:x.emision,vence:x.vence,zona:x.zona,campamento:x.campamento,estado:x.estado}));if(type==='subcontratos')return rows.map(x=>({razon_social:x.razon,rut:x.rut,contrato:ref(state.contratos,x.contratoId),responsable:x.responsable,servicios:x.servicios,estado:x.estado,f30:x.f30,f301:x.f301,cotizaciones:x.cotizaciones,observacion:x.observacion}));if(type==='epp')return rows.map(x=>({trabajador:ref(state.trabajadores,x.workerId),proyecto:ref(state.mantenciones,x.mantId),epp_id:x.itemId,epp:x.itemName,cantidad:x.qty,talla:x.size,condicion:x.condition,estado_entrega:x.deliveryStatus,fecha_entrega:x.deliveredAt,proxima_reposicion:x.nextReplacement,lote_serie:x.lotSerial,observacion:x.notes}));if(type==='oportunidades')return rows.map(x=>({tipo:x.type,empresa:x.company,rut:x.rut,servicio:x.service,contacto:x.contact,cargo:x.role,email:x.email,telefono:x.phone,etapa:x.stage,monto:x.amount,moneda:x.currency,probabilidad:x.probability,cierre_estimado:x.expectedClose,proxima_gestion:x.nextAction,responsable:x.owner,cliente:ref(state.minas,x.clientId),contrato:ref(state.contratos,x.contractId),notas:x.notes}));return rows.map(x=>({entidad_tipo:x.entityType,entidad:x.entityId,tipo_documento:x.documentType,numero:x.documentNumber,emisor:x.issuer,emision:x.issuedAt,vencimiento:x.expiresAt,estado:x.status,observacion:x.observations}));}

dataTransferRouter.get('/export',async(req,res)=>{const payload=await withTenant(req.auth.tenantId,async client=>{const rows=await moduleRows(client,req.auth.tenantId),settings=(await client.query('SELECT branding,modules,alerts,catalogs FROM tenant_settings WHERE tenant_id=$1',[req.auth.tenantId])).rows[0]||{};return{format:BACKUP_FORMAT,version:2,exportedAt:new Date().toISOString(),tenant:{id:req.auth.tenantId,name:req.auth.companyName,rut:req.auth.rut},modules:filterAccessibleModules(req.auth,aggregate(rows)),settings};});res.set({'Content-Type':'application/json','Content-Disposition':`attachment; filename="nexo_klar_${new Date().toISOString().slice(0,10)}.json"`}).send(JSON.stringify(payload,null,2));});
dataTransferRouter.get('/export/:type',async(req,res)=>{const def=definitions[req.params.type];if(!def)return res.status(404).json({error:'UNKNOWN_IMPORT_TYPE'});const version=csvFormatVersion(req.query.version);if(!version)return res.status(400).json({error:'INVALID_CSV_VERSION'});assertModuleAccess(req.auth,def.module);const state=await withTenant(req.auth.tenantId,async client=>aggregate(await moduleRows(client,req.auth.tenantId)));const csv=Papa.unparse(csvExportShape(req.params.type,def.headers,csvRows(req.params.type,state),version),{header:true});res.set({'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="${csvDownloadName(req.params.type,version)}_${new Date().toISOString().slice(0,10)}.csv"`}).send(`\uFEFF${csv}`);});
dataTransferRouter.get('/template/:type',(req,res)=>{const def=definitions[req.params.type];if(!def)return res.status(404).json({error:'UNKNOWN_IMPORT_TYPE'});const version=csvFormatVersion(req.query.version);if(!version)return res.status(400).json({error:'INVALID_CSV_VERSION'});const fields=csvExportShape(req.params.type,def.headers,[],version).fields;res.set({'Content-Type':'text/csv; charset=utf-8','Content-Disposition':`attachment; filename="plantilla_${csvDownloadName(req.params.type,version)}.csv"`}).send(`\uFEFF${Papa.unparse([Object.fromEntries(fields.map(h=>[h,'']))],{columns:fields,header:true})}`);});

dataTransferRouter.post('/import/:type',upload.single('file'),async(req,res)=>{
  const type=req.params.type,mode=type==='backup'||req.body.mode==='replace'?'replace':'append';
  if(!req.file)return res.status(400).json({error:'FILE_REQUIRED'});
  if(type!=='backup'){
    const def=definitions[type];
    if(!def)return res.status(404).json({error:'UNKNOWN_IMPORT_TYPE'});
    assertModuleAccess(req.auth,def.module);
  }
  let importModules={},importSettings=null,rowCount=0,importDiagnostics=null,importColumns={};
  if(type==='backup'){
    let parsed;
    try{parsed=JSON.parse(req.file.buffer.toString('utf8'));}catch{return res.status(400).json({error:'INVALID_JSON'});}
    if(![BACKUP_FORMAT,LEGACY_BACKUP_FORMAT].includes(parsed?.format)||!parsed.modules)return res.status(400).json({error:'INVALID_BACKUP_FORMAT'});
    // Keep typed RUT values intact until the authoritative state validation
    // compares them with persisted history inside this tenant's transaction.
    importModules=sanitizeJson(parsed.modules,'','',{preserveOpportunityRutValues:true});
    Object.keys(importModules).forEach(key=>assertModuleAccess(req.auth,key));
    importSettings=sanitizeJson(parsed.settings||{});
    rowCount=Object.values(importModules).reduce((n,v)=>n+(Array.isArray(v)?v.length:1),0);
  }else{
    const def=definitions[type];
    if(!def)return res.status(404).json({error:'UNKNOWN_IMPORT_TYPE'});
    const csvSource=req.file.buffer.toString('utf8').replace(/^\uFEFF/,'');
    const parsed=Papa.parse(csvSource,{header:true,skipEmptyLines:'greedy',transformHeader:h=>h.trim().toLowerCase().replace(/\s+/g,'_')});
    importDiagnostics=createImportDiagnostics(undefined,csvDataRowLines(csvSource));
    const renamedHeaders=Object.values(parsed.meta.renamedHeaders||{});
    if(renamedHeaders.length)return sendImportValidation(res,renamedHeaders.map(column=>({row:1,column,value:'',code:'DUPLICATE_COLUMN',message:'La columna aparece más de una vez en el archivo.',suggestion:'Conserva una sola columna con este nombre y vuelve a importar.'})));
    csvParseIssues(parsed.errors,importDiagnostics);
    if(importDiagnostics.totalIssues)return sendImportValidation(res,importDiagnostics);
    if(!parsed.data.length)return sendImportValidation(res,[{row:1,column:'archivo',value:'',code:'EMPTY_CSV',message:'El archivo no contiene registros para importar.',suggestion:'Agrega al menos una fila debajo de la cabecera de la plantilla.'}]);
    if(parsed.data.length>10000)return res.status(413).json({error:'TOO_MANY_ROWS',persisted:false});
    const normalized=normalizeCsvAliases(type,parsed.meta.fields||[],parsed.data);
    if(normalized.issues.length)return sendImportValidation(res,normalized.issues);
    importColumns=normalized.columnNames;
    csvFileIssues(type,def,normalized.fields,normalized.rows,importDiagnostics);
    if(importDiagnostics.truncated)return sendImportValidation(res,importDiagnostics,importColumns);
    rowCount=parsed.data.length;
    importModules[def.module]={rawRows:normalized.rows,definition:def};
  }
  let result;
  try{result=await withTenant(req.auth.tenantId,async client=>{
    // Follow the established write lock order: subscription/tenant first, then
    // tenant module state. This avoids deadlocks with ordinary state writes.
    if ((type==='backup' || Object.hasOwn(importModules,'asignaciones')) && typeof req.auth.subscriptionManaged !== 'boolean') await lockSubscriptionTenant(client,req.auth.tenantId);
    const subscriptionTenant=await lockSubscriptionForWrite(client,req.auth,{modules:type==='backup'?undefined:Object.keys(importModules)});
    let zonePreserved=false;
    if (importSettings) {
      const existing=(await client.query('SELECT catalogs FROM tenant_settings WHERE tenant_id=$1 FOR SHARE',[req.auth.tenantId])).rows[0];
      const planned=planOperationalZoneUpdate({currentCatalogs:existing?.catalogs,incomingCatalogs:importSettings.catalogs,restore:true});
      zonePreserved=planned.zonePreserved===true;
      importSettings={...importSettings,catalogs:planned.catalogs};
    }
    const rows=await moduleRows(client,req.auth.tenantId,true),state=aggregate(rows),before={};
    const legacyHelmetImportIds=new Set();
    if(type!=='backup'){
      const entry=importModules[definitions[type].module];
      csvTenantIssues(type,entry.definition,entry.rawRows,state,mode,importDiagnostics);
      if(importDiagnostics.totalIssues)return {validationDiagnostics:importDiagnostics};
    }
    if(type!=='backup'){
      const entry=importModules[definitions[type].module],mapped=entry.rawRows.map(r=>entry.definition.map(r,state));
      importModules={[definitions[type].module]:definitions[type].module==='trabajadores' ? mapped.map(worker=>markTrustedLegacyHelmetImport(worker,legacyHelmetImportIds)) : mapped};
    }else if(Array.isArray(importModules.trabajadores)){
      importModules.trabajadores=importModules.trabajadores.map(worker=>markTrustedLegacyHelmetImport(worker,legacyHelmetImportIds));
    }

    // Opportunities have one canonical store. Alias collections are read only
    // during migration and are archived atomically in the audit log when written.
    const importsOpportunities=type==='oportunidades'||Object.keys(importModules).some(key=>OPPORTUNITY_COLLECTIONS.includes(key));
    if(importsOpportunities){
      const existing=opportunityRows(state);
      if(type==='oportunidades'&&mode==='replace'&&req.body?.confirmReplace!=='REEMPLAZAR'){
        return {confirmationRequired:true,existingRows:existing.length,incomingRows:rowCount};
      }
      if(type==='oportunidades'){
        const nextRows=mode==='append'?[...existing,...importModules.prospectos]:importModules.prospectos;
        importModules={prospectos:canonicalizeOpportunityState({prospectos:nextRows}).prospectos,oportunidades:[],opportunities:[]};
      }else{
        // A restored backup also crosses the canonicalization boundary.
        const canonical=canonicalizeOpportunityState({...state,...importModules});
        importModules={...importModules,prospectos:canonical.prospectos,oportunidades:[],opportunities:[]};
      }
    }

    const next={...state};
    for(const[key,value]of Object.entries(importModules)){
      before[key]=state[key];
      next[key]=mode==='append'&&Array.isArray(value)&&!OPPORTUNITY_COLLECTIONS.includes(key)?[...(state[key]||[]),...value]:value;
    }
const today = Object.hasOwn(importModules, 'asignaciones')
  ? await assignmentWriteDay(client, req.auth.tenantId, { importedSettings: importSettings || null })
  : operationalDay(new Date(), normalizeOperationalTimeZone(req.auth.operationalTimeZone));
const clean = validateTenantState(next, { previousState: state, legacyHelmetImportIds: legacyHelmetImportIds.size ? legacyHelmetImportIds : null, today });
if (Object.hasOwn(importModules,'asignaciones') && enteringAccreditation(state.asignaciones,clean.asignaciones).length) throw Object.assign(new Error('El respaldo contiene nuevas acreditaciones. Revísalas y envíalas desde Gestión de trabajadores después de restaurar.'), {status:409,code:'ACCREDITATION_IMPORT_REQUIRES_REVIEW'});
if(subscriptionTenant && Object.hasOwn(importModules,'trabajadores'))await assertSubscriptionWorkerCapacity(client,req.auth.tenantId,state.trabajadores,clean.trabajadores);

if (Object.hasOwn(importModules, 'trabajadores')) {
  await assertWorkerDocumentFileReferences(
    client,
    req.auth,
    changedWorkerDocuments(
      state.trabajadores,
      clean.trabajadores,
      sanitizeJson
    )
  );
}
    for(const key of Object.keys(importModules)){
      await client.query(`INSERT INTO tenant_module_state(tenant_id,module_key,data,version,updated_by)
        VALUES($1,$2,$3::jsonb,1,$4)
        ON CONFLICT(tenant_id,module_key) DO UPDATE
        SET data=$3::jsonb,version=tenant_module_state.version+1,updated_by=$4,updated_at=now()`,
        [req.auth.tenantId,key,JSON.stringify(clean[key]),req.auth.userId]);
      await appendAudit(client,{
        tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:key,action:'module.imported',
        oldValue:OPPORTUNITY_COLLECTIONS.includes(key)
          ?{count:Array.isArray(before[key])?before[key].length:null,records:before[key]||[]}
          :{count:Array.isArray(before[key])?before[key].length:null},
        newValue:{count:Array.isArray(clean[key])?clean[key].length:null,mode,file:req.file.originalname,
          canonicalStore:importsOpportunities?'prospectos':undefined}
      });
    }
    if(importSettings)await client.query(`INSERT INTO tenant_settings(tenant_id,branding,modules,alerts,catalogs,updated_by)
      VALUES($1,$2,$3,$4,$5,$6)
      ON CONFLICT(tenant_id) DO UPDATE SET branding=$2,modules=$3,alerts=$4,catalogs=$5,updated_by=$6,updated_at=now()`,
      [req.auth.tenantId,importSettings.branding||{},importSettings.modules||{},importSettings.alerts||{},importSettings.catalogs||{},req.auth.userId]);
    if(zonePreserved)await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'tenant_settings',action:'settings.restore_zone_preserved',newValue:{reason:'backup_zone_differs_or_invalid'}});
    return{modules:Object.keys(importModules),rows:rowCount,imported:rowCount,mode,zonePreserved};
  });}catch(error){
    if(error?.code==='SUBSCRIPTION_WORKER_LIMIT')return res.status(error.status||409).json({
      error:error.code,message:error.message,persisted:false,...(error.details||{})
    });
    const issue=type==='backup'?null:globalImportIssue(error);
    if(issue)return sendImportValidation(res,[issue],importColumns);
    throw error;
  }
  if(result.validationDiagnostics)return sendImportValidation(res,result.validationDiagnostics,importColumns);
  if(result.confirmationRequired)return res.status(409).json({
    error:'OPPORTUNITY_REPLACE_CONFIRMATION_REQUIRED',
    message:'Esta importación reemplazará todas las oportunidades existentes. Confirma con REEMPLAZAR para continuar.',
    existingRows:result.existingRows,incomingRows:result.incomingRows
  });
  res.json(result);
});
