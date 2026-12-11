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
const {stateRouter,addedModuleFileIds,referencedFileIds}=await import('../routes/state.js');
const {operationsRouter}=await import('../routes/operations.js');
const {filesRouter}=await import('../routes/files.js');
const {dataTransferRouter}=await import('../routes/data-transfer.js');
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
 const anonymous=[{id:'parent',children:[{name:'first',fileId:'old-three'},{name:'other',fileId:'old-four'}]}];
 assert.deepEqual(addedModuleFileIds(anonymous,[{id:'parent',children:[{name:'other',fileId:'old-four'},{name:'first',fileId:'old-three'}]}]),[]);
 // Without a stable identifier a renamed item is indistinguishable from a move;
 // preserve historical edits while rejecting any increase in reference count.
 assert.deepEqual(addedModuleFileIds(anonymous,[{id:'parent',children:[{name:'second',fileId:'old-three'},{name:'other',fileId:'old-four'}]}]),[]);
 assert.deepEqual(addedModuleFileIds(anonymous,[{id:'parent',children:[{name:'first',fileId:'old-three'},{name:'second',fileId:'old-three'},{name:'other',fileId:'old-four'}]}]),['old-three']);
 const uppercase='AAAAAAAA-AAAA-4AAA-8AAA-AAAAAAAAAAAA';
 assert.ok(referencedFileIds([{fileId:uppercase}]).has(uppercase.toLowerCase()));
 assert.ok(referencedFileIds([{fileId:'Old-ID'}]).has('Old-ID'));
 assert.deepEqual(addedModuleFileIds([{id:'x',fileId:'Old-ID'}],[{id:'x',fileId:'old-id'}]),['old-id']);
 const ordered=[{files:[{side:'front',fileId:'old-a'},{side:'back',fileId:'old-b'}]}];
 assert.deepEqual(addedModuleFileIds(ordered,[{files:[{side:'back',fileId:'old-b'},{side:'front',fileId:'old-a'}]}]),[]);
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
 const incidentFile={...row,entity_type:'incident_evidence'};
 await assertAvailableFileReferences({query:async()=>({rows:[incidentFile]})},auth,[id]);
 await assert.rejects(assertAvailableFileReferences({query:async()=>({rows:[incidentFile]})},{...auth,role:'rrhh'},[id]),{code:'MODULE_FILE_UNAVAILABLE'});
});

