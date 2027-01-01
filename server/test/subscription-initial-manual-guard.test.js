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
  const suspended=await api(`/tenants/${scheduled.tenant}`,'PATCH',{status:'suspended'});
  assert.equal(suspended.status,200);assert.equal(suspended.body.canRestorePendingInitial,true);
  const listed=await api('/tenants');assert.equal(listed.status,200);assert.equal(listed.body.find(row=>row.id===scheduled.tenant).canRestorePendingInitial,true);
  const bypass=await api(`/tenants/${scheduled.tenant}`,'PATCH',{status:'active'});
  assert.equal(bypass.status,409);assert.equal(bypass.body.error,'SUBSCRIPTION_INITIAL_PENDING');
  assert.deepEqual(await processDueSubscriptionRequests(scheduled.tenant),{executed:0,failed:0});
  assert.equal((await api(`/tenants/${scheduled.tenant}`,'PATCH',{status:'pending'},'admin')).status,403);
  const restored=await api(`/tenants/${scheduled.tenant}`,'PATCH',{status:'pending'});assert.equal(restored.status,200);assert.equal(restored.body.status,'pending');assert.equal(restored.body.canRestorePendingInitial,false);
  assert.equal((await f.db.query("SELECT count(*)::int n FROM audit_log WHERE tenant_id=$1 AND action='tenant.pending'",[scheduled.tenant])).rows[0].n,1);
  assert.deepEqual(await processDueSubscriptionRequests(scheduled.tenant),{executed:0,failed:0});
  await assert.rejects(withTenant(scheduled.tenant,client=>executeSubscriptionRequest(client,{tenantId:scheduled.tenant,requestId:scheduled.request})),{code:'SUBSCRIPTION_INITIAL_MANUAL_REQUIRED'});
  await assert.rejects(withTenant(scheduled.tenant,client=>executeSubscriptionRequest(client,{tenantId:scheduled.tenant,requestId:scheduled.request,userId:QA_IDS.super})),{code:'SUBSCRIPTION_INITIAL_MANUAL_REQUIRED'});
  const denied=await api(`/subscriptions/admin/companies/${scheduled.tenant}/requests/${scheduled.request}`,'PATCH',{action:'execute',reason:'Intento sin permisos'},'admin');assert.equal(denied.status,403);
  const manual=await api(`/subscriptions/admin/companies/${scheduled.tenant}/requests/${scheduled.request}`,'PATCH',{action:'execute',reason:'Ejecución ficticia QA'});
  assert.equal(manual.status,200);assert.equal(manual.body.status,'EXECUTED');assert.equal(f.invitationDeliveries.length,1);
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM user_invitations WHERE tenant_id=$1',[scheduled.tenant])).rows[0].n,1);
  for(const action of ['subscription.changed','tenant.activated_by_initial_subscription']) {
   const audit=(await f.db.query('SELECT user_id,new_value FROM audit_log WHERE tenant_id=$1 AND action=$2',[scheduled.tenant,action])).rows[0];assert.equal(audit.user_id,QA_IDS.super);
   if(action==='subscription.changed')assert.equal(audit.new_value.approvedBy,QA_IDS.approver);
  }
  const repeat=await api(`/subscriptions/admin/companies/${scheduled.tenant}/requests/${scheduled.request}`,'PATCH',{action:'execute',reason:'Repetir ejecución ficticia'});
  assert.equal(repeat.status,200);assert.equal(f.invitationDeliveries.length,1);
  const automatic=await seed('Empresa Job QA','77.777.780-7','qa-job@example.test');
  assert.deepEqual(await processDueSubscriptionRequests(automatic.tenant),{executed:0,failed:0});
  // A historically misactivated managed company is also never processed.
  await f.db.query("UPDATE tenants SET status='active' WHERE id=$1",[automatic.tenant]);
  assert.deepEqual(await processDueSubscriptionRequests(automatic.tenant),{executed:0,failed:0});
  await assert.rejects(withTenant(automatic.tenant,client=>executeSubscriptionRequest(client,{tenantId:automatic.tenant,requestId:automatic.request,userId:QA_IDS.super,executionOrigin:'manual'})),{code:'SUBSCRIPTION_INITIAL_MANUAL_REQUIRED'});
  assert.equal((await api(`/tenants/${automatic.tenant}`,'PATCH',{status:'suspended'})).status,200);
  assert.equal((await api(`/tenants/${automatic.tenant}`,'PATCH',{status:'pending'})).status,200);
  current=(await f.db.query('SELECT t.status as tenant_status,r.status as request_status FROM tenants t JOIN subscription_requests r ON r.tenant_id=t.id WHERE r.id=$1',[automatic.request])).rows[0];
  assert.deepEqual(current,{tenant_status:'pending',request_status:'SCHEDULED'});
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM user_invitations WHERE tenant_id=$1',[automatic.tenant])).rows[0].n,0);
  // Missing or inactive client administrator must roll back the whole activation.
  await f.db.query("UPDATE app_users SET active=false WHERE tenant_id=$1 AND role='client_admin'",[automatic.tenant]);
  const noAdmin=await api(`/subscriptions/admin/companies/${automatic.tenant}/requests/${automatic.request}`,'PATCH',{action:'execute',reason:'Ejecución ficticia QA'});
  assert.equal(noAdmin.status,409);assert.equal(noAdmin.body.error,'SUBSCRIPTION_INITIAL_ADMIN_REQUIRED');
  assert.deepEqual((await f.db.query('SELECT t.status as tenant_status,r.status as request_status FROM tenants t JOIN subscription_requests r ON r.tenant_id=t.id WHERE r.id=$1',[automatic.request])).rows[0],{tenant_status:'pending',request_status:'SCHEDULED'});
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM subscription_contracts WHERE tenant_id=$1',[automatic.tenant])).rows[0].n,0);
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM user_invitations WHERE tenant_id=$1',[automatic.tenant])).rows[0].n,0);
  assert.equal((await f.db.query("SELECT count(*)::int AS n FROM audit_log WHERE tenant_id=$1 AND action IN ('subscription.changed','tenant.activated_by_initial_subscription')",[automatic.tenant])).rows[0].n,0);
  assert.equal(f.invitationDeliveries.length,1);
  await f.db.query("UPDATE app_users SET active=true,role='consulta' WHERE tenant_id=$1 AND role='client_admin'",[automatic.tenant]);
  const noAdminRole=await api(`/subscriptions/admin/companies/${automatic.tenant}/requests/${automatic.request}`,'PATCH',{action:'execute',reason:'Ejecución sin administrador QA'});
  assert.equal(noAdminRole.status,409);assert.equal(noAdminRole.body.error,'SUBSCRIPTION_INITIAL_ADMIN_REQUIRED');
  assert.equal((await f.db.query('SELECT status FROM tenants WHERE id=$1',[automatic.tenant])).rows[0].status,'pending');
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM user_invitations WHERE tenant_id=$1',[automatic.tenant])).rows[0].n,0);assert.equal(f.invitationDeliveries.length,1);
  await f.db.query("UPDATE app_users SET role='client_admin',email='invalido' WHERE tenant_id=$1 AND role='consulta'",[automatic.tenant]);
  const badEmail=await api(`/subscriptions/admin/companies/${automatic.tenant}/requests/${automatic.request}`,'PATCH',{action:'execute',reason:'Ejecución ficticia QA'});
  assert.equal(badEmail.status,409);assert.equal(badEmail.body.error,'SUBSCRIPTION_INITIAL_ADMIN_REQUIRED');
  assert.equal((await f.db.query('SELECT status FROM tenants WHERE id=$1',[automatic.tenant])).rows[0].status,'pending');
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM subscription_contracts WHERE tenant_id=$1',[automatic.tenant])).rows[0].n,0);
  assert.equal((await f.db.query('SELECT count(*)::int AS n FROM user_invitations WHERE tenant_id=$1',[automatic.tenant])).rows[0].n,0);assert.equal(f.invitationDeliveries.length,1);
  await f.db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role,active) VALUES($1,$2,'segundo.qa@example.test','Segundo administrador QA','client_admin',true)",[crypto.randomUUID(),automatic.tenant]);
  const repaired=await api(`/subscriptions/admin/companies/${automatic.tenant}/requests/${automatic.request}`,'PATCH',{action:'execute',reason:'Ejecución tras regularización QA'});
  assert.equal(repaired.status,200);assert.equal(repaired.body.status,'EXECUTED');assert.equal(f.invitationDeliveries.length,2);
  // A cancelled INITIAL in the history must not prevent reactivation of an existing contract.
  const historicalId=crypto.randomUUID();
  await f.db.query("INSERT INTO subscription_requests(id,tenant_id,type,status,target_plan_version_id,proposal,reason,idempotency_key,payload_hash) VALUES($1,$2,'INITIAL','CANCELLED',$3,'{}','Historia QA','manual-guard-historical','qa')",[historicalId,QA_IDS.tenant,plan.versionId]);
  const currentContract=(await f.db.query('SELECT id FROM subscription_contracts WHERE tenant_id=$1 AND is_current',[QA_IDS.tenant])).rows[0].id;
  assert.equal((await api(`/tenants/${QA_IDS.tenant}`,'PATCH',{status:'suspended'})).status,200);
  const companyList=await api('/tenants');assert.equal(companyList.body.find(row=>row.id===QA_IDS.tenant).canRestorePendingInitial,false);
  assert.equal(companyList.body.find(row=>row.id===QA_IDS.tenant).initialSubscriptionHasCurrentContract,true);
  assert.equal((await api(`/tenants/${QA_IDS.tenant}`,'PATCH',{status:'pending'})).status,409);
  assert.equal((await api(`/tenants/${QA_IDS.tenant}`,'PATCH',{status:'active'})).status,200);
  assert.equal((await f.db.query('SELECT id FROM subscription_contracts WHERE tenant_id=$1 AND is_current',[QA_IDS.tenant])).rows[0].id,currentContract);
  // A terminal initial is not resumable. Starting a new initial leaves the
  // company suspended until an authorized administrator explicitly restores it.
  for (const [terminal,rut] of [['CANCELLED','77.777.781-5'],['REJECTED','77.777.782-3']]) {
   const prior=await seed(`Empresa terminal ${terminal} QA`,rut,`qa-${terminal.toLowerCase()}@example.test`);
   assert.equal((await api(`/tenants/${prior.tenant}`,'PATCH',{status:'suspended'})).status,200);
   await f.db.query('UPDATE subscription_requests SET status=$2 WHERE id=$1',[prior.request,terminal]);
   const before=await api('/tenants');
   assert.equal(before.body.find(row=>row.id===prior.tenant).canRestorePendingInitial,false);
   assert.equal((await api(`/tenants/${prior.tenant}`,'PATCH',{status:'pending'})).status,409);
   assert.equal((await api(`/tenants/${prior.tenant}`,'PATCH',{status:'active'})).status,409);
   const replacement=await api(`/subscriptions/admin/companies/${prior.tenant}/requests`,'POST',{type:'INITIAL',planCode:'LA_UNION',versionId:plan.versionId,packages:[],reason:'Nueva solicitud ficticia QA',idempotencyKey:`manual-guard-replace-${terminal.toLowerCase()}`});
   assert.equal(replacement.status,201);
   const after=await api('/tenants');
   assert.equal(after.body.find(row=>row.id===prior.tenant).canRestorePendingInitial,true);
   assert.equal((await api(`/tenants/${prior.tenant}`,'PATCH',{status:'pending'})).status,200);
   assert.equal((await f.db.query('SELECT count(*)::int AS n FROM user_invitations WHERE tenant_id=$1',[prior.tenant])).rows[0].n,0);
  }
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
  assert.equal(f.invitationDeliveries.length,2);
  const upgradeAudit=(await f.db.query("SELECT user_id,new_value FROM audit_log WHERE tenant_id=$1 AND action='subscription.changed' AND entity_id=$2",[QA_IDS.tenant,req.id])).rows[0];
  assert.equal(upgradeAudit.user_id,null);assert.equal(upgradeAudit.new_value.approvedBy,QA_IDS.approver);

 } finally { await f.close(); }
});
