import test from 'node:test'
import assert from 'node:assert/strict'
import Papa from 'papaparse'

process.env.SUBSCRIPTIONS_FIXTURE_SERVER = '1'
const { createSubscriptionQaApp, QA_IDS } = await import('./subscriptions-http.test.js')

test('CSV de vehículos y alojamientos mantiene API antigua y permite ida y vuelta en versión 2', async () => {
  const fixture = await createSubscriptionQaApp()
  const headers = { 'x-qa-account': 'admin' }
  try {
    for (const [key, data] of Object.entries({
      minas: [{ id: 'client-a', nombre: 'Cliente A' }, { id: 'client-b', nombre: 'Cliente B' }],
      vehiculos: [{ id: 'veh-qa', tipo: 'Camioneta', nombre: 'Vehículo QA', minaIds: ['client-a', 'client-b'], autorizacionMinera: '2030-01-01', estado: 'operativo' }],
      hoteles: [{ id: 'hotel-qa', nombre: 'Hotel QA', ciudad: 'Santiago', minaIds: ['client-a', 'client-b'] }],
    })) {
      await fixture.db.query('INSERT INTO tenant_module_state(tenant_id,module_key,data) VALUES($1,$2,$3::jsonb) ON CONFLICT(tenant_id,module_key) DO UPDATE SET data=EXCLUDED.data', [QA_IDS.tenant, key, JSON.stringify(data)])
    }

    for (const type of ['vehiculos', 'hoteles']) {
      for (const version of [1, 2]) {
        const suffix = version === 1 ? '' : '?version=2'
        const templateResponse = await fetch(`${fixture.base}/api/data-transfer/template/${type}${suffix}`, { headers })
        assert.equal(templateResponse.status, 200)
        const template = Papa.parse((await templateResponse.text()).replace(/^\uFEFF/, ''), { header: true })
        assert.ok(template.meta.fields.includes(version === 1 ? 'mineras' : 'clientes'))
        assert.ok(!template.meta.fields.includes(version === 1 ? 'clientes' : 'mineras'))

        const exported = await fetch(`${fixture.base}/api/data-transfer/export/${type}${suffix}`, { headers })
        assert.equal(exported.status, 200)
        const csv = await exported.text()
        const parsed = Papa.parse(csv.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true })
        assert.equal(parsed.data.length, 1)
        assert.equal(parsed.data[0][version === 1 ? 'mineras' : 'clientes'], 'Cliente A;Cliente B')
        if (type === 'vehiculos') assert.equal(parsed.data[0][version === 1 ? 'autorizacion_minera' : 'autorizacion_cliente'], '2030-01-01')

        const form = new FormData()
        form.set('file', new Blob([csv], { type: 'text/csv' }), `${type}.csv`)
        form.set('mode', 'replace')
        const imported = await fetch(`${fixture.base}/api/data-transfer/import/${type}`, { method: 'POST', headers, body: form })
        const result = await imported.json()
        assert.equal(imported.status, 200, JSON.stringify(result))
        const stored = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, type])) .rows[0].data
        assert.deepEqual(stored[0].minaIds, ['client-a', 'client-b'])
        if (type === 'vehiculos') assert.equal(stored[0].autorizacionMinera, '2030-01-01')
      }
    }

    // Identical names and names containing a separator must preserve IDs.
    await fixture.db.query("UPDATE tenant_module_state SET data=$3::jsonb WHERE tenant_id=$1 AND module_key=$2", [QA_IDS.tenant, 'minas', JSON.stringify([
      { id: 'client-a', nombre: 'Mismo cliente', mandante: 'Mandante A' }, { id: 'client-b', nombre: 'Mismo cliente', mandante: 'Mandante B' },
      { id: 'client-c', nombre: 'Empresa, S.A.' }, { id: 'client-d', nombre: 'Empresa; Norte' },
    ])])
    for (const type of ['vehiculos', 'hoteles']) {
      const current = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, type])).rows[0].data
      current[0].minaIds = ['client-b', 'client-c', 'client-d']
      await fixture.db.query('UPDATE tenant_module_state SET data=$3::jsonb WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, type, JSON.stringify(current)])
      for (const version of [1, 2]) {
        const suffix = version === 1 ? '' : '?version=2'
        const response = await fetch(`${fixture.base}/api/data-transfer/export/${type}${suffix}`, { headers })
        assert.equal(response.status, 200)
        const csv = await response.text()
        const parsed = Papa.parse(csv.replace(/^\uFEFF/, ''), { header: true, skipEmptyLines: true })
        assert.equal(parsed.data[0][version === 1 ? 'mineras' : 'clientes'], 'client-b;client-c;client-d')
        const form = new FormData()
        form.set('file', new Blob([csv], { type: 'text/csv' }), 'roundtrip.csv')
        form.set('mode', 'replace')
        const result = await fetch(`${fixture.base}/api/data-transfer/import/${type}`, { method: 'POST', headers, body: form })
        assert.equal(result.status, 200, await result.text())
        const stored = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, type])).rows[0].data
        assert.deepEqual(stored[0].minaIds, ['client-b', 'client-c', 'client-d'])
      }
      const beforeAmbiguous = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, type])).rows[0].data
      const fields = type === 'vehiculos' ? 'tipo,nombre,clientes\nCamioneta,QA,Mismo cliente' : 'nombre,ciudad,clientes\nQA,Santiago,Mismo cliente'
      const invalid = new FormData()
      invalid.set('file', new Blob([fields], { type: 'text/csv' }), 'ambiguous.csv')
      invalid.set('mode', 'replace')
      const response = await fetch(`${fixture.base}/api/data-transfer/import/${type}`, { method: 'POST', headers, body: invalid })
      const body = await response.json()
      assert.equal(response.status, 400)
      assert.equal(body.persisted, false)
      assert.equal(body.issues[0].code, 'AMBIGUOUS_REFERENCE')
      assert.equal(body.issues[0].column, 'clientes')
      const unchanged = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, type])).rows[0].data
      assert.deepEqual(unchanged, beforeAmbiguous)
    }

    const duplicated = new FormData()
    duplicated.set('file', new Blob(['nombre,ciudad,clientes,CLIENTES\nQA,Santiago,client-a,client-b'], { type: 'text/csv' }), 'duplicado.csv')
    duplicated.set('mode', 'replace')
    const beforeDuplicate = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, 'hoteles'])).rows[0].data
    const duplicateResponse = await fetch(`${fixture.base}/api/data-transfer/import/hoteles`, { method: 'POST', headers, body: duplicated })
    const duplicateBody = await duplicateResponse.json()
    assert.equal(duplicateResponse.status, 400)
    assert.equal(duplicateBody.persisted, false)
    assert.equal(duplicateBody.issues[0].code, 'DUPLICATE_COLUMN')
    assert.deepEqual((await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, 'hoteles'])).rows[0].data, beforeDuplicate)

    for (const type of ['vehiculos', 'hoteles']) {
      const beforeMissing = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, type])).rows[0].data
      const orphan = [{ ...beforeMissing[0], minaIds: ['cliente-inexistente-qa'] }]
      await fixture.db.query('UPDATE tenant_module_state SET data=$3::jsonb WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, type, JSON.stringify(orphan)])
      for (const suffix of ['', '?version=2']) {
        const response = await fetch(`${fixture.base}/api/data-transfer/export/${type}${suffix}`, { headers })
        assert.equal(response.status, 409)
        const raw = await response.text()
        assert.equal(JSON.parse(raw).error, 'CSV_MISSING_CLIENT_REFERENCE')
        assert.ok(!raw.includes('cliente-inexistente-qa'))
        const unchanged = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, type])).rows[0].data
        assert.deepEqual(unchanged, orphan)
      }
      await fixture.db.query('UPDATE tenant_module_state SET data=$3::jsonb WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, type, JSON.stringify(beforeMissing)])
    }

    const clients = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, 'minas'])).rows[0].data
    clients.push({ id: 'id;irrepresentable', nombre: 'Nombre, irrepresentable' })
    await fixture.db.query('UPDATE tenant_module_state SET data=$3::jsonb WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, 'minas', JSON.stringify(clients)])
    const unsafe = [{ id: 'hotel-unsafe', nombre: 'QA', ciudad: 'Santiago', minaIds: ['id;irrepresentable'] }]
    await fixture.db.query('UPDATE tenant_module_state SET data=$3::jsonb WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, 'hoteles', JSON.stringify(unsafe)])
    const unsafeExport = await fetch(`${fixture.base}/api/data-transfer/export/hoteles?version=2`, { headers })
    assert.equal(unsafeExport.status, 409)
    assert.equal((await unsafeExport.json()).error, 'CSV_UNSAFE_CLIENT_REFERENCE')
    await fixture.db.query('UPDATE tenant_module_state SET data=$3::jsonb WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, 'hoteles', JSON.stringify(beforeDuplicate)])

    const invalidVersion = await fetch(`${fixture.base}/api/data-transfer/export/vehiculos?version=3`, { headers })
    assert.equal(invalidVersion.status, 400)

    const before = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, 'hoteles'])).rows[0].data
    const form = new FormData()
    form.set('file', new Blob(['nombre,ciudad,clientes,mineras\nHotel ambiguo,Santiago,Cliente A,Cliente B'], { type: 'text/csv' }), 'ambiguo.csv')
    form.set('mode', 'replace')
    const rejected = await fetch(`${fixture.base}/api/data-transfer/import/hoteles`, { method: 'POST', headers, body: form })
    const result = await rejected.json()
    assert.equal(rejected.status, 400)
    assert.equal(result.persisted, false)
    assert.equal(result.issues[0].code, 'AMBIGUOUS_COLUMN')
    const after = (await fixture.db.query('SELECT data FROM tenant_module_state WHERE tenant_id=$1 AND module_key=$2', [QA_IDS.tenant, 'hoteles'])).rows[0].data
    assert.deepEqual(after, before)
  } finally {
    await fixture.close()
  }
})