let fixtureIndex=0;
async function fixture(){
 const tenant=crypto.randomUUID(),user=crypto.randomUUID(),file=crypto.randomUUID(),session=crypto.randomUUID();
 const worker='worker-qa',doc='doc-qa',project='project-qa';
 const number=19000000+fixtureIndex++;let sum=0,multiplier=2;for(const digit of String(number).split('').reverse()){sum+=Number(digit)*multiplier;multiplier=multiplier===7?2:multiplier+1}const check=11-sum%11;const rut=`${number}-${check===11?'0':check===10?'K':check}`;
 await pool.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin,subscription_managed) VALUES($1,$2,'Empresa QA',$3,'qa@example.test','active',false,false)",[tenant,'qa-'+tenant,rut]);
 await pool.query("INSERT INTO app_users(id,tenant_id,email,full_name,role,permissions,active) VALUES($1,$2,$3,'Admin QA','client_admin','{}',true)",[user,tenant,`${user}@example.test`]);
 await pool.query("INSERT INTO user_sessions(id,tenant_id,user_id,token_hash,csrf_token,expires_at,mfa_verified) VALUES($1,$2,$3,$4,$5,now()+interval '1 hour',true)",[session,tenant,user,crypto.createHash('sha256').update(token+tenant).digest('hex'),csrf]);
 await pool.query("INSERT INTO file_objects(id,tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,$3,'worker_document',$4,'qa.pdf','application/pdf',1,'local',$5,$6,'clean')",[file,tenant,user,worker,`tenants/${tenant}/qa`,crypto.createHash('sha256').update('qa').digest('hex')]);
 const workerRecord={id:worker,nombre:'QA Persona',rut:'14.567.890-0',workerItems:[{id:doc,name:'QA documento',documentType:'OTHER',fileId:file}]};
 for(const [key,data] of [['trabajadores',[workerRecord]],['incidentes',[]],['mantenciones',[{id:project,nombre:'QA Servicio'}]]]) await pool.query('INSERT INTO tenant_module_state(tenant_id,module_key,data,version,updated_by) VALUES($1,$2,$3::jsonb,1,$4)',[tenant,key,JSON.stringify(data),user]);
 const app=express();app.use(express.json());app.use(cookieParser());app.use(authenticate,requireCsrf);app.use('/api/state',stateRouter);app.use('/api/operations',operationsRouter);app.use('/api/files',filesRouter);app.use('/api/data-transfer',dataTransferRouter);app.use((error,req,res,next)=>res.status(error.status||500).json({error:error.code||error.message}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 const base=`http://127.0.0.1:${server.address().port}`;
 const headers={'cookie':`${cookieName()}=${token+tenant}`,'x-csrf-token':csrf,'content-type':'application/json'};
 const remove=()=>fetch(`${base}/api/state/workers/${worker}/documents/${doc}`,{method:'DELETE',headers}).then(async r=>({status:r.status,body:await r.json()}));
 const attach=()=>fetch(`${base}/api/state/modules`,{method:'PUT',headers,body:JSON.stringify({changes:{incidentes:{version:1,data:[{id:'incident-qa',mantId:project,tipo:'QA',descripcion:'Referencia sintética',fileId:file}]}}})}).then(async r=>({status:r.status,body:await r.json()}));
 const verify=()=>fetch(`${base}/api/operations/documents`,{method:'POST',headers,body:JSON.stringify({fileId:file,entityType:'worker_document',entityId:worker,documentType:'OTHER',checks:{}})}).then(async r=>({status:r.status,body:await r.json()}));
 const deleteFile=(id=file)=>fetch(`${base}/api/files/${id}`,{method:'DELETE',headers}).then(async r=>{const text=await r.text();return {status:r.status,body:text?JSON.parse(text):{}}});
 const restore=()=>{const form=new FormData();form.set('file',new Blob([JSON.stringify({format:'nexo-klar-backup',modules:{incidentes:[{id:'backup-incident',mantId:project,tipo:'QA',descripcion:'QA',fileId:file}]}})],{type:'application/json'}),'qa.json');return fetch(`${base}/api/data-transfer/import/backup`,{method:'POST',headers:{cookie:headers.cookie,'x-csrf-token':csrf},body:form}).then(async r=>({status:r.status,body:await r.json()}))};
 return {tenant,file,server,remove,attach,verify,deleteFile,restore};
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
     const atWrite=(text.includes('module_key=ANY($2::text[]) FOR UPDATE') || text.includes('module_key=ANY($2::text[]) ORDER BY module_key FOR UPDATE'));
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
test('a verification referencing the document keeps its file when the worker document is removed',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{assert.equal((await f.verify()).status,201);assert.equal((await f.remove()).status,200);const row=(await pool.query('SELECT deleted_at FROM file_objects WHERE id=$1',[f.file])).rows[0];assert.equal(row.deleted_at,null);}finally{await new Promise(r=>f.server.close(r))}
});
test('a new verification cannot reference a previously deleted file',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{assert.equal((await f.remove()).status,200);const result=await f.verify();assert.equal(result.status,409,JSON.stringify(result));assert.equal(result.body.error,'DOCUMENT_FILE_UNAVAILABLE');const row=(await pool.query('SELECT count(*)::int AS total FROM document_verifications WHERE tenant_id=$1',[f.tenant])).rows[0];assert.equal(row.total,0);}finally{await new Promise(r=>f.server.close(r))}
});
test('shared references preserve the file regardless of UUID letter case',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{
  await pool.query("UPDATE tenant_module_state SET data=$2::jsonb WHERE tenant_id=$1 AND module_key='incidentes'",[f.tenant,JSON.stringify([{id:'qa-shared',fileId:f.file.toUpperCase()}])]);
  assert.equal((await f.remove()).status,200);const row=(await pool.query('SELECT deleted_at FROM file_objects WHERE id=$1',[f.file])).rows[0];assert.equal(row.deleted_at,null);
 }finally{await new Promise(r=>f.server.close(r))}
});
test('deleting historical worker document with malformed file ID does not fail the transaction',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{
  const row=(await pool.query("SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key='trabajadores'",[f.tenant])).rows[0];row.data[0].workerItems[0].fileId='old-invalid-id';
  await pool.query("UPDATE tenant_module_state SET data=$2::jsonb WHERE tenant_id=$1 AND module_key='trabajadores'",[f.tenant,JSON.stringify(row.data)]);
  const result=await f.remove();assert.equal(result.status,200,JSON.stringify(result));
 }finally{await new Promise(r=>f.server.close(r))}
});
async function verificationRace(order){
 const f=await fixture(),reached=wait(),release=wait(),otherAtLock=wait();let gateUsed=false,lockObserved=false;
 const original=pool.connect.bind(pool);
 const connection=mock.method(pool,'connect',async(callback)=>{
  if(typeof callback==='function')return original(callback);
  const c=await original(),query=c.query.bind(c),releaseClient=c.release.bind(c);
  c.query=async(sql,...args)=>{
   const text=typeof sql==='string'?sql:'';
   if(gateUsed&&!lockObserved&&text.includes('FROM tenants WHERE id=$1 FOR UPDATE')){lockObserved=true;otherAtLock.resolve();}
   const result=await query(sql,...args);
   const atDelete=text.includes('SELECT file_id FROM document_verifications');
   const atVerify=text.includes('INSERT INTO document_verifications');
   if(!gateUsed&&((order==='delete-first'&&atDelete)||(order==='verify-first'&&atVerify))){gateUsed=true;reached.resolve();await release.promise;}
   return result;
  };
  c.release=(...args)=>{c.query=query;c.release=releaseClient;return releaseClient(...args)};return c;
 });
 try{
  const first=order==='delete-first'?f.remove():f.verify();await bounded(reached.promise);
  const second=order==='delete-first'?f.verify():f.remove();await bounded(otherAtLock.promise);release.resolve();
  const [a,b]=await Promise.all([first,second]);connection.mock.restore();
  const file=(await pool.query('SELECT deleted_at FROM file_objects WHERE id=$1',[f.file])).rows[0];
  const n=(await pool.query('SELECT count(*)::int AS n FROM document_verifications WHERE tenant_id=$1 AND file_id=$2',[f.tenant,f.file])).rows[0].n;
  if(order==='delete-first'){assert.equal(a.status,200,JSON.stringify(a));assert.equal(b.status,409,JSON.stringify(b));assert.equal(n,0);}
  else{assert.equal(a.status,201,JSON.stringify(a));assert.equal(b.status,200,JSON.stringify(b));assert.equal(n,1);assert.equal(file.deleted_at,null);}
 }finally{release.resolve();connection.mock.restore();await new Promise(r=>f.server.close(r))}
}
test('concurrent verification first preserves file on deletion',{skip:!dbUrl,timeout:15000},()=>verificationRace('verify-first'));
test('concurrent deletion first rejects stale verification',{skip:!dbUrl,timeout:15000},()=>verificationRace('delete-first'));
test('direct delete refuses to remove a file referenced by a worker document',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{const result=await f.deleteFile();assert.equal(result.status,409,JSON.stringify(result));const row=(await pool.query('SELECT deleted_at FROM file_objects WHERE id=$1',[f.file])).rows[0];assert.equal(row.deleted_at,null);}finally{await new Promise(r=>f.server.close(r))}
});
test('direct delete permits removal of an unreferenced file',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{await pool.query("UPDATE tenant_module_state SET data='[]'::jsonb WHERE tenant_id=$1 AND module_key='trabajadores'",[f.tenant]);const result=await f.deleteFile();assert.equal(result.status,204,JSON.stringify(result));}finally{await new Promise(r=>f.server.close(r))}
});
test('backup restore rejects a new reference to a deleted file without modifying the module',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{assert.equal((await f.remove()).status,200);const result=await f.restore();assert.equal(result.status,409,JSON.stringify(result));const row=(await pool.query("SELECT data,version FROM tenant_module_state WHERE tenant_id=$1 AND module_key='incidentes'",[f.tenant])).rows[0];assert.deepEqual(row.data,[]);assert.equal(Number(row.version),1);}finally{await new Promise(r=>f.server.close(r))}
});
test('backup restore preserves an unchanged historical reference',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{assert.equal((await f.remove()).status,200);await pool.query("UPDATE tenant_module_state SET data=$2::jsonb WHERE tenant_id=$1 AND module_key='incidentes'",[f.tenant,JSON.stringify([{id:'backup-incident',mantId:'project-qa',tipo:'QA',descripcion:'QA',fileId:f.file}])]);const result=await f.restore();assert.equal(result.status,200,JSON.stringify(result));}finally{await new Promise(r=>f.server.close(r))}
});
test('direct delete protects evidence in a verification',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{await pool.query("UPDATE tenant_module_state SET data='[]'::jsonb WHERE tenant_id=$1 AND module_key='trabajadores'",[f.tenant]);assert.equal((await f.verify()).status,201);const result=await f.deleteFile();assert.equal(result.status,409,JSON.stringify(result));}finally{await new Promise(r=>f.server.close(r))}
});
test('direct delete protects configured company logo',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{await pool.query("UPDATE tenant_module_state SET data='[]'::jsonb WHERE tenant_id=$1 AND module_key='trabajadores'",[f.tenant]);await pool.query("INSERT INTO tenant_settings(tenant_id,branding) VALUES($1,$2::jsonb) ON CONFLICT(tenant_id) DO UPDATE SET branding=$2::jsonb",[f.tenant,JSON.stringify({logoFileId:f.file})]);const result=await f.deleteFile();assert.equal(result.status,409,JSON.stringify(result));}finally{await new Promise(r=>f.server.close(r))}
});
test('direct delete protects commercial documents linked to a subscription request',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{await pool.query("UPDATE tenant_module_state SET data='[]'::jsonb WHERE tenant_id=$1 AND module_key='trabajadores'",[f.tenant]);await pool.query("INSERT INTO subscription_requests(tenant_id,type,target_plan_version_id,proposal,documents,reason,idempotency_key,payload_hash) SELECT $1,'INITIAL',id,'{}',$2::jsonb,'QA','qa-key','qa-hash' FROM subscription_plan_versions LIMIT 1",[f.tenant,JSON.stringify({quote:{fileId:f.file}})]);const result=await f.deleteFile();assert.equal(result.status,409,JSON.stringify(result));}finally{await new Promise(r=>f.server.close(r))}
});

