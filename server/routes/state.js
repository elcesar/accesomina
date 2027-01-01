import { operationalDay, normalizeOperationalTimeZone } from '../../shared/operational-date.js';
import { assignmentWriteDay } from '../operational-write-day.js';
import { patchWorkerProfile, recordRevision } from '../worker-records.js';
import fs from 'node:fs/promises';
import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from '../config.js';
import { assertEntityTypeAccess } from '../module-access.js';
import { assertSubscriptionFileAccess } from '../subscription-entitlements.js';
import { prepareAccreditation, assertAccreditationSnapshot } from '../accreditation-guard.js';
const accreditationS3 = new S3Client({region:config.aws.region});
import { Router } from 'express';
import { withTenant } from '../db.js';
import { appendAudit } from '../audit.js';
import { allowRoles } from '../middleware.js';
import { assertModuleAccess } from '../module-access.js';
import { enforceStateScope, removeWorkerDocument, sanitizeJson, summarizeChanges, validateAppendChanges, validateTenantState, validateWorkerDocumentAppend } from '../validation.js';
import { canonicalizeOpportunityState, OPPORTUNITY_COLLECTIONS } from '../../shared/opportunity-domain.js';
import { materializeHelmetState, stampHelmetConfiguration } from '../../shared/helmet-policy.js';
import { assertAvailableFileReferences, assertWorkerDocumentFileReferences, changedWorkerDocuments } from '../worker-document-evidence.js';
import { lockSubscriptionForWrite } from '../subscription-access.js';
import { assertSubscriptionWorkerCapacity, lockSubscriptionTenant } from '../subscriptions.js';

export const stateRouter = Router();
const editors = allowRoles('domian_admin','client_admin','rrhh','prevencion','acreditacion');
const MODULE_KEY=/^[A-Za-z][A-Za-z0-9_]{0,63}$/;

async function ensureModules(client,tenantId,userId=null){
  const count=await client.query('SELECT count(*)::int AS count FROM tenant_module_state WHERE tenant_id=$1',[tenantId]);
  if(count.rows[0].count)return;
  await client.query(`INSERT INTO tenant_module_state(tenant_id,module_key,data,updated_by)
    SELECT tenant_id,e.key,e.value,$2 FROM tenant_state CROSS JOIN LATERAL jsonb_each(state) e WHERE tenant_id=$1
    ON CONFLICT(tenant_id,module_key) DO NOTHING`,[tenantId,userId]);
}
function rowsToState(rows){return Object.fromEntries(rows.map(r=>[r.module_key,r.data]));}
function rowsToVersions(rows){return Object.fromEntries(rows.map(r=>[r.module_key,Number(r.version)]));}

function normalizeLegacyEppDeliveries(state){
  if(!Array.isArray(state?.eppDeliveries))return state;
  const projectIds=new Set((Array.isArray(state.mantenciones)?state.mantenciones:[]).map(project=>String(project?.id||'')).filter(Boolean));
  const conditionAliases={
    buen_estado:'reutilizado-inspeccionado',
    'buen estado':'reutilizado-inspeccionado',
    usado:'reutilizado-inspeccionado',
    reutilizado:'reutilizado-inspeccionado',
    observado:'no_registrada',
    observacion:'no_registrada',
  };
  const deliveries=state.eppDeliveries.map(delivery=>{
    if(!delivery||typeof delivery!=='object'||Array.isArray(delivery))return delivery;
    const itemName=String(delivery.itemName||delivery.nombre||delivery.epp||'').trim();
    const createdDate=typeof delivery.createdAt==='string'?delivery.createdAt.slice(0,10):'';
    const projectReference=delivery.mantId||delivery.orderId||delivery.projectId||'';
    const mantId=projectIds.has(String(projectReference))?String(projectReference):undefined;
    return {
      ...delivery,
      workerId:delivery.workerId||delivery.trabId||'',
      mantId,
      legacyProjectReference:mantId?delivery.legacyProjectReference||'':delivery.legacyProjectReference||String(projectReference||''),
      itemName,
      itemId:delivery.itemId||delivery.inventoryId||delivery.eppId||(itemName&&delivery.id?`manual:${delivery.id}`:''),
      qty:delivery.qty??delivery.quantity??delivery.cantidad,
      deliveredAt:delivery.deliveredAt||delivery.fechaEntrega||delivery.fecha||createdDate,
      condition:conditionAliases[String(delivery.condition||'').toLowerCase()]||delivery.condition||'no_registrada',
      deliveryStatus:delivery.deliveryStatus||'no_registrado',
    };
  });
  return {...state,eppDeliveries:deliveries};
}

