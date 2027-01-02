import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { recordSubscriptionDocumentLink, hasSubscriptionDocumentLink } from '../subscription-document-links.js';

test('upload links are idempotent and tenant scoped, with strict historical review',async()=>{
 const db=new PGlite();const tenant=crypto.randomUUID(),other=crypto.randomUUID(),a=crypto.randomUUID(),b=crypto.randomUUID(),foreign=crypto.randomUUID(),file=crypto.randomUUID(),otherFile=crypto.randomUUID();
 try {
  for(const name of (await fs.readdir('database/postgres')).filter(n=>/^\d+.*\.sql$/.test(n)).sort())
   await db.exec((await fs.readFile(`database/postgres/${name}`,'utf8')).replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/g,''));
  await db.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin) VALUES($1,'qa-assoc','Empresa A','90.000.001-9','a@example.test','pending',false),($2,'qa-other','Empresa B','90.000.002-7','b@example.test','active',false)",[tenant,other]);
  const plan=(await db.query("SELECT id FROM subscription_plan_versions WHERE code='LA_UNION' LIMIT 1")).rows[0].id;
  for(const [id,t] of [[a,tenant],[b,tenant],[foreign,other]])await db.query("INSERT INTO subscription_requests(id,tenant_id,type,status,target_plan_version_id,proposal,reason,idempotency_key,payload_hash) VALUES($1,$2,'INITIAL','REQUESTED',$3,'{}','QA test',$4,'qa')",[id,t,plan,`qa-${id}`]);
  for(const [id,key] of [[file,'qa/file-one'],[otherFile,'qa/file-two']])await db.query("INSERT INTO file_objects(id,tenant_id,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,'subscription_document',$3,'qa.pdf','application/pdf',1,'local',$4,'qa','clean')",[id,tenant,a,key]);
  const link=(requestId,tenantId=tenant,fileId=file)=>recordSubscriptionDocumentLink(db,{tenantId,requestId,fileId,userId:null});
  assert.equal(await link(a),true);assert.equal(await link(a),false);
  assert.equal(await hasSubscriptionDocumentLink(db,{tenantId:tenant,requestId:b,fileId:file}),false);
  assert.equal(await link(b),true); // technical helper is called only by an actual authorized upload
  await assert.rejects(link(foreign),{code:'SUBSCRIPTION_DOCUMENT_REQUEST_UNAVAILABLE'});
  await assert.rejects(link(foreign,other),{code:'SUBSCRIPTION_DOCUMENT_UNAVAILABLE'});
  await assert.rejects(db.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id) VALUES($1,$2,$3)',[tenant,foreign,file]));
  await db.query("UPDATE subscription_requests SET status='SCHEDULED',documents=$2::jsonb WHERE id=$1",[a,JSON.stringify({quote:{fileId:file}})]);
  await assert.rejects(link(a,tenant,otherFile),{code:'SUBSCRIPTION_REVIEW_FILE_MISMATCH'});
 } finally {await db.close()}
});
