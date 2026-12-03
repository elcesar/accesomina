import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const html = readFileSync(new URL('../dist/index.html', import.meta.url), 'utf8')
const version = process.env.GITHUB_SHA?.slice(0, 7)
assert.ok(version, 'GITHUB_SHA must identify the release')
for (const asset of ['NK-favico.svg', 'nexoklar-og.png']) {
  assert.ok(html.includes(`${asset}?v=${version}`), `Missing versioned ${asset}`)
}
