import test, { mock } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PGlite } from '@electric-sql/pglite';
import { activateFreeSubscription, createSubscriptionRequest, getSubscriptionAuditPage, processDueSubscriptionRequests, transitionSubscriptionRequest } from '../subscriptions.js';
import { pool } from '../db.js';
import { recordSubscriptionDocumentLink } from '../subscription-document-links.js';

test('audita documentos sin revocar aprobación y atribuye la ejecución programada al sistema', async () => {
 const db = new PGlite();
 const tenant='11111111-1111-4111-8111-111111111111', global='22222222-2222-4222-8222-222222222222';
 const requester='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', approver='bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', scheduler='cccccccc-cccc-4ccc-8ccc-cccccccccccc';
 const now=new Date('2026-08-31T14:00:00Z');
 try {
  for(const name of (await fs.readdir('database/postgres')).filter(n=>/^\d+.*\.sql$/.test(n)).sort())
   await db.exec((await fs.readFile(`database/postgres/${name}`,'utf8')).replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/g,''));
  await db.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin) VALUES($1,'qa-tenant','Empresa QA','13.848.379-7','qa@example.test','active',false),($2,'qa-global','Nexo QA','90.000.001-1','global@example.test','active',true)",[tenant,global]);
  await db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$4,'qa@example.test','Solicitante QA','client_admin'),($2,$5,'approver@example.test','Aprobador QA','domian_admin'),($3,$5,'scheduler@example.test','Programador QA','domian_admin')",[requester,approver,scheduler,tenant,global]);
  await db.query("INSERT INTO tenant_module_state(tenant_id,module_key,data) VALUES($1,'trabajadores','[]')",[tenant]);
  await activateFreeSubscription(db,{tenantId:tenant,userId:requester,now});
  const req=await createSubscriptionRequest(db,{tenantId:tenant,userId:requester,input:{type:'UPGRADE',planCode:'LA_UNION',reason:'Solicitud ficticia',idempotencyKey:'qa-auditoria-r08'},now});
  const transition=(userId,input)=>transitionSubscriptionRequest(db,{tenantId:tenant,requestId:req.id,userId,input:{reason:'Validación QA',...input},now});
  await transition(approver,{action:'review'});
  await transition(approver,{action:'approve'});
  const docs={};
  for(const name of ['quote','purchaseOrder','invoice']){
   const file=(await db.query("INSERT INTO file_objects(tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,'subscription_document',$3,'qa.pdf','application/pdf',5,'local',$4,'qa','clean') RETURNING id",[tenant,scheduler,req.id,`qa/${name}`])).rows[0];
   assert.equal(await recordSubscriptionDocumentLink(db,{tenantId:tenant,requestId:req.id,fileId:file.id,userId:scheduler,documentKind:name}),true);
   docs[name]={number:`QA-${name}`,fileId:file.id,netAmount:req.proposal.monthlyNetPrice,issuedAt:'2026-08-31',status:name==='quote'?'ACCEPTED':'ISSUED',responsible:'Persona QA',observations:'Ficticio',...(name==='quote'?{acceptedAt:now.toISOString()}:{})};
  }
  const changed=await transition(scheduler,{action:'documents',documents:docs});
  assert.equal(changed.status,'APPROVED');
  const audit=(await db.query("SELECT old_value,new_value FROM audit_log WHERE action='subscription.request.documents' AND tenant_id=$1",[tenant])).rows[0];
  assert.ok(audit);assert.equal(audit.new_value.documents.quote.number,'QA-quote');
  assert.notEqual(audit.old_value.documents.quote?.number,'QA-quote');
  await transition(scheduler,{action:'schedule',effectiveAt:now.toISOString(),immediateChangeTerms:'Condiciones económicas ficticias QA'});
  let failNextExecution=false, pendingBeforeExecution=null;
  mock.method(pool,'connect',async()=>({query:async(sql,...args)=>{
   if(failNextExecution&&String(sql).includes('SELECT status,subscription_managed FROM tenants')){failNextExecution=false;throw Object.assign(new Error('QA simulated failure'),{code:'QA_FAILURE'});}
   const result=await db.query(sql,...args);
   if(pendingBeforeExecution&&String(sql).includes('SELECT r.id FROM subscription_requests r JOIN tenants')){
    const candidate=pendingBeforeExecution;pendingBeforeExecution=null;
    assert.equal(result.rows.length,1);
    await db.query("UPDATE tenants SET status='pending',subscription_managed=true WHERE id=$1",[candidate]);
   }
   return result;
  },release:()=>{}}));
  const processed=await processDueSubscriptionRequests(tenant,{now});
  assert.deepEqual(processed,{executed:1,failed:0});
  assert.deepEqual(await processDueSubscriptionRequests(tenant,{now}),{executed:0,failed:0});
  const event=(await db.query("SELECT user_id,new_value FROM audit_log WHERE action='subscription.changed' AND tenant_id=$1",[tenant])).rows[0];
  assert.equal(event.user_id,null);assert.equal(event.new_value.approvedBy,approver);assert.equal(event.new_value.scheduledBy,scheduler);
  const history=await getSubscriptionAuditPage(db,tenant);
  const execution=history.events.find(item=>item.action==='subscription.changed');
  assert.equal(execution.actorName,'Sistema');assert.equal(execution.newValue.approvedBy,approver);assert.equal(execution.newValue.scheduledBy,scheduler);
  assert.equal((await db.query('SELECT created_by FROM subscription_contracts WHERE tenant_id=$1 AND is_current',[tenant])).rows[0].created_by,null);
  // A failed scheduled attempt is not duplicated; the explicit manual retry
  // records its real actor, while preserving approval and scheduling actors.
  const second='33333333-3333-4333-8333-333333333333';
  await db.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin) VALUES($1,'qa-second','Otra QA','77.777.777-7','qa2@example.test','active',false)",[second]);
  await db.query("INSERT INTO tenant_module_state(tenant_id,module_key,data) VALUES($1,'trabajadores','[]')",[second]);
  const requester2='dddddddd-dddd-4ddd-8ddd-dddddddddddd';
  await db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$2,'qa2@example.test','Solicitante QA 2','client_admin')",[requester2,second]);
  await activateFreeSubscription(db,{tenantId:second,userId:requester2,now});
  const req2=await createSubscriptionRequest(db,{tenantId:second,userId:requester2,input:{type:'UPGRADE',planCode:'LA_UNION',reason:'Solicitud ficticia segunda',idempotencyKey:'qa-auditoria-r08-second'},now});
  const change2=(userId,input)=>transitionSubscriptionRequest(db,{tenantId:second,requestId:req2.id,userId,input:{reason:'Validación QA',...input},now});
  await change2(approver,{action:'review'});await change2(approver,{action:'approve'});
  const docs2={};
  for(const name of ['quote','purchaseOrder','invoice']){
   const file=(await db.query("INSERT INTO file_objects(tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,'subscription_document',$3,'qa.pdf','application/pdf',5,'local',$4,'qa','clean') RETURNING id",[second,scheduler,req2.id,`qa2/${name}`])).rows[0];
   assert.equal(await recordSubscriptionDocumentLink(db,{tenantId:second,requestId:req2.id,fileId:file.id,userId:scheduler,documentKind:name}),true);
   docs2[name]={number:`QA2-${name}`,fileId:file.id,netAmount:req2.proposal.monthlyNetPrice,issuedAt:'2026-08-31',status:name==='quote'?'ACCEPTED':'ISSUED',responsible:'Persona QA',observations:'Ficticio',...(name==='quote'?{acceptedAt:now.toISOString()}:{})};
  }
  await change2(scheduler,{action:'schedule',documents:docs2,effectiveAt:now.toISOString(),immediateChangeTerms:'Condiciones económicas ficticias QA'});
  failNextExecution=true;
  assert.deepEqual(await processDueSubscriptionRequests(second,{now}),{executed:0,failed:1});
  assert.equal((await db.query('SELECT status FROM subscription_requests WHERE id=$1',[req2.id])).rows[0].status,'EXECUTION_FAILED');
  await change2(approver,{action:'execute'});
  const manual=(await db.query("SELECT user_id,new_value FROM audit_log WHERE action='subscription.changed' AND tenant_id=$1",[second])).rows[0];
  assert.equal(manual.user_id,approver);assert.equal(manual.new_value.approvedBy,approver);assert.equal(manual.new_value.scheduledBy,scheduler);
  assert.equal((await db.query('SELECT created_by FROM subscription_contracts WHERE tenant_id=$1 AND is_current',[second])).rows[0].created_by,approver);

  // Model a stale candidate list: the tenant changes to pending after the job
  // selected an otherwise eligible INITIAL but before the locked execution.
  const third='44444444-4444-4444-8444-444444444444',requester3='eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee';
  await db.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin,subscription_managed) VALUES($1,'qa-third','Tercera QA','77.777.778-5','qa3@example.test','active',false,false)",[third]);
  await db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$2,'qa3@example.test','Solicitante QA 3','client_admin')",[requester3,third]);
  await db.query("INSERT INTO tenant_module_state(tenant_id,module_key,data) VALUES($1,'trabajadores','[]')",[third]);
  const req3=await createSubscriptionRequest(db,{tenantId:third,userId:requester3,input:{type:'INITIAL',planCode:'LA_UNION',reason:'Solicitud ficticia tercera',idempotencyKey:'qa-auditoria-r08-third'},now});
  await db.query("UPDATE subscription_requests SET status='SCHEDULED',effective_at=$2,approved_by=$3 WHERE id=$1",[req3.id,now.toISOString(),approver]);
  pendingBeforeExecution=third;
  assert.deepEqual(await processDueSubscriptionRequests(third,{now}),{executed:0,failed:0});
  assert.equal(pendingBeforeExecution,null);
  assert.deepEqual((await db.query('SELECT status,last_error FROM subscription_requests WHERE id=$1',[req3.id])).rows[0],{status:'SCHEDULED',last_error:null});
  assert.equal((await db.query('SELECT count(*)::int AS n FROM subscription_contracts WHERE tenant_id=$1',[third])).rows[0].n,0);

 } finally { mock.restoreAll(); await db.close(); }
});
