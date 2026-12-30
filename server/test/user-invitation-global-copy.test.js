import test from 'node:test';
import assert from 'node:assert/strict';

process.env.DATABASE_URL ||= 'postgres://qa:qa@127.0.0.1:1/nexo_copy_only';
const { deliverUserInvitation, sendAndRecordUserInvitation } = await import('../user-invitations.js');

const base = {
  email: 'qa@example.test', fullName: '<QA>', companyName: 'Empresa & QA',
  companyRut: '11.111.111-1', url: 'https://qa.invalid/aceptar?tenant=a&token=b',
  smtpConfig: { host: 'smtp.example.test', port: 587, secure: false, from: 'qa@example.test' },
};

async function capture(role) {
  let message;
  const result = await deliverUserInvitation({ ...base, role, createTransport: () => ({
    sendMail: async input => { message = input; return { accepted: ['qa@example.test'] }; },
  }) });
  assert.deepEqual(result, { delivered: true });
  return message;
}

test('la invitación global explica el alcance y a quién contactar en texto y HTML', async () => {
  const message = await capture('domian_admin');
  for (const part of [message.text, message.html]) {
    assert.match(part, /administración global de Nexo Klar/);
    assert.match(part, /contacta al equipo de Nexo Klar/);
    assert.doesNotMatch(part, /administrador de tu empresa/);
    assert.match(part, /24 horas/);
  }
  assert.match(message.html, /&lt;QA&gt;/);
  assert.match(message.html, /tenant=a&amp;token=b/);
});

test('las invitaciones empresariales conservan contexto de empresa y soporte', async () => {
  for (const role of ['client_admin', 'consulta', undefined]) {
    const message = await capture(role);
    assert.match(message.text, /Te dieron acceso a Empresa & QA en Nexo Klar/);
    assert.match(message.html, /Empresa &amp; QA/);
    assert.match(message.text, /contacta al administrador de tu empresa/);
    assert.doesNotMatch(message.text, /administración global/);
  }
});

test('el rol real de la cuenta se entrega al proveedor de invitación', async () => {
  let captured;
  await assert.rejects(() => sendAndRecordUserInvitation({
    tenantId: 'qa-tenant', user: { id: 'qa-user', email: base.email, full_name: '<QA>', role: 'domian_admin' },
    invitation: { url: base.url }, companyName: base.companyName, companyRut: base.companyRut,
    deliver: async input => { captured = input; throw new Error('QA: detener antes de persistir'); },
  }), /detener antes de persistir/);
  assert.equal(captured.role, 'domian_admin');
  assert.equal(captured.email, base.email);
});
