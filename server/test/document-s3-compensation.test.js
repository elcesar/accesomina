import test, { before, after, beforeEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { S3Client, PutObjectCommand, DeleteObjectCommand } from '@aws-sdk/client-s3';
import crypto from 'node:crypto';

// Fake storage only: all S3 sends are intercepted before importing the router.
process.env.FILE_STORAGE='s3';process.env.AWS_S3_BUCKET='qa-ficticio-sin-red';
const objects=new Map(),deletions=[];let failDelete=false,db,beforeConnection=null,connections=0;
mock.method(S3Client.prototype,'send',async command=>{
 if(command instanceof PutObjectCommand){objects.set(command.input.Key,Buffer.from(command.input.Body));return {}}
 if(command instanceof DeleteObjectCommand){deletions.push(command.input.Key);if(failDelete)throw new Error('QA S3 cleanup unavailable');objects.delete(command.input.Key);return {}}
 throw new Error('Unexpected S3 request in QA');
});
const [{pool},{filesRouter}]=await Promise.all([import('../db.js'),import('../routes/files.js')]);
const tenant='qa-tenant',auth={tenantId:tenant,userId:'qa-admin',role:'client_admin'},bytes=Buffer.from('QA-S3-CONTENT');
const key=`tenants/${tenant}/objects/${crypto.createHash('sha256').update(bytes).digest('hex')}`;
const uploadRoute=filesRouter.stack.find(x=>x.route?.path==='/'&&x.route.methods.post).route.stack.at(-1).handle;
async function upload(){const req={auth,body:{entityType:'worker_document',entityId:'qa-worker'},file:{buffer:bytes,originalname:'qa.pdf',mimetype:'application/pdf',size:bytes.length}};const res={statusCode:200,status(n){this.statusCode=n;return this},json(v){this.body=v;return this}};await uploadRoute(req,res);return res;}
before(async()=>{db=new PGlite();await db.exec(`CREATE TABLE tenants (id text PRIMARY KEY,status text); CREATE TABLE audit_log (tenant_id text,user_id text,entity_type text,entity_id text,action text,old_value jsonb,new_value jsonb); CREATE TABLE file_objects (id uuid PRIMARY KEY,tenant_id text,uploaded_by text,entity_type text,entity_id text,original_name text,content_type text,byte_size bigint,storage_provider text,storage_key text UNIQUE,sha256 text,malware_status text,created_at timestamptz DEFAULT now(),deleted_at timestamptz);`);mock.method(pool,'connect',async()=>{connections++;if(beforeConnection)await beforeConnection(connections);return {query:(sql,p)=>sql.includes('pg_advisory_xact_lock')?Promise.resolve({rows:[]}):db.query(sql,p),release(){}}});});
after(async()=>{mock.restoreAll();await db?.close()});
beforeEach(async()=>{objects.clear();deletions.length=0;failDelete=false;beforeConnection=null;connections=0;await db.exec('ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS qa_reject_upload; ALTER TABLE audit_log DROP CONSTRAINT IF EXISTS qa_reject_restore; TRUNCATE tenants,audit_log,file_objects');await db.query('INSERT INTO tenants(id,status) VALUES($1,$2)',[tenant,'active'])});

test('fake S3: failed transaction defers deletion to avoid delayed delete races',async()=>{await db.exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK (action <> 'file.uploaded')");await assert.rejects(upload());assert.equal(objects.has(key),true);assert.deepEqual(deletions,[]);});
test('fake S3: failed restoration preserves bytes of a previously deleted row',async()=>{const first=await upload();await db.query('UPDATE file_objects SET deleted_at=now() WHERE id=$1',[first.body.id]);await db.exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_restore CHECK (action <> 'file.restored')");await assert.rejects(upload());assert.deepEqual(objects.get(key),bytes);assert.deepEqual(deletions,[]);});
test('fake S3: concurrent row prevents deletion after rollback',async()=>{await db.exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK (action <> 'file.uploaded')");beforeConnection=async n=>{if(n===2)await db.query('INSERT INTO file_objects(id,tenant_id,original_name,storage_key,malware_status) VALUES($1,$2,$3,$4,$5)',['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',tenant,'qa-concurrent.pdf',key,'clean'])};await assert.rejects(upload());assert.deepEqual(objects.get(key),bytes);assert.deepEqual(deletions,[]);});
test('fake S3: cleanup database failure does not replace the original transaction error',async()=>{await db.exec("ALTER TABLE audit_log ADD CONSTRAINT qa_reject_upload CHECK (action <> 'file.uploaded')");beforeConnection=async n=>{if(n===2)throw new Error('QA cleanup database unavailable')};await assert.rejects(upload(),error=>error.message.includes('qa_reject_upload'));assert.equal(objects.has(key),true);assert.deepEqual(deletions,[]);});
