import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { formatRut, isValidRut } from '../../nexo-v2/src/services/rut.js';

test('worker RUT input keeps Chilean separators and verifies its digit', () => {
  assert.equal(formatRut('138483797'), '13.848.379-7');
  assert.equal(formatRut('12.345.678-k'), '12.345.678-K');
  assert.equal(isValidRut('13.848.379-7'), true);
  assert.equal(isValidRut('13.848.379-6'), false);
});

test('Issue #480: workers list formats stored RUT values without changing their identifiers', () => {
  assert.equal(formatRut('123456785'), '12.345.678-5');
  assert.equal(formatRut('12.345.678-5'), '12.345.678-5');
  assert.equal(formatRut('12345678k'), '12.345.678-K');

  const page = readFileSync(new URL('../../nexo-v2/src/pages/TrabajadoresPage.jsx', import.meta.url), 'utf8');
  assert.match(page, /import \{ formatRut \} from '\.\.\/services\/rut\.js'/);
  assert.match(page, /persona\.rut \? formatRut\(persona\.rut\) : 'Sin RUT'/);
});