export function normalizeTenantState(state){
  state=materializeHelmetState(normalizeLegacyEppDeliveries(state));
  const items=Array.isArray(state?.inventoryItems)?state.inventoryItems:null;
  if(!items)return state;
  const locations=Array.isArray(state.inventoryLocations)?state.inventoryLocations:[];
  const warehouses=Array.isArray(state.warehouses)&&state.warehouses.length?state.warehouses:Array.isArray(state.bodegas)?state.bodegas:[];
  const warehouseIds=warehouses.map(warehouse=>String(warehouse?.id||'')).filter(Boolean);
  const locationWarehouse=new Map(locations.map(location=>[
    String(location?.id||''),
    String(location?.warehouseId||location?.bodegaId||location?.parentId||'')
  ]));
  const normalizedItems=items.map(item=>{
    if(!item||typeof item!=='object'||Array.isArray(item))return item;
    const sourceMap=item.stockByLocation&&typeof item.stockByLocation==='object'&&!Array.isArray(item.stockByLocation)?item.stockByLocation:{};
    const stockByLocation={};
    for(const [warehouseId,value] of Object.entries(sourceMap)){
      const qty=Number(value);
      if(!warehouseId||!Number.isFinite(qty))continue;
      stockByLocation[warehouseId]=Math.max(0,qty);
    }

    const legacyStock=Math.max(0,Number(item.stock||0));
    let warehouseId=String(item.warehouseId||'');
    const hasMappedWarehouse=Boolean(warehouseId||Object.keys(stockByLocation).length);
    if(!Object.keys(stockByLocation).length&&warehouseId&&legacyStock>0){
      stockByLocation[warehouseId]=legacyStock;
    }
    if(hasMappedWarehouse){
      for(const id of warehouseIds){
        if(!Object.prototype.hasOwnProperty.call(stockByLocation,id))stockByLocation[id]=0;
      }
    }

    const positiveWarehouses=Object.entries(stockByLocation).filter(([,qty])=>Number(qty)>0);
    if((!warehouseId||Number(stockByLocation[warehouseId]||0)<=0)&&positiveWarehouses.length){
      warehouseId=positiveWarehouses[0][0];
    }

    const values=Object.values(stockByLocation);
    const stock=values.length?values.reduce((sum,value)=>sum+Number(value||0),0):legacyStock;
    let locationId=String(item.locationId||'');
    if(locationId){
      const ownerWarehouse=locationWarehouse.get(locationId);
      if(ownerWarehouse&&warehouseId&&ownerWarehouse!==warehouseId)locationId='';
    }

    return {
      ...item,
      stock,
      stockByLocation,
      warehouseId,
      locationId,
    };
  });
  return {...state,inventoryItems:normalizedItems};
}

