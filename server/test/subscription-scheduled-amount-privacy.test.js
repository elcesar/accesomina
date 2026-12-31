import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
const previousMode = process.env.SUBSCRIPTIONS_FIXTURE_SERVER;
process.env.SUBSCRIPTIONS_FIXTURE_SERVER='1';
const { createSubscriptionQaApp, QA_IDS } = await import('./subscriptions-http.test.js');
if (previousMode === undefined) delete process.env.SUBSCRIPTIONS_FIXTURE_SERVER;
else process.env.SUBSCRIPTIONS_FIXTURE_SERVER = previousMode;

test('pending UF quote does not expose a scheduled monetary amount to the company', async () => {
 const fixture = await createSubscriptionQaApp();
 try {
  const requestInput = {type:'UPGRADE',planCode:'LA_UNION',reason:'Prueba ficticia',idempotencyKey:randomUUID()};
  const postRequest = () => fetch(`${fixture.base}/api/subscription/requests`, {
   method:'POST',headers:{'x-qa-account':'legacy','content-type':'application/json'},body:JSON.stringify(requestInput)
  });
  const response = await postRequest();
  assert.equal(response.status, 201);
  const created = await response.json();
  const documents = {quote:{number:'QA-001',netAmount:123456,scheduledNetAmount:123456}};
  await fixture.db.query("UPDATE subscription_requests SET status='SCHEDULED',proposal=jsonb_set(proposal,'{pricingBasis}',to_jsonb('UF'::text)),documents=$3::jsonb WHERE id=$1 AND tenant_id=$2", [created.id, QA_IDS.legacy, JSON.stringify(documents)]);
  const legacyReaderId=randomUUID();
  await fixture.db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role,permissions) VALUES($1,$2,'legacy-reader@example.test','Consulta Legacy QA','consulta','{}')",[legacyReaderId,QA_IDS.legacy]);
  fixture.accounts.legacyReader={...fixture.accounts.legacy,userId:legacyReaderId,role:'consulta',name:'Consulta Legacy QA',email:'legacy-reader@example.test'};
  for (const status of ['SCHEDULED','EXECUTION_FAILED','CANCELLED','EXPIRED']) {
   await fixture.db.query('UPDATE subscription_requests SET status=$3 WHERE id=$1 AND tenant_id=$2',[created.id,QA_IDS.legacy,status]);
   const company = await fetch(`${fixture.base}/api/subscription`, {headers:{'x-qa-account':'legacy'}});
   assert.equal(company.status,200);
   const request = (await company.json()).requests.find(r => r.id===created.id);
   assert.equal(request.documents.quote.netAmount,null, 'the provisional netAmount is masked');
   assert.equal(request.documents.quote.scheduledNetAmount,null, 'the scheduled provisional net amount must also be masked');
   assert.equal(request.documents.quote.number,'QA-001');
   const global = await fetch(`${fixture.base}/api/subscriptions/admin/companies/${QA_IDS.legacy}`, {headers:{'x-qa-account':'global'}});
   assert.equal(global.status,200);
   const full = (await global.json()).requests.find(r => r.id===created.id);
   assert.equal(full.documents.quote.netAmount,123456);
   assert.equal(full.documents.quote.scheduledNetAmount,123456);
   const reader = await fetch(`${fixture.base}/api/subscription`,{headers:{'x-qa-account':'legacyReader'}});
   assert.equal(reader.status,200);
   assert.deepEqual((await reader.json()).requests,[], 'the consultation role cannot see own-company requests');
   const other = await fetch(`${fixture.base}/api/subscription`,{headers:{'x-qa-account':'admin'}});
   assert.equal(other.status,200);
   assert.equal((await other.json()).requests.some(r=>r.id===created.id),false, 'another company cannot see the request');
  }
  await fixture.db.query("UPDATE subscription_requests SET status='SCHEDULED',documents=$3::jsonb WHERE id=$1 AND tenant_id=$2",[created.id,QA_IDS.legacy,JSON.stringify({quote:{number:'QA-001',scheduledNetAmount:123456}})]);
  const scheduledOnly=await fetch(`${fixture.base}/api/subscription`,{headers:{'x-qa-account':'legacy'}});
  assert.equal(scheduledOnly.status,200);
  const scheduledQuote=(await scheduledOnly.json()).requests.find(r=>r.id===created.id).documents.quote;
  assert.equal(scheduledQuote.scheduledNetAmount,null);
  assert.equal(Object.hasOwn(scheduledQuote,'netAmount'),false, 'do not introduce absent amount fields');
  const replay=await postRequest();
  assert.equal(replay.status,201);
  const replayed=await replay.json();
  assert.equal(replayed.id,created.id);
  assert.equal(replayed.documents.quote.scheduledNetAmount,null, 'idempotent response must not expose the amount');
  const stored=(await fixture.db.query('SELECT documents,proposal FROM subscription_requests WHERE id=$1 AND tenant_id=$2',[created.id,QA_IDS.legacy])).rows[0];
  assert.equal(stored.documents.quote.scheduledNetAmount,123456,'masking must not mutate stored data');
  // A JSON-null historical proposal must not bypass document masking.
  await fixture.db.query("UPDATE subscription_requests SET proposal='null'::jsonb WHERE id=$1 AND tenant_id=$2",[created.id,QA_IDS.legacy]);
  const historicalPending=await fetch(`${fixture.base}/api/subscription`,{headers:{'x-qa-account':'legacy'}});
  assert.equal(historicalPending.status,200);
  assert.equal((await historicalPending.json()).requests.find(r=>r.id===created.id).documents.quote.scheduledNetAmount,null);
  await fixture.db.query("UPDATE subscription_requests SET status='EXECUTED',documents=$3::jsonb,proposal=$4::jsonb WHERE id=$1 AND tenant_id=$2",[created.id,QA_IDS.legacy,JSON.stringify(documents),JSON.stringify(stored.proposal)]);
  const executed=await fetch(`${fixture.base}/api/subscription`,{headers:{'x-qa-account':'legacy'}});
  assert.equal(executed.status,200);
  const historical=(await executed.json()).requests.find(r=>r.id===created.id);
  assert.equal(historical.documents.quote.netAmount,123456);
  assert.equal(historical.documents.quote.scheduledNetAmount,123456);
 } finally {await fixture.close();}
});
