import test from 'node:test';
import assert from 'node:assert/strict';
import { PGlite } from '@electric-sql/pglite';
import { hasEffectiveNonpaymentHold } from '../tenant-commercial-status.js';

test('muestra solo suspensiones por no pago vigentes de la propia empresa', async () => {
 const db = new PGlite();
 try {
  await db.exec(`
   CREATE TABLE subscription_contracts (id text, tenant_id text, is_current boolean, starts_at timestamptz);
   CREATE TABLE subscription_nonpayment_holds (tenant_id text, subscription_id text, effective_at timestamptz, released_at timestamptz);
   INSERT INTO subscription_contracts VALUES
    ('a', 'a', true, now() - interval '1 day'),
    ('b', 'b', true, now() - interval '1 day'),
    ('old', 'c', false, now() - interval '1 day'),
    ('future-contract', 'd', true, now() + interval '1 day'),
    ('future-hold', 'e', true, now() - interval '1 day'),
    ('released', 'f', true, now() - interval '1 day');
   INSERT INTO subscription_nonpayment_holds VALUES
    ('a', 'a', now() - interval '1 minute', NULL),
    ('c', 'old', now() - interval '1 minute', NULL),
    ('d', 'future-contract', now() - interval '1 minute', NULL),
    ('e', 'future-hold', now() + interval '1 day', NULL),
    ('f', 'released', now() - interval '1 day', now() - interval '1 minute');
  `);
  assert.equal(await hasEffectiveNonpaymentHold(db, 'a'), true);
  for (const tenant of ['b','c','d','e','f','unknown']) {
   assert.equal(await hasEffectiveNonpaymentHold(db, tenant), false, tenant);
  }
 } finally { await db.close(); }
});
