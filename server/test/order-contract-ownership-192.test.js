import test from 'node:test';
import assert from 'node:assert/strict';
import { resolveContractClientId, contractBelongsToClient } from '../../shared/contract-client.js';
import { validateTenantState, validateAppendChanges } from '../validation.js';

const clients = [{ id: 'a', nombre: 'Cliente Norte' }, { id: 'b', nombre: 'Cliente Sur' }];
const order = patch => ({ id: 'o1', nombre: 'Orden QA', minaId: 'a', contratoId: 'c1', ...patch });
const state = (contract, project = order()) => ({ minas: clients, contratos: [contract], mantenciones: [project] });

for (const [label, contract] of [
  ['canonical', { minaId: 'a' }], ['clientId', { clientId: 'a' }],
  ['clienteId', { clienteId: 'a' }], ['cliente name', { cliente: 'Cliente Norte' }],
  ['vinculo name', { vinculo: 'Cliente Norte' }],
]) {
  test(`resolves and validates ${label} in full and append flows`, () => {
    const c = { id: 'c1', ...contract };
    assert.equal(resolveContractClientId(c, clients), 'a');
    assert.equal(contractBelongsToClient(c, 'b', clients), false);
    assert.doesNotThrow(() => validateTenantState(state(c)));
    const base = { minas: clients, contratos: [c], mantenciones: [] };
    assert.equal(validateAppendChanges(base, { ...base, mantenciones: [order()] }, ['mantenciones']), true);
    assert.throws(() => validateTenantState(state(c, order({ minaId: 'b' }))), { code: 'INVALID_REFERENCE' });
    assert.throws(() => validateAppendChanges(base, { ...base, mantenciones: [order({ minaId: 'b' })] }, ['mantenciones']), { code: 'INVALID_REFERENCE' });
  });
}

test('refuses ambiguous, conflicting or unresolved historical ownership', () => {
  const duplicateNames = [...clients, { id: 'c', nombre: 'Cliente Norte' }];
  assert.equal(resolveContractClientId({ cliente: 'Cliente Norte' }, duplicateNames), '');
  assert.equal(resolveContractClientId({ clienteId: 'a', vinculo: 'Cliente Sur' }, clients), '');
  assert.equal(resolveContractClientId({ cliente: 'Cliente desconocido' }, clients), '');
  assert.equal(resolveContractClientId({ minaId: 'a', cliente: 'Cliente Sur' }, clients), 'a');
  assert.throws(() => validateTenantState(state({ id: 'c1', cliente: 'Desconocido' })), { code: 'INVALID_REFERENCE' });
  assert.throws(() => validateTenantState(state({ id: 'c1', clienteId: 'a', vinculo: 'Cliente Sur' })), { code: 'INVALID_REFERENCE' });
});

test('preserves unchanged legacy association on unrelated edit, rejects new conflicting association', () => {
  const before = state({ id: 'c1', cliente: 'Desconocido' });
  const edited = structuredClone(before); edited.mantenciones[0].descripcion = 'otro detalle';
  assert.doesNotThrow(() => validateTenantState(edited, { previousState: before }));
  const changed = structuredClone(before); changed.mantenciones[0].minaId = 'b';
  assert.throws(() => validateTenantState(changed, { previousState: before }), { code: 'INVALID_REFERENCE' });
});

test('does not permit changing ownership of a contract already used by an order', () => {
  const before = state({ id: 'c1', clienteId: 'a' });
  const changed = structuredClone(before); changed.contratos[0].clienteId = 'b';
  assert.throws(() => validateTenantState(changed, { previousState: before }), { code: 'INVALID_REFERENCE' });
  const renamed = structuredClone(before); renamed.contratos[0] = { id: 'c1', cliente: 'Cliente Norte' };
  const afterRename = structuredClone(renamed); afterRename.minas[0].nombre = 'Renamed client';
  assert.throws(() => validateTenantState(afterRename, { previousState: renamed }), { code: 'INVALID_REFERENCE' });
});

test('permits orders without contract and rejects missing contracts', () => {
  assert.doesNotThrow(() => validateTenantState(state({ id: 'c1', minaId: 'a' }, order({ contratoId: '' }))));
  assert.throws(() => validateTenantState(state({ id: 'c1', minaId: 'a' }, order({ contratoId: 'missing' }))), { code: 'INVALID_REFERENCE' });
});
