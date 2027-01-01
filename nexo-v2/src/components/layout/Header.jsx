import { useEffect, useRef, useState } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import {
  IconBell,
  IconBuilding,
  IconFileText,
  IconLogout,
  IconTool,
  IconUserPlus,
  IconMenu2,
  IconPlus,
  IconDotsVertical,
} from '@tabler/icons-react'
import { useAuth } from '../../services/auth.jsx'
import { roleLabel } from '../../services/ui-labels.js'
import { useModuleAccess } from '../../services/module-access.jsx'
import '../../styles/layout/header.css'

const activeModuleForPath = pathname => {
  if (pathname.startsWith('/app/trabajadores')) return 'trabajadores'
  if (pathname.startsWith('/app/clientes')) return 'minas'
  if (pathname.startsWith('/app/contratos')) return 'contratos'
  if (pathname.startsWith('/app/servicios')) return 'mantenciones'
  return null
}

export default function Header({ branding = {}, menuOpen = false, onToggleMenu, menuButtonRef }) {
  const [mobileActionsOpen, setMobileActionsOpen] = useState(false)
  const mobileActionsToggleRef = useRef(null)
  const navigate = useNavigate()
  const location = useLocation()
  useEffect(() => { setMobileActionsOpen(false) }, [location.key])
  const { session, logout } = useAuth()
  const { canWrite } = useModuleAccess()
  const hasCreateActions = ['trabajadores', 'minas', 'contratos', 'mantenciones'].some(module => canWrite(module))
  const role = session?.user?.role
  const legalTenantName = session?.tenant?.name || 'Nexo Klar'
  const tenantName = String(branding?.displayName || '').trim() || legalTenantName
  const tenantLogo = branding?.logoFileId ? `/api/settings/logo?v=${encodeURIComponent(branding.logoFileId)}` : String(branding?.logoUrl || '').trim()
  const userName = session?.user?.name || session?.user?.email || 'Usuario'
  const activeModule = activeModuleForPath(location.pathname)
  const clientDetailMatch = location.pathname.match(/^\/app\/clientes\/([^/]+)$/)
  const contextualClientId = clientDetailMatch && clientDetailMatch[1] !== 'nuevo' ? decodeURIComponent(clientDetailMatch[1]) : ''
  const createClass = module => { const active = contextualClientId ? module === 'contratos' : activeModule === module; return `nk-button ${active ? 'nk-button-primary' : 'nk-button-secondary'} nk-global-create` }

  const openCreate = path => {
    if (mobileActionsOpen) {
      setMobileActionsOpen(false)
      mobileActionsToggleRef.current?.focus()
    }
    navigate(path)
  }

  const handleLogout = async () => {
    await logout()
    navigate('/login')
  }

  return (
    <header className="nk-global-header">
      <button ref={menuButtonRef} className="nk-mobile-menu-toggle" type="button" aria-label={menuOpen ? 'Cerrar navegación' : 'Abrir navegación'} aria-expanded={menuOpen} aria-controls="nk-primary-sidebar" onClick={onToggleMenu}><IconMenu2 size={24} /></button>
      <div className="nk-global-context" aria-label="Contexto de sesión">
        <div className="nk-global-tenant-brand">
          {tenantLogo && (
            <img
              className="nk-global-tenant-logo"
              src={tenantLogo}
              alt=""
              aria-hidden="true"
              onError={event => { event.currentTarget.style.display = 'none' }}
            />
          )}
          <strong className="nk-global-tenant" title={legalTenantName}>{tenantName}</strong>
        </div>
        <span className="nk-global-user" title={`${userName} · ${roleLabel(role)}`}>
          {userName} <small>· {roleLabel(role)}</small>
        </span>
      </div>

      <button ref={mobileActionsToggleRef} className="nk-mobile-actions-toggle" type="button" aria-label={hasCreateActions ? "Mostrar acciones de creación" : "Mostrar opciones de sesión"} aria-expanded={mobileActionsOpen} aria-controls="nk-mobile-create-actions" onClick={() => setMobileActionsOpen(value => !value)}>{hasCreateActions ? <IconPlus size={22} /> : <IconDotsVertical size={22} />}</button>
      <div id="nk-mobile-create-actions" className={`nk-global-actions ${mobileActionsOpen ? 'nk-global-actions-open' : ''}`} aria-label="Acciones globales">
        {canWrite('trabajadores') && (
          <button
            className={createClass('trabajadores')}
            type="button"
            onClick={() => openCreate('/app/trabajadores/nuevo')}
          >
            <IconUserPlus size={15} strokeWidth={1.8} />
            + Persona
          </button>
        )}

        {canWrite('minas') && (
          <button
            className={createClass('minas')}
            type="button"
            onClick={() => openCreate('/app/clientes/nuevo')}
          >
            <IconBuilding size={15} strokeWidth={1.8} />
            + Cliente
          </button>
        )}

        {canWrite('contratos') && (
          <button
            className={createClass('contratos')}
            type="button"
            onClick={() => openCreate(contextualClientId ? `/app/contratos/nuevo?clienteId=${encodeURIComponent(contextualClientId)}` : '/app/contratos/nuevo')}
          >
            <IconFileText size={15} strokeWidth={1.8} />
            + Contrato
          </button>
        )}

        {canWrite('mantenciones') && (
          <button
            className={createClass('mantenciones')}
            type="button"
            onClick={() => openCreate('/app/servicios/nuevo')}
          >
            <IconTool size={15} strokeWidth={1.8} />
            + Orden de servicio
          </button>
        )}

        <button
          className="nk-icon-button nk-global-alerts"
          type="button"
          onClick={() => navigate('/app/alertas')}
          aria-label="Ir a alertas"
          title="Alertas"
        >
          <IconBell size={18} strokeWidth={1.7} />
        </button>

        <button
          className="nk-button nk-button-quiet nk-global-logout"
          type="button"
          onClick={handleLogout}
        >
          <IconLogout size={15} strokeWidth={1.8} />
          Salir
        </button>
      </div>
    </header>
  )
}
