import test, { after, mock } from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import cookieParser from 'cookie-parser';
import { WORKER_COMPLIANCE_REQUIREMENTS } from '../../nexo-v2/src/services/worker-document-status.js';

const dbUrl=process.env.ACCREDITATION_QA_DATABASE_URL;
if(dbUrl){const url=new URL(dbUrl);if(!['localhost','127.0.0.1','[::1]'].includes(url.hostname)||url.pathname!=='/nexo_accreditation_qa')throw new Error('Requires disposable local nexo_accreditation_qa database');process.env.DATABASE_URL=dbUrl;}
process.env.DATABASE_URL ||= 'postgres://test:test@127.0.0.1:5432/test';
const {pool}=await import('../db.js');
const {config}=await import('../config.js');
const {authenticate,requireCsrf,cookieName}=await import('../middleware.js');
const {stateRouter}=await import('../routes/state.js');
const {dataTransferRouter}=await import('../routes/data-transfer.js');
const token='synthetic-accreditation-session',csrf='synthetic-accreditation-csrf';
after(async()=>{if(dbUrl)await pool.end()});
let index=0;
async function fixture({present=true,role='client_admin'}={}){
 const tenant=crypto.randomUUID(),user=crypto.randomUUID(),file=crypto.randomUUID(),session=crypto.randomUUID();
 await pool.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status,is_domian_admin,subscription_managed) VALUES($1,$2,'Empresa QA',$3,'qa@example.test','active',false,false)",[tenant,'qa-'+tenant,`synthetic-rut-${index++}`]);
 await pool.query("INSERT INTO app_users(id,tenant_id,email,full_name,role,permissions,active) VALUES($1,$2,$3,'Usuario QA',$4,'{}',true)",[user,tenant,`${user}@example.test`,role]);
 await pool.query("INSERT INTO tenant_settings(tenant_id,catalogs) VALUES($1,$2::jsonb)",[tenant,JSON.stringify({operationalTimeZone:'America/Santiago'})]);
 await pool.query("INSERT INTO user_sessions(id,tenant_id,user_id,token_hash,csrf_token,expires_at,mfa_verified) VALUES($1,$2,$3,$4,$5,now()+interval '1 hour',true)",[session,tenant,user,crypto.createHash('sha256').update(token+tenant).digest('hex'),csrf]);
 const key=`tenants/${tenant}/qa`;
 await pool.query("INSERT INTO file_objects(id,tenant_id,uploaded_by,entity_type,entity_id,original_name,content_type,byte_size,storage_provider,storage_key,sha256,malware_status) VALUES($1,$2,$3,'worker_document','worker-qa','qa.pdf','application/pdf',1,'local',$4,$5,'clean')",[file,tenant,user,key,crypto.createHash('sha256').update('qa').digest('hex')]);
 if(present){await fs.mkdir(path.join(config.uploadDir,'tenants',tenant),{recursive:true});await fs.writeFile(path.join(config.uploadDir,key),'qa');}
 const docs=WORKER_COMPLIANCE_REQUIREMENTS.map((r,i)=>({...r,id:`doc-${i}`,fileId:file,vence:'2099-12-31',...(r.documentType==='IDENTITY_CARD'?{files:[{side:'front',fileId:file},{side:'back',fileId:file}]}:{})}));
 const worker={id:'worker-qa',nombre:'QA Persona',rut:'14.567.890-0',workerItems:docs};
 const assignment={id:'assignment-qa',trabId:worker.id,mantId:'project-qa',recruitmentStage:'contrato_firmado',estado:'confirmado'};
 for(const [key,data] of [['trabajadores',[worker]],['asignaciones',[assignment]],['restricted',[]],['mantenciones',[{id:'project-qa',nombre:'QA Servicio'}]]])await pool.query('INSERT INTO tenant_module_state(tenant_id,module_key,data,version,updated_by) VALUES($1,$2,$3::jsonb,1,$4)',[tenant,key,JSON.stringify(data),user]);
 const app=express();app.use(express.json());app.use(cookieParser());app.use(authenticate,requireCsrf);app.use('/api/state',stateRouter);app.use('/api/data-transfer',dataTransferRouter);app.use((error,req,res,next)=>res.status(error.status||500).json({error:error.code||error.message}));
 const server=await new Promise(resolve=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s))});
 const headers={'cookie':`${cookieName()}=${token+tenant}`,'x-csrf-token':csrf,'content-type':'application/json'};
 const send=()=>fetch(`http://127.0.0.1:${server.address().port}/api/state/modules`,{method:'PUT',headers,body:JSON.stringify({changes:{asignaciones:{version:1,data:[{...assignment,recruitmentStage:'acreditacion_enviada'}]}}})}).then(async r=>({status:r.status,body:await r.json()}));
 const backup=async(a)=>{const data=new FormData();data.append('file',new Blob([JSON.stringify({format:'nexo-klar-backup',modules:{asignaciones:[a]}})],{type:'application/json'}),'qa.json');const r=await fetch(`http://127.0.0.1:${server.address().port}/api/data-transfer/import/backup`,{method:'POST',headers:{cookie:headers.cookie,'x-csrf-token':csrf},body:data});return {status:r.status,body:await r.json()};};
 const close=()=>new Promise(resolve=>server.close(resolve));
 return {tenant,file,server,send,backup,assignment,close};
}
test('authenticated transition accepts current physical evidence',{skip:!dbUrl,timeout:15000},async()=>{const f=await fixture();try{const r=await f.send();assert.equal(r.status,200,JSON.stringify(r));}finally{await f.close();}});
test('authenticated direct transition refuses physically missing evidence',{skip:!dbUrl,timeout:15000},async()=>{const f=await fixture({present:false});try{const r=await f.send();assert.equal(r.status,409,JSON.stringify(r));assert.equal(r.body.error,'ACCREDITATION_EVIDENCE_REQUIRED');}finally{await f.close();}});
test('authenticated transition refuses a concurrently changed restrictions version',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();let unblock, signal; const gate=new Promise(r=>{unblock=r}), reached=new Promise(r=>{signal=r});
 const original=fs.stat.bind(fs);let paused=false;
 const stub=mock.method(fs,'stat',async(...args)=>{if(!paused&&String(args[0]).includes(f.tenant)){paused=true;signal();await gate;}return original(...args)});
 try {const pending=f.send();await Promise.race([reached,new Promise((_,reject)=>setTimeout(()=>reject(new Error('storage gate not reached')),5000))]);await pool.query("UPDATE tenant_module_state SET version=version+1 WHERE tenant_id=$1 AND module_key='restricted'",[f.tenant]);unblock();const r=await pending;assert.equal(r.status,409,JSON.stringify(r));assert.equal(r.body.error,'ACCREDITATION_VERSION_CONFLICT');} finally {unblock();stub.mock.restore();await f.close();}
});

