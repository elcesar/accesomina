import { useEffect, useMemo, useState } from 'react'
import { publicAsset } from '../services/public-asset.js'
import { useLocation, useNavigate, Link } from 'react-router-dom'
import { useAuth } from '../services/auth.jsx'
import { isValidRut } from '../services/rut.js'
import { RutInput } from '../components/ui/RutInput.jsx'
import { EmailInput } from '../components/ui/EmailInput.jsx'
import { validateEmail } from '../services/email-validation.js'
import { VisibleFeedback } from '../components/ui/VisibleFeedback.jsx'
import { IconEye, IconEyeOff, IconLoader2, IconLock, IconShieldCheck } from '@tabler/icons-react'
import '../styles/login.css'

function Field({ label, htmlFor, required = false, children }) {
  return (
    <div className="nk-field nk-login-field">
      <label className="nk-label" htmlFor={htmlFor}>{label}{required ? ' (obligatorio)' : ''}</label>
      {children}
    </div>
  )
}

export default function LoginPage() {
  const { login } = useAuth()
  const navigate = useNavigate()
  const location = useLocation()
  const [form, setForm] = useState({ rut: '', email: '', password: '' })
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState(null)
  const [rutError, setRutError] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [emailValidationRequested, setEmailValidationRequested] = useState(false)
  const [mfaRequired, setMfaRequired] = useState(false)
  const [mfaCode, setMfaCode] = useState('')
  const [useRecoveryCode, setUseRecoveryCode] = useState(false)
  const [mfaFailureCount, setMfaFailureCount] = useState(0)
  // Keep the feedback child stable while editing: VisibleFeedback focuses only
  // when the actual error changes, rather than after every keystroke.
  const errorContent = useMemo(() => <p>{error}</p>, [error])
  const mfaCodeError = mfaRequired && error === 'Código de autenticación incorrecto.'
  useEffect(() => {
    if (mfaFailureCount) {
      const field = document.getElementById('login-mfa')
      field?.focus()
      field?.select()
    }
  }, [mfaFailureCount])
  const passwordReset = location.state?.passwordReset === true

  const handleChange = (e) => {
    setForm(f => ({ ...f, [e.target.name]: e.target.value }))
    setError(null)
  }

  const handleSubmit = async (e) => {
    e.preventDefault()
    if (!mfaRequired) {
      const rutMessage = isValidRut(form.rut) ? '' : 'Ingresa un RUT de empresa válido.'
      const passwordMessage = form.password ? '' : 'Ingresa tu contraseña.'
      setRutError(rutMessage)
      setPasswordError(passwordMessage)
      setEmailValidationRequested(true)
      if (rutMessage || passwordMessage || validateEmail(form.email, { required: true })) {
        document.getElementById(rutMessage ? 'login-rut' : validateEmail(form.email, { required: true }) ? 'login-email' : 'login-password')?.focus()
        return
      }
    }
    if (!isValidRut(form.rut)) {
      setError('El RUT de la empresa no es válido. Revisa sus números y dígito verificador.')
      return
    }
    setLoading(true)
    setError(null)
    try {
      const data = await login({ ...form, mfaCode: mfaRequired ? mfaCode : undefined })
      if (data.user?.mustChangePassword) {
        navigate('/cambiar-password')
      } else if (data.user?.mfaEnrollmentRequired) {
        navigate('/configurar-mfa')
      } else {
        navigate('/app')
      }
    } catch (err) {
      if (err.code === 'MFA_REQUIRED') {
        setMfaRequired(true)
        setError(null)
      } else {
        if (err.code === 'MFA_CODE_INVALID') setMfaFailureCount(count => count + 1)
        setError(
          err.code === 'INVALID_CREDENTIALS'
            ? 'No pudimos validar las credenciales. Revisa el RUT, correo y contraseña.'
            : err.code === 'MFA_CODE_INVALID'
            ? 'Código de autenticación incorrecto.'
            : 'Error al iniciar sesión. Intenta de nuevo.'
        )
      }
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="nk-login">
      <div className="nk-login-brand">
        <img
          className="nk-login-brand-logo"
          src={publicAsset('/brand/NK-blanco-horizontal.svg')}
          alt="Nexo Klar"
        />

        <div className="nk-login-brand-copy">
          <h2 className="nk-login-brand-title">
            Personas, operaciones<br />y cumplimiento<br />
            <span className="nk-login-brand-accent">en un solo lugar.</span>
          </h2>
          <p className="nk-login-brand-description">
            Gestiona dotación, contratos, acreditaciones y proyectos desde una plataforma segura y conectada.
          </p>

          <div className="nk-login-brand-points">
            {[
              'Información centralizada y disponible',
              'Alertas de vencimiento en tiempo real',
              'Trazabilidad completa por persona y contrato',
            ].map(txt => (
              <div key={txt} className="nk-login-brand-point">{txt}</div>
            ))}
          </div>
        </div>

        <p className="nk-login-brand-footer">
          © {new Date().getFullYear()} Nexo Klar · nexoklar.com
        </p>
      </div>

      <div className="nk-login-content">
        <div className="nk-login-form-wrap">
          <div className="nk-login-mobile-logo">
            <img src={publicAsset('/brand/NK-color-horizontal.svg')} alt="Nexo Klar" />
          </div>

          {!mfaRequired ? (
            <div className="nk-login-header">
              <h1 className="nk-login-title">Acceso al sistema</h1>
              <p className="nk-login-subtitle">Ingresa con tus credenciales autorizadas</p>
            </div>
          ) : (
            <div className="nk-login-header nk-login-header-mfa">
              <div className="nk-login-mfa-icon">
                <IconShieldCheck size={24} strokeWidth={1.5} />
              </div>
              <h1 className="nk-login-title nk-login-title-mfa">Verificación en dos pasos</h1>
              <p className="nk-login-subtitle">
                Ingresa el código de 6 dígitos de tu aplicación autenticadora.
              </p>
            </div>
          )}

          {passwordReset && !mfaRequired && (
            <div className="nk-login-success" role="status">
              <p>Contraseña actualizada correctamente. Ya puedes iniciar sesión.</p>
            </div>
          )}

          <form noValidate onSubmit={handleSubmit} className="nk-login-form">
            {!mfaRequired ? (
              <>
                <Field label="RUT empresa" htmlFor="login-rut" required>
                  <RutInput
                    id="login-rut"
                    name="rut"
                    aria-invalid={Boolean(rutError)}
                    aria-describedby={rutError ? 'login-rut-error' : undefined}
                    onBlur={() => setRutError(isValidRut(form.rut) ? '' : 'Ingresa un RUT de empresa válido.')}
                    value={form.rut}
                    onChange={value => { setForm(current => ({ ...current, rut: value })); setError(null) }}
                    placeholder="Ej.: XX.XXX.XXX-X"
                    required
                    autoComplete="organization"
                  />
                  {rutError && <p id="login-rut-error" role="alert" className="nk-field-error">{rutError}</p>}
                </Field>

                <Field label="Correo" htmlFor="login-email" required>
                  <EmailInput
                    id="login-email"
                    name="email"
                    value={form.email}
                    onChange={value => { setForm(current => ({ ...current, email: value })); setError(null) }}
                    placeholder="correo@empresa.cl"
                    required
                    validationRequested={emailValidationRequested}
                    autoComplete="email"
                  />
                </Field>

                <Field label="Contraseña" htmlFor="login-password" required>
                  <div className="nk-login-password">
                    <input
                      className="nk-input"
                      id="login-password"
                      name="password"
                      aria-invalid={Boolean(passwordError)}
                      aria-describedby={passwordError ? 'login-password-error' : undefined}
                      type={showPassword ? 'text' : 'password'}
                      value={form.password}
                      onChange={handleChange}
                      placeholder="••••••••••••"
                      required
                      autoComplete="current-password"
                    />
                    <button
                      className="nk-icon-button nk-touch-target nk-login-password-toggle"
                      type="button"
                      aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                      onClick={() => setShowPassword(v => !v)}
                    >
                      {showPassword ? <IconEyeOff size={16} /> : <IconEye size={16} />}
                    </button>
                  </div>
                  {passwordError && <p id="login-password-error" role="alert" className="nk-field-error">{passwordError}</p>}
                </Field>

                <div className="nk-login-recovery-link">
                  <Link className="nk-link nk-touch-target" to="/recuperar-contrasena">¿Olvidaste tu contraseña?</Link>
                </div>
              </>
            ) : (
              <>
              <Field label={useRecoveryCode ? 'Código de recuperación' : 'Código de autenticación'} htmlFor="login-mfa" required>
                <input
                  id="login-mfa"
                  className="nk-input nk-login-mfa-input"
                  value={mfaCode}
                  onChange={e => setMfaCode(e.target.value)}
                  aria-invalid={mfaCodeError || undefined}
                  aria-describedby={mfaCodeError ? 'login-mfa-error' : undefined}
                  placeholder={useRecoveryCode ? 'ABCD-1234' : '000000'}
                  maxLength={useRecoveryCode ? 9 : 6}
                  autoFocus
                  inputMode={useRecoveryCode ? 'text' : 'numeric'}
                  autoComplete={useRecoveryCode ? 'off' : 'one-time-code'}
                />
              </Field>
              <button type="button" className="nk-login-back nk-touch-target" onClick={() => { setMfaCode(''); setError(null); document.getElementById('login-mfa')?.focus() }}>
                Borrar código
              </button>
              <button type="button" className="nk-login-back" onClick={() => { setUseRecoveryCode(current => !current); setMfaCode(''); setError(null); document.getElementById('login-mfa')?.focus() }}>
                {useRecoveryCode ? 'Usar código de autenticación' : 'Usar código de recuperación'}
              </button>
              </>
            )}

            {mfaCodeError ? (
              <div id="login-mfa-error" className="nk-login-error" role="alert" aria-live="assertive">{errorContent}</div>
            ) : error && (
              <VisibleFeedback className="nk-login-error">
                {errorContent}
              </VisibleFeedback>
            )}

            <button
              className="nk-button nk-button-primary nk-login-submit"
              type="submit"
              disabled={loading}
            >
              {loading && <IconLoader2 size={16} className="nk-login-spinner" />}
              {mfaRequired ? 'Verificar código' : 'Ingresar'}
            </button>

            {mfaRequired && (
              <button
                className="nk-login-back"
                type="button"
                onClick={() => { setMfaRequired(false); setMfaCode(''); setUseRecoveryCode(false); setError(null) }}
              >
                ← Volver al formulario
              </button>
            )}
          </form>

          <div className="nk-login-footer">
            <IconLock size={12} />
            <p>Sesión con cookie segura · Solo HTTPS</p>
          </div>

          <p className="nk-login-back-home">
            <Link className="nk-link nk-touch-target" to="/">← Volver al inicio</Link>
          </p>

        </div>
      </div>
    </div>
  )
}
