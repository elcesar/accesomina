import EmptyState from '../components/ui/EmptyState.jsx'
import { ActionButton } from '../components/ui/ActionButton.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { IconKey, IconLock, IconPlus, IconRefresh, IconShieldCheck, IconUserCheck, IconUsers, IconX } from '@tabler/icons-react'
import { api } from '../services/api.js'
import { useAuth } from '../services/auth.jsx'
import { EmailInput } from '../components/ui/EmailInput.jsx'
import { validateEmail } from '../services/email-validation.js'
import { ASSIGNABLE_MODULES, emptyAssignableModulePermissions } from '../../../shared/access-modules.js'
import { roleCanReadModule } from '../../../shared/role-access.js'
import ConfirmDialog from '../components/ui/ConfirmDialog.jsx'
import { useConfirmation } from '../services/useConfirmation.js'
import '../styles/users-admin.css'

const ROLE_LABEL = {
  client_admin: 'Administrador',
  rrhh: 'Personas y operación',
  prevencion: 'Prevención',
  acreditacion: 'Cumplimiento',
  consulta: 'Solo lectura',
  domian_admin: 'Administrador Nexo Klar',
}

const EDITABLE_ROLES = ['client_admin', 'rrhh', 'prevencion', 'acreditacion', 'consulta']
const createDraft = () => ({ fullName: '', email: '', role: 'consulta', permissions: { modules: emptyAssignableModulePermissions() } })

// Match PATCH /users/:id: when demoting an administrator, the backend
// starts from an empty explicit module selection, not dormant permissions.
// An omitted legacy grant is not an explicitly assigned incompatible module.
function incompatibleRoleModules(user, role) {
  if (!role || role === user.role || role === 'client_admin' || user.role === 'client_admin') return []
  return ASSIGNABLE_MODULES.filter(({ key }) =>
    user.permissions?.modules?.[key] === true && !roleCanReadModule(role, key)
  )
}

function roleConflictMessage(role, incompatible) {
  return `No se puede cambiar el permiso. Estos módulos no corresponden a ${ROLE_LABEL[role] || 'ese permiso'}: ${incompatible.map(item => item.label).join(', ')}. Quítalos en Configuración de la empresa → Accesos por persona y vuelve a intentarlo.`
}

const ROLE_CONFLICT_FALLBACK = 'El permiso no admite todos los módulos asignados. Revisa los accesos de esta persona en Configuración de la empresa → Accesos por persona y vuelve a intentarlo.'

const INVITATION_FAILURES = {
  SMTP_NOT_CONFIGURED: 'El correo de invitación no está configurado. Contacta al administrador de Nexo Klar y vuelve a intentar el envío.',
  SMTP_AUTH_FAILED: 'No pudimos enviar la invitación. Solicita revisar la configuración del correo y vuelve a intentarlo.',
  SMTP_CONNECTION_FAILED: 'El servicio de correo no respondió. Intenta reenviar la invitación en unos minutos.',
}
const invitationFailure = invitation => INVITATION_FAILURES[invitation?.failureCode] || 'No pudimos enviar la invitación. Revisa el correo del usuario y vuelve a intentarlo.'
const invitationDate = value => {
  const date = new Date(value)
  return value && Number.isFinite(date.getTime()) ? new Intl.DateTimeFormat('es-CL', { dateStyle: 'short', timeStyle: 'short' }).format(date) : ''
}
function invitationStatus(invitation) {
  if (!invitation) return { label: 'Acceso existente', tone: 'none' }
  if (invitation.status === 'accepted') return { label: 'Aceptada', tone: 'ok' }
  if (invitation.status === 'failed') return { label: 'Envío fallido', tone: 'error' }
  if (invitation.expiresAt && new Date(invitation.expiresAt).getTime() <= Date.now()) return { label: 'Vencida', tone: 'warn' }
  if (invitation.status === 'sent') return { label: 'Enviada', tone: 'ok' }
  return { label: 'Pendiente de envío', tone: 'warn' }
}

