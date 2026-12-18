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
