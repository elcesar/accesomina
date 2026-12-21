import test,{before,after,beforeEach,mock} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {PGlite} from '@electric-sql/pglite';

// 522 after main: test the TWO transaction intent protocol, not legacy uploads.
const dir=await fs.mkdtemp(path.join(os.tmpdir(),'nexoklar-520-qa-'));
process.env.FILE_STORAGE='local';
process.env.LOCAL_UPLOAD_DIR=dir;
const [{pool},{filesRouter}]=await Promise.all([
 import('../db.js'),import('../routes/files.js')]);
const TENANT='11111111-1111-4111-8111-111111111111';
const USER='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const data=Buffer.from('%PDF-1.4 - synthetic QA local file');
const storageKey=`tenants/${TENANT}/objects/${crypto.createHash('sha256').update(data).digest('hex')}`;
const target=path.join(dir,storageKey);
const route=filesRouter.stack.find(x=>x.route?.path==='/'&&x.route.methods.post).route.stack.at(-1).handle;
let db;
const query=(sql,params)=>{
 if(sql.includes('pg_advisory_xact_lock'))return Promise.resolve({rows:[]});
 return db.query(sql,params);
};
const upload=async()=>{
 const req={auth:{tenantId:TENANT,userId:USER,role:'client_admin'},
  body:{entityType:'worker_document',entityId:'qa-worker'},
  file:{buffer:data,originalname:'qa.pdf',mimetype:'application/pdf',size:data.length}};
 const res={statusCode:200,status(v){this.statusCode=v;return this},
  json(v){this.body=v;return this}};
 await route(req,res);
 return res;
};
before(async()=>{
 db=new PGlite();
 await db.exec(`CREATE TABLE tenants(id UUID PRIMARY KEY,status TEXT NOT NULL);
  CREATE TABLE audit_log(tenant_id UUID,user_id UUID,entity_type TEXT,entity_id TEXT,
    action TEXT,old_value JSONB,new_value JSONB);
  CREATE TABLE file_objects(id UUID PRIMARY KEY,tenant_id UUID,uploaded_by UUID,
    entity_type TEXT,entity_id TEXT,original_name TEXT,content_type TEXT,
    byte_size BIGINT,storage_provider TEXT,storage_key TEXT UNIQUE,sha256 TEXT,
    malware_status TEXT,created_at TIMESTAMPTZ DEFAULT now(),deleted_at TIMESTAMPTZ);
  CREATE TABLE file_upload_intents(id UUID PRIMARY KEY,tenant_id UUID,
    storage_provider TEXT NOT NULL,storage_namespace TEXT NOT NULL,
    storage_key TEXT NOT NULL,state TEXT NOT NULL DEFAULT 'pending',
    updated_at TIMESTAMPTZ DEFAULT now());
  CREATE UNIQUE INDEX qa_pending_intent ON file_upload_intents
    (tenant_id,storage_provider,storage_namespace,storage_key) WHERE state='pending';`);
 mock.method(pool,'connect',async()=>({query,release(){}}));
});
after(async()=>{mock.restoreAll();await db.close();await fs.rm(dir,{recursive:true,force:true})});
beforeEach(async()=>{
 await db.exec(`ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS qa_reject_upload;
 TRUNCATE tenants,audit_log,file_objects,file_upload_intents;`);
 await db.query('INSERT INTO tenants VALUES($1,$2)',[TENANT,'active']);
 await fs.rm(dir,{recursive:true,force:true});await fs.mkdir(dir,{recursive:true});
});
test('failed new local write removes only new bytes and resolves intent',async()=>{
 await db.exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK(action <> 'file.uploaded')");
 await assert.rejects(upload(),/qa_reject_upload/);
 await assert.rejects(fs.stat(target),{code:'ENOENT'});
 const row=(await db.query('SELECT state FROM file_upload_intents')).rows[0];
 assert.equal(row.state,'not_stored');
 assert.equal((await db.query('SELECT count(*)::int n FROM file_objects')).rows[0].n,0);
});
test('failed local upload preserves existing physical bytes and pending intent',async()=>{
 await fs.mkdir(path.dirname(target),{recursive:true});
 await fs.writeFile(target,data);
 await db.exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK(action <> 'file.uploaded')");
 await assert.rejects(upload(),/qa_reject_upload/);
 assert.deepEqual(await fs.readFile(target),data);
 assert.equal((await db.query('SELECT state FROM file_upload_intents')).rows[0].state,'pending');
});
test('successful upload links intent and leaves physical bytes intact',async()=>{
 const result=await upload();assert.equal(result.statusCode,201);
 assert.deepEqual(await fs.readFile(target),data);
 assert.equal((await db.query('SELECT state FROM file_upload_intents')).rows[0].state,'linked');
});
test('restoration failed halfway preserves preexisting local bytes and pending intent',async()=>{
 const first=await upload();
 assert.equal(first.statusCode,201);
 await db.query('UPDATE file_objects SET deleted_at=now() WHERE id=$1',[first.body.id]);
 const actualWrite=fs.writeFile.bind(fs);
 const stub=mock.method(fs,'writeFile',async(file,buffer,opts)=>{
   await actualWrite(file,buffer.subarray(0,7),opts);
   throw Object.assign(new Error('Synthetic partial local write'),{code:'ENOSPC'});
 });
 try {await assert.rejects(upload(),{code:'ENOSPC'});}
 finally {stub.mock.restore();}
 assert.deepEqual(await fs.readFile(target),data);
 assert.equal((await db.query('SELECT deleted_at FROM file_objects WHERE id=$1',[first.body.id])).rows[0].deleted_at!==null,true);
 assert.deepEqual((await fs.readdir(path.dirname(target))).sort(),[path.basename(target)]);
 assert.equal((await db.query("SELECT state FROM file_upload_intents ORDER BY updated_at DESC LIMIT 1")).rows[0].state,'pending');
});

test('failed rename preserves existing local object without leaving temporary files',async()=>{
 const first=await upload();assert.equal(first.statusCode,201);
 await db.query('UPDATE file_objects SET deleted_at=now() WHERE id=$1',[first.body.id]);
 const stub=mock.method(fs,'rename',async()=>{throw Object.assign(new Error('Synthetic failed rename'),{code:'EIO'});});
 try {await assert.rejects(upload(),{code:'EIO'});}
 finally {stub.mock.restore();}
 assert.deepEqual(await fs.readFile(target),data);
 assert.deepEqual((await fs.readdir(path.dirname(target))).sort(),[path.basename(target)]);
 assert.equal((await db.query("SELECT state FROM file_upload_intents ORDER BY updated_at DESC LIMIT 1")).rows[0].state,'pending');
});

test('temporary-name collision preserves the other writer’s file',async()=>{
 const first=await upload();assert.equal(first.statusCode,201);
 await db.query('UPDATE file_objects SET deleted_at=now() WHERE id=$1',[first.body.id]);
 const actualWrite=fs.writeFile.bind(fs), sentinel=Buffer.from('other writer');
 let other;
 const stub=mock.method(fs,'writeFile',async(file)=>{
   other=file;
   await actualWrite(file,sentinel,{mode:0o600,flag:'wx'});
   throw Object.assign(new Error('Synthetic exclusive create collision'),{code:'EEXIST'});
 });
 try {await assert.rejects(upload(),{code:'EEXIST'});}
 finally {stub.mock.restore();}
 assert.deepEqual(await fs.readFile(target),data);
 assert.deepEqual(await fs.readFile(other),sentinel);
});
