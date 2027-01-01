import assert from 'node:assert/strict'
import test from 'node:test'
import { readFile } from 'node:fs/promises'

test('contracts table has one descriptive caption', async () => {
  const contracts = await readFile(new URL('../../nexo-v2/src/pages/ContratosPage.jsx', import.meta.url), 'utf8')
  assert.equal((contracts.match(/<caption(?:\s|>)/g) || []).length, 1)
  assert.match(contracts, /<caption>Contratos, cliente vinculado, estado, vigencia y documento<\/caption>/)
})
