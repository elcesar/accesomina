import nodemailer from 'nodemailer';
import { config } from './config.js';
import { withTenant } from './db.js';
import { appendAudit } from './audit.js';
import { isValidRut, normalizeEmail, normalizeRut, randomToken, sha256 } from './security.js';
import { isValidEmail } from './validation.js';

const resetUrl = (tenantId, token) => `${config.origin}/restablecer-contrasena?tenant=${encodeURIComponent(tenantId)}&token=${encodeURIComponent(token)}`;

export const PASSWORD_RESET_GENERIC_MESSAGE = 'Si los datos corresponden a una cuenta activa, recibirás un enlace para restablecer tu contraseña. Revisa tu carpeta de spam; si no llega, contacta al administrador de tu empresa.';

export function validatePasswordResetRequest(input = {}) {
  const rut = String(input?.rut || '').trim();
  const email = normalizeEmail(input?.email);
  if (!isValidRut(rut)) {
    return { error: 'INVALID_COMPANY_RUT', message: 'El RUT de la empresa no es válido.' };
  }
  if (!isValidEmail(email)) {
    return { error: 'INVALID_EMAIL', message: 'Ingresa un correo electrónico válido.' };
  }
  return { rutKey: normalizeRut(rut), email };
}

export function passwordResetSmtpReadiness(smtp = config.smtp) {
  const missing = [];
  if (!String(smtp?.host || '').trim()) missing.push('SMTP_HOST');
  if (!Number.isInteger(Number(smtp?.port)) || Number(smtp.port) < 1 || Number(smtp.port) > 65_535) missing.push('SMTP_PORT');
  if (!String(smtp?.from || '').trim()) missing.push('EMAIL_FROM');
  return { configured: missing.length === 0, missing };
}

export function classifySmtpFailure(error = {}) {
  const code = String(error?.code || '').toUpperCase();
  if (code === 'EAUTH' || Number(error?.responseCode) === 535) return 'SMTP_AUTH_FAILED';
  if (['ECONNREFUSED', 'ECONNRESET', 'EHOSTUNREACH', 'ENETUNREACH', 'ESOCKET', 'ETIMEDOUT'].includes(code)) return 'SMTP_CONNECTION_FAILED';
  return 'DELIVERY_FAILED';
}

export function logPasswordResetOperationalEvent({ event, code, requestId = '', outcome = 'failed' }, logger = console.error) {
  logger(JSON.stringify({
    at: new Date().toISOString(),
    service: config.serviceName,
    event,
    outcome,
    code: String(code || 'UNKNOWN').slice(0, 80),
    requestId: String(requestId || '').slice(0, 100) || null,
  }));
}

