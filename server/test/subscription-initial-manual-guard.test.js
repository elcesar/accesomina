import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { runSubscriptionNotificationTick } from '../subscription-notifications.js';
import { processDueSubscriptionRequests, executeSubscriptionRequest } from '../subscriptions.js';
import { withTenant } from '../db.js';

// Import only the fixture: do not register or run its unrelated test cases.
const previousFixtureMode=process.env.SUBSCRIPTIONS_FIXTURE_SERVER;
process.env.SUBSCRIPTIONS_FIXTURE_SERVER='1';
const { createSubscriptionQaApp, QA_IDS }=await import('./subscriptions-http.test.js');
if(previousFixtureMode===undefined)delete process.env.SUBSCRIPTIONS_FIXTURE_SERVER;else process.env.SUBSCRIPTIONS_FIXTURE_SERVER=previousFixtureMode;

test('pending initial cannot execute automatically; authorized manual execution delivers the mocked invitation and active upgrades still process',async()=>{
 const f=await createSubscriptionQaApp();
 const api=async(path,method='GET',body,account='global')=>{const r=await fetch(`${f.base}/api${path}`,{method,headers:{'x-qa-account':account,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});return{status:r.status,body:await r.json()}};
 try {
  const catalog=await api('/subscriptions/admin/catalog');const plan=catalog.body.plans.find(p=>p.code==='LA_UNION'&&p.state==='PUBLISHED'&&p.active);
  const seed=async(companyName,rut,email)=>{
   const out=await api('/tenants','POST',{companyName,rut,adminName:'Responsable ficticio QA',email,phone:'+56912345678',initialPlan:{planCode:'LA_UNION',versionId:plan.versionId,packages:[]}});
   assert.equal(out.status,201);const tenant=out.body.tenant.id,request=out.body.initialPlan.request.id,docs={},amount=out.body.initialPlan.request.proposal.monthlyNetPrice,now=Date.now();
   for(const kind of ['quote','purchaseOrder','invoice']){
    const id=crypto.randomUUID();
    await f.db.query("INSERT INTO file_objects(id,tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,$3,'subscription_document',$4,'ficticio.pdf','application/pdf',1,'local',$5,'fixture','clean')",[id,tenant,out.body.user.id,request,`qa/${tenant}/${kind}`]);
    await f.db.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id) VALUES($1,$2,$3)',[tenant,request,id]);
    docs[kind]={number:`QA-${kind}`,fileId:id,netAmount:amount,issuedAt:new Date(now-86400000).toISOString().slice(0,10),status:kind==='quote'?'ACCEPTED':'ISSUED',responsible:'Responsable QA',...(kind==='quote'?{acceptedAt:new Date(now-3600000).toISOString()}: {})};
   }
   await f.db.query("UPDATE subscription_requests SET status='SCHEDULED',documents=$2::jsonb,effective_at=$3,approved_by=$4 WHERE id=$1",[request,JSON.stringify(docs),new Date(now-1000).toISOString(),QA_IDS.approver]);
   return {tenant,request};
  };
  const scheduled=await seed('Empresa Programada QA','77.777.778-5','qa-scheduled@example.test');
  assert.equal(f.invitationDeliveries.length,0);
  const seen=[];await runSubscriptionNotificationTick({processTenant:async tenant=>{seen.push(tenant);await processDueSubscriptionRequests(tenant);}});
  assert.equal(seen.includes(scheduled.tenant),false);
  let current=(await f.db.query('SELECT t.status as tenant_status,r.status as request_status FROM tenants t JOIN subscription_requests r ON r.tenant_id=t.id WHERE r.id=$1',[scheduled.request])).rows[0];
  assert.deepEqual(current,{tenant_status:'pending',request_status:'SCHEDULED'});assert.equal(f.invitationDeliveries.length,0);
  assert.deepEqual(await processDueSubscriptionRequests(scheduled.tenant),{executed:0,failed:0});
  await assert.rejects(withTenant(scheduled.tenant,client=>executeSubscriptionRequest(client,{tenantId:scheduled.tenant,requestId:scheduled.request})),{code:'SUBSCRIPTION_INITIAL_MANUAL_REQUIRED'});
  await assert.rejects(withTenant(scheduled.tenant,client=>executeSubscriptionRequest(client,{tenantId:scheduled.tenant,requestId:scheduled.request,userId:QA_IDS.super})),{code:'SUBSCRIPTION_INITIAL_MANUAL_REQUIRED'});
  const denied=await api(`/subscriptions/admin/companies/${scheduled.tenant}/requests/${scheduled.request}`,'PATCH',{action:'execute',reason:'Intento sin permisos'},'admin');assert.equal(denied.status,403);
  const manual=await api(`/subscriptions/admin/companies/${scheduled.tenant}/requests/${scheduled.request}`,'PATCH',{action:'execute',reason:'Ejecución ficticia QA'});
  assert.equal(manual.status,200);assert.equal(manual.body.status,'EXECUTED');assert.equal(f.invitationDeliveries.length,1);
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM user_invitations WHERE tenant_id=$1',[scheduled.tenant])).rows[0].n,1);
  for(const action of ['subscription.changed','tenant.activated_by_initial_subscription']) {
   const audit=(await f.db.query('SELECT user_id FROM audit_log WHERE tenant_id=$1 AND action=$2',[scheduled.tenant,action])).rows[0];assert.equal(audit.user_id,QA_IDS.super);
  }
  const repeat=await api(`/subscriptions/admin/companies/${scheduled.tenant}/requests/${scheduled.request}`,'PATCH',{action:'execute',reason:'Repetir ejecución ficticia'});
  assert.equal(repeat.status,200);assert.equal(f.invitationDeliveries.length,1);
  const automatic=await seed('Empresa Job QA','77.777.780-7','qa-job@example.test');
  assert.deepEqual(await processDueSubscriptionRequests(automatic.tenant),{executed:0,failed:0});
  current=(await f.db.query('SELECT t.status as tenant_status,r.status as request_status FROM tenants t JOIN subscription_requests r ON r.tenant_id=t.id WHERE r.id=$1',[automatic.request])).rows[0];
  assert.deepEqual(current,{tenant_status:'pending',request_status:'SCHEDULED'});
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM user_invitations WHERE tenant_id=$1',[automatic.tenant])).rows[0].n,0);
  // An already-active company retains automatic processing of ordinary upgrades.
  const upgrade=await api(`/subscriptions/admin/companies/${QA_IDS.tenant}/requests`,'POST',{type:'UPGRADE',planCode:'LA_UNION',versionId:plan.versionId,packages:[],reason:'Mejora ficticia QA',idempotencyKey:'manual-guard-upgrade-qa'});
  assert.equal(upgrade.status,201);const req=upgrade.body,docs={},now=Date.now();
  for(const kind of ['quote','purchaseOrder','invoice']){
   const id=crypto.randomUUID();
   await f.db.query("INSERT INTO file_objects(id,tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,$3,'subscription_document',$4,'ficticio.pdf','application/pdf',1,'local',$5,'fixture','clean')",[id,QA_IDS.tenant,QA_IDS.admin,req.id,`qa/upgrade/${kind}`]);
   await f.db.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id) VALUES($1,$2,$3)',[QA_IDS.tenant,req.id,id]);
   docs[kind]={number:`QA-UP-${kind}`,fileId:id,netAmount:req.proposal.monthlyNetPrice,issuedAt:new Date(now-86400000).toISOString().slice(0,10),status:kind==='quote'?'ACCEPTED':'ISSUED',responsible:'Responsable QA',...(kind==='quote'?{acceptedAt:new Date(now-3600000).toISOString()}: {})};
  }
  await f.db.query("UPDATE subscription_requests SET status='SCHEDULED',documents=$2::jsonb,effective_at=$3,approved_by=$4 WHERE id=$1",[req.id,JSON.stringify(docs),new Date(now-1000).toISOString(),QA_IDS.approver]);
  assert.deepEqual(await processDueSubscriptionRequests(QA_IDS.tenant),{executed:1,failed:0});
  assert.equal((await f.db.query('SELECT status FROM subscription_requests WHERE id=$1',[req.id])).rows[0].status,'EXECUTED');
  assert.equal(f.invitationDeliveries.length,1);

 } finally { await f.close(); }
});
