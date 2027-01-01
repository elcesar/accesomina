import test,{before,after,beforeEach,mock} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import {PGlite} from '@electric-sql/pglite';
import {S3Client,PutObjectCommand,DeleteObjectCommand} from '@aws-sdk/client-s3';

// Mock all S3 requests. This suite never touches AWS.
process.env.FILE_STORAGE='s3';
process.env.AWS_S3_BUCKET='qa-no-network';
const objects=new Map(),deletes=[];
mock.method(S3Client.prototype,'send',async cmd=>{
 if(cmd instanceof PutObjectCommand){objects.set(cmd.input.Key,Buffer.from(cmd.input.Body));return {};}
 if(cmd instanceof DeleteObjectCommand){deletes.push(cmd.input.Key);throw new Error('S3 deletion forbidden in this test');}
 throw new Error('Unexpected S3 request');
});
const [{pool},{filesRouter}]=await Promise.all([import('../db.js'),import('../routes/files.js')]);
const TENANT='11111111-1111-4111-8111-111111111111',USER='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const bytes=Buffer.from('QA-S3-FAILURE');
const KEY=`tenants/${TENANT}/objects/${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const route=filesRouter.stack.find(x=>x.route?.path==='/'&&x.route.methods.post).route.stack.at(-1).handle;
let db;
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
 storage_provider TEXT,storage_namespace TEXT,storage_key TEXT,state TEXT DEFAULT 'pending',
 updated_at TIMESTAMPTZ DEFAULT now());
 CREATE UNIQUE INDEX qa_s3_pending ON file_upload_intents
 (tenant_id,storage_provider,storage_namespace,storage_key) WHERE state='pending';`);
 mock.method(pool,'connect',async()=>({query(sql,params){
  if(sql.includes('pg_advisory_xact_lock'))return Promise.resolve({rows:[]});
  return db.query(sql,params);
 },release(){}}));
});
after(async()=>{mock.restoreAll();await db.close()});
beforeEach(async()=>{
 objects.clear();deletes.length=0;
 await db.exec(`ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS qa_reject_upload;
 TRUNCATE tenants,audit_log,file_objects,file_upload_intents;`);
 await db.query('INSERT INTO tenants VALUES($1,$2)',[TENANT,'active']);
});
test('failed S3 upload retains object and durable pending intent without DELETE',async()=>{
 await db.exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK(action <> 'file.uploaded')");
 const req={auth:{tenantId:TENANT,userId:USER,role:'client_admin'},
 body:{entityType:'worker_document',entityId:'qa-worker'},
 file:{buffer:bytes,size:bytes.length,originalname:'qa.pdf',mimetype:'application/pdf'}};
 const res={status(v){this.statusCode=v;return this},json(v){this.body=v;return this}};
 await assert.rejects(route(req,res),/qa_reject_upload/);
 assert.deepEqual(objects.get(KEY),bytes);
 assert.deepEqual(deletes,[]);
 assert.equal((await db.query('SELECT state FROM file_upload_intents')).rows[0].state,'pending');
});
