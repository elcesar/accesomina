import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import express from 'express';
import cookieParser from 'cookie-parser';
import { mock } from 'node:test';

const dbUrl=process.env.DOCUMENT_REFERENCE_QA_DATABASE_URL;
if(dbUrl){const url=new URL(dbUrl);if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/nexo_reference_qa')throw new Error('Requires disposable local nexo_reference_qa database');process.env.DATABASE_URL=dbUrl;}
const {pool}=await import('../db.js');
const {authenticate,requireCsrf,cookieName}=await import('../middleware.js');
const {stateRouter,addedModuleFileIds}=await import('../routes/state.js');
const {assertAvailableFileReferences}=await import('../worker-document-evidence.js');
const token='synthetic-qa-session',csrf='synthetic-qa-csrf';
const wait=()=>{let resolve;const promise=new Promise(r=>{resolve=r});return {promise,resolve}};
const bounded=p=>Promise.race([p,new Promise((_,reject)=>setTimeout(()=>reject(new Error('QA query gate was not reached')),5000))]);
after(async()=>{if(dbUrl)await pool.end()});

test('unchanged or removed historical references do not block unrelated changes',()=>{
 const legacy=[{id:'old',fileId:'historical-invalid'}];
 assert.deepEqual(addedModuleFileIds(legacy,[{...legacy[0],title:'updated'}]),[]);
 assert.deepEqual(addedModuleFileIds(legacy,[]),[]);
 assert.deepEqual(addedModuleFileIds(legacy,[...legacy,{id:'new',file_id:'historical-invalid'}]),['historical-invalid']);
 assert.deepEqual(addedModuleFileIds(legacy,[{id:'new',fileId:'historical-invalid'}]),['historical-invalid']);
 assert.deepEqual(addedModuleFileIds([...legacy,{id:'second',fileId:'old-two'}],[{id:'second',fileId:'old-two'},...legacy]),[]);
});
test('new references must be valid, clean, in the same tenant, and accessible',async()=>{
 const id='aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';const auth={tenantId:'qa',role:'client_admin',tenantModules:{},permissions:{modules:{}}};
 const row={id,tenant_id:'qa',entity_type:'worker_document',storage_key:'tenants/qa/objects/qa',malware_status:'clean',deleted_at:null};
 const client={query:async()=>({rows:[row]})};
 await assertAvailableFileReferences(client,auth,[id]);
 for(const override of [{tenant_id:'other'},{storage_key:'tenants/other/objects/qa'},{malware_status:'pending'},{deleted_at:new Date()}]){
   await assert.rejects(assertAvailableFileReferences({query:async()=>({rows:[{...row,...override}]})},auth,[id]),{code:'MODULE_FILE_UNAVAILABLE'});
 }
 await assert.rejects(assertAvailableFileReferences(client,auth,['invalid']),{code:'MODULE_FILE_UNAVAILABLE'});
});

let fixtureIndex=0;
async function fixture(){
 const tenant=crypto.randomUUID(),user=crypto.randomUUID(),file=crypto.randomUUID(),session=crypto.randomUUID();
 const worker='worker-qa',doc='doc-qa',project='project-qa';
 const rut=['13.848.379-7','76.666.330-5'][fixtureIndex++];
 await pool.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin,subscription_managed) VALUES($1,$2,'Empresa QA',$3,'qa@example.test','active',false,false)",[tenant,'qa-'+tenant,rut]);
 await pool.query("INSERT INTO app_users(id,tenant_id,email,full_name,role,permissions,active) VALUES($1,$2,$3,'Admin QA','client_admin','{}',true)",[user,tenant,`${user}@example.test`]);
 await pool.query("INSERT INTO user_sessions(id,tenant_id,user_id,token_hash,csrf_token,expires_at,mfa_verified) VALUES($1,$2,$3,$4,$5,now()+interval '1 hour',true)",[session,tenant,user,crypto.createHash('sha256').update(token+tenant).digest('hex'),csrf]);
 await pool.query("INSERT INTO file_objects(id,tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,$3,'worker_document',$4,'qa.pdf','application/pdf',1,'local',$5,$6,'clean')",[file,tenant,user,worker,`tenants/${tenant}/qa`,crypto.createHash('sha256').update('qa').digest('hex')]);
 const workerRecord={id:worker,nombre:'QA Persona',rut:'14.567.890-0',workerItems:[{id:doc,name:'QA documento',documentType:'OTHER',fileId:file}]};
 for(const [key,data] of [['trabajadores',[workerRecord]],['incidentes',[]],['mantenciones',[{id:project,nombre:'QA Servicio'}]]]) await pool.query('INSERT INTO tenant_module_state(tenant_id,module_key,data,version,updated_by) VALUES($1,$2,$3::jsonb,1,$4)',[tenant,key,JSON.stringify(data),user]);
 const app=express();app.use(express.json());app.use(cookieParser());app.use(authenticate,requireCsrf);app.use('/api/state',stateRouter);app.use((error,req,res,next)=>res.status(error.status||500).json({error:error.code||error.message}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 const base=`http://127.0.0.1:${server.address().port}`;
 const headers={'cookie':`${cookieName()}=${token+tenant}`,'x-csrf-token':csrf,'content-type':'application/json'};
 const remove=()=>fetch(`${base}/api/state/workers/${worker}/documents/${doc}`,{method:'DELETE',headers}).then(async r=>({status:r.status,body:await r.json()}));
 const attach=()=>fetch(`${base}/api/state/modules`,{method:'PUT',headers,body:JSON.stringify({changes:{incidentes:{version:1,data:[{id:'incident-qa',mantId:project,tipo:'QA',descripcion:'Referencia sintética',fileId:file}]}}})}).then(async r=>({status:r.status,body:await r.json()}));
 return {tenant,file,server,remove,attach};
}

// Intercept only the test harness query boundaries, not production routes.
// Each request obtains an actual PostgreSQL pool client and authenticates via session cookie.
async function race(order){
 const f=await fixture();const reached=wait(),release=wait(),otherAtLock=wait();let gateUsed=false,lockObserved=false;
 const original=pool.connect.bind(pool);
 const connection=mock.method(pool,'connect',async(callback)=>{
   if(typeof callback==='function')return original(callback);
   const c=await original();const query=c.query.bind(c),releaseClient=c.release.bind(c);
   c.query=async(sql,...args)=>{
     const text=typeof sql==='string'?sql:'';
     if(!lockObserved && gateUsed && text.includes('FROM tenants WHERE id=$1 FOR UPDATE')){lockObserved=true;otherAtLock.resolve();}
     const result=await query(sql,...args);
     const atDelete=text.includes("module_key <> 'trabajadores'");
     const atWrite=text.includes('module_key=ANY($2::text[]) FOR UPDATE');
     if(!gateUsed && ((order==='delete-first'&&atDelete)||(order==='write-first'&&atWrite))){gateUsed=true;reached.resolve();await release.promise;}
     return result;
   };
   c.release=(...args)=>{c.query=query;c.release=releaseClient;return releaseClient(...args)};return c;
 });
 try{
   const first=order==='delete-first'?f.remove():f.attach();await bounded(reached.promise);
   const second=order==='delete-first'?f.attach():f.remove();await bounded(otherAtLock.promise);release.resolve();
   const [a,b]=await Promise.all([first,second]);
   connection.mock.restore();
   const row=(await pool.query('SELECT deleted_at FROM file_objects WHERE id=$1',[f.file])).rows[0];
   const incident=(await pool.query("SELECT data,version FROM tenant_module_state WHERE tenant_id=$1 AND module_key='incidentes'",[f.tenant])).rows[0];
   const referenced=JSON.stringify(incident.data).includes(f.file);
   assert.equal(a.status,200,JSON.stringify(a));
   assert.ok(b.status===200||b.status===409,JSON.stringify(b));
   assert.ok(!(referenced&&row.deleted_at),'A persisted cross-module reference must not point to a deleted file');
   if(order==='delete-first'){
     assert.equal(b.status,409,JSON.stringify(b));
     assert.equal(b.body.error,'MODULE_FILE_UNAVAILABLE');
     assert.equal(Number(incident.version),1,'failed module write must roll back its version');
   }
 }finally{release.resolve();connection.mock.restore();await new Promise(r=>f.server.close(r));}
}

test('authenticated cross-module reference before deletion stays accessible',{skip:!dbUrl,timeout:15000},()=>race('write-first'));
test('authenticated deletion before cross-module reference rejects or preserves evidence',{skip:!dbUrl,timeout:15000},()=>race('delete-first'));
