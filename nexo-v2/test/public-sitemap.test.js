import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PUBLIC_PLANS_APPROVED, publicSitemapPages } from '../src/config/public-pages.js'

test('el sitemap incluye planes solo cuando está aprobado', () => {
  assert.ok(!publicSitemapPages(false).some(page => page.path === '/planes'))
  assert.ok(publicSitemapPages(true).some(page => page.path === '/planes'))
  assert.ok(!publicSitemapPages(true).some(page => page.path === '/crear-empresa'))
})

test('el sitemap compilado respeta la política comercial vigente', () => {
  const xml = readFileSync(new URL('../dist/sitemap.xml', import.meta.url), 'utf8')
  assert.equal(xml.includes('<loc>https://nexoklar.com/planes</loc>'), PUBLIC_PLANS_APPROVED)
  assert.ok(!xml.includes('<loc>https://nexoklar.com/crear-empresa</loc>'))
  for (const page of publicSitemapPages()) {
    assert.ok(xml.includes(`<loc>https://nexoklar.com${page.path}</loc>`), page.path)
  }
})