stateRouter.get('/', async (req, res) => {
  const requested=req.query?.modules===undefined?null:[...new Set(String(req.query.modules).split(',').filter(Boolean))];
  if(requested && (requested.length>20 || requested.some(key=>!MODULE_KEY.test(key))))return res.status(400).json({error:'INVALID_MODULE_SELECTION'});
  if(requested)requested.forEach(key=>assertModuleAccess(req.auth,key));
  let rows = await withTenant(req.auth.tenantId,async client=>{await ensureModules(client,req.auth.tenantId,req.auth.userId);return (await client.query('SELECT module_key,data,version,updated_at FROM tenant_module_state WHERE tenant_id=$1'+(requested?' AND module_key=ANY($2::text[])':'')+' ORDER BY module_key',requested?[req.auth.tenantId,requested]:[req.auth.tenantId])).rows;});
  rows=rows.filter(row=>{try{assertModuleAccess(req.auth,row.module_key);return true;}catch{return false;}});
  if(req.subscriptionServicesOnly){
    const opportunityKeys=['prospectos','oportunidades','opportunities'];
    rows=rows.filter(row=>['minas','contratos','mantenciones'].includes(row.module_key)||(req.subscriptionServicesOnly.includes('oportunidades')&&opportunityKeys.includes(row.module_key)));
    rows=rows.map(row=>['minas','contratos','mantenciones'].includes(row.module_key)?{...row,data:(Array.isArray(row.data)?row.data:[]).map(({id,nombre,numero,minaId,contratoId})=>({id,nombre,numero,minaId,contratoId}))}:row);
  }
  const normalizedState=normalizeTenantState(rowsToState(rows));
  // When no row exists yet, explicitly materialize version zero for helmet
  // modules only if they are in the requested scope and readable by this role.
  const readableHelmetKeys=[];
  if(!req.subscriptionServicesOnly){
    for(const key of ['helmetColors','helmetPolicies']){
      if(requested && !requested.includes(key))continue;
      try { assertModuleAccess(req.auth,key); readableHelmetKeys.push(key); } catch { /* not visible to this role */ }
    }
  }
  const allowedKeys=new Set([...rows.map(row=>row.module_key),...readableHelmetKeys]);
  const state=requested||req.subscriptionServicesOnly ? Object.fromEntries(Object.entries(normalizedState).filter(([key])=>allowedKeys.has(key))) : normalizedState;
  const moduleVersions=rowsToVersions(rows);
  for(const key of readableHelmetKeys)if(!Object.hasOwn(moduleVersions,key))moduleVersions[key]=0;
  res.json({state,moduleVersions,updated_at:rows.reduce((v,r)=>!v||r.updated_at>v?r.updated_at:v,null)});
});

// Incremental pilot: worker profile reads/writes do not transfer the worker collection.
stateRouter.get('/records/trabajadores',async(req,res)=>{
 assertModuleAccess(req.auth,'trabajadores');const limit=Math.floor(Math.min(100,Math.max(1,Number(req.query?.limit)||50))),offset=Math.floor(Math.min(2147483647,Math.max(0,Number(req.query?.offset)||0)));
 const workers=await withTenant(req.auth.tenantId,async client=>{await ensureModules(client,req.auth.tenantId,req.auth.userId);return (await client.query("SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key='trabajadores'",[req.auth.tenantId])).rows[0]?.data||[]});
 res.json({records:workers.slice(offset,offset+limit).map(record=>({record,revision:recordRevision(record)})),total:workers.length,limit,offset});
});
stateRouter.get('/records/trabajadores/:workerId',async(req,res)=>{
 assertModuleAccess(req.auth,'trabajadores');const record=await withTenant(req.auth.tenantId,async client=>{
  await ensureModules(client,req.auth.tenantId,req.auth.userId);
  const workers=(await client.query("SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key='trabajadores'",[req.auth.tenantId])).rows[0]?.data||[];
  return workers.find(worker=>String(worker.id)===req.params.workerId)
 });
 if(!record)return res.status(404).json({error:'WORKER_NOT_FOUND'});
 res.json({record,revision:recordRevision(record)});
});
stateRouter.patch('/records/trabajadores/:workerId',editors,async(req,res)=>{
 assertModuleAccess(req.auth,'trabajadores');
 try{
 const result=await withTenant(req.auth.tenantId,async client=>{
  const subscriptionTenant=await lockSubscriptionForWrite(client,req.auth);
  await ensureModules(client,req.auth.tenantId,req.auth.userId);
  const currentRows=(await client.query('SELECT module_key,data FROM tenant_module_state WHERE tenant_id=$1 FOR UPDATE',[req.auth.tenantId])).rows;
  const currentState=rowsToState(currentRows);
  const workers=Array.isArray(currentState.trabajadores)?currentState.trabajadores:[];
  let clients;
  if(Object.hasOwn(req.body?.patch||{},'mineras')){
    assertModuleAccess(req.auth,'minas');
    clients=Array.isArray(currentState.minas)?currentState.minas:[];
  }
  const result=patchWorkerProfile(workers,String(req.params.workerId),req.body?.patch,req.body?.revision,{...currentState,clients});
  enforceStateScope(req.auth.role,{trabajadores:workers},{trabajadores:result.records});
  if(subscriptionTenant)await assertSubscriptionWorkerCapacity(client,req.auth.tenantId,workers,result.records);
  await client.query("UPDATE tenant_module_state SET data=$2::jsonb,version=version+1,updated_by=$3,updated_at=now() WHERE tenant_id=$1 AND module_key='trabajadores'",[req.auth.tenantId,JSON.stringify(result.records),req.auth.userId]);
  // Worker IDs may be legacy strings; audit_log.entity_id only accepts UUIDs.
  const workerId=String(req.params.workerId);
  const auditEntityId=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(workerId)?workerId:null;
  await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'worker',entityId:auditEntityId,action:'worker.profile_updated',oldValue:{revision:req.body.revision},newValue:{workerId,revision:result.revision,fields:Object.keys(req.body.patch),reason:String(req.body.reason||'Perfil actualizado').slice(0,240)}});
  return {record:result.record,revision:result.revision};
 });res.json(result);
 }catch(error){if(error.status<500)return res.status(error.status).json({error:error.code||'INVALID_RECORD_PATCH',field:error.field,minimumAge:error.minimumAge});throw error}
});

