import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GetObjectCommand, HeadObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from '../config.js';
import { withTenant } from '../db.js';
import { appendAudit } from '../audit.js';
import { allowRoles } from '../middleware.js';
import { assertEntityTypeAccess, assertModuleAccess } from '../module-access.js';
import { createWorkerEvidenceAvailabilityHandler } from '../worker-evidence-availability-route.js';
import { assertSubscriptionFileAccess, separateServiceForEntity } from '../subscription-entitlements.js';
import { lockSubscriptionForWrite } from '../subscription-access.js';
import { lockSubscriptionTenant } from '../subscriptions.js';
import { historicalDocumentFileId, recordSubscriptionDocumentLink } from '../subscription-document-links.js';

export const filesRouter = Router();
// This capability is set only by the verified global subscription route. It is
// deliberately unavailable through request bodies, headers or the general API.
export const subscriptionDocumentsContext = Symbol('subscriptionDocumentsContext');
function commercialDocumentsRequest(req, capability = 'read') {
  const context=req[subscriptionDocumentsContext];
  return context?.tenantId === req.auth?.tenantId && Array.isArray(context?.capabilities) && context.capabilities.includes(capability);
}
const ordinaryFileEditors=allowRoles('domian_admin','client_admin','rrhh','prevencion','acreditacion');
function fileEditors(req,res,next) {
  if(commercialDocumentsRequest(req,'requests.documents'))return next();
  return ordinaryFileEditors(req,res,next);
}
async function lockFileWrite(client,req,entityType,entityId) {
  if(commercialDocumentsRequest(req,'requests.documents')) {
    const tenant=await lockSubscriptionTenant(client,req.auth.tenantId);
    if(tenant.is_domian_admin)throw Object.assign(new Error('La administración global no recibe documentos comerciales empresariales.'),{status:409,code:'SUBSCRIPTION_PLATFORM_PROTECTED'});
    // A paid initial contract must be documented before its tenant can be
    // activated. This narrow exception is available only through the verified
    // global commercial route and only for that tenant's open INITIAL request.
    // Keep the tenant lock across the check and the file-write transaction.
    if(tenant.status!=='pending' && tenant.status!=='active') {
      throw Object.assign(new Error('La empresa no está disponible para adjuntar documentos comerciales.'),{status:409,code:'SUBSCRIPTION_DOCUMENT_COMPANY_UNAVAILABLE'});
    }
    const request=(await client.query(`SELECT id FROM subscription_requests
      WHERE tenant_id=$1 AND id::text=$2 AND status IN ('REQUESTED','UNDER_REVIEW','APPROVED','SCHEDULED','EXECUTION_FAILED')
        AND ($3::text<>'pending' OR (type='INITIAL' AND source_contract_id IS NULL))`,[req.auth.tenantId,entityId,tenant.status])).rows[0];
    if(!request)throw Object.assign(new Error('La solicitud no permite adjuntar documentos.'),{status:409,code:'SUBSCRIPTION_PENDING_DOCUMENT_UNAVAILABLE'});
    return;
  }
  const service=separateServiceForEntity(entityType);
  await lockSubscriptionForWrite(client,req.auth,{modules:service?[service==='libroObra'?'libroObra':'prospectos']:undefined});
}
const allowedMime=/^(application\/pdf|image\/(jpeg|png)|application\/(msword|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet)))$/;
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 25 * 1024 * 1024, files: 1 }, fileFilter: (req,file,cb) => {
  if(allowedMime.test(file.mimetype))return cb(null,true);
  const error=Object.assign(new Error('Unsupported file type'),{status:400,code:'FILE_TYPE_NOT_ALLOWED'});
  return cb(error);
} });
const s3 = new S3Client({ region: config.aws.region });
const safeName = value => path.basename(String(value || 'file')).replace(/[^a-zA-Z0-9._-]/g, '_').slice(-180);

function storageReadiness() {
  if (config.fileStorage === 's3' && !config.aws.bucket) return { ready:false, code:'STORAGE_NOT_CONFIGURED' };
  if (config.env === 'production' && !config.virusScan.url && config.virusScan.enabled) return { ready:false, code:'VIRUS_SCAN_REQUIRED' };
  return { ready:true, provider:config.fileStorage, scan:config.virusScan.url ? 'configured' : 'disabled' };
}

function requireFileInfrastructure(req, res, next) {
  const readiness = storageReadiness();
  if (!readiness.ready) return res.status(503).json({ error: readiness.code });
  next();
}

