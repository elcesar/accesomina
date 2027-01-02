import test from 'node:test'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs/promises'

// This file must never connect to a shared or production database.  The
// database is created afresh by the dedicated GitHub Actions service.
const enabled = process.env.NEXO_DISPOSABLE_HELMET_QA === '1'

test('dos conexiones PostgreSQL rechazan la edición obsoleta y revierten el conflicto', { skip: !enabled, timeout: 90_000 }, async () => {
  const url = new URL(process.env.DATABASE_URL || '')
  assert.equal(process.env.CI, 'true')
  assert.equal(process.env.GITHUB_ACTIONS, 'true')
  assert.equal(process.env.NODE_ENV, 'test')
  assert.equal(process.env.FILE_STORAGE, 'local')
  assert.equal(process.env.AWS_EC2_METADATA_DISABLED, 'true')
  assert.equal(url.protocol, 'postgres:')
  // Prevent connection-string parameters from overriding the checked host/database.
  assert.equal(url.search, '')
  assert.equal(url.hash, '')
  assert.equal(url.hostname, '127.0.0.1')
  assert.equal(url.port, '5432')
  assert.equal(url.pathname, '/nexo_helmet_ci')
  assert.equal(url.username, 'qa')
  assert.ok(url.password === 'disposable-qa-only', 'Only the disposable CI service credentials are allowed')

  const { pool } = await import('../db.js')
  const { stateRouter } = await import('../routes/state.js')
  const tenant = randomUUID(), firstUser = randomUUID(), secondUser = randomUUID()
  const atomicTenant = randomUUID(), atomicUser = randomUUID()
  const auth = (tenantId, userId) => ({ tenantId, userId, role: 'client_admin', subscriptionManaged: false, permissions: { modules: {} } })

  async function invoke(path, method, { identity, body = {} }) {
    const req = { auth: identity, query: {}, params: {}, body, method: method.toUpperCase(), headers: {}, url: path, originalUrl: path }
    const res = { statusCode: 200, status(code) { this.statusCode = code; return this }, json(value) { this.body = value; return this } }
    const route = stateRouter.stack.find(layer => layer.route?.path === path && layer.route.methods[method])?.route
    assert.ok(route, `Missing ${method} ${path}`)
    if (route.stack.length > 1) {
      let allowed = false
      await route.stack[0].handle(req, res, error => { if (error) throw error; allowed = true })
      if (!allowed) return res
    }
    await route.stack.at(-1).handle(req, res, error => { if (error) throw error })
    return res
  }

  try {
    const environment = await pool.query("SELECT current_database() AS name, current_user AS username, to_regclass('public.tenants') AS tenants_table")
    assert.equal(environment.rows[0].name, 'nexo_helmet_ci')
    assert.equal(environment.rows[0].username, 'qa')
    assert.equal(environment.rows[0].tenants_table, null, 'Refuse a database with an existing Nexo schema')
    const tables = await pool.query("SELECT count(*)::int AS count FROM pg_catalog.pg_tables WHERE schemaname NOT IN ('pg_catalog','information_schema') AND schemaname NOT LIKE 'pg_%'")
    assert.equal(tables.rows[0].count, 0, 'Refuse a nonempty database before applying migrations')
    // Apply the real schema to this brand-new CI database, but skip the
    // production-oriented seed (002) so no real tenant details are inserted.
    const migrations = (await fs.readdir('database/postgres')).filter(name => /^\d+.*\.sql$/.test(name) && !name.startsWith('002_')).sort()
    for (const file of migrations) await pool.query(await fs.readFile(`database/postgres/${file}`, 'utf8'))
    await pool.query("INSERT INTO tenants(id,tenant_code,company_name,rut,admin_email,status) VALUES($1,$2,'Empresa QA A','76000111-1','qa-a@example.test','active'),($3,$4,'Empresa QA B','76000222-2','qa-b@example.test','active')", [tenant, `qa-${tenant}`, atomicTenant, `qa-${atomicTenant}`])
    await pool.query("INSERT INTO app_users(id,tenant_id,email,full_name,role) VALUES($1,$2,'qa-1@example.test','QA Uno','client_admin'),($3,$2,'qa-2@example.test','QA Dos','client_admin'),($4,$5,'qa-3@example.test','QA Tres','client_admin')", [firstUser, tenant, secondUser, atomicUser, atomicTenant])
    await pool.query("INSERT INTO tenant_module_state(tenant_id,module_key,data,version) VALUES($1,'helmetColors','[]'::jsonb,1)", [atomicTenant])

    const snapshot = await invoke('/', 'get', { identity: auth(tenant, firstUser) })
    assert.equal(snapshot.statusCode, 200)
    const colors = snapshot.body.state.helmetColors
    const initialVersion = snapshot.body.moduleVersions.helmetColors
    assert.ok(Array.isArray(colors) && colors.length > 0)
    assert.ok(Number.isSafeInteger(initialVersion))
    const change = (userId, label) => invoke('/modules', 'put', {
      identity: auth(tenant, userId),
      body: { helmetSnapshotVersion: 1, reason: 'QA concurrencia aislada', changes: { helmetColors: { version: initialVersion, data: colors.map((row, i) => i === 0 ? { ...row, label } : row) } } },
    })

    // Hold the tenant row so both requests have to enter their own PostgreSQL
    // transactions before either is allowed to commit. Check the two backend
    // process IDs rather than assuming Promise.all means actual concurrency.
    const blocker = await pool.connect()
    let open = false, pair
    try {
      await blocker.query('BEGIN')
      open = true
      await blocker.query('SELECT id FROM tenants WHERE id=$1 FOR UPDATE', [tenant])
      pair = Promise.all([change(firstUser, 'Color QA A'), change(secondUser, 'Color QA B')])
        .then(results => ({ results }), error => ({ error }))
      let blockedPids = []
      for (let attempt = 0; attempt < 100; attempt++) {
        const waiting = await pool.query("SELECT pid FROM pg_stat_activity WHERE datname=current_database() AND wait_event_type='Lock' AND query LIKE 'SELECT id,subscription_managed,subscription_services,status,is_domian_admin,rut,company_name FROM tenants%' ORDER BY pid")
        blockedPids = waiting.rows.map(row => row.pid)
        if (new Set(blockedPids).size >= 2) break
        await new Promise(resolve => setTimeout(resolve, 50))
      }
      assert.ok(new Set(blockedPids).size >= 2, 'Two separate PostgreSQL backends must be waiting on the tenant lock')
      await blocker.query('COMMIT')
      open = false
      const outcome = await pair
      if (outcome.error) throw outcome.error
      const [first, second] = outcome.results
      assert.deepEqual([first.statusCode, second.statusCode].sort(), [200, 409])
      const rejected = first.statusCode === 409 ? first : second
      assert.equal(rejected.body.error, 'MODULE_VERSION_CONFLICT')
      const expectedLabel = first.statusCode === 200 ? 'Color QA A' : 'Color QA B'
      const stored = await pool.query("SELECT data,version FROM tenant_module_state WHERE tenant_id=$1 AND module_key='helmetColors'", [tenant])
      assert.equal(stored.rows.length, 1)
      assert.ok(Number.isSafeInteger(Number(stored.rows[0].version)))
      assert.equal(Number(stored.rows[0].version), initialVersion + 1)
      assert.equal(stored.rows[0].data[0].label, expectedLabel)
      const audit = await pool.query("SELECT count(*)::int AS count FROM audit_log WHERE tenant_id=$1 AND entity_type='helmetColors' AND action='module.updated'", [tenant])
      assert.equal(audit.rows[0].count, 1)
      console.log(`QA concurrencia PostgreSQL: dos procesos ${blockedPids.length}, respuestas 200/409, una actualización y una auditoría`)
    } finally {
      if (open) await blocker.query('ROLLBACK')
      blocker.release()
      if (pair) await pair
    }

    // A rejected stale update must roll back even rows inserted as preparation.
    const before = await pool.query('SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 ORDER BY module_key', [atomicTenant])
    const beforeAudit = await pool.query('SELECT count(*)::int AS count FROM audit_log WHERE tenant_id=$1', [atomicTenant])
    const stale = await invoke('/modules', 'put', { identity: auth(atomicTenant, atomicUser), body: { helmetSnapshotVersion: 1, changes: { helmetColors: { version: 0, data: [] }, helmetPolicies: { version: 0, data: [] } } } })
    assert.equal(stale.statusCode, 409)
    assert.equal(stale.body.error, 'MODULE_VERSION_CONFLICT')
    const after = await pool.query('SELECT module_key,data,version FROM tenant_module_state WHERE tenant_id=$1 ORDER BY module_key', [atomicTenant])
    const afterAudit = await pool.query('SELECT count(*)::int AS count FROM audit_log WHERE tenant_id=$1', [atomicTenant])
    assert.deepEqual(after.rows, before.rows, 'A rejected change must not create auxiliary rows')
    assert.equal(afterAudit.rows[0].count, beforeAudit.rows[0].count)
    console.log('QA atomicidad PostgreSQL: conflicto 409 sin filas auxiliares ni auditoría añadidas')
  } finally {
    await pool.end()
  }
})
