import test, { before, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'
import { PGlite } from '@electric-sql/pglite'
import { OPPORTUNITY_COLLECTIONS } from '../../shared/opportunity-domain.js'

const { pool } = await import('../db.js')
const { stateRouter } = await import('../routes/state.js')
let db, tenantId, userId, pending = Promise.resolve()
const modules = ['helmetColors', 'helmetPolicies']

before(async () => {
  db = new PGlite()
  for (const file of (await fs.readdir('database/postgres')).filter(file => /^\d+.*\.sql$/.test(file)).sort()) {
    await db.exec((await fs.readFile(`database/postgres/${file}`, 'utf8')).replace(/CREATE EXTENSION IF NOT EXISTS pgcrypto;/g, ''))
  }
  mock.method(pool, 'connect', async () => {
    const previous = pending; let release
    pending = new Promise(resolve => { release = resolve }); await previous
    return { query: (sql, params) => db.query(sql, params), release }
  })
  tenantId = randomUUID(); userId = randomUUID()
  await db.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status) VALUES($1,$2,'Empresa QA','76123456-0','qa@example.test','active')",[tenantId, `qa-${tenantId}`])
  await db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$2,'qa@example.test','Administrador QA','client_admin')",[userId,tenantId])
  await db.query("INSERT INTO tenant_module_state(tenant_id,module_key,data,version) VALUES($1,'minas','[]'::jsonb,1)",[tenantId])
})
after(async () => { mock.restoreAll(); await db?.close() })

const admin = () => ({tenantId,userId,role:'client_admin',permissions:{modules:{}}})
async function invoke(path, method, {auth=admin(), query={}, body={}, subscriptionServicesOnly}={}) {
  const req={auth,query,body,subscriptionServicesOnly,params:{},method:method.toUpperCase(),headers:{},url:path,originalUrl:path}
  const res={statusCode:200,status(code){this.statusCode=code;return this},json(value){this.body=value;return this}}
  const route=stateRouter.stack.find(layer => layer.route?.path===path && layer.route.methods[method]).route
  const handlers=route.stack
  if(handlers.length>1) {
    let allowed=false
    await handlers[0].handle(req,res,err=>{if(err)throw err;allowed=true})
    if(!allowed)return res
  }
  await handlers.at(-1).handle(req,res,err=>{if(err)throw err})
  return res
}

test('full state provides authoritative zero versions for new accessible helmet modules',async()=>{
  const result=await invoke('/','get')
  assert.equal(result.statusCode,200)
  for(const key of modules) assert.equal(result.body.moduleVersions[key],0)
  assert.ok(Array.isArray(result.body.state.helmetColors))
  assert.ok(Array.isArray(result.body.state.helmetPolicies))
  const restricted=await invoke('/','get',{auth:{...admin(),tenantModules:{epp:false}}})
  for(const key of modules)assert.equal(Object.hasOwn(restricted.body.moduleVersions,key),false)
  const prevention={...admin(),role:'prevencion',permissions:{modules:{epp:true}}}
  const allowed=await invoke('/','get',{auth:prevention})
  for(const key of modules)assert.equal(allowed.body.moduleVersions[key],0)
  const denied={...prevention,permissions:{modules:{epp:false}}}
  const forbidden=await invoke('/','get',{auth:denied})
  for(const key of modules)assert.equal(Object.hasOwn(forbidden.body.moduleVersions,key),false)
  const rejected=await invoke('/modules','put',{auth:denied,body:{changes:{helmetColors:{version:0,data:[]}}}}).catch(error=>error)
  assert.equal(rejected.code,'MODULE_PERMISSION_DENIED')
  const partial=await invoke('/','get',{query:{modules:'minas'}})
  for(const key of modules)assert.equal(Object.hasOwn(partial.body.moduleVersions,key),false)
  const helmetOnly=await invoke('/','get',{query:{modules:'helmetColors,helmetPolicies'}})
  for(const key of modules){assert.equal(helmetOnly.body.moduleVersions[key],0);assert.ok(Array.isArray(helmetOnly.body.state[key]))}
  const servicesOnly=await invoke('/','get',{subscriptionServicesOnly:['oportunidades']})
  for(const key of modules){assert.equal(Object.hasOwn(servicesOnly.body.moduleVersions,key),false);assert.equal(Object.hasOwn(servicesOnly.body.state,key),false)}
})

