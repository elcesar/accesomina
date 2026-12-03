import { useEffect, useState } from 'react'
import BrandLogo from '../BrandLogo.jsx'
import { api } from '../../../services/api.js'
import { formatRut, isValidRut } from '../../../services/rut.js'
import { RutInput } from '../../ui/RutInput.jsx'
import { PhoneInput } from '../../ui/PhoneInput.jsx'
import { EmailInput } from '../../ui/EmailInput.jsx'
import { InformationDialog } from '../PublicDialogs.jsx'
import { validateEmail } from '../../../services/email-validation.js'
import { isValidChilePhone } from '../../../services/chile-phone.js'

const initialRegistration = {
  companyName: '',
  rut: '',
  phone: '',
  adminName: '',
  email: '',
  emailConfirmation: '',
  password: '',
  inviteCode: '',
  acceptedTerms: false,
}

const registrationErrorMessages = {
  INVITE_CODE_INVALID: 'El código de invitación no es válido. Revísalo o solicita uno nuevo a contacto@nexoklar.com.',
  WEAK_PASSWORD: 'La contraseña debe tener al menos 12 caracteres e incluir mayúsculas, minúsculas y un número.',
}

export function CustomerAccessPanel() {
  const [config, setConfig] = useState(null)
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('status')
  const [busy, setBusy] = useState(false)
  const [registration, setRegistration] = useState(initialRegistration)
  const [fieldErrors, setFieldErrors] = useState({})
  const [showInvite, setShowInvite] = useState(false)
  const [showTerms, setShowTerms] = useState(false)

  useEffect(() => {
    api.get('/auth/config').then(setConfig).catch(() => setConfig({ registrationEnabled: false, unavailable: true }))
  }, [])

  const update = key => event => {
    setRegistration(current => ({ ...current, [key]: event.target.value }))
    setFieldErrors(current => ({ ...current, [key]: '' }))
  }

  const validate = () => {
    const errors = {}
    if (!registration.companyName.trim()) errors.companyName = 'Ingresa el nombre de la empresa.'
    if (!isValidRut(registration.rut)) errors.rut = 'Ingresa un RUT de empresa válido.'
    if (!registration.adminName.trim()) errors.adminName = 'Ingresa el nombre del administrador.'
    const emailError = validateEmail(registration.email, { required: true })
    if (emailError) errors.email = emailError
    if (registration.phone && !isValidChilePhone(registration.phone)) errors.phone = 'Ingresa un teléfono chileno válido.'
    if (registration.email.trim().toLowerCase() !== registration.emailConfirmation.trim().toLowerCase()) errors.emailConfirmation = 'Los correos no coinciden.'
    if (!/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d).{12,}$/.test(registration.password)) errors.password = registrationErrorMessages.WEAK_PASSWORD
    if (!registration.inviteCode.trim()) errors.inviteCode = 'Ingresa el código de invitación.'
    if (!registration.acceptedTerms) errors.acceptedTerms = 'Acepta los términos y la política de privacidad para continuar.'
    return errors
  }


  const submitRegistration = async event => {
    event.preventDefault()
    const errors = validate()
    setFieldErrors(errors)
    if (Object.keys(errors).length) {
      document.getElementById(`registration-${Object.keys(errors)[0]}`)?.focus()
      return
    }
    setBusy(true)
    setMessage('')
    setMessageType('status')

    try {
      const result = await api.post('/auth/register', {
        companyName: registration.companyName,
        rut: formatRut(registration.rut),
        adminName: registration.adminName,
        email: registration.email,
        phone: registration.phone,
        password: registration.password,
        inviteCode: registration.inviteCode,
        acceptedTerms: registration.acceptedTerms,
        termsVersion: config.registrationTermsVersion || '2026-11-05',
      })

      setMessage(result.message || 'Cuenta creada y pendiente de aprobación por Nexo Klar. Recibirás un correo cuando el acceso sea aprobado.')
      setMessageType('approval')
      setRegistration(initialRegistration)
    } catch (error) {
      const field = { INVITE_CODE_INVALID: 'inviteCode', WEAK_PASSWORD: 'password', INVALID_COMPANY_RUT: 'rut', INVALID_PHONE: 'phone', INVALID_EMAIL: 'email' }[error.code]
      if (field) {
        setFieldErrors(current => ({ ...current, [field]: registrationErrorMessages[error.code] || error.message }))
        document.getElementById(`registration-${field}`)?.focus()
      }
      setMessageType('alert')
      setMessage(registrationErrorMessages[error.code] || error.message || 'No fue posible crear el sitio privado.')
    } finally {
      setBusy(false)
    }
  }

  const buttonLabel = busy
    ? 'Creando…'
    : config?.registrationEnabled
      ? 'Crear sitio privado vacío'
      : 'Registro mediante invitación'

  return (
    <article className="nk-access-card">
      <BrandLogo className="nk-access-logo" />

      <div className="nk-access-heading">
        <p className="nk-eyebrow">Nuevo cliente</p>
        <h2>Crear empresa</h2>
        <p className="nk-access-note">
          Crea el espacio privado inicial de tu empresa. El alta requiere una invitación de Nexo Klar.
        </p>
      </div>

      {!config && <p className="nk-access-note" role="status">Consultando disponibilidad del registro…</p>}
      {config && !config.registrationEnabled && (
        <p className="nk-access-note" role="status">
          {config.unavailable ? 'No pudimos verificar si el registro está disponible.' : 'El registro está cerrado temporalmente.'}{' '}
          Para solicitar información, escribe a <a href="mailto:contacto@nexoklar.com">contacto@nexoklar.com</a>.
        </p>
      )}
      {config?.registrationEnabled && <form className="nk-access-form" noValidate onSubmit={submitRegistration} onBlur={event => {
        const key = event.target.name
        // Keep a server-rejected invitation visible until its value changes.
        // Clearing it on blur would move the reveal button before pointer-up.
        if (key) setFieldErrors(current => ({ ...current, [key]: key === 'inviteCode' && current.inviteCode ? current.inviteCode : validate()[key] || '' }))
      }} aria-busy={busy}>
        <label>
          Nombre empresa (obligatorio)
          <input
            required
            id="registration-companyName"
            name="companyName"
            aria-invalid={Boolean(fieldErrors.companyName)}
            aria-describedby={fieldErrors.companyName ? "registration-companyName-error" : undefined}
            value={registration.companyName}
            onChange={update('companyName')}
            placeholder="Ej: Servicios Mineros Norte SpA"
            autoComplete="organization"
          />
          {fieldErrors.companyName && <span id="registration-companyName-error" className="nk-field-error">{fieldErrors.companyName}</span>}
        </label>

        <div className="nk-access-form-row">
          <label>
            RUT empresa (obligatorio)
            <RutInput
              required
              id="registration-rut"
            name="rut"
            aria-invalid={Boolean(fieldErrors.rut)}
            aria-describedby={fieldErrors.rut ? "registration-rut-error" : undefined}
            value={registration.rut}
              onChange={value => setRegistration(current => ({ ...current, rut: value }))}
              placeholder="Ej.: XX.XXX.XXX-X"
              onBlur={() => { if (registration.rut && !isValidRut(registration.rut)) setFieldErrors(current => ({ ...current, rut: "Ingresa un RUT de empresa válido." })) }}
            />
            {fieldErrors.rut && <span id="registration-rut-error" className="nk-field-error">{fieldErrors.rut}</span>}
          </label>

          <label>
            Teléfono
            <PhoneInput
              id="registration-phone"
              name="phone"
              error={fieldErrors.phone}
              value={registration.phone}
              onChange={value => setRegistration(current => ({ ...current, phone: value }))}
            />
          </label>
        </div>

        <label>
          Nombre administrador (obligatorio)
          <input
            required
            id="registration-adminName"
            name="adminName"
            aria-invalid={Boolean(fieldErrors.adminName)}
            aria-describedby={fieldErrors.adminName ? "registration-adminName-error" : undefined}
            value={registration.adminName}
            onChange={update('adminName')}
            placeholder="Nombre y apellido"
            autoComplete="name"
          />
          {fieldErrors.adminName && <span id="registration-adminName-error" className="nk-field-error" role="alert">{fieldErrors.adminName}</span>}
        </label>

        <label>
          Correo administrador (obligatorio)
          <EmailInput required id="registration-email" name="email" value={registration.email} onChange={value => { setRegistration(current => ({ ...current, email: value })); setFieldErrors(current => ({ ...current, email: '' })) }} error={fieldErrors.email} placeholder="admin@empresa.cl" autoComplete="email" />
        </label>

        <label>
          Confirma el correo administrador (obligatorio)
          <EmailInput required id="registration-emailConfirmation" name="emailConfirmation" value={registration.emailConfirmation} onChange={value => { setRegistration(current => ({ ...current, emailConfirmation: value })); setFieldErrors(current => ({ ...current, emailConfirmation: '' })) }} error={fieldErrors.emailConfirmation} onPaste={event => event.preventDefault()} onDrop={event => event.preventDefault()} placeholder="Escribe nuevamente el correo" autoComplete="off" />
        </label>

        <div className="nk-access-form-row">
          <label>
            Contraseña (obligatorio)
            <input
              required
              type="password"
              minLength="12"
              id="registration-password"
            name="password"
            aria-invalid={Boolean(fieldErrors.password)}
            aria-describedby={fieldErrors.password ? "registration-password-error" : undefined}
            value={registration.password}
              onChange={update('password')}
              placeholder="12+ caracteres"
              autoComplete="new-password"
            />
          {fieldErrors.password && <span id="registration-password-error" className="nk-field-error" role="alert">{fieldErrors.password}</span>}
          </label>

          <label>
            Código de invitación (obligatorio)
            <input
              required
              type={showInvite ? 'text' : 'password'}
              id="registration-inviteCode"
            name="inviteCode"
            aria-invalid={Boolean(fieldErrors.inviteCode)}
            aria-describedby={fieldErrors.inviteCode ? "registration-inviteCode-error" : undefined}
            value={registration.inviteCode}
              onChange={update('inviteCode')}
              placeholder="Entregado por Nexo Klar"
              autoComplete="off"
            />
          {fieldErrors.inviteCode && <span id="registration-inviteCode-error" className="nk-field-error" role="alert">{fieldErrors.inviteCode}</span>}
          </label>
        </div>

        <p className="nk-access-note">Las condiciones comerciales de nuevas cuentas se informarán tras la revisión y aprobación correspondiente.</p>
        <button type="button" className="nk-button nk-button-quiet" onClick={() => setShowTerms(true)}>Leer términos y privacidad</button>
        <label className="nk-plan-consent"><input id="registration-acceptedTerms" name="acceptedTerms" type="checkbox" checked={registration.acceptedTerms} onChange={event => { setRegistration(current => ({ ...current, acceptedTerms: event.target.checked })); setFieldErrors(current => ({ ...current, acceptedTerms: '' })) }} aria-invalid={Boolean(fieldErrors.acceptedTerms)} aria-describedby={fieldErrors.acceptedTerms ? 'registration-acceptedTerms-error' : undefined} /><span>He leído y acepto los términos y la política de privacidad.</span></label>
        {fieldErrors.acceptedTerms && <span id="registration-acceptedTerms-error" className="nk-field-error" role="alert">{fieldErrors.acceptedTerms}</span>}

        <button type="button" className="nk-button nk-button-quiet" onClick={() => setShowInvite(value => !value)} aria-pressed={showInvite} aria-controls="registration-inviteCode">{showInvite ? 'Ocultar código' : 'Mostrar código de invitación'}</button>
        <button
          className="nk-button nk-button-primary"
          type="submit"
          disabled={busy || !config.registrationEnabled}
          aria-busy={busy}
        >
          {buttonLabel}
        </button>

        <p className="nk-access-note">
          Cada empresa parte con una base independiente y un administrador propio. El acceso de usuarios existentes se realiza únicamente desde el botón Acceso del sitio.
        </p>
      </form>}

      {showTerms && <InformationDialog kind="terms" onClose={() => setShowTerms(false)} />}
      {message && (
        <p className={`nk-form-message ${messageType === 'approval' ? 'nk-access-approval-message' : ''}`} role={messageType === 'alert' ? 'alert' : 'status'} aria-live="polite">
          {message}
        </p>
      )}
    </article>
  )
}

export default function CustomerAccessSection() {
  return (
    <section id="registro-empresa" className="nk-public-section">
      <div className="nk-access-layout">
        <div>
          <p className="nk-eyebrow">Nuevo cliente</p>
          <h1>Crea el espacio privado de tu empresa.</h1>
          <p className="nk-lead">
            Registra la empresa y su administrador inicial para comenzar el proceso de habilitación en Nexo Klar.
          </p>
        </div>
        <CustomerAccessPanel />
      </div>
    </section>
  )
}
