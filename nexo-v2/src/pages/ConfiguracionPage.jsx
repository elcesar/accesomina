import { ActionButton } from '../components/ui/ActionButton.jsx'
import { useEffect, useMemo, useRef, useState } from 'react'
import { IconCheck, IconDeviceFloppy, IconRefresh, IconUsers } from '@tabler/icons-react'
import { api } from '../services/api.js'
import { applyTenantBranding } from '../services/theme.js'
import { useAuth } from '../services/auth.jsx'
import { sessionScope } from '../services/session-scope.js'
import { EmailInput } from '../components/ui/EmailInput.jsx'
import { validateEmail } from '../services/email-validation.js'
import { roleCanReadModule, userCanReadModule } from '../../../shared/role-access.js'
import { ASSIGNABLE_MODULES } from '../../../shared/access-modules.js'
import '../styles/configuracion.css'

const emptyIntegration = { enabled: false, publicConfig: {}, secret: {}, configured: false }
const normalizeTheme = value => value === 'dark' ? 'dark' : 'light'

function lineList(value) {
  return String(value || '').split(/\n|,/).map(item => item.trim()).filter(Boolean)
}

export default function ConfiguracionPage() {
  const { commitOperationalSettings } = useAuth()
  const [loading, setLoading] = useState(true)
  const [settingsLoaded, setSettingsLoaded] = useState(false)
  const [saving, setSaving] = useState('')
  const [operationalZone, setOperationalZone] = useState(null)
  const [zoneCandidate, setZoneCandidate] = useState('America/Santiago')
  const [message, setMessage] = useState('')
  const [messageType, setMessageType] = useState('')
  const messageRef = useRef(null)
  useEffect(() => {
    if (messageType === 'success' && message === 'Configuración guardada correctamente.') messageRef.current?.focus()
  }, [message, messageType])
  const [logoPreview, setLogoPreview] = useState('')
  useEffect(() => () => { if (logoPreview) URL.revokeObjectURL(logoPreview) }, [logoPreview])
  const [smtpValidationRequested, setSmtpValidationRequested] = useState(false)
  const [settings, setSettings] = useState({
    branding: { displayName: '', theme: 'light', logoUrl: '', logoFileId: '', primaryColor: '#2A2A8C' },
    modules: {},
    alerts: { warningDays: 30, criticalDays: 7 },
    catalogs: { specialties: [], operationalTimeZone: 'America/Santiago' },
  })
  const [users, setUsers] = useState([])
  const [selectedUserId, setSelectedUserId] = useState('')
  const [integrations, setIntegrations] = useState({
    smtp: { ...emptyIntegration },
    whatsapp: { ...emptyIntegration },
    signature: { ...emptyIntegration },
  })

  const specialtiesText = useMemo(() => (settings.catalogs?.specialties || []).join('\n'), [settings.catalogs?.specialties])
  const showMessage = (type, text) => { setMessageType(type); setMessage(text) }
  const clearMessage = () => { setMessageType(''); setMessage('') }
  const isBusy = loading || Boolean(saving) || !settingsLoaded
  const actionDisabledReason = operation => {
    if (loading) return 'La configuración se está cargando o actualizando.'
    if (!settingsLoaded) return 'Actualiza la configuración para continuar.'
    if (saving === operation) return 'Esta operación se está guardando. Espera antes de continuar.'
    if (saving) return 'Hay otra operación de guardado en curso. Espera antes de continuar.'
    return ''
  }

  const load = async () => {
    const scope = sessionScope.capture()
    setLoading(true)
    setSettingsLoaded(false)
    clearMessage()
    try {
      const data = await api.get('/settings')
      if (!sessionScope.isSettingsCurrent(scope)) return
      if (data?.tenantId !== scope.tenantId) throw new Error('No fue posible verificar la empresa de la configuración.')
      const current = data?.settings || {}
      setOperationalZone(data.operationalZone || null)
      setZoneCandidate(data.operationalZone?.effective || 'America/Santiago')
      const nextSettings = {
        branding: {
          displayName: current.branding?.displayName || '',
          theme: normalizeTheme(current.branding?.theme),
          logoUrl: current.branding?.logoUrl || '',
          logoFileId: current.branding?.logoFileId || '',
          primaryColor: current.branding?.primaryColor || '#2A2A8C',
        },
        modules: current.modules || {},
        alerts: {
          warningDays: Number(current.alerts?.warningDays) || 30,
          criticalDays: Number(current.alerts?.criticalDays) || 7,
        },
        catalogs: { ...(current.catalogs || {}), specialties: current.catalogs?.specialties || [], operationalTimeZone: data.operationalZone?.effective || 'America/Santiago' },
      }
      setSettings(nextSettings)
      applyTenantBranding(nextSettings.branding)
      const accountUsers = await api.get('/users')
      if (!sessionScope.isSettingsCurrent(scope)) return
      setUsers(accountUsers)
      setSelectedUserId(currentId => currentId && accountUsers.some(user => user.id === currentId && !['client_admin', 'domian_admin'].includes(user.role)) ? currentId : (accountUsers.find(user => user.active && !['client_admin', 'domian_admin'].includes(user.role))?.id || ''))

      const byProvider = Object.fromEntries((data?.integrations || []).map(item => [item.provider, item]))
      setIntegrations({
        smtp: { ...emptyIntegration, ...byProvider.smtp, publicConfig: byProvider.smtp?.public_config || byProvider.smtp?.publicConfig || {}, secret: {} },
        whatsapp: { ...emptyIntegration, ...byProvider.whatsapp, publicConfig: byProvider.whatsapp?.public_config || byProvider.whatsapp?.publicConfig || {}, secret: {} },
        signature: { ...emptyIntegration, ...byProvider.signature, publicConfig: byProvider.signature?.public_config || byProvider.signature?.publicConfig || {}, secret: {} },
      })
      setSettingsLoaded(true)
    } catch (error) {
      if (!sessionScope.isSettingsCurrent(scope)) return
      applyTenantBranding({ theme: 'light' })
      showMessage('error', error.message || 'No fue posible cargar la configuración.')
    } finally {
      if (sessionScope.isCurrent(scope)) setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  const uploadLogo = async event => {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!['image/png','image/jpeg'].includes(file.type) || file.size > 2 * 1024 * 1024 || file.size === 0) {
      showMessage('error','Selecciona un logo PNG o JPG de hasta 2 MB.')
      return
    }
    setSaving('logo')
    clearMessage()
    try {
      const result=await api.upload('/files',file,{entityType:'company_branding',entityId:'logo'})
      setSettings(current=>({...current,branding:{...current.branding,logoFileId:result.id,logoUrl:''}}))
      setLogoPreview(URL.createObjectURL(file))
      showMessage('success','Logo cargado. Guarda la configuración para aplicarlo.')
    } catch(error) {
      showMessage('error',error.message || 'No fue posible cargar el logo.')
    } finally { setSaving('') }
  }

  const saveSettings = async () => {
    if (Number(settings.alerts.criticalDays) > Number(settings.alerts.warningDays)) {
      showMessage('error', 'La alerta crítica no puede tener más días que la alerta preventiva.')
      return
    }
    const scope = sessionScope.capture()
    setSaving('settings')
    clearMessage()
    try {
      const result = await api.put('/settings', settings, { feedback: false })
      if (!sessionScope.isSettingsCurrent(scope)) return
      if (!commitOperationalSettings(scope, result)) throw new Error('No fue posible verificar la empresa de la configuración guardada.')
      const { tenantId: _tenantId, operationalZone: zone, ...savedSettings } = result
      setOperationalZone(zone || null)
      const nextBranding = { ...(result?.branding || settings.branding), theme: normalizeTheme(result?.branding?.theme || settings.branding.theme) }
      const nextModules = result?.modules || settings.modules
      setSettings(current => ({ ...current, ...savedSettings, modules: nextModules, branding: nextBranding }))
      applyTenantBranding(nextBranding)
      window.dispatchEvent(new CustomEvent('nexo:branding-changed', { detail: nextBranding }))
      window.dispatchEvent(new CustomEvent('nexo:modules-changed', { detail: { modules: nextModules } }))
      showMessage('success', 'Configuración guardada correctamente.')
    } catch (error) {
      if (sessionScope.isCurrent(scope)) showMessage('error', error.message || 'No fue posible guardar la configuración.')
    } finally {
      if (sessionScope.isCurrent(scope)) setSaving('')
    }
  }

  const confirmZone = async () => {
    const scope = sessionScope.capture()
    setSaving('zone')
    clearMessage()
    try {
      const result = await api.post('/settings/operational-time-zone/confirm', { zone:zoneCandidate }, { feedback:false })
      if (!sessionScope.isSettingsCurrent(scope)) return
      if (!commitOperationalSettings(scope, result)) throw new Error('No fue posible verificar la empresa de la configuración.')
      setOperationalZone(result.operationalZone)
      setSettings(current => ({ ...current, catalogs:{ ...current.catalogs, operationalTimeZone:result.operationalZone.effective } }))
      showMessage('success', 'Zona operacional confirmada.')
    } catch (error) {
      if (sessionScope.isCurrent(scope)) showMessage('error', error.message || 'No fue posible confirmar la zona operacional.')
    } finally { if (sessionScope.isCurrent(scope)) setSaving('') }
  }

  const saveIntegration = async provider => {
    const current = integrations[provider]
    if (provider === 'smtp' && validateEmail(current.publicConfig.from || '', { required: false })) {
      setSmtpValidationRequested(true)
      showMessage('error', 'Revisa el correo remitente antes de guardar la integración.')
      return
    }
    setSaving(provider)
    clearMessage()
    try {
      const payload = { enabled: current.enabled, publicConfig: current.publicConfig, secret: current.secret }
      const result = await api.put(`/settings/integrations/${provider}`, payload, { feedback: false })
      setIntegrations(all => ({ ...all, [provider]: { ...all[provider], ...result, publicConfig: result.public_config || result.publicConfig || all[provider].publicConfig, secret: {} } }))
      showMessage('success', `Integración ${provider === 'smtp' ? 'de correo' : provider === 'whatsapp' ? 'WhatsApp' : 'de firma'} guardada.`)
    } catch (error) {
      showMessage('error', error.message || 'No fue posible guardar la integración.')
    } finally {
      setSaving('')
    }
  }

  const setBranding = (key, value) => {
    setSettings(current => {
      const branding = { ...current.branding, [key]: key === 'theme' ? normalizeTheme(value) : value }
      if (key === 'theme' || key === 'primaryColor') applyTenantBranding(branding)
      return { ...current, branding }
    })
  }
  const setAlert = (key, value) => setSettings(current => ({ ...current, alerts: { ...current.alerts, [key]: Number(value) } }))
  const toggleModule = key => setSettings(current => ({ ...current, modules: { ...current.modules, [key]: current.modules?.[key] === false } }))
  const updateIntegration = (provider, section, key, value) => setIntegrations(current => ({ ...current, [provider]: { ...current[provider], [section]: { ...current[provider][section], [key]: value } } }))
  const selectableUsers = users.filter(user => user.active && !['client_admin', 'domian_admin'].includes(user.role))
  const selectedUser = selectableUsers.find(user => user.id === selectedUserId)
  const userModules = selectedUser?.permissions?.modules || {}
  const userCanSee = key => settings.modules?.[key] !== false && userCanReadModule({ role: selectedUser?.role, modules: userModules }, key)
  const toggleUserModule = key => {
    if (!selectedUser || settings.modules?.[key] === false || !roleCanReadModule(selectedUser.role, key)) return
    setUsers(current => current.map(user => user.id === selectedUser.id ? {
      ...user,
      permissions: { ...(user.permissions || {}), modules: { ...(user.permissions?.modules || {}), [key]: !userCanSee(key) } },
    } : user))
  }
  const saveUserViews = async () => {
    if (!selectedUser) return
    setSaving('user-views')
    clearMessage()
    try {
      const current = users.find(user => user.id === selectedUser.id) || selectedUser
      const modules = Object.fromEntries(ASSIGNABLE_MODULES.map(({ key }) => [
        key,
        settings.modules?.[key] !== false
          && roleCanReadModule(current.role, key)
          && userCanReadModule({ role: current.role, modules: current.permissions?.modules || {} }, key),
      ]))
      const updated = await api.patch(`/users/${current.id}`, { permissions: { ...(current.permissions || {}), modules } }, { feedback: false })
      setUsers(all => all.map(user => user.id === updated.id ? { ...user, ...updated } : user))
      showMessage('success', `Vistas guardadas para ${updated.full_name}. Tendrá efecto en su próximo acceso.`)
    } catch (error) {
      showMessage('error', error.message || 'No fue posible guardar las vistas del usuario.')
    } finally {
      setSaving('')
    }
  }

  return (
    <section className="nk-module-page nk-config-page">
      <header className="nk-module-header">
        <div>
          <h1>Configuración de la empresa</h1>
          <p>Parámetros exclusivos de este sitio privado</p>
        </div>
        <div className="nk-config-header-actions">
          <ActionButton disabledReason={loading ? 'La configuración se está cargando.' : saving ? 'Hay otra operación de guardado en curso.' : ''} className="nk-button nk-button-secondary" onClick={load} disabled={loading || Boolean(saving)}><IconRefresh size={16}/> Actualizar</ActionButton>
          <ActionButton disabledReason={actionDisabledReason('settings')} className="nk-button nk-button-primary" onClick={saveSettings} disabled={isBusy}><IconDeviceFloppy size={16}/> {saving === 'settings' ? 'Guardando…' : 'Guardar configuración'}</ActionButton>
        </div>
      </header>

      {message && <p ref={messageRef} tabIndex={-1} className={`nk-form-message${messageType === 'error' ? ' nk-form-message-error' : ''}`} role={messageType === 'error' ? 'alert' : 'status'}>{message}</p>}

      <div className="nk-config-grid">
        <section className="nk-module-card nk-config-card">
          <header><div><h2>Identidad y alertas</h2><p>Identidad visual, ventanas de alerta y especialidades propias de la empresa.</p></div></header>
          <div className="nk-config-form-grid">
            <label className="nk-config-field full"><span>Nombre visible</span><input className="nk-input" value={settings.branding.displayName} onChange={e => setBranding('displayName', e.target.value)} /></label>
            <label className="nk-config-field"><span>Apariencia</span><select className="nk-input" value={settings.branding.theme} onChange={e => setBranding('theme', e.target.value)}><option value="light">Fondo claro</option><option value="dark">Fondo oscuro</option></select></label>
            <label className="nk-config-field"><span>Color principal</span><input className="nk-input" type="color" value={settings.branding.primaryColor} onChange={e => setBranding('primaryColor',e.target.value)} /></label>
            <label className="nk-config-field full"><span>Logo de la empresa (PNG o JPG, hasta 2 MB)</span><input className="nk-input" type="file" accept="image/png,image/jpeg" disabled={isBusy} onChange={uploadLogo} /></label>
            {(logoPreview || settings.branding.logoFileId) && <img alt="Vista previa del logo de la empresa" src={logoPreview || `/api/settings/logo?v=${encodeURIComponent(settings.branding.logoFileId)}`} style={{maxWidth:180,maxHeight:80,objectFit:'contain'}} />}
            <label className="nk-config-field"><span>Alerta preventiva (días)</span><input className="nk-input" type="number" min="1" max="365" value={settings.alerts.warningDays} onChange={e => setAlert('warningDays', e.target.value)} /></label>
            <label className="nk-config-field"><span>Alerta crítica (días)</span><input className="nk-input" type="number" min="1" max="365" value={settings.alerts.criticalDays} onChange={e => setAlert('criticalDays', e.target.value)} /></label>
            <div className="nk-config-field full"><label htmlFor="operational-zone">Zona horaria operacional</label><p>{operationalZone?.confirmed ? `Confirmada: ${operationalZone.effective}.` : `Sin confirmar. Se usa ${operationalZone?.effective || 'America/Santiago'} temporalmente; confirma que corresponde a tu empresa.`}</p><input id="operational-zone" className="nk-input" value={zoneCandidate} onChange={e => setZoneCandidate(e.target.value)} placeholder="America/Santiago" /><button type="button" className="nk-button nk-button-secondary" disabled={isBusy} onClick={confirmZone}>Confirmar zona operacional</button></div><label className="nk-config-field full"><span>Especialidades disponibles</span><textarea className="nk-input nk-config-textarea" value={specialtiesText} onChange={e => setSettings(current => ({ ...current, catalogs: { ...current.catalogs, specialties: lineList(e.target.value) } }))} placeholder="Una especialidad por línea" /></label>
          </div>
        </section>

        <section className="nk-module-card nk-config-card">
          <header><div><h2>Módulos disponibles para la empresa</h2><p>Define el techo de módulos contratados y disponibles en este sitio privado.</p></div></header>
          <div className="nk-config-modules">
            {ASSIGNABLE_MODULES.map(({ key, label }) => {
              const enabled = settings.modules?.[key] !== false
              return <label className="nk-config-module" key={key}><input type="checkbox" checked={enabled} onChange={() => toggleModule(key)} /><span className="nk-config-module-check">{enabled && <IconCheck size={14}/>}</span><span>{label}</span></label>
            })}
          </div>
          <p className="nk-config-note">Estos valores se guardan por empresa. Ninguna cuenta ordinaria puede acceder a un módulo deshabilitado, aunque su rol o permiso individual lo permita.</p>
        </section>
      </div>

      <section className="nk-module-card nk-config-card nk-config-user-views">
        <header><div><h2><IconUsers size={18}/> Accesos por persona</h2><p>El administrador define qué módulos puede usar cada cuenta no administradora, dentro de lo disponible para la empresa y de su rol.</p></div></header>
        <div className="nk-config-user-access">
          <label className="nk-config-field"><span>Persona con acceso</span><select className="nk-input" value={selectedUserId} onChange={event => setSelectedUserId(event.target.value)} disabled={isBusy || !selectableUsers.length}><option value="">{selectableUsers.length ? 'Seleccionar persona' : 'No hay usuarios no administradores activos'}</option>{selectableUsers.map(user => <option value={user.id} key={user.id}>{user.full_name} · {user.email}</option>)}</select></label>
          {selectedUser && <div className="nk-config-user-access-actions"><span>{selectedUser.role === 'consulta' ? 'Solo lectura' : 'Acceso según su rol'}</span><ActionButton disabledReason={actionDisabledReason('user-views')} className="nk-button nk-button-primary" type="button" onClick={saveUserViews} disabled={isBusy}><IconDeviceFloppy size={16}/>{saving === 'user-views' ? 'Guardando…' : 'Guardar vistas'}</ActionButton></div>}
        </div>
        {selectedUser ? <div className="nk-config-modules nk-config-user-module-list">
          {ASSIGNABLE_MODULES.map(({ key, label }) => {
            const enabledForCompany = settings.modules?.[key] !== false
            const enabledForRole = roleCanReadModule(selectedUser.role, key)
            const enabledForUser = userCanSee(key)
            return <label className={`nk-config-module ${enabledForCompany && enabledForRole ? '' : 'disabled'}`} key={key}><input type="checkbox" checked={enabledForUser} disabled={!enabledForCompany || !enabledForRole} onChange={() => toggleUserModule(key)} /><span className="nk-config-module-check">{enabledForUser && <IconCheck size={14}/>}</span><span>{label}</span>{!enabledForCompany ? <small>No está habilitado para la empresa</small> : !enabledForRole && <small>No corresponde al rol de esta cuenta</small>}</label>
          })}
        </div> : <p className="nk-config-note">Los administradores conservan siempre acceso completo. Crea primero una cuenta no administradora desde Usuarios y permisos.</p>}
      </section>

      <section className="nk-module-card nk-config-card nk-config-integrations">
        <header><div><h2>Integraciones privadas</h2><p>Las claves se cifran y nunca se muestran nuevamente.</p></div></header>
        <div className="nk-config-integration-grid">
          <article className="nk-config-integration">
            <div className="nk-config-integration-title"><h3>Correo electrónico (protocolo SMTP)</h3><span className={integrations.smtp.configured ? 'ready' : ''}>{integrations.smtp.configured ? 'Configurado' : 'Pendiente'}</span></div>
            <label className="nk-config-field"><span>Servidor de correo saliente (SMTP)</span><input className="nk-input" placeholder="smtp.empresa.cl" value={integrations.smtp.publicConfig.host || ''} onChange={e => updateIntegration('smtp', 'publicConfig', 'host', e.target.value)} /></label>
            <label className="nk-config-field"><span>Correo remitente</span><EmailInput id="smtp-from" name="smtp-from" placeholder="acceso@empresa.cl" value={integrations.smtp.publicConfig.from || ''} onChange={value => updateIntegration('smtp', 'publicConfig', 'from', value)} validationRequested={smtpValidationRequested} /></label>
            <label className="nk-config-field"><span>Usuario del servidor de correo</span><input className="nk-input" value={integrations.smtp.publicConfig.user || ''} onChange={e => updateIntegration('smtp', 'publicConfig', 'user', e.target.value)} /></label>
            <label className="nk-config-field"><span>Nueva contraseña del servidor de correo</span><input className="nk-input" type="password" value={integrations.smtp.secret.password || ''} onChange={e => updateIntegration('smtp', 'secret', 'password', e.target.value)} /></label>
            <label className="nk-config-toggle"><input type="checkbox" checked={integrations.smtp.enabled} onChange={e => setIntegrations(v => ({ ...v, smtp: { ...v.smtp, enabled: e.target.checked } }))} /> Integración activa</label>
            <ActionButton disabledReason={actionDisabledReason('smtp')} className="nk-button nk-button-secondary" disabled={isBusy} onClick={() => saveIntegration('smtp')}>{saving === 'smtp' ? 'Guardando…' : 'Guardar correo'}</ActionButton>
          </article>

          <article className="nk-config-integration">
            <div className="nk-config-integration-title"><h3>WhatsApp</h3><span>Próximamente</span></div><p role="status">Esta integración aún no está disponible.</p><fieldset disabled className="nk-config-inactive">
            <label className="nk-config-field"><span>Identificador del número de WhatsApp</span><input className="nk-input" value={integrations.whatsapp.publicConfig.phoneNumberId || ''} onChange={e => updateIntegration('whatsapp', 'publicConfig', 'phoneNumberId', e.target.value)} /></label>
            <label className="nk-config-field"><span>Nueva clave de acceso de WhatsApp (token)</span><input className="nk-input" type="password" value={integrations.whatsapp.secret.token || ''} onChange={e => updateIntegration('whatsapp', 'secret', 'token', e.target.value)} /></label>
            <label className="nk-config-toggle"><input type="checkbox" checked={integrations.whatsapp.enabled} onChange={e => setIntegrations(v => ({ ...v, whatsapp: { ...v.whatsapp, enabled: e.target.checked } }))} /> Integración activa</label>
            <ActionButton disabledReason={actionDisabledReason('whatsapp')} className="nk-button nk-button-secondary" disabled={isBusy} onClick={() => saveIntegration('whatsapp')}>{saving === 'whatsapp' ? 'Guardando…' : 'Guardar WhatsApp'}</ActionButton></fieldset>
          </article>

          <article className="nk-config-integration">
            <div className="nk-config-integration-title"><h3>Firma electrónica</h3><span>Próximamente</span></div><p role="status">Esta integración aún no está disponible.</p><fieldset disabled className="nk-config-inactive">
            <label className="nk-config-field"><span>Dirección web del proveedor de firma</span><input className="nk-input" placeholder="https://..." value={integrations.signature.publicConfig.url || ''} onChange={e => updateIntegration('signature', 'publicConfig', 'url', e.target.value)} /></label>
            <label className="nk-config-field"><span>Nueva clave de acceso para firma electrónica (token)</span><input className="nk-input" type="password" value={integrations.signature.secret.token || ''} onChange={e => updateIntegration('signature', 'secret', 'token', e.target.value)} /></label>
            <label className="nk-config-toggle"><input type="checkbox" checked={integrations.signature.enabled} onChange={e => setIntegrations(v => ({ ...v, signature: { ...v.signature, enabled: e.target.checked } }))} /> Integración activa</label>
            <ActionButton disabledReason={actionDisabledReason('signature')} className="nk-button nk-button-secondary" disabled={isBusy} onClick={() => saveIntegration('signature')}>{saving === 'signature' ? 'Guardando…' : 'Guardar firma'}</ActionButton></fieldset>
          </article>
        </div>
      </section>
    </section>
  )
}
