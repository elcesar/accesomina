import test,{after} from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';

// The HTTP fixture imports a frozen configuration: isolate local files before
// loading it, and do not register the fixture's unrelated test cases here.
const uploadDir=await fs.mkdtemp(path.join(os.tmpdir(),'nexo-629-docs-'));
process.env.LOCAL_UPLOAD_DIR=uploadDir;
process.env.FILE_STORAGE='local';
const previousMode=process.env.SUBSCRIPTIONS_FIXTURE_SERVER;
process.env.SUBSCRIPTIONS_FIXTURE_SERVER='1';
const { createSubscriptionQaApp }=await import('./subscriptions-http.test.js');
if(previousMode===undefined)delete process.env.SUBSCRIPTIONS_FIXTURE_SERVER;else process.env.SUBSCRIPTIONS_FIXTURE_SERVER=previousMode;
after(async()=>{await fs.rm(uploadDir,{recursive:true,force:true});});

test('scheduled legacy documents remain blocked until exact historical bytes are uploaded and verified',async()=>{
 const f=await createSubscriptionQaApp();
 const api=async (p,account,method='GET',body)=>{const res=await fetch(`${f.base}/api${p}`,{method,headers:{'x-qa-account':account,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return {status:res.status,body:await res.json()}};
 try{
  const catalog=await api('/subscriptions/admin/catalog','global');const plan=catalog.body.plans.find(x=>x.code==='LA_UNION'&&x.state==='PUBLISHED'&&x.active);
  const created=await api('/tenants','global','POST',{companyName:'Revisión QA Ficticia',rut:'77.777.778-5',adminName:'Responsable QA',email:'review.qa@example.test',phone:'+56912345678',initialPlan:{planCode:'LA_UNION',versionId:plan.versionId,packages:[]}});
  assert.equal(created.status,201);const tenant=created.body.tenant.id,request=created.body.initialPlan.request.id,documents={};
  const issuedAt=new Date(Date.now()-86400000).toISOString().slice(0,10),acceptedAt=new Date(Date.now()-3600000).toISOString();
  const payloads={},fileIds={};
  for(const kind of ['quote','purchaseOrder','invoice']) {
   const bytes=Buffer.from(`%PDF-1.4\nQA historical ${kind}`),sha=crypto.createHash('sha256').update(bytes).digest('hex');
   const key=`tenants/${tenant}/objects/${sha}`,file=crypto.randomUUID();payloads[kind]=bytes;fileIds[kind]=file;
   await fs.mkdir(path.dirname(path.join(process.env.LOCAL_UPLOAD_DIR,key)),{recursive:true});
   await fs.writeFile(path.join(process.env.LOCAL_UPLOAD_DIR,key),bytes);
   await f.db.query("INSERT INTO file_objects(id,tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,$3,'subscription_document',$4,'qa.pdf','application/pdf',$5,'local',$6,$7,'clean')",[file,tenant,created.body.user.id,request,bytes.length,key,sha]);
   documents[kind]={number:`QA-${kind}`,...(kind==='invoice'?{url:`/api/files/${file}`}:{fileId:file}),netAmount:1000,issuedAt,status:kind==='quote'?'ACCEPTED':'ISSUED',responsible:'Persona QA',...(kind==='quote'?{acceptedAt}:{})};
  }
  const requestPath=`/subscriptions/admin/companies/${tenant}/requests/${request}`;
  assert.equal((await api(requestPath,'approver','PATCH',{action:'review',reason:'Revisión de QA'})).status,200);
  assert.equal((await api(requestPath,'approver','PATCH',{action:'approve',reason:'Aprobación de QA'})).status,200);
  for(const action of ['documents','schedule']) {
   const blocked=await api(requestPath,'approver','PATCH',{action,reason:'Documentación QA',documents,...(action==='schedule'?{effectiveAt:new Date(Date.now()-1000).toISOString()}:{})});
   assert.equal(blocked.status,409);assert.equal(blocked.body.error,'SUBSCRIPTION_DOCUMENT_LINK_REQUIRED');
  }
  // Simulate a row programmed before rollout, including an URL-only legacy file.
  await f.db.query("UPDATE subscription_requests SET status='SCHEDULED',documents=$2::jsonb,effective_at=$3,approved_by=$4 WHERE id=$1",[request,JSON.stringify(documents),new Date(Date.now()-1000).toISOString(),created.body.user.id]);
  let result=await api(requestPath,'global','PATCH',{action:'execute',reason:'Revisión de QA'});
  assert.equal(result.status,409);assert.equal(result.body.error,'SUBSCRIPTION_DOCUMENT_LINK_REQUIRED');
  const upload=async(kind,bytes,account='global')=>{const form=new FormData();form.append('file',new Blob([bytes],{type:'application/pdf'}),'qa.pdf');form.append('entityType','subscription_document');form.append('entityId',request);form.append('documentKind',kind);const res=await fetch(`${f.base}/api/subscriptions/admin/companies/${tenant}/documents`,{method:'POST',headers:{'x-qa-account':account},body:form});return{status:res.status,body:await res.json()}};
  assert.equal((await upload('quote',Buffer.from('%PDF-1.4 changed'))).status,409);
  assert.equal((await upload('quote',payloads.quote,'admin')).status,403);
  for(const kind of Object.keys(documents)){const response=await upload(kind,payloads[kind]);assert.equal(response.status,200,kind);assert.equal(response.body.id,fileIds[kind]);}
  assert.equal((await f.db.query('SELECT count(*)::int n FROM subscription_document_links WHERE tenant_id=$1 AND request_id=$2',[tenant,request])).rows[0].n,3);
  result=await api(requestPath,'global','PATCH',{action:'execute',reason:'Revisión de QA completa'});
  assert.equal(result.status,200);assert.equal(result.body.status,'EXECUTED');
 }finally{await f.close();}
});

test('an old file ID cannot cross requests until the same bytes are newly uploaded for the target request',async()=>{
 const f=await createSubscriptionQaApp();
 const api=async(p,method='GET',body,account='global')=>{const res=await fetch(`${f.base}/api${p}`,{method,headers:{'x-qa-account':account,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:res.status,body:await res.json()}};
 try {
  const catalog=await api('/subscriptions/admin/catalog');const plan=catalog.body.plans.find(x=>x.code==='LA_UNION'&&x.state==='PUBLISHED'&&x.active);
  const created=await api('/tenants','POST',{companyName:'Asociación QA Ficticia',rut:'77.777.778-5',adminName:'Responsable QA',email:'association.qa@example.test',phone:'+56912345678',initialPlan:{planCode:'LA_UNION',versionId:plan.versionId,packages:[]}});
  assert.equal(created.status,201);const tenant=created.body.tenant.id,oldRequest=created.body.initialPlan.request.id,base=`/subscriptions/admin/companies/${tenant}`;
  const bytes=Buffer.from('%PDF-1.4\nQA mismo contenido'),upload=async requestId=>{const form=new FormData();form.append('file',new Blob([bytes],{type:'application/pdf'}),'qa.pdf');form.append('entityType','subscription_document');form.append('entityId',requestId);const r=await fetch(`${f.base}/api${base}/documents`,{method:'POST',headers:{'x-qa-account':'global'},body:form});return{status:r.status,body:await r.json()}};
  const oldFile=await upload(oldRequest);assert.equal(oldFile.status,201);
  assert.equal((await api(`${base}/requests/${oldRequest}`,'PATCH',{action:'cancel',reason:'Solicitud QA cancelada'})).status,200);
  const next=await api(`${base}/requests`,'POST',{type:'INITIAL',planCode:'LA_UNION',versionId:plan.versionId,packages:[],reason:'Nueva solicitud QA',idempotencyKey:'request-association-qa'});
  assert.equal(next.status,201);const newRequest=next.body.id,newPath=`${base}/requests/${newRequest}`;
  const doc={number:'QA-COT',fileId:oldFile.body.id,netAmount:1000,issuedAt:new Date(Date.now()-86400000).toISOString().slice(0,10),status:'ACCEPTED',responsible:'Responsable QA',acceptedAt:new Date(Date.now()-3600000).toISOString()};
  let saved=await api(newPath,'PATCH',{action:'documents',reason:'Documento QA',documents:{quote:doc}});
  assert.equal(saved.status,409);assert.equal(saved.body.error,'SUBSCRIPTION_DOCUMENT_LINK_REQUIRED');
  // An active metadata row must not authorize a new link when its physical
  // object is absent, corrupted, or inconsistent with the presented bytes.
  const stored=(await f.db.query('SELECT storage_key,sha256,byte_size FROM file_objects WHERE tenant_id=$1 AND id=$2',[tenant,oldFile.body.id])).rows[0];
  const target=path.join(uploadDir,stored.storage_key);
  const assertNoLink=async()=>{
   assert.equal((await f.db.query('SELECT count(*)::int n FROM subscription_document_links WHERE tenant_id=$1 AND request_id=$2',[tenant,newRequest])).rows[0].n,0);
   assert.equal((await f.db.query('SELECT count(*)::int n FROM file_upload_intents WHERE tenant_id=$1 AND storage_key=$2 AND state=\'pending\'',[tenant,stored.storage_key])).rows[0].n,0);
   assert.equal((await f.db.query("SELECT count(*)::int n FROM audit_log WHERE tenant_id=$1 AND action='subscription.document.upload_linked' AND new_value->>'requestId'=$2",[tenant,newRequest])).rows[0].n,0);
  };
  await fs.rm(target);
  let denied=await upload(newRequest);assert.equal(denied.status,409);assert.equal(denied.body.error,'SUBSCRIPTION_DOCUMENT_UNAVAILABLE');
  await assertNoLink();await assert.rejects(()=>fs.stat(target),{code:'ENOENT'});
  const corrupt=Buffer.from(bytes);corrupt[corrupt.length-1]^=1;
  await fs.writeFile(target,corrupt);
  denied=await upload(newRequest);assert.equal(denied.status,409);assert.equal(denied.body.error,'SUBSCRIPTION_DOCUMENT_UNAVAILABLE');
  await assertNoLink();assert.deepEqual(await fs.readFile(target),corrupt);
  await fs.writeFile(target,bytes);
  await f.db.query('UPDATE file_objects SET byte_size=$3 WHERE tenant_id=$1 AND id=$2',[tenant,oldFile.body.id,bytes.length+1]);
  denied=await upload(newRequest);assert.equal(denied.status,409);assert.equal(denied.body.error,'SUBSCRIPTION_DOCUMENT_UNAVAILABLE');
  await assertNoLink();assert.deepEqual(await fs.readFile(target),bytes);
  await f.db.query('UPDATE file_objects SET byte_size=$3 WHERE tenant_id=$1 AND id=$2',[tenant,oldFile.body.id,stored.byte_size]);
  const uploadedAgain=await upload(newRequest);assert.equal(uploadedAgain.status,200);assert.equal(uploadedAgain.body.id,oldFile.body.id);
  assert.equal((await upload(newRequest)).status,200);
  assert.equal((await f.db.query('SELECT count(*)::int n FROM subscription_document_links WHERE tenant_id=$1 AND file_id=$2',[tenant,oldFile.body.id])).rows[0].n,2);
  saved=await api(newPath,'PATCH',{action:'documents',reason:'Documento QA',documents:{quote:doc}});assert.equal(saved.status,200);
 } finally {await f.close()}
});