async function scanFile(file) {
  if (!config.virusScan.url) {
  if(config.env==='production' && config.virusScan.enabled)throw Object.assign(new Error('Virus scanning must be configured before accepting files'),{status:503,code:'VIRUS_SCAN_REQUIRED'});return 'clean';}
  const body = new FormData(); body.append('file', new Blob([file.buffer], { type: file.mimetype }), file.originalname);
  const response = await fetch(config.virusScan.url, { method:'POST', headers: config.virusScan.token ? { authorization:`Bearer ${config.virusScan.token}` } : {}, body });
  if (!response.ok) throw Object.assign(new Error('Virus scanning service unavailable'),{status:503,code:'VIRUS_SCAN_UNAVAILABLE'}); const result = await response.json(); return result.clean === true ? 'clean' : 'blocked';
}
async function storeFile(storageKey, file) {
  if (config.fileStorage === 's3') {
    if (!config.aws.bucket) throw Object.assign(new Error('AWS_S3_BUCKET is required'), { status: 503, code:'STORAGE_NOT_CONFIGURED' });
    await s3.send(new PutObjectCommand({ Bucket:config.aws.bucket,Key:storageKey,Body:file.buffer,ContentType:file.mimetype,ServerSideEncryption:'AES256',Metadata:{originalname:safeName(file.originalname)} }));
  } else {
    const target=path.join(config.uploadDir,storageKey);
    await fs.mkdir(path.dirname(target),{recursive:true});
    // Never truncate existing bytes when a replacement write is interrupted.
    const temporary=`${target}.${crypto.randomUUID()}.tmp`;
    let writingTemporary=true;
    try {
      await fs.writeFile(temporary,file.buffer,{mode:0o600,flag:'wx'});
      writingTemporary=false;
      await fs.rename(temporary,target);
    } catch(error) {
      // An exclusive-create collision belongs to another writer: do not remove it.
      if (!(writingTemporary && error.code==='EEXIST')) {
        try { await fs.rm(temporary,{force:true}); }
        catch { console.error('FILE_UPLOAD_TEMP_CLEANUP_FAILED'); }
      }
      throw error;
    }
  }
}
// #520: Local-only compensation for an upload known to have created a new
// path. A previously present object, committed row or uncertain S3 write must
// remain under durable reconciliation (#521). Never call S3 DeleteObject.
async function compensateNewLocalFile(tenantId,intentId,storageKey) {
  if(config.fileStorage!=='local')return false;
  return withTenant(tenantId,async client=>{
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[storageKey]);
    const intent=(await client.query(`SELECT state FROM file_upload_intents
      WHERE id=$1 AND tenant_id=$2 AND storage_key=$3 FOR UPDATE`,
      [intentId,tenantId,storageKey])).rows[0];
    if(!intent||intent.state!=='pending')return false;
    const existing=(await client.query(`SELECT id FROM file_objects
      WHERE tenant_id=$1 AND storage_key=$2`,[tenantId,storageKey])).rows[0];
    if(existing)return false; // Includes soft-deleted rows.
    const localPath=path.join(config.uploadDir,storageKey);
    // Never clear an intent solely because fs.rm({force:true}) did not fail:
    // if a write returned uncertain status, the bytes must be positively
    // observed before an attempted cleanup can count as completed.
    try { await fs.stat(localPath); }
    catch(error){if(error.code==='ENOENT')return false;throw error;}
    await fs.rm(localPath,{force:true});
    try { await fs.stat(localPath); throw new Error('LOCAL_UPLOAD_COMPENSATION_NOT_REMOVED'); }
    catch(error){if(error.code!=='ENOENT')throw error;}
    await client.query(`UPDATE file_upload_intents
      SET state='not_stored',updated_at=now()
      WHERE id=$1 AND tenant_id=$2 AND state='pending'`,[intentId,tenantId]);
    return true;
  });
}
export async function readStoredFile(file){if(file.storage_provider==='s3'){const object=await s3.send(new GetObjectCommand({Bucket:config.aws.bucket,Key:file.storage_key}));return Buffer.from(await object.Body.transformToByteArray());}return fs.readFile(path.join(config.uploadDir,file.storage_key));}

filesRouter.get('/status', allowRoles('domian_admin','client_admin','rrhh','prevencion','acreditacion'), (req,res) => {
  const status=storageReadiness();
  res.status(status.ready ? 200 : 503).json(status);
});