// Document evidence is appended independently from the full worker profile.
// This prevents legacy data elsewhere from blocking a valid new evidence item.
stateRouter.post('/workers/:workerId/documents',editors,async(req,res)=>{
  assertModuleAccess(req.auth,'trabajadores');
  const workerId=String(req.params.workerId||'');
  const result=await withTenant(req.auth.tenantId,async client=>{
    await lockSubscriptionForWrite(client,req.auth);
    await ensureModules(client,req.auth.tenantId,req.auth.userId);
    const row=(await client.query(`SELECT data,version FROM tenant_module_state
      WHERE tenant_id=$1 AND module_key='trabajadores' FOR UPDATE`,[req.auth.tenantId])).rows[0];
    const workers=Array.isArray(row?.data)?row.data:[];
    const workerIndex=workers.findIndex(worker=>String(worker?.id||'')===workerId);
    if(workerIndex<0)return null;
    const item=sanitizeJson(req.body?.item);
    validateWorkerDocumentAppend(workers[workerIndex],item);
    await assertWorkerDocumentFileReferences(client,req.auth,[item]);
    const nextWorkers=[...workers];
    nextWorkers[workerIndex]={...workers[workerIndex],workerItems:[...(Array.isArray(workers[workerIndex].workerItems)?workers[workerIndex].workerItems:[]),item]};
    const updated=(await client.query(`UPDATE tenant_module_state
      SET data=$3::jsonb,version=version+1,updated_by=$4,updated_at=now()
      WHERE tenant_id=$1 AND module_key=$2 RETURNING version`,[req.auth.tenantId,'trabajadores',JSON.stringify(nextWorkers),req.auth.userId])).rows[0];
    await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'worker_document',entityId:null,action:'worker.document_added',newValue:{workerId,documentId:String(item.id),item,reason:String(req.body?.reason||'Documento agregado').slice(0,500)}});
    return {item,moduleVersion:Number(updated.version)};
  });
  if(!result)return res.status(404).json({error:'WORKER_NOT_FOUND'});
  res.status(201).json(result);
});

export function documentFileIds(item) {
  const ids = [item?.fileId, ...(Array.isArray(item?.files) ? item.files.map(file => file?.fileId) : [])];
  return [...new Set(ids.map(id => String(id || '')).filter(Boolean))];
}
const FILE_UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const canonicalFileId=value=>{const id=String(value);return FILE_UUID.test(id)?id.toLowerCase():id};

