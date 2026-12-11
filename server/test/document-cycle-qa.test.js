import test, { before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import pg from 'pg';

// Never use or delete the application's configured storage in a test run.
const qaUploadDir=await fs.mkdtemp(path.join(os.tmpdir(),'nexo-doc-cycle-qa-'));
process.env.FILE_STORAGE='local';process.env.LOCAL_UPLOAD_DIR=qaUploadDir;
const [{pool},{stateRouter},{filesRouter}]=await Promise.all([import('../db.js'),import('../routes/state.js'),import('../routes/files.js')]);

const tenant='qa-tenant',other='qa-other', worker='qa-worker';
const auth={tenantId:tenant,userId:'qa-admin',role:'client_admin'};
const bytes=Buffer.from('%PDF-1.4 QA-DOCUMENT-CYCLE 2026-12-10 fictitious');
const target=path.join(qaUploadDir,'tenants',tenant,'objects',crypto.createHash('sha256').update(bytes).digest('hex'));
let db, beforeConnection=null, connections=0, cleanupReadGate=null, cleanupReadSignal=null, cleanupLockSignal=null;
const realUrl=process.env.DOCUMENT_CYCLE_QA_DATABASE_URL;
let qaSchema;
async function exec(sql){return db.exec?db.exec(sql):db.query(sql)}
const res=()=>({statusCode:200,status(n){this.statusCode=n;return this},json(b){this.body=b;return this},end(){return this}});
const stateRoute=(method,url)=>stateRouter.stack.find(x=>x.route?.path===url&&x.route.methods[method]).route;
const filesRoute=method=>filesRouter.stack.find(x=>x.route?.path==='/'&&x.route.methods[method]).route;
async function upload(buffer=bytes,account=auth){let r=res();let req={auth:account,body:{entityType:'worker_document',entityId:worker},file:{buffer,originalname:'qa-ficticio.pdf',mimetype:'application/pdf',size:buffer.length}};await filesRoute('post').stack.at(-1).handle(req,r);return r;}
async function add(item,account=auth){let r=res();let route=stateRoute('post','/workers/:workerId/documents');let req={auth:account,params:{workerId:worker},body:{item}};let allowed=false;route.stack[0].handle(req,r,()=>allowed=true);if(allowed)await route.stack.at(-1).handle(req,r);return r;}
async function del(documentId,account=auth){let r=res();let route=stateRoute('delete','/workers/:workerId/documents/:documentId');let req={auth:account,params:{workerId:worker,documentId}};let allowed=false;route.stack[0].handle(req,r,()=>allowed=true);if(allowed)await route.stack.at(-1).handle(req,r);return r;}
async function fileRow(id){return (await db.query('SELECT * FROM file_objects WHERE id=$1',[id])).rows[0]}
before(async()=>{
 if(realUrl){
  const url=new URL(realUrl);
  if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/nexo_document_qa')throw new Error('Document tests require the disposable local nexo_document_qa database');
  db=new pg.Client({connectionString:realUrl});await db.connect();qaSchema=`qa_document_${crypto.randomBytes(8).toString('hex')}`;
  await db.query(`CREATE SCHEMA "${qaSchema}"`);await db.query(`SET search_path TO "${qaSchema}"`);
 }else db=new PGlite();
 await exec(`CREATE TABLE tenants (id text PRIMARY KEY,status text); CREATE TABLE tenant_module_state (tenant_id text,module_key text,data jsonb,version bigint DEFAULT 1,updated_by text,updated_at timestamptz DEFAULT now(),PRIMARY KEY(tenant_id,module_key)); CREATE TABLE audit_log (tenant_id text,user_id text,entity_type text,entity_id text,action text,old_value jsonb,new_value jsonb); CREATE TABLE file_objects (id uuid PRIMARY KEY,tenant_id text,uploaded_by text,entity_type text,entity_id text,original_name text,content_type text,byte_size bigint,storage_provider text,storage_key text UNIQUE,sha256 text,malware_status text,created_at timestamptz DEFAULT now(),deleted_at timestamptz); CREATE TABLE document_verifications (tenant_id text,file_id uuid); CREATE TABLE tenant_settings (tenant_id text,branding jsonb); CREATE TABLE subscription_requests (tenant_id text,documents jsonb);`);
 mock.method(pool,'connect',async()=>{const n=++connections;if(beforeConnection)await beforeConnection(n);return {query:async(sql,params)=>{
  if(!realUrl&&sql.includes('pg_advisory_xact_lock'))return {rows:[]};
  if(n===2&&sql.includes('pg_advisory_xact_lock')&&cleanupLockSignal)cleanupLockSignal();
  const result=await db.query(sql,params);
  if(n===2&&cleanupReadGate&&/SELECT id FROM file_objects/i.test(sql)){cleanupReadSignal();await cleanupReadGate;}
  return result;
 },release(){}}});
});
after(async()=>{mock.restoreAll();if(qaSchema)await db.query(`DROP SCHEMA "${qaSchema}" CASCADE`);if(realUrl)await db?.end();else await db?.close();await fs.rm(qaUploadDir,{recursive:true,force:true})});
beforeEach(async()=>{
 beforeConnection=null;connections=0;cleanupReadGate=null;cleanupReadSignal=null;cleanupLockSignal=null;
 await fs.rm(qaUploadDir,{recursive:true,force:true});
 await exec('ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS qa_reject_upload; ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS qa_reject_restore; ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS qa_reject_remove');
 await exec('TRUNCATE tenants,tenant_module_state,audit_log,file_objects,document_verifications,tenant_settings,subscription_requests');
 await db.query('INSERT INTO tenants (id,status) VALUES ($1,$2),($3,$4)',[tenant,'active',other,'active']);
 await db.query('INSERT INTO tenant_module_state(tenant_id,module_key,data,version) VALUES($1,$2,$3::jsonb,1)',[tenant,'trabajadores',JSON.stringify([{id:worker,nombre:'QA Persona',workerItems:[]}])]);
});

test('same tenant: upload, attach, delete, restore identical bytes',async()=>{
 const a=await upload();assert.equal(a.statusCode,201);assert.equal((await upload()).statusCode,200);
 const doc={id:'qa-document',name:'QA Documento',documentType:'OTHER',fileId:a.body.id};assert.equal((await add(doc)).statusCode,201);
 const erased=await del(doc.id);assert.equal(erased.statusCode,200);assert.deepEqual(erased.body.deletedFileIds,[a.body.id]);assert.ok((await fileRow(a.body.id)).deleted_at);
 const restored=await upload();assert.equal(restored.statusCode,201);assert.equal(restored.body.id,a.body.id);assert.equal((await fileRow(a.body.id)).deleted_at,null);
 assert.deepEqual(await fs.readFile(target),bytes);assert.ok((await db.query("SELECT action FROM audit_log WHERE action='file.restored'")).rows.length);
});

test('deleting one document preserves an object referenced by a different worker',async()=>{
 const a=await upload();const doc={id:'qa-a',name:'QA A',documentType:'OTHER',fileId:a.body.id};assert.equal((await add(doc)).statusCode,201);
 await db.query('UPDATE tenant_module_state SET data=$3::jsonb WHERE tenant_id=$1 AND module_key=$2',[tenant,'trabajadores',JSON.stringify([{id:worker,nombre:'QA Persona',workerItems:[doc]},{id:'qa-other-worker',nombre:'QA Otro',workerItems:[{...doc,id:'qa-b'}]}])]);
 const erased=await del(doc.id);assert.deepEqual(erased.body.deletedFileIds,[]);assert.equal((await fileRow(a.body.id)).deleted_at,null);assert.deepEqual(await fs.readFile(target),bytes);
});

test('deleting one document preserves an object referenced by another module',async()=>{
 const a=await upload();const doc={id:'qa-a',name:'QA A',documentType:'OTHER',fileId:a.body.id};await add(doc);
 await db.query('INSERT INTO tenant_module_state(tenant_id,module_key,data,version) VALUES($1,$2,$3::jsonb,1)',[tenant,'incidentes',JSON.stringify([{id:'qa-incident',fileId:a.body.id}])]);
 const erased=await del(doc.id);assert.deepEqual(erased.body.deletedFileIds,[]);assert.equal((await fileRow(a.body.id)).deleted_at,null);
});

test('identical bytes are isolated by tenant',async()=>{
 const a=await upload();const b=await upload(bytes,{...auth,tenantId:other});assert.notEqual(a.body.id,b.body.id);assert.equal((await fileRow(b.body.id)).tenant_id,other);
});

test('audit failure rolls back DB and leaves no orphaned physical object',async()=>{
 await exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK (action <> 'file.uploaded')");
 await assert.rejects(upload());assert.equal((await db.query('SELECT count(*)::int AS n FROM file_objects')).rows[0].n,0);
 await assert.rejects(fs.stat(target),{code:'ENOENT'});
});

test('audit failure during restoration keeps the previous soft-deleted object',async()=>{
 const first=await upload();await db.query('UPDATE file_objects SET deleted_at=now() WHERE id=$1',[first.body.id]);
 await exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_restore CHECK (action <> 'file.restored')");
 await assert.rejects(upload());assert.ok((await fileRow(first.body.id)).deleted_at);assert.deepEqual(await fs.readFile(target),bytes);
});

test('compensation keeps a row created between rollback and cleanup',async()=>{
 await exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK (action <> 'file.uploaded')");
 beforeConnection=async n=>{if(n!==2)return;const key=`tenants/${tenant}/objects/${crypto.createHash('sha256').update(bytes).digest('hex')}`;
  await db.query('INSERT INTO file_objects(id,tenant_id,original_name,storage_key,malware_status) VALUES($1,$2,$3,$4,$5)',['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',tenant,'qa-concurrente.pdf',key,'clean']);};
 await assert.rejects(upload());assert.deepEqual(await fs.readFile(target),bytes);assert.equal((await db.query('SELECT count(*)::int AS n FROM file_objects')).rows[0].n,1);
});

test('cleanup failure retains the original database error',async()=>{
 await exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK (action <> 'file.uploaded')");
 beforeConnection=async n=>{if(n===2)throw new Error('QA cleanup unavailable')};
 await assert.rejects(upload(),error=>error.message.includes('qa_reject_upload'));
 assert.equal((await db.query('SELECT count(*)::int AS n FROM file_objects')).rows[0].n,0);
});

test('audit failure deleting evidence rolls back the document and physical file',async()=>{
 const a=await upload();const doc={id:'qa-a',name:'QA A',documentType:'OTHER',fileId:a.body.id};await add(doc);
 await exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_remove CHECK (action <> 'worker.document_removed')");
 await assert.rejects(()=>del(doc.id));assert.equal((await fileRow(a.body.id)).deleted_at,null);
 const workers=(await db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2',[tenant,'trabajadores'])).rows[0].data;
 assert.equal(workers[0].workerItems[0].id,doc.id);assert.deepEqual(await fs.readFile(target),bytes);
});

test('two-sided evidence requires and preserves both authorized files',async()=>{
 const front=await upload(Buffer.from('QA-ANVERSO'));
 const back=await upload(Buffer.from('QA-REVERSO'));
 const item={id:'qa-id',name:'QA Cédula',documentType:'IDENTITY_CARD',files:[{side:'front',fileId:front.body.id},{side:'back',fileId:back.body.id}],vence:'2030-01-01'};
 assert.equal((await add(item)).statusCode,201);const erased=await del(item.id);assert.deepEqual(new Set(erased.body.deletedFileIds),new Set([front.body.id,back.body.id]));
 assert.ok((await fileRow(front.body.id)).deleted_at);assert.ok((await fileRow(back.body.id)).deleted_at);
});

function deferred(){let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve};}
async function competitor(){const c=new pg.Client({connectionString:realUrl});await c.connect();await c.query(`SET search_path TO "${qaSchema}"`);await c.query('BEGIN');return c;}
const storageKey=`tenants/${tenant}/objects/${crypto.createHash('sha256').update(bytes).digest('hex')}`;

test('PostgreSQL: committed competing row wins before cleanup lock', {skip:!realUrl,timeout:10000}, async()=>{
 await exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK (action <> 'file.uploaded')");
 const b=await competitor();const ready=deferred();
 beforeConnection=async n=>{if(n===2){await b.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[storageKey]);await b.query('INSERT INTO file_objects(id,tenant_id,original_name,storage_key,malware_status) VALUES($1,$2,$3,$4,$5)',['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',tenant,'qa-concurrent.pdf',storageKey,'clean']);}};
 cleanupLockSignal=ready.resolve;
 const outcome=upload().then(()=>null,error=>error);
 await ready.promise;await b.query('COMMIT');await b.end();
 assert.match((await outcome).message,/qa_reject_upload/);assert.deepEqual(await fs.readFile(target),bytes);assert.equal((await db.query('SELECT count(*)::int AS n FROM file_objects')).rows[0].n,1);
});