test('human resources user can advance with allowed access',{skip:!dbUrl,timeout:15000},async()=>{const f=await fixture({role:'rrhh'});try{const r=await f.send();assert.equal(r.status,200,JSON.stringify(r));}finally{await f.close();}});
test('read-only user cannot submit the transition',{skip:!dbUrl,timeout:15000},async()=>{const f=await fixture({role:'consulta'});try{const r=await f.send();assert.equal(r.status,403,JSON.stringify(r));}finally{await f.close();}});
test('authenticated transition refuses concurrent logical deletion of evidence',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();let unblock,signal;const gate=new Promise(r=>{unblock=r}),reached=new Promise(r=>{signal=r});
 const original=fs.stat.bind(fs);let paused=false;const stub=mock.method(fs,'stat',async(...args)=>{if(!paused&&String(args[0]).includes(f.tenant)){paused=true;signal();await gate;}return original(...args)});
 try{const pending=f.send();await Promise.race([reached,new Promise((_,reject)=>setTimeout(()=>reject(new Error('storage gate not reached')),5000))]);await pool.query('UPDATE file_objects SET deleted_at=now() WHERE id=$1',[f.file]);unblock();const r=await pending;assert.equal(r.status,409,JSON.stringify(r));assert.equal(r.body.error,'ACCREDITATION_VERSION_CONFLICT');}finally{unblock();stub.mock.restore();await f.close();}
});

test('backup cannot introduce accreditation without evidence verification',{skip:!dbUrl,timeout:15000},async()=>{const f=await fixture({present:false});try{const r=await f.backup({...f.assignment,recruitmentStage:'acreditacion_enviada'});assert.equal(r.status,409,JSON.stringify(r));assert.equal(r.body.error,'ACCREDITATION_IMPORT_REQUIRES_REVIEW');const row=await pool.query("SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key='asignaciones'",[f.tenant]);assert.equal(row.rows[0].data[0].recruitmentStage,'contrato_firmado');}finally{await f.close();}});
test('backup preserves an unchanged historical accreditation',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture({present:false}); const historical={...f.assignment,recruitmentStage:'acreditacion_enviada'};
 try {await pool.query("UPDATE tenant_module_state SET data=$2::jsonb WHERE tenant_id=$1 AND module_key='asignaciones'",[f.tenant,JSON.stringify([historical])]);const r=await f.backup(historical);assert.equal(r.status,200,JSON.stringify(r));}
 finally {await f.close();}
});


test('authenticated accreditation rejects a timezone change during evidence verification',{skip:!dbUrl,timeout:15000},async()=>{
 const f=await fixture();let unblock,signal;const gate=new Promise(r=>{unblock=r}),reached=new Promise(r=>{signal=r});
 const original=fs.stat.bind(fs);let paused=false;const stub=mock.method(fs,'stat',async(...args)=>{if(!paused&&String(args[0]).includes(f.tenant)){paused=true;signal();await gate;}return original(...args)});
 try{const pending=f.send();await Promise.race([reached,new Promise((_,reject)=>setTimeout(()=>reject(new Error('storage gate not reached')),5000))]);await pool.query("UPDATE tenant_settings SET catalogs=$2::jsonb WHERE tenant_id=$1",[f.tenant,JSON.stringify({operationalTimeZone:'Asia/Tokyo'})]);unblock();const r=await pending;assert.equal(r.status,409,JSON.stringify(r));assert.equal(r.body.error,'ACCREDITATION_VERSION_CONFLICT');}finally{unblock();stub.mock.restore();await f.close();}
});
