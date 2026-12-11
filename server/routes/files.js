import { Router } from 'express';
import multer from 'multer';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { config } from '../config.js';
import { withTenant } from '../db.js';
import { appendAudit } from '../audit.js';
import { allowRoles } from '../middleware.js';
import { assertEntityTypeAccess } from '../module-access.js';
import { assertSubscriptionFileAccess, separateServiceForEntity } from '../subscription-entitlements.js';
import { lockSubscriptionForWrite } from '../subscription-access.js';
import { lockSubscriptionTenant } from '../subscriptions.js';
import { referencedFileIds } from './state.js';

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
async function lockFileWrite(client,req,entityType) {
  if(commercialDocumentsRequest(req,'requests.documents')) {
    const tenant=await lockSubscriptionTenant(client,req.auth.tenantId);
    if(tenant.is_domian_admin)throw Object.assign(new Error('La administración global no recibe documentos comerciales empresariales.'),{status:409,code:'SUBSCRIPTION_PLATFORM_PROTECTED'});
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
    // Keep the previous object intact until a complete write is ready. A unique
    // temporary file in the same directory allows the final rename to be atomic.
    const temporary=`${target}.${crypto.randomUUID()}.tmp`;
    try {
      await fs.writeFile(temporary,file.buffer,{mode:0o600,flag:'wx'});
      await fs.rename(temporary,target);
    } catch (error) {
      try { await fs.rm(temporary,{force:true}); }
      catch { console.error('FILE_UPLOAD_TEMP_CLEANUP_FAILED'); }
      throw error;
    }
  }
}
// Compensate only after rechecking under the same per-key lock used by uploads.
// A committed, restored or concurrent file row always wins: never remove its bytes.
async function discardUnreferencedUpload(tenantId, storageKey) {
  return withTenant(tenantId, async client => {
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[storageKey]);
    const existing=(await client.query('SELECT id FROM file_objects WHERE tenant_id=$1 AND storage_key=$2',[tenantId,storageKey])).rows[0];
    if(existing)return false;
    // A timed-out S3 delete can still complete after this lock is released and
    // erase a later upload at the same key. Defer S3 to durable reconciliation.
    if(config.fileStorage==='s3'){console.error('FILE_UPLOAD_ORPHAN_CLEANUP_DEFERRED');return false;}
    await fs.rm(path.join(config.uploadDir,storageKey),{force:true});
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
  const id=crypto.randomUUID(),sha=crypto.createHash('sha256').update(req.file.buffer).digest('hex'),storageKey=`tenants/${req.auth.tenantId}/objects/${commercial?'commercial/':''}${sha}`;
  let storageWriteAttempted=false;
  let row;
  try { row=await withTenant(req.auth.tenantId,async client=>{
    await lockFileWrite(client,req,entityType);
    // Serialize new physical uploads with suspension and definitive tenant erasure.
    const tenant=(await client.query("SELECT id FROM tenants WHERE id=$1 AND status='active' FOR SHARE",[req.auth.tenantId])).rows[0];
    if(!tenant)throw Object.assign(new Error('La cuenta no está habilitada para adjuntar archivos.'),{status:403,code:'ACCOUNT_DISABLED'});
    // Serialize uploads of identical content, including restoration of soft-deleted objects.
    await client.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[storageKey]);
    const existing=(await client.query(`SELECT id,original_name,content_type,byte_size,malware_status,created_at,deleted_at
      FROM file_objects WHERE tenant_id=$1 AND storage_key=$2 FOR UPDATE`,[req.auth.tenantId,storageKey])).rows[0];
    if(existing && !existing.deleted_at){
      await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'file',entityId:existing.id,action:'file.reused',newValue:{requestedEntityType:entityType,requestedEntityId:entityId,sha256:sha}});
      const {deleted_at,...active}=existing;
      return {...active,deduplicated:true};
    }
    const malwareStatus=await scanFile(req.file);
    if(malwareStatus==='blocked')throw Object.assign(new Error('Malware detected'),{status:422,code:'MALWARE_DETECTED'});
    storageWriteAttempted=true;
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
      return restored;
    }
    const result=(await client.query(`INSERT INTO file_objects (id,tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
      RETURNING id,original_name,content_type,byte_size,malware_status,created_at`,
      [id,req.auth.tenantId,req.auth.userId,entityType,entityId,safeName(req.file.originalname),req.file.mimetype,req.file.size,config.fileStorage,storageKey,sha,malwareStatus])).rows[0];
    await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'file',entityId:id,action:'file.uploaded',newValue:{entityType,entityId,name:safeName(req.file.originalname),sha256:sha,malwareStatus}});
    return result;
  }); } catch(error) {
    // DB errors and uncertain COMMIT results require a fresh transaction. If
    // cleanup itself fails, retain the original error and log a generic signal;
    // operations must reconcile orphaned storage when infrastructure recovers.
    if(storageWriteAttempted)try{await discardUnreferencedUpload(req.auth.tenantId,storageKey);}
    catch{console.error('FILE_UPLOAD_ORPHAN_CLEANUP_FAILED');}
    throw error;
  }
  res.status(row.deduplicated?200:201).json(row);
});