filesRouter.post('/', fileEditors, requireFileInfrastructure, upload.single('file'), async (req,res) => {
  if(!req.file)return res.status(400).json({error:'FILE_REQUIRED'});
  const entityType=String(req.body.entityType||'general').replace(/[^a-z0-9_-]/gi,'').slice(0,50),entityId=String(req.body.entityId||'general').replace(/[^a-z0-9_-]/gi,'').slice(0,100);
  const commercial=commercialDocumentsRequest(req,'requests.documents');
  if(commercial&&entityType!=='subscription_document')return res.status(400).json({error:'SUBSCRIPTION_DOCUMENT_TYPE_REQUIRED'});
  if(!commercial){assertEntityTypeAccess(req.auth,entityType);assertSubscriptionFileAccess(req.auth,entityType,{write:true});}
  const id=crypto.randomUUID(),sha=crypto.createHash('sha256').update(req.file.buffer).digest('hex');
  let storageKey=`tenants/${req.auth.tenantId}/objects/${commercial?'commercial/':''}${sha}`,reviewFileId=null;
  const intentId=crypto.randomUUID(),storageNamespace=config.fileStorage==='s3'?config.aws.bucket:config.uploadDir;
  // The intent must commit before any physical write. An unresolved attempt is
  // retained even across process failure or deletion of the company.
  await withTenant(req.auth.tenantId,async client=>{
    await lockFileWrite(client,req,entityType,entityId);
    if(!commercial){
      const tenant=(await client.query("SELECT id FROM tenants WHERE id=$1 AND status='active' FOR SHARE",[req.auth.tenantId])).rows[0];
      if(!tenant)throw Object.assign(new Error('La cuenta no está habilitada para adjuntar archivos.'),{status:403,code:'ACCOUNT_DISABLED'});
    }
    if(commercial) {
      const request=(await client.query('SELECT status,documents FROM subscription_requests WHERE tenant_id=$1 AND id::text=$2',[req.auth.tenantId,entityId])).rows[0];
      if(['SCHEDULED','EXECUTION_FAILED'].includes(request?.status)) {
        const kind=String(req.body.documentKind||'');
        const fileId=['quote','purchaseOrder','invoice'].includes(kind)?historicalDocumentFileId(request.documents?.[kind]):null;
        const historical=(await client.query(`SELECT id,storage_key,storage_provider,sha256,byte_size FROM file_objects
          WHERE tenant_id=$1 AND id::text=$2 AND entity_type='subscription_document' AND deleted_at IS NULL AND malware_status='clean'`,[req.auth.tenantId,String(fileId||'')])).rows[0];
        if(!historical || historical.sha256!==sha || Number(historical.byte_size)!==req.file.size || historical.storage_provider!==config.fileStorage)
          throw Object.assign(new Error('Carga exactamente el documento ya registrado para revisarlo.'),{status:409,code:'SUBSCRIPTION_REVIEW_FILE_MISMATCH'});
        storageKey=historical.storage_key;reviewFileId=historical.id;
      }
    }
    const intent=(await client.query(`INSERT INTO file_upload_intents (id,tenant_id,storage_provider,storage_namespace,storage_key)
      VALUES ($1,$2,$3,$4,$5)
      ON CONFLICT (tenant_id,storage_provider,storage_namespace,storage_key) WHERE state='pending'
      DO NOTHING RETURNING id`,[intentId,req.auth.tenantId,config.fileStorage,storageNamespace,storageKey])).rows[0];
    if(!intent)throw Object.assign(new Error('Este archivo tiene una carga en curso o pendiente de revisión.'),{status:409,code:'FILE_UPLOAD_RECONCILIATION_REQUIRED'});
  });
  let physicalWriteStarted=false;
  let localPathKnownAbsent=false;
  let row;
  try { row=await withTenant(req.auth.tenantId,async client=>{
    await lockFileWrite(client,req,entityType,entityId);
    // Serialize new physical uploads with suspension and definitive tenant erasure.
    if(!commercial){
      const tenant=(await client.query("SELECT id FROM tenants WHERE id=$1 AND status='active' FOR SHARE",[req.auth.tenantId])).rows[0];
      if(!tenant)throw Object.assign(new Error('La cuenta no está habilitada para adjuntar archivos.'),{status:403,code:'ACCOUNT_DISABLED'});
    }
    // Serialize uploads of identical content, including restoration of soft-deleted objects.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[storageKey]);
    const markLinked=async(fileId)=>{
      if(commercial) {
        const created=await recordSubscriptionDocumentLink(client,{tenantId:req.auth.tenantId,requestId:entityId,fileId,userId:req.auth.userId,documentKind:String(req.body.documentKind||'')});
        if(created)await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'file',entityId:fileId,action:'subscription.document.upload_linked',newValue:{requestId:entityId}});
      }
      const result=await client.query(`UPDATE file_upload_intents SET state='linked',updated_at=now()
        WHERE id=$1 AND tenant_id=$2 AND state='pending' RETURNING id`,[intentId,req.auth.tenantId]);
      if(!result.rows[0])throw Object.assign(new Error('No fue posible registrar la carga.'),{status:503,code:'FILE_UPLOAD_INTENT_UNAVAILABLE'});
    };
    const existing=(await client.query(`SELECT id,original_name,content_type,byte_size,malware_status,created_at,deleted_at,storage_key,storage_provider,sha256
      FROM file_objects WHERE tenant_id=$1 AND storage_key=$2 FOR UPDATE`,[req.auth.tenantId,storageKey])).rows[0];
    if(reviewFileId && (!existing || existing.id!==reviewFileId || existing.deleted_at))
      throw Object.assign(new Error('El documento histórico ya no está disponible.'),{status:409,code:'SUBSCRIPTION_DOCUMENT_UNAVAILABLE'});
    if(existing && !existing.deleted_at){
      // A commercial link certifies a new presentation of the stored bytes,
      // not just knowledge of a matching hash or an active metadata row.
      // Under the tenant/key/row locks, fail closed before recording the link
      // if the existing object cannot be verified. Do not restore/overwrite it.
      if(commercial){
        if(existing.malware_status!=='clean' || existing.storage_provider!==config.fileStorage ||
          existing.sha256!==sha || Number(existing.byte_size)!==req.file.size)
          throw Object.assign(new Error('Los metadatos del documento comercial no permiten verificarlo.'),{status:409,code:'SUBSCRIPTION_DOCUMENT_UNAVAILABLE'});
        const checked=await scanFile(req.file);
        if(checked==='blocked')throw Object.assign(new Error('Malware detected'),{status:422,code:'MALWARE_DETECTED'});
        let stored;
        try{stored=await readStoredFile(existing)}catch{
          throw Object.assign(new Error('No se pudo verificar el documento comercial almacenado. Contacta a soporte.'),{status:409,code:'SUBSCRIPTION_DOCUMENT_UNAVAILABLE'});
        }
        if(!stored.equals(req.file.buffer))
          throw Object.assign(new Error('El archivo almacenado no coincide con los bytes presentados.'),{status:409,code:reviewFileId?'SUBSCRIPTION_REVIEW_FILE_MISMATCH':'SUBSCRIPTION_DOCUMENT_UNAVAILABLE'});
      }
      await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'file',entityId:existing.id,action:'file.reused',newValue:{requestedEntityType:entityType,requestedEntityId:entityId,sha256:sha}});
      await markLinked(existing.id);
      const {deleted_at,storage_key,storage_provider,sha256,...active}=existing;
      return {...active,deduplicated:true};
    }
    const malwareStatus=await scanFile(req.file);
    if(malwareStatus==='blocked')throw Object.assign(new Error('Malware detected'),{status:422,code:'MALWARE_DETECTED'});
    if(config.fileStorage==='local'){
      // Never remove a pre-existing local object: this request may only be
      // a restoration or an overwrite of an unattributed historical key.
      try{await fs.stat(path.join(config.uploadDir,storageKey));}
      catch(error){if(error.code==='ENOENT')localPathKnownAbsent=true;else throw error;}
    }
    physicalWriteStarted=true;
    await storeFile(storageKey,req.file);
    if(existing){
      // Keep the original ID: other historical references may still point to it.
      const restored=(await client.query(`UPDATE file_objects
        SET deleted_at=NULL,uploaded_by=$3,entity_type=$4,entity_id=$5,
            original_name=$6,content_type=$7,byte_size=$8,storage_provider=$9,
            sha256=$10,malware_status=$11
        WHERE id=$1 AND tenant_id=$2
        RETURNING id,original_name,content_type,byte_size,malware_status,created_at`,
        [existing.id,req.auth.tenantId,req.auth.userId,entityType,entityId,safeName(req.file.originalname),req.file.mimetype,req.file.size,config.fileStorage,sha,malwareStatus])).rows[0];
      await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'file',entityId:existing.id,action:'file.restored',newValue:{entityType,entityId,sha256:sha}});
      await markLinked(restored.id);
      return restored;
    }
    const result=(await client.query(`INSERT INTO file_objects (id,tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      RETURNING id,original_name,content_type,byte_size,malware_status,created_at`,
      [id,req.auth.tenantId,req.auth.userId,entityType,entityId,safeName(req.file.originalname),req.file.mimetype,req.file.size,config.fileStorage,storageKey,sha,malwareStatus])).rows[0];
    await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'file',entityId:id,action:'file.uploaded',newValue:{entityType,entityId,name:safeName(req.file.originalname),sha256:sha,malwareStatus}});
    await markLinked(id);
    return result;
  }); } catch(error) {
    // A failure before invoking storage is certain; after invocation the
    // result may be unknown even when the local process observes an error.
    if(!physicalWriteStarted)await withTenant(req.auth.tenantId,client=>client.query(`UPDATE file_upload_intents SET state='not_stored',updated_at=now()
      WHERE id=$1 AND tenant_id=$2 AND state='pending'`,[intentId,req.auth.tenantId])).catch(()=>{});
    else if(localPathKnownAbsent && config.fileStorage==='local') {
      // Cleanup is best effort, under a fresh transaction and key lock. If
      // any part fails, the immutable intent remains pending for review.
      try { await compensateNewLocalFile(req.auth.tenantId,intentId,storageKey); }
      catch { console.error('FILE_UPLOAD_LOCAL_COMPENSATION_DEFERRED'); }
    }
    throw error;
  }
  res.status(row.deduplicated?200:201).json(row);
});

