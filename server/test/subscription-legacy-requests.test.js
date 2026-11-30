import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// Use the real subscription routers and an isolated database with fictitious
// companies. The fixture does not register its own tests in this mode.
const previousMode=process.env.SUBSCRIPTIONS_FIXTURE_SERVER;
process.env.SUBSCRIPTIONS_FIXTURE_SERVER='1';
const {createSubscriptionQaApp,QA_IDS}=await import('./subscriptions-http.test.js');
if(previousMode===undefined)delete process.env.SUBSCRIPTIONS_FIXTURE_SERVER;else process.env.SUBSCRIPTIONS_FIXTURE_SERVER=previousMode;

test('legacy administrator follows only own requests without changing existing conditions',async()=>{
 const fixture=await createSubscriptionQaApp();
 try {
  const legacyReader=randomUUID();
  await fixture.db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$2,'legacy-reader@example.test','Consulta Legacy QA','consulta')",[legacyReader,QA_IDS.legacy]);
  fixture.accounts.legacyReader={...fixture.accounts.legacy,userId:legacyReader,role:'consulta'};
  async function api(path,{account='legacy',method='GET',body}={}){
   const response=await fetch(`${fixture.base}/api${path}`,{method,headers:{'x-qa-account':account,...(body?{'content-type':'application/json'}:{})},...(body?{body:JSON.stringify(body)}:{})});
   return {status:response.status,body:await response.json()};
  }
  const before=await api('/subscription');
  assert.equal(before.body.legacy,true);assert.equal(before.body.contract,null);assert.equal(before.body.canOperate,true);assert.deepEqual(before.body.requests,[]);
  const created=await api('/subscription/requests',{method:'POST',body:{type:'UPGRADE',planCode:'LA_UNION',reason:'Solicitud ficticia QA',idempotencyKey:randomUUID()}});
  assert.equal(created.status,201);assert.equal(created.body.type,'INITIAL');assert.equal(created.body.status,'REQUESTED');
  const own=await api('/subscription');
  assert.equal(own.status,200);assert.equal(own.body.legacy,true);assert.equal(own.body.contract,null);assert.equal(own.body.canOperate,true);
  assert.equal(own.body.requests.length,1);assert.equal(own.body.requests[0].id,created.body.id);assert.equal(own.body.requests[0].status,'REQUESTED');
  assert.equal(own.body.requests[0].proposal.monthlyNetPrice,null);assert.equal(own.body.requests[0].proposal.plan.monthlyPrice,null);
  const other=await api('/subscription',{account:'admin'});assert.equal(other.status,200);assert.equal(other.body.requests.some(item=>item.id===created.body.id),false);
  const reader=await api('/subscription',{account:'legacyReader'});assert.equal(reader.status,200);assert.deepEqual(reader.body.requests,[]);
  const admin=await api(`/subscriptions/admin/companies/${QA_IDS.legacy}`,{account:'global'});assert.equal(admin.status,200);assert.equal(admin.body.requests[0].id,created.body.id);assert.equal(typeof admin.body.requests[0].proposal.monthlyNetPrice,'number');
  const reviewed=await api(`/subscriptions/admin/companies/${QA_IDS.legacy}/requests/${created.body.id}`,{account:'global',method:'PATCH',body:{action:'review',reason:'Revisión ficticia QA'}});assert.equal(reviewed.status,200);
  const updated=await api('/subscription');assert.equal(updated.body.requests[0].status,'UNDER_REVIEW');assert.equal(updated.body.contract,null);assert.equal(updated.body.canOperate,true);
 } finally { await fixture.close(); }
});
