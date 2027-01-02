import test from 'node:test';
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';

// CI only: requires a PostgreSQL service created specifically for this job.
// No tenant, file, or audit record is deleted; the runner disposes the database.
test('PostgreSQL: document links enforce tenant RLS and serialize with cancellation', {
 skip:process.env.SUBSCRIPTION_POSTGRES_TESTS!=='1',timeout:30000,
},async()=>{
 const { pool }=await import('../db.js');
 const { lockSubscriptionTenant }=await import('../subscriptions.js');
 const { recordSubscriptionDocumentLink,hasSubscriptionDocumentLink }=await import('../subscription-document-links.js');
 const database=(await pool.query('SELECT current_database() AS name')).rows[0].name;
 if(!/^subscription_qa(?:_|$)/.test(database)) {await pool.end();throw new Error('Requires disposable subscription_qa database');}
 const tenantA=randomUUID(),tenantB=randomUUID(),requestA=randomUUID(),requestA2=randomUUID(),requestB=randomUUID(),fileA=randomUUID(),fileB=randomUUID();
 const role=`qa_document_${randomUUID().replaceAll('-','')}`;
 let first,second;
 try{
  for(const [id,label] of [[tenantA,'a'],[tenantB,'b']])
   await pool.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status) VALUES($1,$2,'Empresa ficticia QA',$3,'qa@example.test','active')",[id,`qa-${id}`,`qa-${label}-${id}`]);
  const plan=(await pool.query("SELECT id FROM subscription_plan_versions WHERE code='LA_UNION' AND state='PUBLISHED' LIMIT 1")).rows[0];
  for(const [id,tenant] of [[requestA,tenantA],[requestA2,tenantA],[requestB,tenantB]])
   await pool.query("INSERT INTO subscription_requests(id,tenant_id,type,status,target_plan_version_id,proposal,reason,idempotency_key,payload_hash) VALUES($1,$2,'INITIAL','REQUESTED',$3,'{}','QA ficticio',$4,'qa')",[id,tenant,plan.id,`qa-${id}`]);
  for(const [id,tenant,request] of [[fileA,tenantA,requestA],[fileB,tenantB,requestB]])
   await pool.query("INSERT INTO file_objects(id,tenant_id,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,'subscription_document',$3,'qa.pdf','application/pdf',1,'local',$4,'qa','clean')",[id,tenant,request,`qa/${id}`]);
  await pool.query(`CREATE ROLE ${role} NOLOGIN NOBYPASSRLS`);
  await pool.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
  await pool.query(`GRANT SELECT, UPDATE ON tenants, subscription_requests, file_objects TO ${role}`);
  await pool.query(`GRANT SELECT, INSERT ON subscription_document_links TO ${role}`);
  const scoped=async(tenant,fn)=>{
   const client=await pool.connect();
   try{await client.query('BEGIN');await client.query(`SET LOCAL ROLE ${role}`);await client.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenant]);const result=await fn(client);await client.query('COMMIT');return result;}
   catch(error){await client.query('ROLLBACK');throw error;}finally{client.release();}
  };
  await scoped(tenantA,async c=>{
   assert.equal(await recordSubscriptionDocumentLink(c,{tenantId:tenantA,requestId:requestA,fileId:fileA,userId:null}),true);
   assert.equal(await recordSubscriptionDocumentLink(c,{tenantId:tenantA,requestId:requestA,fileId:fileA,userId:null}),false);
  });
  await scoped(tenantB,async c=>{
   assert.equal(await hasSubscriptionDocumentLink(c,{tenantId:tenantA,requestId:requestA,fileId:fileA}),false);
   assert.equal(await recordSubscriptionDocumentLink(c,{tenantId:tenantB,requestId:requestB,fileId:fileB,userId:null}),true);
  });
  await assert.rejects(()=>scoped(tenantA,c=>c.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id) VALUES($1,$2,$3)',[tenantA,requestA,fileB])));
  await assert.rejects(()=>scoped(tenantA,c=>c.query('INSERT INTO subscription_document_links(tenant_id,request_id,file_id) VALUES($1,$2,$3)',[tenantB,requestB,fileB])));
  first=await pool.connect();second=await pool.connect();
  for(const c of [first,second]){await c.query('BEGIN');await c.query(`SET LOCAL ROLE ${role}`);await c.query("SELECT set_config('app.current_tenant_id',$1,true)",[tenantA]);await c.query("SET LOCAL lock_timeout='5s'");}
  const pid=(await second.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  await lockSubscriptionTenant(first,tenantA);
  const waiting=lockSubscriptionTenant(second,tenantA).then(value=>({value}),error=>({error}));
  let lockObserved=false;
  for(let tries=0;tries<100;tries++){
   const activity=await pool.query('SELECT wait_event_type FROM pg_stat_activity WHERE pid=$1',[pid]);
   if(activity.rows[0]?.wait_event_type==='Lock'){lockObserved=true;break;}
   await new Promise(resolve=>setTimeout(resolve,25));
  }
  assert.equal(lockObserved,true,'the second connection must wait for the tenant lock');
  await recordSubscriptionDocumentLink(first,{tenantId:tenantA,requestId:requestA2,fileId:fileA,userId:null});
  await first.query('COMMIT');
  const acquired=await waiting;if(acquired.error)throw acquired.error;
  await second.query("UPDATE subscription_requests SET status='CANCELLED' WHERE tenant_id=$1 AND id=$2",[tenantA,requestA2]);
  await second.query('COMMIT');
  await assert.rejects(()=>scoped(tenantA,c=>recordSubscriptionDocumentLink(c,{tenantId:tenantA,requestId:requestA2,fileId:fileA,userId:null})),{code:'SUBSCRIPTION_DOCUMENT_REQUEST_UNAVAILABLE'});
 }finally{
  for(const c of [first,second])if(c){await c.query('ROLLBACK').catch(()=>{});c.release();}
  await pool.end();
 }
});