test('real route rejects a stale helmet draft and keeps the other editor’s saved color',async()=>{
  const original=await invoke('/','get')
  const colors=original.body.state.helmetColors
  const policies=original.body.state.helmetPolicies
  assert.ok(colors.length>0); assert.ok(policies.length>0)
  const changedColors=colors.map((color,index)=>index===0?{...color,label:'Color remoto QA'}:color)
  const saveB=await invoke('/modules','put',{body:{helmetSnapshotVersion:1,reason:'QA remoto',changes:{helmetColors:{version:0,data:changedColors}}}})
  assert.equal(saveB.statusCode,200)
  const saveA=await invoke('/modules','put',{body:{helmetSnapshotVersion:1,reason:'QA borrador antiguo',changes:{helmetColors:{version:0,data:colors},helmetPolicies:{version:0,data:policies}}}})
  assert.equal(saveA.statusCode,409)
  assert.equal(saveA.body.error,'MODULE_VERSION_CONFLICT')
  const after=await invoke('/','get')
  assert.equal(after.body.state.helmetColors[0].label,'Color remoto QA')
  assert.equal(after.body.moduleVersions.helmetColors,1)
  assert.equal(after.body.moduleVersions.helmetPolicies,0)
})

test('old helmet clients are rejected without affecting an unrelated module',async()=>{
  const before=await invoke('/','get')
  const old=await invoke('/modules','put',{body:{changes:{helmetColors:{version:before.body.moduleVersions.helmetColors,data:before.body.state.helmetColors}}}})
  assert.equal(old.statusCode,409)
  assert.equal(old.body.error,'HELMET_CONFIG_REFRESH_REQUIRED')
  const after=await invoke('/','get')
  assert.deepEqual(after.body.state.helmetColors,before.body.state.helmetColors)
  assert.equal(after.body.moduleVersions.helmetColors,before.body.moduleVersions.helmetColors)
  const other=await invoke('/modules','put',{body:{changes:{minas:{version:before.body.moduleVersions.minas,data:[]}}}})
  assert.equal(other.statusCode,200)
})

test('helmet snapshots reject malformed version values, even for mixed-module writes',async()=>{
  const before=await invoke('/','get')
  for(const version of [null,'',false,'0',-1,0.5,undefined]){
    const rejected=await invoke('/modules','put',{body:{helmetSnapshotVersion:1,changes:{helmetPolicies:{version,data:before.body.state.helmetPolicies},minas:{version:before.body.moduleVersions.minas,data:[{id:'qa'}]}}}})
    assert.equal(rejected.statusCode,400,`version ${String(version)}`)
    assert.equal(rejected.body.error,'INVALID_MODULE_VERSION')
  }
  const after=await invoke('/','get')
  assert.deepEqual(after.body.state.helmetPolicies,before.body.state.helmetPolicies)
  assert.equal(after.body.moduleVersions.helmetPolicies,before.body.moduleVersions.helmetPolicies)
  assert.deepEqual(after.body.state.minas,before.body.state.minas)
  assert.equal(after.body.moduleVersions.minas,before.body.moduleVersions.minas)
})

test('a stale helmet save rolls back provisional module rows and audit',async()=>{
  const qaTenant=randomUUID(),qaUser=randomUUID()
  await db.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status) VALUES($1,$2,'Empresa conflicto QA','76123457-9','qa-conflicto@example.test','active')",[qaTenant,`qa-${qaTenant}`])
  await db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$2,'qa-conflicto@example.test','Administrador QA','client_admin')",[qaUser,qaTenant])
  await db.query("INSERT INTO tenant_module_state(tenant_id,module_key,data,version) VALUES($1,'helmetColors','[]'::jsonb,1)",[qaTenant])
  const rows=()=>db.query('SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 ORDER BY module_key',[qaTenant])
  const audits=()=>db.query('SELECT count(*)::int AS count FROM audit_log WHERE tenant_id=$1',[qaTenant])
  const before=await rows(),auditBefore=await audits()
  const conflict=await invoke('/modules','put',{
    auth:{...admin(),tenantId:qaTenant,userId:qaUser},
    body:{helmetSnapshotVersion:1,reason:'QA conflicto',changes:{helmetColors:{version:0,data:[]},helmetPolicies:{version:0,data:[]}}},
  })
  assert.equal(conflict.statusCode,409)
  assert.equal(conflict.body.error,'MODULE_VERSION_CONFLICT')
  assert.equal(conflict.body.message,'A changed module must be reloaded before saving.')
  assert.deepEqual((await rows()).rows,before.rows,'a rejected request must not create the previously missing helmetPolicies row')
  assert.deepEqual((await audits()).rows,auditBefore.rows,'a rejected request must not write audit events')
})

