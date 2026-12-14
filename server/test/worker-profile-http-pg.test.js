import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';

// Only ever connect to the explicitly named disposable local database.
const dbUrl=process.env.WORKER_PROFILE_QA_DATABASE_URL;
if(dbUrl){const u=new URL(dbUrl);if(!['localhost','127.0.0.1','[::1]'].includes(u.hostname)||u.pathname!=='/nexo_worker_profile_qa')throw new Error('Requires disposable local nexo_worker_profile_qa database');process.env.DATABASE_URL=dbUrl;}
process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:5432/test';
const {pool}=await import('../db.js');
const {authenticate,requireCsrf,requireMfa,cookieName,errorHandler}=await import('../middleware.js');
const {stateRouter}=await import('../routes/state.js');
const {recordRevision}=await import('../worker-records.js');
after(async()=>{if(dbUrl)await pool.end()});

test('authenticated profile update persists with actual UUID audit schema and enforces role and tenant boundaries',{skip:!dbUrl,timeout:15000},async()=>{
 const tenant=crypto.randomUUID(),other=crypto.randomUUID(),admin=crypto.randomUUID(),reader=crypto.randomUUID();
 for(const id of [tenant,other]) await pool.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin,subscription_managed) VALUES($1,$2,'Empresa QA',$3,'qa@example.test','active',false,false)",[id,'qa-'+id,'rut-'+id]);
 const headers={};
 for(const [user,role] of [[admin,'client_admin'],[reader,'consulta']]){
  const token=`synthetic-${user}`,csrf=`csrf-${user}`;
  await pool.query("INSERT INTO app_users(id,tenant_id,email,full_name,role,permissions,active) VALUES($1,$2,$3,'Usuario QA',$4,'{}',true)",[user,tenant,`${user}@example.test`,role]);
  await pool.query("INSERT INTO user_sessions(id,tenant_id,user_id,token_hash,csrf_token,expires_at,mfa_verified) VALUES($1,$2,$3,$4,$5,now()+interval '1 hour',true)",[crypto.randomUUID(),tenant,user,crypto.createHash('sha256').update(token).digest('hex'),csrf]);
  headers[role]={cookie:`${cookieName()}=${token}`,'x-csrf-token':csrf,'content-type':'application/json'};
 }
 const worker={id:'t_synthetic_540',nombre:'Persona QA',rut:'11.111.111-1',email:'persona@example.test'};
 const legacy={id:'legacy',nombre:'Registro antiguo QA',rut:'incorrecto',email:'correo-antiguo'};
 const foreign={id:'t_synthetic_540',nombre:'Otra empresa QA',rut:'11.111.111-1'};
 for(const [id,records] of [[tenant,[worker,legacy]],[other,[foreign]]])await pool.query("INSERT INTO tenant_module_state(tenant_id,module_key,data,version,updated_by) VALUES($1,'trabajadores',$2::jsonb,1,$3)",[id,JSON.stringify(records),id===tenant?admin:null]);
 const app=express();app.use(express.json(),cookieParser(),authenticate,requireCsrf,requireMfa);app.use('/api/state',stateRouter);app.use(errorHandler);
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 const request=(role,patch,revision)=>fetch(`http://127.0.0.1:${server.address().port}/api/state/records/trabajadores/${worker.id}`,{method:'PATCH',headers:headers[role],body:JSON.stringify({patch,revision})});
 try{
  const denied=await request('consulta',{especialidad:'Denegada'},recordRevision(worker));assert.equal(denied.status,403);
  const saved=await request('client_admin',{especialidad:'Mecánico'},recordRevision(worker));assert.equal(saved.status,200,JSON.stringify(await saved.clone().json()));
  const response=await saved.json();assert.equal(response.record.especialidad,'Mecánico');
  const invalidEmail=await request('client_admin',{email:'correo-invalido-nuevo'},response.revision);assert.equal(invalidEmail.status,409);assert.equal((await invalidEmail.json()).error,'INVALID_WORKER_EMAIL');
  const stale=await request('client_admin',{especialidad:'Obsoleta'},recordRevision(worker));assert.equal(stale.status,409);
  const rows=await pool.query("SELECT tenant_id,data FROM tenant_module_state WHERE tenant_id=ANY($1::uuid[]) AND module_key='trabajadores'",[[tenant,other]]);
  assert.equal(rows.rows.find(r=>r.tenant_id===tenant).data[0].especialidad,'Mecánico');
  assert.equal(rows.rows.find(r=>r.tenant_id===tenant).data[0].email,'persona@example.test');
  assert.deepEqual(rows.rows.find(r=>r.tenant_id===tenant).data[1],legacy);
  assert.deepEqual(rows.rows.find(r=>r.tenant_id===other).data[0],foreign);
  const audit=await pool.query("SELECT entity_id,new_value FROM audit_log WHERE tenant_id=$1 AND action='worker.profile_updated'",[tenant]);
  assert.equal(audit.rows.length,1);assert.equal(audit.rows[0].entity_id,null);assert.equal(audit.rows[0].new_value.workerId,worker.id);
 }finally{await new Promise(resolve=>server.close(resolve));}
});

test('internal errors are not exposed and validation codes remain available',()=>{
 const res={status(n){this.statusCode=n;return this},json(body){this.body=body;return this}};
 const req={method:'PATCH',path:'/synthetic'};
 errorHandler(Object.assign(new Error('internal detail'),{code:'22P02'}),req,res,()=>{});
 assert.equal(res.statusCode,500);assert.deepEqual(res.body,{error:'SERVER_ERROR',message:'Unexpected server error'});
 errorHandler(Object.assign(new Error('bad data'),{status:400,code:'INVALID_DATA'}),req,res,()=>{});
 assert.equal(res.statusCode,400);assert.equal(res.body.error,'INVALID_DATA');
});