// Availability is only exposed for references in workers of the authorized tenant.
filesRouter.get('/evidence-availability',createWorkerEvidenceAvailabilityHandler({
  isCommercial:commercialDocumentsRequest,assertModuleAccess,withTenant,assertEntityTypeAccess,assertSubscriptionFileAccess,uploadDir:config.uploadDir,statLocal:fs.stat,
  headS3:async (key,options)=>{if(!config.aws.bucket)throw new Error('STORAGE_NOT_CONFIGURED');await s3.send(new HeadObjectCommand({Bucket:config.aws.bucket,Key:key}),options);}
}));

filesRouter.get('/:id', async (req,res) => {
  const result=await withTenant(req.auth.tenantId,client=>client.query('SELECT * FROM file_objects WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL',[req.params.id,req.auth.tenantId]));const file=result.rows[0];
  if(!file)return res.status(404).json({error:'FILE_NOT_FOUND'});
  if(commercialDocumentsRequest(req)&&file.entity_type!=='subscription_document')return res.status(404).json({error:'FILE_NOT_FOUND'});
  if(!commercialDocumentsRequest(req)){assertEntityTypeAccess(req.auth,file.entity_type);assertSubscriptionFileAccess(req.auth,file.entity_type);}if(file.malware_status!=='clean')return res.status(423).json({error:'FILE_NOT_CLEARED',status:file.malware_status});
  res.set({'Content-Type':file.content_type,'Content-Disposition':`attachment; filename="${safeName(file.original_name)}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  if(file.storage_provider==='s3'){const object=await s3.send(new GetObjectCommand({Bucket:config.aws.bucket,Key:file.storage_key}));object.Body.pipe(res);}else res.sendFile(path.join(config.uploadDir,file.storage_key));
});

filesRouter.delete('/:id',allowRoles('domian_admin','client_admin','rrhh','prevencion','acreditacion'),async(req,res)=>{const row=await withTenant(req.auth.tenantId,async client=>{if(typeof req.auth.subscriptionManaged==='boolean')await lockSubscriptionTenant(client,req.auth.tenantId);const existing=(await client.query('SELECT id,original_name,entity_type FROM file_objects WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL',[req.params.id,req.auth.tenantId])).rows[0];if(!existing)return null;assertEntityTypeAccess(req.auth,existing.entity_type);assertSubscriptionFileAccess(req.auth,existing.entity_type,{write:true});const service=separateServiceForEntity(existing.entity_type);await lockSubscriptionForWrite(client,req.auth,{modules:service?[service==='libroObra'?'libroObra':'prospectos']:undefined});const result=await client.query('UPDATE file_objects SET deleted_at=now() WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL RETURNING id,original_name',[req.params.id,req.auth.tenantId]);if(result.rows[0])await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'file',entityId:req.params.id,action:'file.deleted',oldValue:result.rows[0]});return result.rows[0];});if(!row)return res.status(404).json({error:'FILE_NOT_FOUND'});res.status(204).end();});
