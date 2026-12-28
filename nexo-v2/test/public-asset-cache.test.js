import test from 'node:test'
import assert from 'node:assert/strict'
import { publicAsset } from '../src/services/public-asset.js'

test('a new build obtains a distinct image URL and preserves existing queries', () => {
  const oldImage = publicAsset('/product-overview.svg', 'old-commit')
  const newImage = publicAsset('/product-overview.svg', 'new-commit')
  assert.notEqual(newImage, oldImage)
  assert.equal(new URL(newImage, 'https://nexoklar.com').pathname, '/product-overview.svg')
  assert.equal(new URL(newImage, 'https://nexoklar.com').searchParams.get('v'), 'new-commit')
  const logo = new URL(publicAsset('/brand/NK-color-horizontal.svg?format=svg', 'version 2'), 'https://nexoklar.com')
  assert.equal(logo.searchParams.get('format'), 'svg')
  assert.equal(logo.searchParams.get('v'), 'version 2')
})
