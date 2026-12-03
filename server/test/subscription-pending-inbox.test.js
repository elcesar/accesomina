import test,{before,after,mock} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import fs from 'node:fs/promises';
import http from 'node:http';
import express from 'express';
import {PGlite} from '@electric-sql/pglite';

const {pool}=await import('../db.js');
const {subscriptionRouter}=await import('../routes/subscriptions.js');
const ids=Object.fromEntries(['global','company','foreign','admin','reader','client'].map(key=>[key,randomUUID()]));
const accounts={admin:{tenantId:ids.global,userId:ids.admin,role:'domian_admin'},reader:{tenantId:ids.global,userId:ids.reader,role:'consulta'},client:{tenantId:ids.company,userId:ids.client,role:'client_admin'}};
let db,server,base,queue=Promise.resolve();
before(async()=>{
 db=new PGlite();
 for(const name of (await fs.readdir('database/postgres')).filter(name=>/^\d+.*\.sql$/.test(name)).sort())await db.exec((await fs.readFile(`database/postgres/${name}`,'utf8')).replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/g,''));
 mock.method(pool,'connect',async()=>{const previous=queue;let release;queue=new Promise(resolve=>{release=resolve;});await previous;return{query:(sql,args)=>db.query(sql,args),release};});
 mock.method(pool,'query',(sql,args)=>db.query(sql,args));
 for(const [key,global] of [['global',true],['company',false],['foreign',false]])await db.query(`INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin,subscription_managed) VALUES($1,$2,$3,$4,'qa@example.test','active',$5,$6)`,[ids[key],`qa-${key}`,`Empresa QA ${key}`,`RUT-${key}`,global,!global]);
 for(const [key,tenant,role] of [['admin','global','domian_admin'],['reader','global','consulta'],['client','company','client_admin']])await db.query(`INSERT INTO app_users(id,tenant_id,email,full_name,role,active) VALUES($1,$2,$3,$4,$5,true)`,[ids[key],ids[tenant],`${key}@example.test`,`QA ${key}`,role]);
 await db.query("INSERT INTO subscription_operator_profiles(tenant_id,user_id,profile,granted_by,reason) VALUES($1,$2,'COMMERCIAL',$3,'Prueba QA')",[ids.global,ids.reader,ids.admin]);
 const app=express();app.use(express.json());app.use((req,res,next)=>{req.auth=accounts[req.get('x-qa-account')||'admin'];next();});app.use('/api',subscriptionRouter);
 app.use((error,req,res,next)=>{if(res.headersSent)return next(error);res.status(error.status||(error.name==='ZodError'?400:500)).json({error:error.code||'SERVER_ERROR'});});
 server=await new Promise((resolve,reject)=>{const value=http.createServer(app);value.once('error',reject);value.once('listening',()=>resolve(value));value.listen(0,'127.0.0.1');});base=`http://127.0.0.1:${server.address().port}/api`;
});
after(async()=>{if(server?.listening)await new Promise(resolve=>server.close(resolve));mock.restoreAll();await db?.close();});
async function api(route,account='admin'){const response=await fetch(`${base}${route}`,{headers:{'x-qa-account':account},signal:AbortSignal.timeout(15000)});return{status:response.status,body:await response.json()};}

test('pending inbox paginates over 500 with equal timestamps and IDs, preserves history and tenant access',async()=>{
 const plan=(await db.query("SELECT id FROM subscription_plan_versions WHERE code='LA_UNION' LIMIT 1")).rows[0], shared=randomUUID();
 await db.query(`INSERT INTO subscription_requests(id,tenant_id,type,status,target_plan_version_id,proposal,reason,idempotency_key,payload_hash,created_at)
  SELECT gen_random_uuid(),$1,'UPGRADE',CASE WHEN n<=505 THEN 'REQUESTED' ELSE 'EXECUTED' END,$2,'{}','Solicitud QA','seed-'||n,'qa','2026-11-01T12:00:00Z'::timestamptz FROM generate_series(1,525) n`,[ids.company,plan.id]);
 await db.query(`INSERT INTO subscription_requests(id,tenant_id,type,status,target_plan_version_id,proposal,reason,idempotency_key,payload_hash,created_at)
  VALUES($1,$2,'UPGRADE','REQUESTED',$3,'{}','Empate QA','tie-change','qa','2026-11-01T12:00:00Z')`,[shared,ids.company,plan.id]);
 await db.query(`INSERT INTO subscription_commercial_requests(id,company_name,rut,contact_name,contact_last_name,contact_email,phone,workers_quantity,requested_plan_code,proposal,terms_version,idempotency_key,payload_hash,created_at)
  VALUES($1,'Empresa QA','QA','Persona','QA','qa@example.test','123',10,'LA_UNION','{}','qa','tie-commercial','qa','2026-11-01T12:00:00Z')`,[shared]);
 const endpoint='/subscriptions/admin/requests-pending';
 assert.equal((await api(endpoint,'client')).status,403);
 assert.equal((await api(endpoint,'reader')).status,200);
 assert.equal((await api(`${endpoint}?cursor=bad`)).status,400);
 const legacy=await api('/subscriptions/admin/requests');assert.equal(legacy.status,200);assert.equal(legacy.body.requests.length,500);
 let cursor='',all=[];
 do{const page=await api(`${endpoint}?limit=30${cursor?`&cursor=${encodeURIComponent(cursor)}`:''}`);assert.equal(page.status,200);all.push(...page.body.items);cursor=page.body.nextCursor||'';}while(cursor);
 assert.equal(all.length,507);
 assert.equal(new Set(all.map(item=>`${item.kind}:${item.request.id}`)).size,507);
 assert.equal(all.filter(item=>item.request.id===shared).length,2);
 assert.ok(all.every(item=>!['EXECUTED','REJECTED','CANCELLED','EXPIRED'].includes(item.request.status)));
 assert.equal((await api(`/subscriptions/admin/companies/${ids.foreign}/requests/${shared}`)).status,404);
 assert.equal((await api(`/subscriptions/admin/companies/${ids.company}/requests/${shared}`,'client')).status,403);
 assert.equal((await api(`/subscriptions/admin/companies/${ids.company}/requests/${shared}`)).body.request.id,shared);
 await db.query("UPDATE subscription_requests SET status='UNDER_REVIEW' WHERE id=$1",[shared]);
 const updated=await api(`/subscriptions/admin/companies/${ids.company}/requests/${shared}`);assert.equal(updated.body.request.status,'UNDER_REVIEW');
});
