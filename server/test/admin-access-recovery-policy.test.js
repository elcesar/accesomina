import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
const backend = readFileSync(new URL('../routes/users.js', import.meta.url), 'utf8');
const frontend = readFileSync(new URL('../../nexo-v2/src/pages/UsuariosPermisosPage.jsx', import.meta.url), 'utf8');

test('administrative access reset uses the existing one-use recovery mechanism', () => {
  const handler = backend.split("usersRouter.post('/:id/reset-password'")[1].split("usersRouter.post('/:id/reset-mfa'")[0];
  assert.match(handler, /createPasswordReset\(/);
  assert.match(handler, /deliverPasswordReset\(/);
  assert.match(handler, /recordPasswordResetDelivery\(/);
  assert.match(handler, /reason: 'company_admin'/);
  assert.match(handler, /deliverPasswordReset\\(\\{[^}]*reason: 'company_admin'/);
  assert.match(handler, /if \(!delivery\.delivered\) return res\.status\(503\)/);
  assert.doesNotMatch(handler, /temporaryPassword|password_hash|reset\.url[^;]*json|previewUrl/);
});

test('administrative UI never renders a temporary password or reset link', () => {
  assert.doesNotMatch(frontend, /temporaryPassword|Contraseña temporal/);
  assert.match(frontend, /enlace de un solo uso/);
  assert.match(frontend, /Se envió un enlace de restablecimiento/);
});
