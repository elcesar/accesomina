import test,{beforeEach,afterEach,after} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {withTenant} from '../db.js';
import { createSubscriptionFixtureFile,cleanupSubscriptionFixtureFiles } from './subscription-document-fixtures.js';
import {activateInitialSubscription,calendarMonthsAfter,getSubscriptionSummary,recommendSubscription} from '../subscriptions.js';

// Real HTTP routers, all migrations and an isolated PostgreSQL engine. This
// reuses the test fixture without registering its own cases a second time.
const previousMode=process.env.SUBSCRIPTIONS_FIXTURE_SERVER;
process.env.SUBSCRIPTIONS_FIXTURE_SERVER='1';
const {createSubscriptionQaApp,QA_IDS}=await import('./subscriptions-http.test.js');
if(previousMode===undefined)delete process.env.SUBSCRIPTIONS_FIXTURE_SERVER;else process.env.SUBSCRIPTIONS_FIXTURE_SERVER=previousMode;
let fixture,reviewerId,sequence=0;
beforeEach(async()=>{
 fixture=await createSubscriptionQaApp();reviewerId=randomUUID();
 await fixture.db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$2,'reviewer@example.test','Revisor QA','domian_admin')",[reviewerId,QA_IDS.global]);
 fixture.accounts.reviewer={...fixture.accounts.global,userId:reviewerId};
});
afterEach(async()=>{await fixture?.close();});
after(async()=>{await cleanupSubscriptionFixtureFiles();});
async function api(path,{account='global',method='GET',body}={}){
 const response=await fetch(`${fixture.base}/api${path}`,{method,headers:{'x-qa-account':account,'x-forwarded-for':`198.51.100.${++sequence%250+1}`,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
 return {status:response.status,body:await response.json()};
}
// #341: public offers are deliberately unavailable. Operational tests use the authenticated catalogue.
async function catalog(){const result=await api('/subscription/catalog',{account:'legacy'});assert.equal(result.status,200);return result.body;}
async function adminCatalog(){const result=await api('/subscriptions/admin/catalog');assert.equal(result.status,200);return result.body;}
async function publish(kind,code,fields={}){
 const result=await api('/subscriptions/admin/catalog',{method:'POST',body:{kind,code,action:'publish',...fields}});
 assert.equal(result.status,201,JSON.stringify(result.body));return result.body;
}
async function stageCompleteCatalog(){
 const existing=await adminCatalog(),entries=[];
 const old=(kind,code)=>existing[kind==='plan'?'plans':'packages'].find(p=>p.code===code&&p.state==='PUBLISHED');
 async function stage(kind,code,values){
  const previous=old(kind,code);
  const result=await api('/subscriptions/admin/catalog',{method:'POST',body:{kind,code,action:'draft',...(previous?{versionId:previous.versionId}:{}),...values}});
  assert.equal(result.status,201,JSON.stringify(result.body));entries.push({kind,code,versionId:result.body.versionId});
 }
 for(const [code,limit] of [['FREE',15],['LA_UNION',60],['PURRANQUE',180],['FRUTILLAR',360],['PUERTO_OCTAY',720]])
  await stage('plan',code,{name:'QA '+code,workerLimit:limit,priceVisibility:'PUBLISHED',...(code==='FREE'?{pricingBasis:'CLP',monthlyPrice:0,postTrialPriceUfCents:125,trialMonths:6}:{pricingBasis:'UF',monthlyPriceUfCents:123})});
 for(const [code,workers,order] of [['EXTRA_100',100,1],['EXTRA_200',200,2],['EXTRA_400',400,3],['EXTRA_800',800,4],['EXTRA_1600',1600,5]])
  await stage('package',code,{name:'QA '+code,workersQuantity:workers,pricingBasis:'UF',monthlyPriceUfCents:125,priceVisibility:'PUBLISHED',stackable:true,repeatable:false,maxQuantity:1,displayOrder:order});
 return {entries,retireLegacyPackageVersionId:old('package','EXTRA_500').versionId};
}
async function publishCompleteCatalog(){
 const body=await stageCompleteCatalog(),result=await api('/subscriptions/admin/catalog/publish-batch',{method:'POST',body});
 assert.equal(result.status,201,JSON.stringify(result.body));return result.body;
}
async function commercial(overrides={}){
 const plan=(await catalog()).plans.find(p=>p.code==='LA_UNION');
 return {companyName:'Empresa QA',rut:'13.848.379-7',contactName:'Persona',contactLastName:'Ficticia',email:'catalog@example.test',phone:'+56912345678',workers:20,planCode:'LA_UNION',versionId:plan?.versionId,packages:[],...(Number.isInteger(plan?.monthlyPrice)?{displayedMonthlyNetPrice:plan.monthlyPrice}:{}),acceptedTerms:true,termsVersion:'2026-11-05',idempotencyKey:randomUUID(),...overrides};
}
const requestPath=id=>`/subscriptions/admin/companies/${QA_IDS.legacy}/requests${id?`/${id}`:''}`;
async function request(code='LA_UNION',packages=[]){
 const plan=(await catalog()).plans.find(p=>p.code===code);
 const result=await api(requestPath(),{method:'POST',body:{type:'INITIAL',planCode:code,versionId:plan.versionId,packages,reason:'Contratación ficticia QA',idempotencyKey:randomUUID()}});
 assert.equal(result.status,201,JSON.stringify(result.body));return result.body;
}
async function transition(id,action,extra={}){return api(requestPath(id),{account:'reviewer',method:'PATCH',body:{action,reason:'Decisión comercial QA',...extra}});}
async function documents(requestId){
 const result={};
 for(const name of ['quote','purchaseOrder','invoice']){
  const file=await createSubscriptionFixtureFile(fixture.db,{tenantId:QA_IDS.legacy,userId:QA_IDS.legacyAdmin});
  await fixture.db.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id,linked_by) VALUES($1,$2,$3,$4)',[QA_IDS.legacy,requestId,file.id,QA_IDS.super]);
  result[name]={number:`QA-${name}`,fileId:file.id,netAmount:1000,issuedAt:new Date(Date.now()-86400000).toISOString().slice(0,10),status:name==='quote'?'ACCEPTED':'ISSUED',responsible:'Persona QA',observations:'Sólo prueba',...(name==='quote'?{acceptedAt:new Date(Date.now()-60000).toISOString()}:{})};
 }return result;
}
async function approve(row){for(const action of ['review','approve'])assert.equal((await transition(row.id,action)).status,200);}
async function execute(row){
 await approve(row);
 const docs=await documents(row.id);docs.quote.netAmount=row.proposal.monthlyNetPrice;
 const scheduled=await transition(row.id,'schedule',{effectiveAt:new Date().toISOString(),documents:docs});
 assert.equal(scheduled.status,200,JSON.stringify(scheduled.body));
 const result=await transition(row.id,'execute');assert.equal(result.status,200,JSON.stringify(result.body));return result.body;
}

test('unapproved public catalogue remains unavailable while a company can read its private catalogue',async()=>{
 const publicPlans=await api('/plans');assert.equal(publicPlans.status,404);assert.equal(publicPlans.body.error,'PUBLIC_PLANS_NOT_AVAILABLE');
 const recommendation=await api('/plans/recommend',{method:'POST',body:{workers:20}});assert.equal(recommendation.status,404);assert.equal(recommendation.body.error,'PUBLIC_PLANS_NOT_AVAILABLE');
 const lead=await api('/commercial-requests',{method:'POST',body:{}});assert.equal(lead.status,503);assert.equal(lead.body.error,'COMMERCIAL_OFFER_NOT_APPROVED');
 const privateCatalog=await catalog();assert.equal(privateCatalog.plans.length,5);assert.equal(privateCatalog.plans.find(plan=>plan.code==='FREE').monthlyPrice,0);
});

test('HTTP catalogue versions every commercial parameter, keeps entitlements and audits locked before/after values',async()=>{
 const old=(await adminCatalog()).plans.find(p=>p.code==='PURRANQUE');
 const input={versionId:old.versionId,name:'Purranque actualizado',description:'Descripción comercial editable.',publicFeatures:['Primera característica','Segunda característica'],displayOrder:0,ctaText:'Solicitar asesoría',monthlyPrice:2500,priceVisibility:'PUBLISHED',workerLimit:190,taxRate:.19,active:true,publicVisible:true,recommended:true,graceDays:17,warningPercent:72,criticalPercent:88,allowedUpgradeTargets:['FRUTILLAR','PUERTO_OCTAY'],trialMonths:0};
 const changed=await publish('plan','PURRANQUE',input),current=await adminCatalog(),shown=current.plans.find(p=>p.code==='PURRANQUE');
 for(const field of Object.keys(input).filter(k=>k!=='versionId'))assert.deepEqual(shown[field],input[field]);
 assert.equal(current.plans[0].code,'PURRANQUE');assert.notEqual(changed.versionId,old.versionId);assert.deepEqual(shown.features,old.features);
 const privatePlan=(await catalog()).plans.find(p=>p.code==='PURRANQUE');assert.equal(privatePlan.monthlyPrice,null);assert.equal(privatePlan.priceVisibility,'QUOTE');
 const audit=(await fixture.db.query('SELECT old_value,new_value FROM audit_log WHERE entity_id=$1',[changed.versionId])).rows[0];
 assert.deepEqual(audit.old_value,old);assert.deepEqual(audit.new_value,changed);
 const withdrawn=await publish('plan','PURRANQUE',{versionId:changed.versionId,active:false,monthlyPrice:2800,workerLimit:200,description:'Descripción revisada'});
 const next=(await fixture.db.query('SELECT old_value,new_value FROM audit_log WHERE entity_id=$1',[withdrawn.versionId])).rows[0];
 assert.deepEqual(next.old_value,changed);assert.equal(next.new_value.active,false);assert.equal(next.new_value.workerLimit,200);assert.equal(next.new_value.monthlyPrice,2800);assert.equal(next.new_value.description,'Descripción revisada');
 await assert.rejects(()=>fixture.db.query('UPDATE subscription_plan_versions SET monthly_price=999 WHERE id=$1',[changed.versionId]),/immutable/);
});

test('HTTP catalogue rejects invalid or unrelated parameters and prevents company administrators from changing offers',async()=>{
 const cases=[{kind:'plan',code:'FREE',trialMonths:0},{kind:'plan',code:'LA_UNION',trialMonths:1},{kind:'plan',code:'FREE',monthlyPrice:1},{kind:'plan',code:'FREE',ctaText:''},{kind:'plan',code:'LA_UNION',publicFeatures:['']},{kind:'plan',code:'LA_UNION',publicFeatures:Array(31).fill('texto')},{kind:'plan',code:'LA_UNION',publicFeatures:[123]},{kind:'plan',code:'LA_UNION',displayOrder:-1},{kind:'plan',code:'LA_UNION',ctaText:'a'.repeat(81)},{kind:'plan',code:'LA_UNION',description:'a'.repeat(2001)},{kind:'plan',code:'LA_UNION',features:{allCore:false}},{kind:'package',code:'EXTRA_100',workersQuantity:0},{kind:'package',code:'EXTRA_100',workersQuantity:1000001},{kind:'package',code:'EXTRA_100',publicFeatures:['No corresponde']}];
 for(const input of cases)assert.equal((await api('/subscriptions/admin/catalog',{method:'POST',body:{action:'publish',...input}})).status,400,JSON.stringify(input));
 assert.equal((await fixture.db.query('SELECT count(*)::int n FROM subscription_plan_versions')).rows[0].n,5);
 assert.equal((await api('/subscriptions/admin/catalog',{account:'admin',method:'POST',body:{kind:'plan',code:'FREE',action:'publish',workerLimit:999}})).status,403);
});

test('withdrawing Free prevents new trials without suspending existing contracts or blocking paid account approval',async()=>{
 const old=(await api('/subscription',{account:'admin'})).body;
 const inactive=await publish('plan','FREE',{active:false});assert.equal(inactive.active,false);
 assert.equal((await catalog()).plans.some(p=>p.code==='FREE'),false);
 assert.equal(recommendSubscription(await catalog(),{workers:10}).planCode,'LA_UNION');
 const existing=(await api('/subscription',{account:'admin'})).body;assert.deepEqual(existing.contract,old.contract);assert.equal(existing.canOperate,true);
 const initial=await withTenant(QA_IDS.legacy,c=>activateInitialSubscription(c,{tenantId:QA_IDS.legacy,userId:QA_IDS.legacyAdmin}));
 assert.equal(initial.managed,true);assert.equal(initial.contract,null);assert.equal(initial.canOperate,false);
 assert.equal((await fixture.db.query("SELECT count(*)::int n FROM audit_log WHERE tenant_id=$1 AND action='subscription.free.unavailable'",[QA_IDS.legacy])).rows[0].n,1);
 await publish('plan','FREE',{versionId:inactive.versionId,active:true});assert.ok((await catalog()).plans.some(p=>p.code==='FREE'));
});

test('inactive paid offers reject private selections and stale catalog edits cannot overwrite newer versions',async()=>{
 const input=await commercial(),inactive=await publish('plan','LA_UNION',{active:false});
 const lead=await api('/commercial-requests',{method:'POST',body:input});assert.equal(lead.status,503);assert.equal(lead.body.error,'COMMERCIAL_OFFER_NOT_APPROVED');
 const privateRequest=await api('/subscription/requests',{account:'legacy',method:'POST',body:{type:'UPGRADE',planCode:'LA_UNION',versionId:input.versionId,reason:'Solicitud QA',idempotencyKey:randomUUID()}});assert.equal(privateRequest.status,409);
 const stale=await api('/subscriptions/admin/catalog',{method:'POST',body:{kind:'plan',code:'LA_UNION',action:'publish',versionId:input.versionId,name:'Edición obsoleta'}});assert.equal(stale.status,409);assert.equal(stale.body.error,'SUBSCRIPTION_CATALOG_STALE');
 await publish('plan','LA_UNION',{versionId:inactive.versionId,active:true});assert.ok((await catalog()).plans.some(p=>p.code==='LA_UNION'));
});

test('new Free durations use calendar months while old contracts and single-use benefits retain their dates',async()=>{
 const old=(await api('/subscription',{account:'admin'})).body;
 await publish('plan','FREE',{trialMonths:2});assert.equal((await catalog()).meta.trialMonths,2);
 const now=new Date('2027-01-31T13:00:00Z'),fresh=await withTenant(QA_IDS.legacy,c=>activateInitialSubscription(c,{tenantId:QA_IDS.legacy,userId:QA_IDS.legacyAdmin,now}));
 assert.equal(fresh.contract.endsAt,'2027-03-31T13:00:00.000Z');assert.equal(fresh.contract.snapshot.plan.trialMonths,2);assert.equal(fresh.contract.graceEndsAt,fresh.contract.endsAt);
 const benefit=(await fixture.db.query('SELECT expires_at FROM subscription_free_benefits WHERE tenant_id=$1',[QA_IDS.legacy])).rows[0];assert.equal(new Date(benefit.expires_at).toISOString(),fresh.contract.endsAt);
 assert.deepEqual((await api('/subscription',{account:'admin'})).body.contract,old.contract);
 assert.equal(new Date(await calendarMonthsAfter(fixture.db,new Date('2027-08-31T14:00:00Z'),6)).toISOString(),'2028-02-29T13:00:00.000Z');
});

test('edited package capacity and rules drive new offers without changing historical compositions',async()=>{
 const pack=(await catalog()).packages.find(p=>p.code==='EXTRA_100');
 const row=await request('PUERTO_OCTAY',[{code:pack.code,versionId:pack.versionId,quantity:1}]);await execute(row);
 const before=(await api(`/subscriptions/admin/companies/${QA_IDS.legacy}`)).body;
 await publish('package','EXTRA_100',{workersQuantity:150,monthlyPrice:55000,displayOrder:0,repeatable:true,stackable:true,maxQuantity:4,active:true,name:'150 cupos adicionales'});
 const after=(await api(`/subscriptions/admin/companies/${QA_IDS.legacy}`)).body;assert.deepEqual(after.contract,before.contract);assert.deepEqual(after.packages,before.packages);assert.equal(after.capacity.total,820);
 const current=await catalog();assert.equal(current.packages[0].code,'EXTRA_100');assert.equal(current.packages[0].workersQuantity,150);
 const rec=recommendSubscription(current,{workers:850,existingPackages:before.packages});assert.equal(rec.totalCapacity,870);assert.equal(rec.available,20);assert.deepEqual(rec.additionalPackages,[]);
 await publish('package','EXTRA_100',{active:false});assert.equal((await catalog()).packages.some(p=>p.code==='EXTRA_100'),false);
 const stale=await api('/subscription/requests',{account:'admin',method:'POST',body:{type:'UPGRADE',planCode:'PUERTO_OCTAY',reason:'Solicitud QA',idempotencyKey:randomUUID(),packages:[{code:'EXTRA_100',versionId:pack.versionId,quantity:1}]}});assert.equal(stale.status,409);assert.equal(stale.body.error,'SUBSCRIPTION_OFFER_CHANGED');
 await publish('package','EXTRA_100',{active:true});assert.equal((await catalog()).packages.find(p=>p.code==='EXTRA_100').workersQuantity,150);
});

test('accepted quotes execute their approved snapshot after repricing or withdrawal and retain actors, usage and reason',async()=>{
 const row=await request();assert.deepEqual(row.proposal.company,{id:QA_IDS.legacy,name:'Empresa Legacy QA',rut:'76.666.330-5'});
 await approve(row);const scheduled=await transition(row.id,'schedule',{documents:await documents(row.id),effectiveAt:new Date().toISOString()});assert.equal(scheduled.status,200,JSON.stringify(scheduled.body));
 await publish('plan','LA_UNION',{monthlyPrice:2000,workerLimit:65,active:false});
 assert.equal((await transition(row.id,'execute',{reason:'Activación de cotización ya aceptada'})).status,200);
 const summary=(await api(`/subscriptions/admin/companies/${QA_IDS.legacy}`)).body;assert.equal(summary.contract.monthlyNetPrice,1000);assert.equal(summary.capacity.total,60);assert.equal(summary.contract.snapshot.plan.versionId,row.proposal.plan.versionId);
 const saved=summary.requests.find(r=>r.id===row.id);assert.equal(saved.workersAtRequest,0);assert.equal(saved.reviewedBy,reviewerId);assert.ok(saved.approvedAt);
 assert.equal(summary.audit.find(a=>a.action==='subscription.changed').reason,'Activación de cotización ya aceptada');
 const execution=summary.audit.find(a=>a.action==='subscription.changed');assert.equal(execution.actorId,reviewerId);assert.equal(execution.requestedBy,QA_IDS.super);assert.equal(execution.requesterName,'Global QA');
 assert.deepEqual((await api('/subscription',{account:'reader'})).body.audit,[]);
});

test('new commercial documents require complete metadata and accepted current evidence before activation',async()=>{
 const row=await request(),docs=await documents(row.id);await approve(row);
 const missing=await transition(row.id,'documents',{documents:{...docs,invoice:{number:docs.invoice.number,fileId:docs.invoice.fileId}}});assert.equal(missing.status,400);assert.equal(missing.body.error,'SUBSCRIPTION_DOCUMENT_METADATA');
 for(const status of ['DRAFT','CANCELLED']){const result=await transition(row.id,'schedule',{effectiveAt:new Date().toISOString(),documents:{...docs,invoice:{...docs.invoice,status}}});assert.equal(result.status,409);assert.equal(result.body.error,'SUBSCRIPTION_DOCUMENT_NOT_CURRENT');}
 const unaccepted=await transition(row.id,'schedule',{effectiveAt:new Date().toISOString(),documents:{...docs,quote:{...docs.quote,status:'ISSUED'}}});assert.equal(unaccepted.status,409);assert.equal(unaccepted.body.error,'SUBSCRIPTION_ACCEPTANCE_REQUIRED');
 assert.equal((await transition(row.id,'documents',{documents:{invoice:{...docs.invoice,issuedAt:'2026-02-30'}}})).status,400);
 assert.equal((await transition(row.id,'documents',{documents:{invoice:{...docs.invoice,rut:'11.111.111-1'}}})).status,400);
 await fixture.db.query("UPDATE file_objects SET entity_type='worker_document' WHERE id=$1",[docs.invoice.fileId]);
 const wrongType=await transition(row.id,'schedule',{effectiveAt:new Date().toISOString(),documents:docs});assert.equal(wrongType.status,409);assert.equal(wrongType.body.error,'SUBSCRIPTION_DOCUMENT_UNAVAILABLE');
 await fixture.db.query("UPDATE file_objects SET entity_type='subscription_document' WHERE id=$1",[docs.invoice.fileId]);
 const valid=await transition(row.id,'schedule',{effectiveAt:new Date().toISOString(),documents:docs});assert.equal(valid.status,200,JSON.stringify(valid.body));assert.equal(valid.body.documents.invoice.netAmount,1000);assert.equal((await transition(row.id,'execute')).status,200);
});

test('commercial documents retain each selected name when identical content is reused',async()=>{
 const row=await request(),docs=await documents(row.id);await approve(row);
 docs.purchaseOrder.fileName='orden QA.pdf';
 docs.invoice.fileId=docs.purchaseOrder.fileId;docs.invoice.fileName='factura QA.pdf';
 let saved=await transition(row.id,'documents',{documents:docs});
 assert.equal(saved.status,200,JSON.stringify(saved.body));
 assert.equal(saved.body.documents.purchaseOrder.fileId,saved.body.documents.invoice.fileId);
 assert.equal(saved.body.documents.purchaseOrder.fileName,'orden QA.pdf');
 assert.equal(saved.body.documents.invoice.fileName,'factura QA.pdf');
 const {fileName:omitted,...invoiceWithoutName}=docs.invoice;
 saved=await transition(row.id,'documents',{documents:{...docs,invoice:invoiceWithoutName}});
 assert.equal(saved.status,200,JSON.stringify(saved.body));
 assert.equal(saved.body.documents.invoice.fileName,'factura QA.pdf');
 const invalid=await transition(row.id,'documents',{documents:{...docs,invoice:{...docs.invoice,fileName:'../factura.pdf'}}});
 assert.equal(invalid.status,400);
 const other=await createSubscriptionFixtureFile(fixture.db,{tenantId:QA_IDS.legacy,userId:QA_IDS.legacyAdmin});
 await fixture.db.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id,linked_by) VALUES($1,$2,$3,$4)',[QA_IDS.legacy,row.id,other.id,QA_IDS.super]);
 saved=await transition(row.id,'documents',{documents:{...docs,invoice:{...invoiceWithoutName,fileId:other.id}}});
 assert.equal(saved.status,200,JSON.stringify(saved.body));
 assert.equal(saved.body.documents.invoice.fileName,undefined);
});

test('legacy quotes without an explicit monthly amount require completion; grace periods remain unchanged',async()=>{
 const row=await request(),docs=await documents(row.id),legacy=Object.fromEntries(Object.entries(docs).map(([name,d])=>[name,{number:d.number,fileId:d.fileId,...(name==='quote'?{acceptedAt:d.acceptedAt}:{})}]));
 await fixture.db.query('UPDATE subscription_requests SET documents=$2::jsonb WHERE id=$1',[row.id,JSON.stringify(legacy)]);
 await approve(row);assert.equal((await transition(row.id,'documents',{documents:legacy})).status,200);
 const incomplete=await transition(row.id,'schedule',{effectiveAt:new Date().toISOString()});assert.equal(incomplete.status,409);assert.equal(incomplete.body.error,'SUBSCRIPTION_QUOTE_MONTHLY_AMOUNT_REQUIRED');
 assert.equal((await transition(row.id,'documents',{documents:docs})).status,200);
 assert.equal((await transition(row.id,'schedule',{effectiveAt:new Date().toISOString()})).status,200);assert.equal((await transition(row.id,'execute')).status,200);
 const active=(await api(`/subscriptions/admin/companies/${QA_IDS.legacy}`)).body,end=new Date(active.contract.endsAt);
 const grace=await withTenant(QA_IDS.legacy,c=>getSubscriptionSummary(c,QA_IDS.legacy,{now:end}));assert.equal(grace.contract.status,'GRACE_PERIOD');assert.equal(grace.daysInGraceRemaining,30);assert.equal(grace.graceDaysUsed,0);
 const suspended=await withTenant(QA_IDS.legacy,c=>getSubscriptionSummary(c,QA_IDS.legacy,{now:new Date(active.contract.graceEndsAt)}));assert.equal(suspended.daysInGraceRemaining,0);assert.equal(suspended.graceDaysUsed,30);
});

test('quoted monthly total must match the approved proposal at scheduling and execution',async()=>{
 const row=await request(),docs=await documents(row.id);await approve(row);
 const before=(await api(`/subscriptions/admin/companies/${QA_IDS.legacy}`)).body;
 docs.quote.netAmount=row.proposal.monthlyNetPrice+1;
 const bad=await transition(row.id,'schedule',{documents:docs,effectiveAt:new Date().toISOString()});
 assert.equal(bad.status,409);assert.equal(bad.body.error,'SUBSCRIPTION_QUOTE_MONTHLY_AMOUNT_MISMATCH');
 assert.deepEqual((await api(`/subscriptions/admin/companies/${QA_IDS.legacy}`)).body.contract,before.contract);
 docs.quote.netAmount=row.proposal.monthlyNetPrice;
 assert.equal((await transition(row.id,'schedule',{documents:docs,effectiveAt:new Date().toISOString()})).status,200);
 // Simulate inconsistent imported data after scheduling. Execution must check
 // again, including background jobs that bypass the HTTP endpoint.
 await fixture.db.query("UPDATE subscription_requests SET documents=jsonb_set(documents,'{quote,netAmount}',to_jsonb($2::int)) WHERE id=$1",[row.id,row.proposal.monthlyNetPrice+1]);
 const blocked=await transition(row.id,'execute');assert.equal(blocked.status,409);assert.equal(blocked.body.error,'SUBSCRIPTION_QUOTE_MONTHLY_AMOUNT_MISMATCH');
 assert.deepEqual((await api(`/subscriptions/admin/companies/${QA_IDS.legacy}`)).body.contract,before.contract);
 await fixture.db.query("UPDATE subscription_requests SET documents=jsonb_set(documents,'{quote,netAmount}',to_jsonb($2::int)) WHERE id=$1",[row.id,row.proposal.monthlyNetPrice]);
 assert.equal((await transition(row.id,'execute')).status,200);
 const after=(await api(`/subscriptions/admin/companies/${QA_IDS.legacy}`)).body;
 assert.equal(after.contract.monthlyNetPrice,row.proposal.monthlyNetPrice);
});

test('customer offers hide provisional prices and company users cannot approve or execute',async()=>{
 const offered=await publish('plan','LA_UNION',{monthlyPrice:1777,priceVisibility:'PUBLISHED'});
 const privateCatalog=await catalog(),plan=privateCatalog.plans.find(p=>p.code==='LA_UNION');
 assert.equal(plan.monthlyPrice,null);assert.equal(plan.netPrice,null);assert.equal(plan.priceVisibility,'QUOTE');
 assert.equal((await adminCatalog()).plans.find(p=>p.versionId===offered.versionId).monthlyPrice,1777);
 const rec=await api('/subscription/recommend',{account:'legacy',method:'POST',body:{workers:20}});
 assert.equal(rec.status,200);assert.equal(rec.body.monthlyNetPrice,null);assert.equal(rec.body.plan.monthlyPrice,null);
 const result=await api('/subscription/requests',{account:'legacy',method:'POST',body:{type:'UPGRADE',planCode:'LA_UNION',versionId:plan.versionId,reason:'Solicitud QA',idempotencyKey:randomUUID()}});
 assert.equal(result.status,201);assert.equal(result.body.proposal.monthlyNetPrice,null);assert.equal(result.body.proposal.plan.monthlyPrice,null);
 const ownSummary=(await api('/subscription',{account:'legacy'})).body;
 const ownPage=(await api('/subscription/audit',{account:'legacy'})).body;
 for(const events of [ownSummary.audit,ownPage.events]){
  const catalogEvent=events.find(event=>event.entityType==='subscription_catalog');assert.ok(catalogEvent);
  assert.equal(catalogEvent.oldValue?.monthlyPrice,undefined);assert.equal(catalogEvent.newValue?.monthlyPrice,undefined);
 }
 const adminPage=(await api(`/subscriptions/admin/companies/${QA_IDS.legacy}/audit`)).body;
 assert.ok(adminPage.events.some(event=>event.entityType==='subscription_catalog'&&event.newValue?.monthlyPrice===1777));
 const denied=await api(requestPath(result.body.id),{account:'legacy',method:'PATCH',body:{action:'execute',reason:'Intento no autorizado'}});assert.equal(denied.status,403);
 const stored=(await fixture.db.query('SELECT proposal FROM subscription_requests WHERE id=$1',[result.body.id])).rows[0];
 assert.equal(stored.proposal.monthlyNetPrice,1777);
});

test('global administrators cannot approve their own commercial requests',async()=>{
 const row=await request();assert.equal((await transition(row.id,'review')).status,200);
 const denied=await api(requestPath(row.id),{method:'PATCH',body:{action:'approve',reason:'Intento de autoaprobación QA'}});assert.equal(denied.status,403);assert.equal(denied.body.error,'SUBSCRIPTION_SELF_APPROVAL_DENIED');
 const saved=(await fixture.db.query('SELECT status,approved_by FROM subscription_requests WHERE id=$1',[row.id])).rows[0];assert.equal(saved.status,'UNDER_REVIEW');assert.equal(saved.approved_by,null);assert.equal((await transition(row.id,'approve')).status,200);
});

test('audit pagination reaches all events beyond 200 across timestamp ties without exposing private data or another company',async()=>{
 await fixture.db.query(`INSERT INTO audit_log(tenant_id,user_id,entity_type,action,new_value,created_at)
  SELECT $1,$2,'subscription','subscription.qa.history',jsonb_build_object('reason','Prueba QA','publicFeatures',jsonb_build_array('Característica pública'),'ctaText','Solicitar plan','fileId','private-file','email','hidden@example.test','documents',jsonb_build_object('quote','private')),'2026-11-12T10:00:00.123456Z'::timestamptz FROM generate_series(1,225)`,[QA_IDS.legacy,QA_IDS.super]);
 await fixture.db.query("INSERT INTO audit_log(tenant_id,entity_type,action,created_at) VALUES($1,'subscription','subscription.qa.microsecond','2026-11-12T10:00:00.123455Z'),($2,'subscription','subscription.qa.foreign','2026-11-12T10:00:00.123456Z')",[QA_IDS.legacy,QA_IDS.tenant]);
 const expected=(await fixture.db.query("SELECT id FROM audit_log WHERE tenant_id=$1 AND entity_type='subscription' ORDER BY created_at DESC,id DESC",[QA_IDS.legacy])).rows.map(r=>r.id);
 const summary=(await api(`/subscriptions/admin/companies/${QA_IDS.legacy}`)).body;assert.equal(summary.audit.length,200);assert.ok(summary.auditNextCursor);
 let cursor,events=[];do{const page=await api(`/subscription/audit?limit=100${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`,{account:'legacy'});assert.equal(page.status,200,JSON.stringify(page.body));events.push(...page.body.events);cursor=page.body.nextCursor;}while(cursor);
 assert.equal(events.length,226);assert.deepEqual(events.map(e=>e.id),expected);assert.equal(new Set(events.map(e=>e.id)).size,226);
 assert.ok(events.every(e=>!JSON.stringify(e).includes('private-file')&&!JSON.stringify(e).includes('hidden@example.test')&&!JSON.stringify(e).includes('documents')));
 assert.ok(events.filter(e=>e.action==='subscription.qa.history').every(e=>e.newValue.ctaText==='Solicitar plan'&&e.newValue.publicFeatures[0]==='Característica pública'));
 const remaining=await api(`/subscriptions/admin/companies/${QA_IDS.legacy}/audit?cursor=${encodeURIComponent(summary.auditNextCursor)}`);assert.equal(remaining.body.events.length,26);assert.equal(remaining.body.nextCursor,null);
 assert.equal((await api('/subscription/audit',{account:'reader'})).status,403);assert.equal((await api(`/subscriptions/admin/companies/${QA_IDS.legacy}/audit`,{account:'admin'})).status,403);
 for(const query of ['cursor=invalid','limit=201','limit=0'])assert.equal((await api(`/subscription/audit?${query}`,{account:'legacy'})).status,400);
});

test('UF catalogue only reveals approved UF offers and company administrators cannot edit them',async()=>{
 const blocked=await api('/subscriptions/admin/catalog',{method:'POST',body:{kind:'plan',code:'LA_UNION',action:'publish',pricingBasis:'UF',monthlyPriceUfCents:123,priceVisibility:'PUBLISHED'}});
 assert.equal(blocked.status,409);assert.equal(blocked.body.error,'SUBSCRIPTION_CATALOG_BATCH_REQUIRED');
 await publishCompleteCatalog();
 let item=(await catalog()).plans.find(p=>p.code==='LA_UNION');
 assert.equal(item.monthlyPriceUfCents,123);assert.equal(item.monthlyPrice,null);
 let rec=await api('/subscription/recommend',{account:'legacy',method:'POST',body:{workers:20}});
 assert.equal(rec.status,200);assert.equal(rec.body.pricingBasis,'UF');assert.equal(rec.body.monthlyNetPriceUfCents,123);assert.equal(rec.body.monthlyNetPrice,null);
 let denied=await api('/subscriptions/admin/catalog',{account:'legacy',method:'POST',body:{kind:'plan',code:'LA_UNION',action:'publish',pricingBasis:'UF',monthlyPriceUfCents:777}});
 assert.equal(denied.status,403);
 await publish('plan','LA_UNION',{pricingBasis:'UF',monthlyPriceUfCents:321,priceVisibility:'QUOTE'});
 item=(await catalog()).plans.find(p=>p.code==='LA_UNION');assert.equal(item.monthlyPriceUfCents,null);
 rec=await api('/subscription/recommend',{account:'legacy',method:'POST',body:{workers:20}});assert.equal(rec.body.monthlyNetPriceUfCents,null);
 assert.equal((await api('/plans')).status,404);
});

test('UF add-on creation and combination supports new codes while retaining legacy code',async()=>{
 await publishCompleteCatalog();
 const bag=(await catalog()).packages.find(p=>p.code==='EXTRA_400');
 const plan=(await catalog()).plans.find(p=>p.code==='PUERTO_OCTAY');
 const result=await api('/subscription/requests',{account:'legacy',method:'POST',body:{type:'UPGRADE',planCode:plan.code,versionId:plan.versionId,packages:[{code:bag.code,quantity:1,versionId:bag.versionId}],reason:'Solicitud QA',idempotencyKey:randomUUID()}});
 assert.equal(result.status,201,JSON.stringify(result.body));assert.equal(result.body.proposal.monthlyNetPriceUfCents,248);
 assert.equal(result.body.proposal.monthlyNetPrice,null);assert.equal(result.body.proposal.packages[0].monthlyPriceUfCents,125);
});

test('expired free trial can request same plan paid without activation and keeps two-person approval',async()=>{
 await publishCompleteCatalog();const plan=(await catalog()).plans.find(p=>p.code==='FREE');
 const past=new Date();past.setUTCFullYear(past.getUTCFullYear()-2);
 await withTenant(QA_IDS.legacy,c=>activateInitialSubscription(c,{tenantId:QA_IDS.legacy,userId:QA_IDS.super,now:past}));
 const before=(await api('/subscription',{account:'legacy'})).body;
 assert.equal(before.canOperate,false);assert.equal(before.contract.commercialPhase,'TRIAL');
 const requested=await api('/subscription/requests',{account:'legacy',method:'POST',body:{type:'RENEWAL',planCode:'FREE',versionId:plan.versionId,packages:[],reason:'Continuidad QA',idempotencyKey:randomUUID()}});
 assert.equal(requested.status,201,JSON.stringify(requested.body));assert.equal(requested.body.proposal.pricingBasis,'UF');
 assert.equal((await api('/subscription',{account:'legacy'})).body.contract.id,before.contract.id);
 assert.equal((await transition(requested.body.id,'review')).status,200);
 assert.equal((await api(requestPath(requested.body.id),{account:'legacy',method:'PATCH',body:{action:'approve',reason:'QA'}})).status,403);
 const approved=await transition(requested.body.id,'approve');assert.equal(approved.status,200,JSON.stringify(approved.body));
});

test('catalogue transition publishes atomically with stale, permission and rollback protection',async()=>{
 const before=await catalog(),batch=await stageCompleteCatalog();
 assert.deepEqual(await catalog(),before);
 const denied=await api('/subscriptions/admin/catalog/publish-batch',{account:'legacy',method:'POST',body:batch});
 assert.equal(denied.status,403);
 const stale={...batch,entries:batch.entries.map((item,i)=>i===0?{...item,versionId:randomUUID()}:item)};
 const conflict=await api('/subscriptions/admin/catalog/publish-batch',{method:'POST',body:stale});assert.equal(conflict.status,409);
 assert.deepEqual(await catalog(),before);
 const item=batch.entries.find(x=>x.code==='LA_UNION');
 const changed=await api('/subscriptions/admin/catalog',{method:'POST',body:{...item,action:'draft',warningPercent:70}});
 assert.equal(changed.status,201);item.versionId=changed.body.versionId;
 const policy=await api('/subscriptions/admin/catalog/publish-batch',{method:'POST',body:batch});
 assert.equal(policy.status,409);assert.equal(policy.body.error,'SUBSCRIPTION_CATALOG_POLICY_CHANGED');assert.deepEqual(await catalog(),before);
 const fixed=await api('/subscriptions/admin/catalog',{method:'POST',body:{...item,action:'draft',warningPercent:80}});
 assert.equal(fixed.status,201);item.versionId=fixed.body.versionId;
 await fixture.db.exec("ALTER TABLE subscription_package_versions ADD CONSTRAINT qa_batch_failure CHECK(code<>'EXTRA_800' OR state<>'PUBLISHED')");
 try{
  const failed=await api('/subscriptions/admin/catalog/publish-batch',{method:'POST',body:batch});
  assert.notEqual(failed.status,201);assert.deepEqual(await catalog(),before);
 }finally{await fixture.db.exec('ALTER TABLE subscription_package_versions DROP CONSTRAINT qa_batch_failure')}
 const result=await Promise.all([api('/subscriptions/admin/catalog/publish-batch',{method:'POST',body:batch}),api('/subscriptions/admin/catalog/publish-batch',{method:'POST',body:batch})]);
 assert.deepEqual(result.map(r=>r.status).sort(),[201,409]);
 const after=await catalog();assert.equal(after.plans.length,5);assert.equal(after.packages.length,5);
 assert.ok(after.plans.filter(p=>p.code!=='FREE').every(p=>p.pricingBasis==='UF'));
 assert.ok(after.packages.every(p=>p.pricingBasis==='UF'));assert.equal(after.packages.some(p=>p.code==='EXTRA_500'),false);
});