test('PostgreSQL: cleanup lock precedes competing upload and preserves its later commit', {skip:!realUrl,timeout:10000}, async()=>{
 await exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK (action <> 'file.uploaded')");
 const read=deferred(),release=deferred();cleanupReadSignal=read.resolve;cleanupReadGate=release.promise;
 const outcome=upload().then(()=>null,error=>error);await read.promise;
 const b=await competitor();const probe=await b.query('SELECT pg_try_advisory_xact_lock(hashtextextended($1,0)) AS acquired',[storageKey]);assert.equal(probe.rows[0].acquired,false);
 const waiting=b.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))',[storageKey]);release.resolve();assert.match((await outcome).message,/qa_reject_upload/);await waiting;
 await fs.mkdir(path.dirname(target),{recursive:true});await fs.writeFile(target,bytes);await b.query('INSERT INTO file_objects(id,tenant_id,original_name,storage_key,malware_status) VALUES($1,$2,$3,$4,$5)',['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',tenant,'qa-later.pdf',storageKey,'clean']);await b.query('COMMIT');await b.end();
 assert.deepEqual(await fs.readFile(target),bytes);assert.equal((await db.query('SELECT count(*)::int AS n FROM file_objects')).rows[0].n,1);
});

test('failed local restoration preserves previous bytes and soft-deleted metadata',async()=>{
 const first=await upload();await db.query('UPDATE file_objects SET deleted_at=now() WHERE id=$1',[first.body.id]);
 const realWrite=fs.writeFile.bind(fs);
 const stub=mock.method(fs,'writeFile',async(file,data,options)=>{await realWrite(file,data.subarray(0,7),options);throw Object.assign(new Error('QA simulated interrupted write'),{code:'ENOSPC'});});
 try {await assert.rejects(upload(),{code:'ENOSPC'});} finally {stub.mock.restore();}
 assert.ok((await fileRow(first.body.id)).deleted_at);
 assert.deepEqual(await fs.readFile(target),bytes);
 assert.deepEqual(await fs.readdir(path.dirname(target)),[path.basename(target)]);
});

test('failed local rename preserves previous bytes and removes the temporary file',async()=>{
 const first=await upload();await db.query('UPDATE file_objects SET deleted_at=now() WHERE id=$1',[first.body.id]);
 const stub=mock.method(fs,'rename',async()=>{throw Object.assign(new Error('QA simulated rename failure'),{code:'EIO'});});
 try {await assert.rejects(upload(),{code:'EIO'});} finally {stub.mock.restore();}
 assert.ok((await fileRow(first.body.id)).deleted_at);
 assert.deepEqual(await fs.readFile(target),bytes);
 assert.deepEqual(await fs.readdir(path.dirname(target)),[path.basename(target)]);
});