function invitationResultMessage(result, created = false) {
  const email = result?.user?.email || 'la cuenta'
  const prefix = created ? `Acceso creado para ${email}.` : `Invitación de ${email}.`
  if (result?.invitation?.status === 'sent') return `${prefix} Invitación enviada por correo. El enlace es válido por 24 horas.`
  if (result?.invitation?.status === 'failed') return `${prefix} ${invitationFailure(result.invitation)} Usa Reenviar invitación; no necesitas crear otra cuenta.`
  return `${prefix} La invitación está pendiente de envío. Puedes reenviarla desde la lista de usuarios.`
}

export default function UsuariosPermisosPage() {
  const { session } = useAuth()
  const confirmation = useConfirmation()
  const [users, setUsers] = useState([])
  const [loading, setLoading] = useState(true)
  const [message, setMessage] = useState('')
  const [messageTone, setMessageTone] = useState('status')
  const [busy, setBusy] = useState('')
  const [showCreate, setShowCreate] = useState(false)
  const [draft, setDraft] = useState(createDraft)
  const [companyModules, setCompanyModules] = useState({})
  const [nameError, setNameError] = useState('')
  const [emailError, setEmailError] = useState('')
  const [moduleError, setModuleError] = useState('')
  const [createError, setCreateError] = useState('')
  const [createNeedsRefresh, setCreateNeedsRefresh] = useState(false)
  const creating = useRef(false)
  const createDialogRef = useRef(null)
  const nameInputRef = useRef(null)
  const admin = ['client_admin', 'domian_admin'].includes(session?.user?.role)

  const updateDraftRole = role => {
    setDraft(current => ({
      ...current,
      role,
      permissions: {
        modules: Object.fromEntries(ASSIGNABLE_MODULES.map(({ key }) => [
          key,
          current.permissions?.modules?.[key] === true
            && companyModules?.[key] !== false
            && roleCanReadModule(role, key),
        ])),
      },
    }))
    setModuleError('')
  }

  const toggleDraftModule = key => {
    if (companyModules?.[key] === false || !roleCanReadModule(draft.role, key)) return
    setDraft(current => ({
      ...current,
      permissions: {
        modules: {
          ...(current.permissions?.modules || {}),
          [key]: current.permissions?.modules?.[key] !== true,
        },
      },
    }))
    setModuleError('')
  }

  const load = async () => {
    setLoading(true)
    setMessage('')
    setMessageTone('status')
    try {
      const [accountUsers, companySettings] = await Promise.all([api.get('/users'), api.get('/settings')])
      setUsers(accountUsers)
      setCompanyModules(companySettings?.settings?.modules || {})
    }
    catch (error) { setMessageTone('alert'); setMessage(error.message || 'No fue posible cargar los usuarios.') }
    finally { setLoading(false) }
  }

  useEffect(() => { load() }, [])

  useEffect(() => {
    if (!showCreate) return undefined
    const opener = document.activeElement
    const dialog = createDialogRef.current
    dialog?.querySelector('input')?.focus()
    const keydown = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        if (!creating.current) setShowCreate(false)
      }
      if (event.key !== 'Tab' || !dialog) return
      const controls = [...dialog.querySelectorAll('button:not([disabled]),input:not([disabled]),select:not([disabled])')]
      if (!controls.length) { event.preventDefault(); return }
      if (event.shiftKey && document.activeElement === controls[0]) { event.preventDefault(); controls.at(-1).focus() }
      else if (!event.shiftKey && document.activeElement === controls.at(-1)) { event.preventDefault(); controls[0].focus() }
    }
    document.addEventListener('keydown', keydown)
    return () => { document.removeEventListener('keydown', keydown); if (opener?.isConnected) opener.focus() }
  }, [showCreate])

  const activeCount = useMemo(() => users.filter(user => user.active).length, [users])
  const adminCount = useMemo(() => users.filter(user => user.active && ['client_admin', 'domian_admin'].includes(user.role)).length, [users])

  const createUser = async event => {
    event.preventDefault()
    if (creating.current || createNeedsRefresh || !admin) return
    const fullName = draft.fullName.trim()
    const nextNameError = fullName.length < 3 || fullName.length > 160 ? 'Ingresa un nombre de entre 3 y 160 caracteres, sin contar los espacios al inicio o al final.' : ''
    const nextEmailError = validateEmail(draft.email, { required: true })
    const selectedModules = ASSIGNABLE_MODULES.filter(({ key }) => (
      companyModules?.[key] !== false
      && roleCanReadModule(draft.role, key)
      && draft.permissions?.modules?.[key] === true
    ))
    const nextModuleError = draft.role !== 'client_admin' && selectedModules.length === 0
      ? 'Selecciona al menos un módulo para esta cuenta.'
      : ''
    setNameError(nextNameError)
    setEmailError(nextEmailError || '')
    setModuleError(nextModuleError)
    setCreateError('')
    if (nextNameError || nextEmailError || nextModuleError) {
      if (nextNameError) nameInputRef.current?.focus()
      else if (nextEmailError) document.getElementById('create-user-email')?.focus()
      else document.getElementById('create-user-module-access')?.focus()
      return
    }
    creating.current = true
    setBusy('create')
    setMessage('')
    setCreateError('')
    try {
      const payload = {
        fullName,
        email: draft.email,
        role: draft.role,
        ...(draft.role === 'client_admin' ? {} : { permissions: draft.permissions }),
      }
      const result = await api.post('/users', payload, { feedback: false })
      setUsers(current => [...current.filter(user => user.id !== result.user.id), { ...result.user, invitation: result.invitation }])
      setShowCreate(false)
      setDraft(createDraft())
      setNameError('')
      setEmailError('')
      setModuleError('')
      setMessageTone(result?.invitation?.status === 'failed' ? 'alert' : 'status')
      setMessage(invitationResultMessage(result, true))
    } catch (error) {
      const unknownResult = !error.status || error.code === 'USER_ALREADY_EXISTS'
      setCreateNeedsRefresh(unknownResult)
      setCreateError(error.code === 'USER_ALREADY_EXISTS' ? error.message : unknownResult
        ? 'No confirmamos un acceso nuevo. Actualiza la lista antes de volver a crear la cuenta; si ya aparece, reenvía su invitación.'
        : error.message || 'No fue posible crear el acceso.')
    }
    finally { creating.current = false; setBusy('') }
  }

  const resendInvitation = async user => {
    if (busy || !admin) return
    setBusy(user.id)
    setMessage('')
    try {
      const result = await api.post(`/users/${user.id}/resend-invitation`, {}, { feedback: false })
      setUsers(current => current.map(item => item.id === user.id ? { ...item, ...result.user, invitation: result.invitation } : item))
      if (result?.invitation?.status === 'failed') throw new Error(invitationFailure(result.invitation))
      setMessageTone('status')
      setMessage(invitationResultMessage(result))
    } finally { setBusy('') }
  }

  // Refresh only the affected row; replacing the entire list could overwrite
  // the UI results of unrelated operations that completed in the meantime.
  const refreshUser = async userId => {
    const currentUsers = await api.get('/users')
    if (!Array.isArray(currentUsers)) throw new Error('No fue posible actualizar la información de la cuenta.')
    const latest = currentUsers.find(item => item.id === userId)
    setUsers(current => latest
      ? current.map(item => item.id === userId ? { ...item, ...latest } : item)
      : current.filter(item => item.id !== userId)
    )
    return latest
  }

  const showRoleConflict = async (user, role, knownIncompatible = [], { rejected = false } = {}) => {
    let latest
    setMessageTone('alert')
    try {
      latest = await refreshUser(user.id)
    } catch {
      // Do not claim stale module names are current if the re-read failed.
      setMessage(knownIncompatible.length
        ? `Según la última carga, estos módulos no corresponden a ${ROLE_LABEL[role] || 'ese permiso'}: ${knownIncompatible.map(item => item.label).join(', ')}. No se pudieron verificar los accesos actuales. Actualiza la página y revísalos en Configuración de la empresa → Accesos por persona antes de reintentar.`
        : `${ROLE_CONFLICT_FALLBACK} No se pudieron actualizar los datos de la cuenta; actualiza la página antes de reintentar.`)
      return
    }
    if (!latest) {
      setMessage('La cuenta ya no está disponible. Se actualizó la lista de usuarios; verifica los cambios antes de continuar.')
      return
    }
    const incompatible = incompatibleRoleModules(latest, role)
    if (incompatible.length) {
      setMessage(roleConflictMessage(role, incompatible))
    } else {
      // No automatic retry: the administrator must review the refreshed
      // permission and explicitly select the intended role again.
      setMessage(rejected
        ? 'El servidor rechazó el cambio de permiso por los módulos asignados. Se actualizaron los datos de la cuenta; revisa el permiso y los accesos en Configuración de la empresa → Accesos por persona antes de volver a intentarlo.'
        : 'Los accesos de esta cuenta cambiaron. Se actualizaron sus datos; revisa el permiso y vuelve a seleccionar el cambio si corresponde.')
    }
  }

  const patchUser = async (user, changes) => {
    const roleChange = changes.role && changes.role !== user.role
    const incompatible = roleChange ? incompatibleRoleModules(user, changes.role) : []
    setBusy(user.id)
    setMessage('')
    setMessageTone('status')
    try {
      if (incompatible.length) {
        await showRoleConflict(user, changes.role, incompatible)
        return
      }
      // Role changes have contextual feedback on this page, rather than an
      // additional generic mutation toast. Other account actions are unchanged.
      const updated = await api.patch(`/users/${user.id}`, changes, roleChange ? { feedback: false } : {})
      setUsers(current => current.map(item => item.id === user.id ? { ...item, ...updated } : item))
      if (roleChange) setMessage(`El permiso de ${user.full_name || user.email || 'la cuenta'} se actualizó a ${ROLE_LABEL[updated.role] || updated.role}.`)
    } catch (error) {
      if (roleChange && error.code === 'MODULE_NOT_ALLOWED_FOR_ROLE') {
        await showRoleConflict(user, changes.role, [], { rejected: true })
      } else {
        setMessageTone('alert')
        setMessage(error.message || 'No fue posible actualizar el usuario.')
      }
    } finally { setBusy('') }
  }

  const reset = async user => {
    setBusy(user.id)
    setMessage('')
    try {
      const result = await api.post(`/users/${user.id}/reset-password`, {}, { feedback: false })
      setMessage(result?.message || `Se envió un enlace de restablecimiento a ${user.email}.`)
    } catch (error) { throw new Error(error.message || 'No fue posible restablecer el acceso.') }
    finally { setBusy('') }
  }

  const resetMfa = async user => {
    setBusy(user.id)
    setMessage('')
    try {
      const result = await api.post(`/users/${user.id}/reset-mfa`, {})
      setUsers(current => current.map(item => item.id === user.id ? { ...item, ...result.user } : item))
      setMessage(result?.message || `Verificación adicional restablecida para ${user.email}.`)
    } catch (error) { throw new Error(error.message || 'No fue posible restablecer la verificación adicional.') }
    finally { setBusy('') }
  }

  return (
    <section className="nk-module-page nk-users-page">
      <header className="nk-module-header">
        <div>
          <h1>Usuarios y permisos</h1>
          <p>{session?.tenant?.name || 'Empresa'} · información separada por empresa</p>
        </div>
        {admin && <button className="nk-button nk-button-primary" disabled={loading || Boolean(busy)} onClick={() => { setDraft(createDraft()); setCreateError(''); setNameError(''); setEmailError(''); setModuleError(''); setCreateNeedsRefresh(false); setShowCreate(true) }}><IconPlus size={16}/> Dar acceso</button>}
      </header>

      {message && <p className="nk-form-message" role={messageTone}>{message}</p>}

      <div className="nk-users-summary">
        <article className="nk-dashboard-metric"><IconUserCheck size={22}/><div><b>{loading ? '—' : activeCount}</b><span>Usuarios activos</span></div></article>
        <article className="nk-dashboard-metric teal"><IconShieldCheck size={22}/><div><b>{loading ? '—' : adminCount}</b><span>Administradores</span></div></article>
        <article className="nk-dashboard-metric amber"><IconLock size={22}/><div><b>Privado</b><span>Espacio independiente</span></div></article>
      </div>

      <section className="nk-module-card nk-users-card">
        <header className="nk-users-card-head">
          <div><h2>Equipo con acceso al sitio privado</h2><p>Administra el rol y la invitación de cada cuenta de esta empresa.</p></div>
          <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary" onClick={load} disabled={loading || Boolean(busy)}><IconRefresh size={16}/> Actualizar</ActionButton>
        </header>

        <div className="nk-table-wrapper nk-users-table-wrap">
          <table className="nk-table nk-users-table"><caption className="nk-visually-hidden">Usuarios y permisos</caption>
            <thead><tr><th scope="col">Persona</th><th scope="col">Correo de acceso</th><th scope="col">Permiso</th><th scope="col">Estado</th><th scope="col">Invitación</th><th scope="col">Acciones</th></tr></thead>
            <tbody>
              {loading ? <tr><td colSpan="6">Cargando usuarios…</td></tr> : users.length ? users.map(user => {
                const self = user.id === session?.user?.id
                const protectedUser = user.role === 'domian_admin'
                const pendingInvitation = user.invitation && user.invitation.status !== 'accepted'
                const invitation = invitationStatus(user.invitation)
                return (
                  <tr key={user.id}>
                    <td><strong>{user.full_name}</strong>{self && <small>Sesión actual</small>}</td>
                    <td>{user.email}</td>
                    <td>
                      {admin && !protectedUser && !self ? (
                        <select aria-label={`Permiso de ${user.full_name || 'usuario'} (${user.email})`} className="nk-input nk-user-role" value={user.role} disabled={Boolean(busy)} onChange={event => patchUser(user, { role: event.target.value })}>
                          {EDITABLE_ROLES.map(role => <option value={role} key={role}>{ROLE_LABEL[role]}</option>)}
                        </select>
                      ) : <span className="nk-user-role-badge">{ROLE_LABEL[user.role] || user.role}</span>}
                    </td>
                    <td><span className={`nk-user-status ${user.active ? 'active' : 'inactive'}`}>{user.active ? 'Activo' : 'Suspendido'}</span></td>
                    <td>
                      <span className={`nk-badge nk-badge-${invitation.tone}`}>{invitation.label}</span>
                      {pendingInvitation && invitationDate(user.invitation.expiresAt) && <small>Vence: {invitationDate(user.invitation.expiresAt)}</small>}
                      {user.invitation?.status === 'failed' && <small>{invitationFailure(user.invitation)}</small>}
                    </td>
                    <td>
                      <div className="nk-user-actions">
                        {admin && !self && !protectedUser ? <>
                          {pendingInvitation ? <ActionButton disabledReason={user.active ? 'Espera mientras se completa la operación en curso.' : 'Activa la cuenta antes de reenviar su invitación.'} className="nk-button nk-button-secondary nk-button-sm" disabled={Boolean(busy) || !user.active} onClick={() => confirmation.ask({title:'Reenviar invitación',description:`Se enviará un enlace nuevo a ${user.email}. El enlace anterior dejará de funcionar.`,confirmLabel:'Reenviar invitación',onConfirm:()=>resendInvitation(user)})}>Reenviar invitación</ActionButton> : <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary nk-button-sm" disabled={Boolean(busy)} onClick={() => confirmation.ask({title:'Restablecer acceso',description:`Se enviará un enlace de un solo uso a ${user.email} para que establezca una nueva contraseña. Las sesiones anteriores se cerrarán cuando complete el cambio.`,confirmLabel:'Restablecer acceso',variant:'danger',onConfirm:()=>reset(user)})}><IconKey size={14}/> Restablecer acceso</ActionButton>}
                          {user.mfa_enabled && <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary nk-button-sm" disabled={Boolean(busy)} onClick={() => confirmation.ask({title:'Restablecer verificación adicional',description:`Se restablecerá la verificación adicional de ${user.email}. Deberá configurarla nuevamente al ingresar.`,confirmLabel:'Restablecer MFA',variant:'danger',onConfirm:()=>resetMfa(user)})}>Restablecer MFA</ActionButton>}
                          <ActionButton disabledReason="Espera mientras se completa la operación en curso." className="nk-button nk-button-secondary nk-button-sm" disabled={Boolean(busy)} onClick={() => patchUser(user, { active: !user.active })}>{user.active ? 'Suspender' : 'Activar'}</ActionButton>
                        </> : <span>—</span>}
                      </div>
                    </td>
                  </tr>
                )
              }) : <tr><td colSpan="6"><EmptyState title="Todavía no hay usuarios registrados." /></td></tr>}
            </tbody>
          </table>
        </div>
      </section>

      {showCreate && (
        <div className="nk-user-dialog-backdrop" role="presentation" onMouseDown={() => { if (!creating.current) setShowCreate(false) }}>
          <section ref={createDialogRef} className="nk-user-dialog" role="dialog" aria-modal="true" aria-labelledby="nk-user-create-title" aria-busy={busy === 'create'} onMouseDown={event => event.stopPropagation()}>
            <header><div><h2 id="nk-user-create-title">Dar acceso</h2><p>La persona recibirá un enlace por correo para crear su contraseña. El enlace es válido por 24 horas.</p></div><button type="button" className="nk-user-dialog-close" disabled={busy === 'create'} onClick={() => setShowCreate(false)} aria-label="Cerrar"><IconX size={18}/></button></header>
            <form noValidate onSubmit={createUser}>
              <div className="nk-field"><label className="nk-label" htmlFor="create-user-name">Nombre</label><input ref={nameInputRef} id="create-user-name" className="nk-input" minLength={3} maxLength={160} disabled={busy === 'create'} value={draft.fullName} onChange={e => { setDraft({ ...draft, fullName: e.target.value }); setNameError('') }} aria-invalid={Boolean(nameError)} aria-describedby={nameError ? 'create-user-name-error' : undefined} required />{nameError && <p id="create-user-name-error" className="nk-field-error" role="alert">{nameError}</p>}</div>
              <div className="nk-field"><label className="nk-label" htmlFor="create-user-email">Correo de acceso</label><EmailInput id="create-user-email" required disabled={busy === 'create'} value={draft.email} error={emailError} onChange={value => { setDraft({ ...draft, email: value }); setEmailError('') }} placeholder="persona@empresa.cl" /></div>
              <div className="nk-field">
                <label className="nk-label" htmlFor="create-user-role">Permiso</label>
                <select id="create-user-role" className="nk-input" disabled={busy === 'create'} value={draft.role} onChange={event => updateDraftRole(event.target.value)}>
                  {EDITABLE_ROLES.map(role => <option value={role} key={role}>{ROLE_LABEL[role]}</option>)}
                </select>
              </div>
              {draft.role === 'client_admin' ? (
                <p className="nk-user-module-note">Los administradores de empresa conservan acceso completo a los módulos disponibles para su empresa.</p>
              ) : (
                <fieldset id="create-user-module-access" className="nk-user-module-access" tabIndex="-1" disabled={busy === 'create'} aria-describedby={moduleError ? 'create-user-module-access-error' : undefined}>
                  <legend>Accesos iniciales</legend>
                  <p>Selecciona los módulos que esta persona podrá usar según su rol.</p>
                  <div className="nk-user-module-grid">
                    {ASSIGNABLE_MODULES.map(({ key, label }) => {
                      const enabledForCompany = companyModules?.[key] !== false
                      const enabledForRole = roleCanReadModule(draft.role, key)
                      const disabled = !enabledForCompany || !enabledForRole
                      return (
                        <label className={`nk-user-module-option${disabled ? ' disabled' : ''}`} key={key}>
                          <input type="checkbox" checked={draft.permissions?.modules?.[key] === true} disabled={disabled} onChange={() => toggleDraftModule(key)} />
                          <span>{label}</span>
                          {!enabledForCompany ? <small>No disponible para la empresa</small> : !enabledForRole && <small>No corresponde al rol</small>}
                        </label>
                      )
                    })}
                  </div>
                  {moduleError && <p id="create-user-module-access-error" className="nk-field-error" role="alert">{moduleError}</p>}
                </fieldset>
              )}
              {createError && <p className="nk-field-error" role="alert">{createError}</p>}
              {createNeedsRefresh && <button type="button" className="nk-button nk-button-secondary" onClick={() => { setShowCreate(false); load() }}>Actualizar usuarios</button>}
              <div className="nk-user-dialog-actions"><button type="button" className="nk-button nk-button-secondary" disabled={busy === 'create'} onClick={() => setShowCreate(false)}>Cancelar</button><ActionButton disabledReason={createNeedsRefresh ? 'Actualiza la lista para comprobar si la cuenta ya fue creada.' : 'Espera mientras se completa la operación en curso.'} className="nk-button nk-button-primary" disabled={busy === 'create' || createNeedsRefresh}>{busy === 'create' ? 'Creando…' : 'Crear acceso'}</ActionButton></div>
            </form>
          </section>
        </div>
      )}
      <ConfirmDialog {...confirmation.dialogProps} />
    </section>
  )
}