test('an unrelated database failure still rolls back and propagates',async t=>{
  const originalConnect=pool.connect.bind(pool)
  const fault=new Error('QA_FAULT_IN_STATE_READ')
  t.mock.method(pool,'connect',async()=>{
    const client=await originalConnect()
    return {
      query(sql,params){
        if(sql.startsWith('SELECT module_key,data,version FROM tenant_module_state'))throw fault
        return client.query(sql,params)
      },
      release(error){return client.release(error)},
    }
  })
  const before=await db.query('SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 ORDER BY module_key',[tenantId])
  await assert.rejects(invoke('/modules','put',{body:{helmetSnapshotVersion:1,changes:{helmetColors:{version:0,data:[]}}}}),error=>error===fault)
  const after=await db.query('SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 ORDER BY module_key',[tenantId])
  assert.deepEqual(after.rows,before.rows)
})

test('stale opportunity versions also roll back provisional module rows',async()=>{
  const qaTenant=randomUUID(),qaUser=randomUUID()
  await db.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status) VALUES($1,$2,'Empresa oportunidad QA','76123458-7','qa-oportunidad@example.test','active')",[qaTenant,`qa-${qaTenant}`])
  await db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$2,'qa-oportunidad@example.test','Administrador QA','client_admin')",[qaUser,qaTenant])
  await db.query("INSERT INTO tenant_module_state(tenant_id,module_key,data,version) VALUES($1,'minas','[]'::jsonb,1)",[qaTenant])
  const rows=()=>db.query('SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 ORDER BY module_key',[qaTenant])
  const before=await rows()
  const opportunityVersions=Object.fromEntries(OPPORTUNITY_COLLECTIONS.map((key,index)=>[key,index===0?1:0]))
  const conflict=await invoke('/modules','put',{
    auth:{...admin(),tenantId:qaTenant,userId:qaUser},
    body:{changes:{[OPPORTUNITY_COLLECTIONS[0]]:{version:0,data:[]}},opportunityVersions},
  })
  assert.equal(conflict.statusCode,409)
  assert.equal(conflict.body.error,'MODULE_VERSION_CONFLICT')
  assert.deepEqual((await rows()).rows,before.rows)
})


test('a conflict while materializing legacy modules rolls back the migration work',async()=>{
  const qaTenant=randomUUID(),qaUser=randomUUID()
  await db.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status) VALUES($1,$2,'Empresa histórica QA','76123459-5','qa-historica@example.test','active')",[qaTenant,`qa-${qaTenant}`])
  await db.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$2,'qa-historica@example.test','Administrador QA','client_admin')",[qaUser,qaTenant])
  await db.query("INSERT INTO tenant_state(tenant_id,state) VALUES($1,$2::jsonb)",[qaTenant,JSON.stringify({helmetColors:[],minas:[]})])
  const rows=()=>db.query('SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 ORDER BY module_key',[qaTenant])
  const legacy=()=>db.query('SELECT state FROM tenant_state WHERE tenant_id=$1',[qaTenant])
  const audits=()=>db.query('SELECT count(*)::int AS count FROM audit_log WHERE tenant_id=$1',[qaTenant])
  const before=await rows(),original=await legacy(),auditBefore=await audits()
  assert.equal(before.rows.length,0)
  const conflict=await invoke('/modules','put',{
    auth:{...admin(),tenantId:qaTenant,userId:qaUser},
    body:{helmetSnapshotVersion:1,reason:'QA migración obsoleta',changes:{helmetColors:{version:999,data:[]},helmetPolicies:{version:0,data:[]}}},
  })
  assert.equal(conflict.statusCode,409)
  assert.equal(conflict.body.error,'MODULE_VERSION_CONFLICT')
  assert.deepEqual((await rows()).rows,before.rows,'migration of the legacy state must be rolled back')
  assert.deepEqual((await legacy()).rows,original.rows,'the legacy source must be unchanged')
  assert.deepEqual((await audits()).rows,auditBefore.rows,'the rejected request must not write audit events')
})