// Files are deduplicated per tenant. A reference can therefore live in another
// module or in an operational verification, not only in a worker document.
export function referencedFileIds(value) {
  const ids = new Set();
  const visit = current => {
    if (Array.isArray(current)) return current.forEach(visit);
    if (!current || typeof current !== 'object') return;
    for (const [key, nested] of Object.entries(current)) {
      if ((key === 'fileId' || key === 'file_id') && nested) ids.add(canonicalFileId(nested));
      else visit(nested);
    }
  };
  visit(value);
  return ids;
}

// Compare counts per changed module so untouched historical links remain readable,
// while introducing a reference (including a duplicate) validates availability.
export function addedModuleFileIds(before, after) {
  function counts(value) {
    const result = new Map();
    function visit(current, owner=[]) {
      if (Array.isArray(current)) { current.forEach(item=>visit(item,owner)); return; }
      if (!current || typeof current !== 'object') return;
      const scope=current.id == null ? owner : [...owner,String(current.id)];
      for (const [key, nested] of Object.entries(current)) {
        if ((key === 'fileId' || key === 'file_id') && nested) {
          const id = canonicalFileId(nested);
          const reference=JSON.stringify([scope,id]);
          result.set(reference, (result.get(reference) || 0) + 1);
        } else visit(nested,scope);
      }
    }
    visit(value);return result;
  }
  const previous=counts(before), next=counts(after);
  return [...new Set([...next].filter(([ref,count])=>count>(previous.get(ref)||0)).map(([ref])=>JSON.parse(ref)[1]))];
}

export async function referencedFileIdsOutsideRemovedDocument(client, tenantId, nextWorkers, candidateFileIds) {
  const referenced = referencedFileIds(nextWorkers);
  const moduleRows = (await client.query(`SELECT data FROM tenant_module_state
    WHERE tenant_id=$1 AND module_key <> 'trabajadores'`, [tenantId])).rows;
  for (const id of referencedFileIds(moduleRows.map(row => row.data))) referenced.add(id);

  if (candidateFileIds.length) {
    const verificationRows = (await client.query(`SELECT file_id FROM document_verifications
      WHERE tenant_id=$1 AND file_id = ANY($2::uuid[])`, [tenantId, candidateFileIds])).rows;
    for (const row of verificationRows) referenced.add(canonicalFileId(row.file_id));
  }
  return referenced;
}

// Delete one evidence independently from the complete worker profile. Legacy
// values such as an old phone or birth date must not prevent this operation.
stateRouter.delete('/workers/:workerId/documents/:documentId',editors,async(req,res)=>{
  assertModuleAccess(req.auth,'trabajadores');
  const workerId=String(req.params.workerId||''),documentId=String(req.params.documentId||'');
  const result=await withTenant(req.auth.tenantId,async client=>{
    await lockSubscriptionForWrite(client,req.auth);
    await ensureModules(client,req.auth.tenantId,req.auth.userId);
    const row=(await client.query(`SELECT data,version FROM tenant_module_state
      WHERE tenant_id=$1 AND module_key='trabajadores' FOR UPDATE`,[req.auth.tenantId])).rows[0];
    const workers=Array.isArray(row?.data)?row.data:[];
    const workerIndex=workers.findIndex(worker=>String(worker?.id||'')===workerId);
    if(workerIndex<0)return null;
    const removed=removeWorkerDocument(workers[workerIndex],documentId);
    const nextWorkers=[...workers];
    nextWorkers[workerIndex]=removed.worker;
    const removedFileIds=documentFileIds(removed.item).filter(id=>FILE_UUID.test(id));
    const stillReferenced=await referencedFileIdsOutsideRemovedDocument(client,req.auth.tenantId,nextWorkers,removedFileIds);
    const removableFileIds=removedFileIds.filter(fileId=>!stillReferenced.has(canonicalFileId(fileId)));
    const updated=(await client.query(`UPDATE tenant_module_state
      SET data=$3::jsonb,version=version+1,updated_by=$4,updated_at=now()
      WHERE tenant_id=$1 AND module_key=$2 RETURNING version`,[req.auth.tenantId,'trabajadores',JSON.stringify(nextWorkers),req.auth.userId])).rows[0];
    const deletedFileIds=[];
    for(const fileId of removableFileIds){
      const file=(await client.query(`UPDATE file_objects SET deleted_at=now()
        WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL RETURNING id,original_name`,[fileId,req.auth.tenantId])).rows[0];
      if(file){
        deletedFileIds.push(file.id);
        await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'file',entityId:file.id,action:'file.deleted_with_worker_document',oldValue:file,newValue:{workerId,documentId}});
      }
    }
    await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'worker_document',entityId:null,action:'worker.document_removed',oldValue:{workerId,documentId,item:removed.item},newValue:{reason:'Documento eliminado',deletedFileIds}});
    return {item:removed.item,moduleVersion:Number(updated.version),deletedFileIds};
  });
  if(!result)return res.status(404).json({error:'WORKER_NOT_FOUND'});
  res.json(result);
});