filesRouter.get('/:id', async (req,res) => {
  const result=await withTenant(req.auth.tenantId,client=>client.query('SELECT * FROM file_objects WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL',[req.params.id,req.auth.tenantId]));const file=result.rows[0];
  if(!file)return res.status(404).json({error:'FILE_NOT_FOUND'});
  if(commercialDocumentsRequest(req)&&file.entity_type!=='subscription_document')return res.status(404).json({error:'FILE_NOT_FOUND'});
  if(!commercialDocumentsRequest(req)){assertEntityTypeAccess(req.auth,file.entity_type);assertSubscriptionFileAccess(req.auth,file.entity_type);}if(file.malware_status!=='clean')return res.status(423).json({error:'FILE_NOT_CLEARED',status:file.malware_status});
  res.set({'Content-Type':file.content_type,'Content-Disposition':`attachment; filename="${safeName(file.original_name)}"`,'Cache-Control':'private, no-store','X-Content-Type-Options':'nosniff'});
  if(file.storage_provider==='s3'){const object=await s3.send(new GetObjectCommand({Bucket:config.aws.bucket,Key:file.storage_key}));object.Body.pipe(res);}else res.sendFile(path.join(config.uploadDir,file.storage_key));
});

filesRouter.delete('/:id',allowRoles('domian_admin','client_admin','rrhh','prevencion','acreditacion'),async(req,res)=>{const row=await withTenant(req.auth.tenantId,async client=>{if(typeof req.auth.subscriptionManaged==='boolean')await lockSubscriptionTenant(client,req.auth.tenantId);const existing=(await client.query('SELECT id,original_name,entity_type FROM file_objects WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL FOR UPDATE',[req.params.id,req.auth.tenantId])).rows[0];if(!existing)return null;assertEntityTypeAccess(req.auth,existing.entity_type);assertSubscriptionFileAccess(req.auth,existing.entity_type,{write:true});const service=separateServiceForEntity(existing.entity_type);await lockSubscriptionForWrite(client,req.auth,{modules:service?[service==='libroObra'?'libroObra':'prospectos']:undefined});
  const id=String(existing.id).toLowerCase();
  const modules=(await client.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1',[req.auth.tenantId])).rows;
  const verification=(await client.query('SELECT 1 FROM document_verifications WHERE tenant_id=$1 AND file_id=$2 LIMIT 1',[req.auth.tenantId,id])).rows[0];
  const settings=(await client.query('SELECT branding FROM tenant_settings WHERE tenant_id=$1',[req.auth.tenantId])).rows[0];
  const commercial=(await client.query('SELECT documents FROM subscription_requests WHERE tenant_id=$1',[req.auth.tenantId])).rows;
  if(referencedFileIds(modules.map(r=>r.data)).has(id)||verification||String(settings?.branding?.logoFileId||'').toLowerCase()===id||commercial.some(r=>JSON.stringify(r.documents||{}).toLowerCase().includes(id)))throw Object.assign(new Error('El archivo está en uso. Retira primero sus referencias antes de eliminarlo.'),{status:409,code:'FILE_IN_USE'});
  const result=await client.query('UPDATE file_objects SET deleted_at=now() WHERE id=$1 AND tenant_id=$2 AND deleted_at IS NULL RETURNING id,original_name',[req.params.id,req.auth.tenantId]);if(result.rows[0])await appendAudit(client,{tenantId:req.auth.tenantId,userId:req.auth.userId,entityType:'file',entityId:req.params.id,action:'file.deleted',oldValue:result.rows[0]});return result.rows[0];});if(!row)return res.status(404).json({error:'FILE_NOT_FOUND'});res.status(204).end();});



