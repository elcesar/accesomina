import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import { randomUUID } from 'node:crypto'
import pg from 'pg'
import express from 'express'
import cookieParser from 'cookie-parser'

// This test may only run on the disposable PostgreSQL service in GitHub CI.
const enabled = process.env.NEXO_HELMET_HTTP_CI === '1'
test('HTTP de cascos respeta perfiles y RLS y rechaza escritura obsoleta', { skip: !enabled, timeout: 120000 }, async () => {
  const adminUrl = new URL(process.env.QA_ADMIN_DATABASE_URL || '')
  const runtimeUrl = new URL(process.env.DATABASE_URL || '')
  assert.equal(process.env.CI, 'true')
  assert.equal(process.env.NODE_ENV, 'test')
  for (const u of [adminUrl, runtimeUrl]) {
    assert.equal(u.hostname, '127.0.0.1')
    assert.equal(u.port, '5432')
    assert.equal(u.pathname, '/nexo_helmet_http_ci')
  }
  assert.equal(adminUrl.username, 'qa_owner')
  assert.equal(runtimeUrl.username, 'qa_runtime')
  assert.equal(process.env.FILE_STORAGE, 'local')
  assert.equal(process.env.AWS_EC2_METADATA_DISABLED, 'true')
  const admin = new pg.Pool({ connectionString: adminUrl.toString(), max: 4 })
  let runtime, server
  try {
    assert.equal((await admin.query('select current_database() as db')).rows[0].db, 'nexo_helmet_http_ci')
    // Skip production-oriented seed; every tenant and identity below is fictional.
    const migrations = (await fs.readdir('database/postgres')).filter(n => /^\d+.*\.sql$/.test(n) && !n.startsWith('002_')).sort()
    for (const file of migrations) await admin.query(await fs.readFile(`database/postgres/${file}`, 'utf8'))
    await admin.query("CREATE ROLE qa_runtime LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOBYPASSRLS PASSWORD 'ephemeral-only'")
    await admin.query('GRANT USAGE ON SCHEMA public TO qa_runtime')
    await admin.query('GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO qa_runtime')
    await admin.query('GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO qa_runtime')
    const attrs = (await admin.query("SELECT rolsuper,rolbypassrls FROM pg_roles WHERE rolname='qa_runtime'")).rows[0]
    assert.deepEqual(attrs, { rolsuper: false, rolbypassrls: false })
    const a = randomUUID(), b = randomUUID(), adminA = randomUUID(), adminA2 = randomUUID(), adminB = randomUUID(), viewer = randomUUID(), denied = randomUUID()
    await admin.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status) VALUES($1,$2,'Empresa QA A','76000111-1','qa-a@example.test','active'),($3,$4,'Empresa QA B','76000222-2','qa-b@example.test','active')", [a, `qa-${a}`, b, `qa-${b}`])
    await admin.query("INSERT INTO app_users(id,tenant_id,email,full_name,role,active,permissions) VALUES($1,$2,'qa-admin-a@example.test','QA A','client_admin',true,'{\"modules\":{}}'),($3,$4,'qa-admin-b@example.test','QA B','client_admin',true,'{\"modules\":{}}'),($5,$2,'qa-view@example.test','QA lectura','consulta',true,'{\"modules\":{\"epp\":true}}'),($6,$2,'qa-denied@example.test','QA sin EPP','prevencion',true,'{\"modules\":{\"epp\":false}}'),($7,$2,'qa-admin-a2@example.test','QA A Dos','client_admin',true,'{\"modules\":{}}')", [adminA,a,adminB,b,viewer,denied,adminA2])
    await admin.query("INSERT INTO tenant_module_state(tenant_id,module_key,data,version) VALUES($1,'helmetColors',$2::jsonb,1),($3,'helmetColors',$4::jsonb,1)", [a,JSON.stringify([{code:'azul',label:'Color QA A',active:true}]),b,JSON.stringify([{code:'azul',label:'Color QA B',active:true}])])

    const { sha256 } = await import('../security.js')
    const sessions = []
    for (const [tenantId,userId] of [[a,adminA],[b,adminB],[a,viewer],[a,denied],[a,adminA2]]) {
      const token = `qa-${randomUUID()}`, csrf = `qa-${randomUUID()}`
      await admin.query("INSERT INTO user_sessions(tenant_id,user_id,token_hash,csrf_token,expires_at,mfa_verified) VALUES($1,$2,$3,$4,now()+interval '1 hour',true)",[tenantId,userId,sha256(token),csrf])
      sessions.push({token,csrf})
    }
    const { pool } = await import('../db.js')
    runtime = pool
    const currentRole = (await runtime.query('select current_user as name, rolsuper, rolbypassrls from pg_roles where rolname=current_user')).rows[0]
    assert.equal(currentRole.name, 'qa_runtime')
    assert.equal(currentRole.rolsuper, false)
    assert.equal(currentRole.rolbypassrls, false)
    const { authenticate, requireCsrf, requireMfa, errorHandler } = await import('../middleware.js')
    const { stateRouter } = await import('../routes/state.js')
    const app = express()
    app.use(express.json({limit:'8mb'}));app.use(cookieParser())
    app.use('/api/state',authenticate,requireCsrf,requireMfa,stateRouter)
    app.use(errorHandler)
    server = await new Promise((resolve,reject)=>{const s=app.listen(0,'127.0.0.1',()=>resolve(s));s.once('error',reject)})
    const base=`http://127.0.0.1:${server.address().port}/api/state`
    async function call(method,path,session,body,csrfOverride) {
      const headers={}
      if(session){headers.cookie=`nexo_klar_session=${session.token}`;headers['x-csrf-token']=csrfOverride??session.csrf}
      if(body!==undefined)headers['content-type']='application/json'
      const res=await fetch(`${base}${path}`,{method,headers,...(body===undefined?{}:{body:JSON.stringify(body)})})
      return {status:res.status,body:await res.json()}
    }
    assert.equal((await call('GET','/',null)).status,401)
    const own = await call('GET','/?modules=helmetColors,helmetPolicies',sessions[0])
    const other = await call('GET','/?modules=helmetColors,helmetPolicies',sessions[1])
    assert.equal(own.status,200);assert.equal(other.status,200)
    assert.equal(own.body.state.helmetColors[0].label,'Color QA A')
    assert.equal(other.body.state.helmetColors[0].label,'Color QA B')
    const view = await call('GET','/?modules=helmetColors,helmetPolicies',sessions[2])
    assert.equal(view.status,200)
    assert.equal(view.body.state.helmetColors[0].label,'Color QA A')
    const snapshot={helmetSnapshotVersion:1,changes:{helmetColors:{version:1,data:own.body.state.helmetColors}}}
    assert.equal((await call('PUT','/modules',sessions[2],snapshot)).status,403)
    assert.equal((await call('GET','/?modules=helmetColors',sessions[3])).status,403)
    assert.equal((await call('PUT','/modules',sessions[3],snapshot)).status,403)
    assert.equal((await call('PUT','/modules',sessions[0],snapshot,'csrf-ficticio-incorrecto')).status,403)
    const a1={helmetSnapshotVersion:1,reason:'QA HTTP',changes:{helmetColors:{version:1,data:own.body.state.helmetColors.map((row,i)=>i===0?{...row,label:'Color QA actualizado'}:row)}}}
    assert.equal((await call('PUT','/modules',sessions[0],a1)).status,200)
    const beforeStale=(await admin.query("SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 AND module_key IN ('helmetColors','helmetPolicies') ORDER BY module_key",[a])).rows
    const beforeStaleAudit=(await admin.query('SELECT count(*)::int AS n FROM audit_log WHERE tenant_id=$1',[a])).rows[0].n
    const stale=await call('PUT','/modules',sessions[4],snapshot)
    assert.equal(stale.status,409);assert.equal(stale.body.error,'MODULE_VERSION_CONFLICT')
    const afterStale=(await admin.query("SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 AND module_key IN ('helmetColors','helmetPolicies') ORDER BY module_key",[a])).rows
    const afterStaleAudit=(await admin.query('SELECT count(*)::int AS n FROM audit_log WHERE tenant_id=$1',[a])).rows[0].n
    assert.deepEqual(afterStale,beforeStale,'La escritura obsoleta no puede crear ni cambiar filas de casco')
    assert.equal(afterStaleAudit,beforeStaleAudit,'La escritura obsoleta no puede agregar auditoría')
    const after=await call('GET','/?modules=helmetColors,helmetPolicies',sessions[0])
    assert.equal(after.body.state.helmetColors[0].label,'Color QA actualizado')
    assert.equal((await call('GET','/?modules=helmetColors',sessions[1])).body.state.helmetColors[0].label,'Color QA B')
    const audit=await admin.query("SELECT tenant_id,count(*)::int AS n FROM audit_log WHERE entity_type='helmetColors' AND action='module.updated' GROUP BY tenant_id")
    assert.equal(audit.rows.find(row=>row.tenant_id===a)?.n,1)
    assert.equal(audit.rows.find(row=>row.tenant_id===b),undefined)
    const c=await runtime.connect()
    try {
      await c.query('BEGIN');await c.query("SELECT set_config('app.current_tenant_id',$1,true)",[a])
      const rows=await c.query("SELECT tenant_id FROM tenant_module_state WHERE module_key='helmetColors' ORDER BY tenant_id")
      assert.deepEqual(rows.rows.map(row=>row.tenant_id),[a])
      await c.query('COMMIT')
    } finally {c.release()}
    console.log('QA HTTP/RLS: roles, CSRF, aislamiento y conflicto 409 verificados con dos empresas ficticias')
  } finally {
    if(server) await new Promise(resolve=>server.close(resolve))
    if(runtime) await runtime.end()
    await admin.end()
  }
})