stateRouter.put('/modules',editors,async(req,res,next)=>{
  const changes=req.body?.changes;
  if(!changes||typeof changes!=='object'||Array.isArray(changes))return res.status(400).json({error:'MODULE_CHANGES_REQUIRED'});
  const requestedKeys=Object.keys(changes);
  if(!requestedKeys.length||requestedKeys.some(k=>!MODULE_KEY.test(k))||requestedKeys.length>30)return res.status(400).json({error:'INVALID_MODULE_KEY'});
  try { requestedKeys.forEach(key=>assertModuleAccess(req.auth,key)); } catch (error) { return next(error); }
  // Older editors read a fresh version immediately before sending stale data.
  // They cannot safely edit helmet configuration after this protocol changes.
  if(requestedKeys.some(key=>key==='helmetColors'||key==='helmetPolicies') && req.body?.helmetSnapshotVersion!==1){
    return res.status(409).json({error:'HELMET_CONFIG_REFRESH_REQUIRED'});
  }

  // Helmet snapshots must carry an actual integer version, including zero.
  if(requestedKeys.some(key=>['helmetColors','helmetPolicies'].includes(key) && (!Number.isSafeInteger(changes[key]?.version) || changes[key].version<0))){
    return res.status(400).json({error:'INVALID_MODULE_VERSION'});
  }

  // A portal/API write to prospects is a migration boundary: materialize all
  // compatible rows in the canonical store and clear aliases in the same transaction.
  const writesOpportunities=requestedKeys.some(key=>OPPORTUNITY_COLLECTIONS.includes(key));
  const keys=writesOpportunities?[...new Set([...requestedKeys,...OPPORTUNITY_COLLECTIONS])]:requestedKeys;
  const opportunityVersions=req.body?.opportunityVersions;
  if(writesOpportunities&&opportunityVersions&&(!OPPORTUNITY_COLLECTIONS.every(key=>Number.isFinite(Number(opportunityVersions[key]))))){
    return res.status(400).json({error:'OPPORTUNITY_VERSION_SET_REQUIRED'});
  }
  const accreditation = await prepareAccreditation({auth:req.auth, changes, withTenant, assertModuleAccess, assertEntityTypeAccess, assertSubscriptionFileAccess, uploadDir:config.uploadDir, statLocal:fs.stat, headS3:async(key,options)=>{if(!config.aws.bucket)throw new Error('STORAGE_NOT_CONFIGURED');return accreditationS3.send(new HeadObjectCommand({Bucket:config.aws.bucket,Key:key}),options);}});
  // A conflict must roll back provisional module rows and migration work.
  const versionConflict = new Error('MODULE_VERSION_CONFLICT');
  let result;
  try { result=await withTenant(req.auth.tenantId,async client=>{
    if (requestedKeys.includes('asignaciones') && typeof req.auth.subscriptionManaged !== 'boolean') await lockSubscriptionTenant(client,req.auth.tenantId);
    const subscriptionTenant=await lockSubscriptionForWrite(client,req.auth,{modules:requestedKeys});
    await ensureModules(client,req.auth.tenantId,req.auth.userId);
    const lockKeys=accreditation?[...new Set([...keys,'asignaciones','trabajadores','restricted'])]:keys;
    await client.query(`INSERT INTO tenant_module_state(tenant_id,module_key,data,version,updated_by)
      SELECT $1,key,'null'::jsonb,0,$3 FROM unnest($2::text[]) key
      ON CONFLICT(tenant_id,module_key) DO NOTHING`,[req.auth.tenantId,lockKeys,req.auth.userId]);
    await client.query('SELECT module_key FROM tenant_module_state WHERE tenant_id=$1 AND module_key=ANY($2::text[]) ORDER BY module_key FOR UPDATE',[req.auth.tenantId,lockKeys]);
    const all=(await client.query('SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1',[req.auth.tenantId])).rows;
    const current=rowsToState(all),versions=rowsToVersions(all),proposed={...current};
    if(writesOpportunities&&opportunityVersions&&OPPORTUNITY_COLLECTIONS.some(key=>Number(opportunityVersions[key])!==Number(versions[key]||0)))throw versionConflict;
    for(const key of requestedKeys){
      const change=changes[key];
      if(!change||Number(change.version)!==Number(versions[key]||0))throw versionConflict;
      proposed[key]=change.data;
    }
    const normalized=stampHelmetConfiguration(
      normalizeTenantState(writesOpportunities?canonicalizeOpportunityState(proposed):proposed),
      normalizeTenantState(current),
      { actorId:req.auth.userId }
    );
    const today = requestedKeys.includes('asignaciones')
      ? await assignmentWriteDay(client, req.auth.tenantId)
      : operationalDay(new Date(), normalizeOperationalTimeZone(req.auth.operationalTimeZone));
    let clean;
    try {
      clean = validateTenantState(normalized, { previousState: current, today });
    } catch (error) {
      // Legacy data can contain stale links from before modular state validation.
      // Allow append-only creation only after validating the new records and their direct links.
      if (!validateAppendChanges(current, normalized, requestedKeys, { today })) throw error;
      clean = sanitizeJson(normalized);
    }
    await assertAccreditationSnapshot(client,req.auth.tenantId,accreditation,current,clean,versions);
    if(requestedKeys.includes('trabajadores'))await assertWorkerDocumentFileReferences(client,req.auth,changedWorkerDocuments(current.trabajadores,clean.trabajadores,sanitizeJson));
    const addedFileIds=[...new Set(requestedKeys.filter(key=>key!=='trabajadores').flatMap(key=>addedModuleFileIds(current[key],clean[key])))];
    await assertAvailableFileReferences(client,req.auth,addedFileIds);
    enforceStateScope(
      req.auth.role,
      Object.fromEntries(requestedKeys.map(k=>[k,current[k]])),
      Object.fromEntries(requestedKeys.map(k=>[k,clean[k]]))
    );
    if(subscriptionTenant && requestedKeys.includes('trabajadores'))await assertSubscriptionWorkerCapacity(client,req.auth.tenantId,current.trabajadores,clean.trabajadores);
    const output={};
    for(const key of keys){
      const previous=current[key];
      const row=(await client.query(`INSERT INTO tenant_module_state(tenant_id,module_key,data,version,updated_by)
        VALUES($1,$2,$3::jsonb,1,$4)
        ON CONFLICT(tenant_id,module_key) DO UPDATE
        SET data=EXCLUDED.data,version=tenant_module_state.version+1,updated_by=EXCLUDED.updated_by,updated_at=now()
        RETURNING version,updated_at`,[req.auth.tenantId,key,JSON.stringify(clean[key]),req.auth.userId])).rows[0];
      output[key]=Number(row.version);
      await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:key,action:'module.updated',
        oldValue:{version:versions[key]||0},
        newValue:{version:output[key],reason:String(req.body.reason||'Actualización operacional').slice(0,500),
          changes:summarizeChanges(previous,clean[key],`/${key}`)}});
    }
    return output;
  }); } catch(error) {
    if(error===versionConflict)return res.status(409).json({error:'MODULE_VERSION_CONFLICT',message:'A changed module must be reloaded before saving.'});
    throw error;
  }
  res.json({moduleVersions:result});
});

stateRouter.put('/',editors,(req,res)=>res.status(410).json({error:'MODULAR_STATE_REQUIRED',message:'Update individual modules through /api/state/modules.'}));