test('worker document deletion preserves a file also used as company logo',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{await pool.query("UPDATE file_objects SET content_type='image/png' WHERE id=$1",[f.file]);await pool.query("INSERT INTO tenant_settings(tenant_id,branding) VALUES($1,$2::jsonb) ON CONFLICT(tenant_id) DO UPDATE SET branding=$2::jsonb",[f.tenant,JSON.stringify({logoFileId:f.file})]);assert.equal((await f.remove()).status,200);const row=(await pool.query('SELECT deleted_at FROM file_objects WHERE id=$1',[f.file])).rows[0];assert.equal(row.deleted_at,null);}finally{await new Promise(r=>f.server.close(r))}
});
test('worker document deletion preserves a file also used in commercial request',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();try{await pool.query("INSERT INTO subscription_requests(tenant_id,type,target_plan_version_id,proposal,documents,reason,idempotency_key,payload_hash) SELECT $1,'INITIAL',id,'{}',$2::jsonb,'QA','qa-key','qa-hash' FROM subscription_plan_versions LIMIT 1",[f.tenant,JSON.stringify({quote:{fileId:f.file}})]);assert.equal((await f.remove()).status,200);const row=(await pool.query('SELECT deleted_at FROM file_objects WHERE id=$1',[f.file])).rows[0];assert.equal(row.deleted_at,null);}finally{await new Promise(r=>f.server.close(r))}
});
