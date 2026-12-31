import test,{mock} from 'node:test';
import assert from 'node:assert/strict';
import { createHash,randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { S3Client,GetObjectCommand } from '@aws-sdk/client-s3';

// The provider below is simulated. No physical objects are created, altered or deleted.
process.env.FILE_STORAGE='s3';process.env.AWS_S3_BUCKET='qa-ficticio';process.env.AWS_EC2_METADATA_DISABLED='true';
const {pool,withTenant}=await import('../db.js');
const {createSubscriptionRequest,transitionSubscriptionRequest,processDueSubscriptionRequests}=await import('../subscriptions.js');

test('S3 simulado: fallar cerrado antes de programar y ejecutar, con reintento y guardado parcial',async()=>{
 const db=new PGlite(),tenant=randomUUID(),platform=randomUUID(),other=randomUUID(),requester=randomUUID(),approver=randomUUID();
 const now=new Date(),issuedAt=new Date(now.getTime()-86400000).toISOString().slice(0,10),acceptedAt=new Date(now.getTime()-3600000).toISOString();
 const payloads=new Map(),keys={};let providerState='ok',calls=0;
 const s3Mock=mock.method(S3Client.prototype,'send',async command=>{
  assert.ok(command instanceof GetObjectCommand);assert.equal(command.input.Bucket,'qa-ficticio');calls++;
  if(providerState==='missing'||providerState==='missingQuote'&&command.input.Key===keys.quote)throw Object.assign(new Error('private object key'),{name:'NoSuchKey'});
  if(providerState==='temporary')throw Object.assign(new Error('private object key'),{name:'AccessDenied'});
  const original=payloads.get(command.input.Key);assert.ok(original);
  const bytes=providerState==='altered'||providerState==='alteredQuote'&&command.input.Key===keys.quote?Buffer.alloc(original.length,120):original;
  return {ContentLength:bytes.length,Body:Readable.from([bytes])};
 });
 let queue=Promise.resolve();
 const poolMock=mock.method(pool,'connect',async()=>{const previous=queue;let release;queue=new Promise(resolve=>{release=resolve;});await previous;return{query:(sql,args)=>db.query(sql,args),release};});
 try {
  for(const file of (await fs.readdir('database/postgres')).filter(f=>/^\d+.*\.sql$/.test(f)).sort())
   await db.exec((await fs.readFile(`database/postgres/${file}`,'utf8')).replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/g,''));
  await db.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin) VALUES($1,'physical-qa','Empresa QA','90.000.002-2','qa@example.test','active',false),($2,'physical-platform','Plataforma QA','90.000.003-3','global@example.test','active',true),($3,'physical-other','Otra QA','90.000.004-4','other@example.test','active',false)",[tenant,platform,other]);
  await db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$3,'qa@example.test','Solicitante QA','client_admin'),($2,$4,'global@example.test','Aprobador QA','domian_admin')",[requester,approver,tenant,platform]);
  await db.query("INSERT INTO tenant_module_state(tenant_id,module_key,data) VALUES($1,'trabajadores','[]')",[tenant]);
  const tx=fn=>withTenant(tenant,fn);
  const request=await tx(client=>createSubscriptionRequest(client,{tenantId:tenant,userId:requester,input:{type:'INITIAL',planCode:'LA_UNION',reason:'Solicitud QA ficticia',idempotencyKey:'qa-s3-integridad-629'},now}));
  const docs={};
  for(const kind of ['quote','purchaseOrder','invoice']){
   const bytes=Buffer.from(`%PDF-1.4 Documento QA ${kind}`),key=`qa/${randomUUID()}`,id=randomUUID(),sha=createHash('sha256').update(bytes).digest('hex');
   payloads.set(key,bytes);keys[kind]=key;
   await db.query("INSERT INTO file_objects(id,tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,$3,'subscription_document',$4,'qa.pdf','application/pdf',$5,'s3',$6,$7,'clean')",[id,tenant,requester,request.id,bytes.length,key,sha]);
   await db.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id,linked_by) VALUES($1,$2,$3,$4)',[tenant,request.id,id,approver]);
   docs[kind]={number:`QA-${kind}`,fileId:id,netAmount:request.proposal.monthlyNetPrice,issuedAt,status:kind==='quote'?'ACCEPTED':'ISSUED',responsible:'Responsable QA',...(kind==='quote'?{acceptedAt}:{})};
  }
  const transition=(action,extra={})=>tx(client=>transitionSubscriptionRequest(client,{tenantId:tenant,requestId:request.id,userId:approver,input:{action,reason:'Revisión ficticia QA',...extra},now}));
  await transition('review');await transition('approve');
  assert.equal((await transition('documents',{documents:{quote:docs.quote}})).status,'APPROVED');
  // Saving another document must also check the quote retained from the prior save.
  providerState='missingQuote';
  await assert.rejects(()=>transition('documents',{documents:{purchaseOrder:docs.purchaseOrder}}),{code:'SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE',status:409});
  providerState='alteredQuote';
  await assert.rejects(()=>transition('documents',{documents:{purchaseOrder:docs.purchaseOrder}}),{code:'SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE',status:409});
  assert.equal((await db.query('SELECT documents FROM subscription_requests WHERE id=$1',[request.id])).rows[0].documents.purchaseOrder,undefined);
  providerState='ok';
  assert.equal((await transition('documents',{documents:{purchaseOrder:docs.purchaseOrder}})).status,'APPROVED');
  providerState='missing';
  await assert.rejects(()=>transition('documents',{documents:{quote:docs.quote}}),{code:'SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE',status:409});
  await assert.rejects(()=>transition('schedule',{effectiveAt:now.toISOString(),documents:docs}),{code:'SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE',status:409});
  providerState='altered';
  await assert.rejects(()=>transition('schedule',{effectiveAt:now.toISOString(),documents:docs}),{code:'SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE',status:409});
  providerState='temporary';
  await assert.rejects(()=>transition('schedule',{effectiveAt:now.toISOString(),documents:docs}),error=>error.code==='SUBSCRIPTION_DOCUMENT_VERIFICATION_UNAVAILABLE'&&error.status===503&&!error.message.includes('private object key'));
  assert.equal((await db.query('SELECT status FROM subscription_requests WHERE id=$1',[request.id])).rows[0].status,'APPROVED');
  providerState='ok';
  const readsBeforeSchedule=calls;
  assert.equal((await transition('schedule',{effectiveAt:now.toISOString(),documents:docs})).status,'SCHEDULED');
  assert.equal(calls-readsBeforeSchedule,3,'each of the three documents is read only once when scheduling');
  providerState='missing';
  await assert.rejects(()=>transition('execute'),{code:'SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE',status:409});
  assert.equal((await db.query('SELECT count(*)::int n FROM subscription_contracts WHERE tenant_id=$1',[tenant])).rows[0].n,0);
  assert.deepEqual(await processDueSubscriptionRequests(tenant,{now}),{executed:0,failed:1});
  const failed=(await db.query('SELECT status,last_error FROM subscription_requests WHERE id=$1',[request.id])).rows[0];
  assert.equal(failed.status,'EXECUTION_FAILED');assert.equal(failed.last_error,'SUBSCRIPTION_DOCUMENT_PHYSICAL_UNAVAILABLE');
  providerState='ok';assert.equal((await transition('execute')).status,'EXECUTED');
  assert.ok(calls>0);
 } finally {poolMock.mock.restore();s3Mock.mock.restore();await db.close();}
});