export async function createPasswordReset({ tenantId, user, requestedBy = null, ip = '', reason = 'self_service' }) {
  const token = randomToken(32);
  const expiresAt = new Date(Date.now() + 30 * 60_000);

  await withTenant(tenantId, async client => {
    await client.query('SELECT id FROM app_users WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[user.id,tenantId]);
    await client.query(
      'UPDATE password_reset_tokens SET used_at=now() WHERE tenant_id=$1 AND user_id=$2 AND used_at IS NULL',
      [tenantId, user.id],
    );
    await client.query(
      'INSERT INTO password_reset_tokens(tenant_id,user_id,token_hash,requested_by,requested_ip,expires_at) VALUES($1,$2,$3,$4,$5,$6)',
      [tenantId, user.id, sha256(token), requestedBy, String(ip || '').slice(0, 80), expiresAt],
    );
    await appendAudit(client, {
      tenantId,
      userId: requestedBy || user.id,
      entityType: 'user',
      entityId: user.id,
      action: `user.password_reset_requested.${reason}`,
      newValue: { email: user.email, expiresAt: expiresAt.toISOString() },
    });
  });

  return { token, expiresAt, url: resetUrl(tenantId, token) };
}


/**
 * Read-only token preflight. The redeem endpoint remains authoritative and atomic.
 * Invalid, expired, used and inactive-user tokens are deliberately indistinguishable.
 */
export async function verifyPasswordResetToken({ tenantId, token, withTenantFn = withTenant }) {
  if (!/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i.test(String(tenantId || ''))
      || !/^[A-Za-z0-9_-]{43}$/.test(String(token || ''))) return false;
  const result = await withTenantFn(tenantId, client => client.query(
    `SELECT 1 FROM password_reset_tokens r
       JOIN app_users u ON u.id=r.user_id AND u.tenant_id=r.tenant_id
       WHERE r.tenant_id=$1 AND r.token_hash=$2
         AND r.used_at IS NULL AND r.expires_at>now() AND u.active
       LIMIT 1`,
    [tenantId, sha256(token)],
  ));
  return Boolean(result?.rows?.length);
}

function transport(smtpConfig = config.smtp, createTransport = nodemailer.createTransport) {
  if (!passwordResetSmtpReadiness(smtpConfig).configured) return null;
  return createTransport({
    host: smtpConfig.host,
    port: Number(smtpConfig.port || 587),
    secure: smtpConfig.secure === true,
    auth: smtpConfig.user ? { user: smtpConfig.user, pass: smtpConfig.pass } : undefined,
    connectionTimeout: 15_000,
    greetingTimeout: 15_000,
    socketTimeout: 30_000,
  });
}

export async function deliverPasswordReset({ email, fullName, url, reason = 'self_service', smtpConfig = config.smtp, createTransport = nodemailer.createTransport }) {
  const smtp = transport(smtpConfig, createTransport);
  if (!smtp) return { delivered: false, reason: 'SMTP_NOT_CONFIGURED' };

  const safeName = String(fullName || '').replace(/[<>&]/g, '');
  // Only the trusted admin endpoint can select the administrative template.
  // Unrecognized reasons preserve the existing self-service wording.
  const adminInitiated = reason === 'company_admin';
  const subject = adminInitiated
    ? 'Un administrador solicitó restablecer tu acceso a Nexo Klar'
    : 'Restablece tu contraseña de Nexo Klar';
  const message = adminInitiated
    ? {
      text: `Hola ${fullName || ''},\n\nUn administrador de tu empresa inició el restablecimiento de tu acceso a Nexo Klar. Para definir una nueva contraseña, utiliza este enlace dentro de 30 minutos:\n${url}\n\nEste enlace es de un solo uso. Si no esperabas este procedimiento, contacta al administrador de tu empresa antes de utilizarlo.`,
      html: `<p>Hola ${safeName},</p><p>Un administrador de tu empresa inició el restablecimiento de tu acceso a Nexo Klar.</p><p>Para definir una nueva contraseña, utiliza este enlace:</p><p><a href="${url}">Restablecer mi acceso</a></p><p>El enlace vence en 30 minutos y solo puede utilizarse una vez.</p><p>Si no esperabas este procedimiento, contacta al administrador de tu empresa antes de utilizarlo.</p>`,
    }
    : {
      text: `Hola ${fullName || ''},\n\nSolicitaste restablecer tu contraseña. Usa este enlace dentro de 30 minutos:\n${url}\n\nSi no realizaste esta solicitud, puedes ignorar este mensaje.`,
      html: `<p>Hola ${safeName},</p><p>Solicitaste restablecer tu contraseña de Nexo Klar.</p><p><a href="${url}">Restablecer contraseña</a></p><p>El enlace vence en 30 minutos y solo puede utilizarse una vez. Si no realizaste esta solicitud, ignora este mensaje.</p>`,
    };
  try {
    const result = await smtp.sendMail({
      from: smtpConfig.from,
      to: email,
      subject,
      ...message,
    });
    const recipient = String(email || '').trim().toLowerCase();
    const smtpAccepted = Array.isArray(result?.accepted)
      && result.accepted.some(address => String(address || '').trim().toLowerCase() === recipient);
    if (!smtpAccepted) return { delivered: false, smtpAccepted: false, reason: 'DELIVERY_FAILED' };
    return { delivered: true, smtpAccepted: true };
  } catch (error) {
    return { delivered: false, reason: classifySmtpFailure(error) };
  }
}

export async function recordPasswordResetDelivery({ tenantId, user, delivery, withTenantFn = withTenant, appendAuditFn = appendAudit }) {
  const delivered = Boolean(delivery?.delivered);
  const reason = delivered ? null : String(delivery?.reason || 'DELIVERY_FAILED').slice(0, 80);
  await withTenantFn(tenantId, async client => {
    await appendAuditFn(client, {
      tenantId,
      userId: user.id,
      entityType: 'user',
      entityId: user.id,
      action: delivered ? 'user.password_reset_delivery.sent' : 'user.password_reset_delivery.failed',
      newValue: {
        delivery: delivered ? 'accepted_by_smtp' : 'failed',
        smtpAccepted: delivered ? Boolean(delivery?.smtpAccepted) : false,
        reason,
      },
    });
  });
}

export async function deliverPasswordResetConfirmation({ email, fullName }) {
  const smtp = transport();
  if (!smtp) return { delivered: false, reason: 'SMTP_NOT_CONFIGURED' };

  const safeName = String(fullName || '').replace(/[<>&]/g, '');
  await smtp.sendMail({
    from: config.smtp.from,
    to: email,
    subject: 'Tu contraseña de Nexo Klar fue actualizada',
    text: `Hola ${fullName || ''},\n\nLa contraseña de tu cuenta fue actualizada. Todas las sesiones activas fueron cerradas. Si no realizaste este cambio, contacta al administrador de tu empresa o a soporte de Nexo Klar.`,
    html: `<p>Hola ${safeName},</p><p>La contraseña de tu cuenta fue actualizada. Todas las sesiones activas fueron cerradas.</p><p>Si no realizaste este cambio, contacta al administrador de tu empresa o a soporte de Nexo Klar.</p>`,
  });
  return { delivered: true };
}
