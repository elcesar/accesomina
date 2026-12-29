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
  const response = await fetch(`${fixture.base}/api/subscription/requests`, { method: 'POST', headers: {'x-qa-account':'legacy','content-type':'application/json'}, body: JSON.stringify({type:'UPGRADE',planCode:'LA_UNION',reason:'Prueba ficticia',idempotencyKey:randomUUID()}) });
  assert.equal(response.status, 201);
  const created = await response.json();
  const documents = {quote:{number:'QA-001',netAmount:123456,scheduledNetAmount:123456}};
  await fixture.db.query("UPDATE subscription_requests SET status='SCHEDULED',proposal=jsonb_set(proposal,'{pricingBasis}',to_jsonb('UF'::text)),documents=$3::jsonb WHERE id=$1 AND tenant_id=$2", [created.id, QA_IDS.legacy, JSON.stringify(documents)]);
  for (const status of ['SCHEDULED','EXECUTION_FAILED']) {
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
  }
  await fixture.db.query("UPDATE subscription_requests SET status='SCHEDULED',documents=$3::jsonb WHERE id=$1 AND tenant_id=$2",[created.id,QA_IDS.legacy,JSON.stringify({quote:{number:'QA-001',scheduledNetAmount:123456}})]);
  const scheduledOnly=await fetch(`${fixture.base}/api/subscription`,{headers:{'x-qa-account':'legacy'}});
  assert.equal((await scheduledOnly.json()).requests.find(r=>r.id===created.id).documents.quote.scheduledNetAmount,null);
  await fixture.db.query("UPDATE subscription_requests SET status='EXECUTED',documents=$3::jsonb WHERE id=$1 AND tenant_id=$2",[created.id,QA_IDS.legacy,JSON.stringify(documents)]);
  const executed=await fetch(`${fixture.base}/api/subscription`,{headers:{'x-qa-account':'legacy'}});
  const historical=(await executed.json()).requests.find(r=>r.id===created.id);
  assert.equal(historical.documents.quote.netAmount,123456);
  assert.equal(historical.documents.quote.scheduledNetAmount,123456);
 } finally {await fixture.close();}
});
