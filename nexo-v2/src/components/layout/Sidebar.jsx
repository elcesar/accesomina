import { NavLink, useLocation } from 'react-router-dom'
import { publicAsset } from '../../services/public-asset.js'
import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../services/auth.jsx'
import { useModuleAccess } from '../../services/module-access.jsx'
import { moduleForPath } from '../../services/module-access.js'
import { useSubscription } from '../../services/subscription.jsx'
import { requiresExplicitModuleGrant } from '../../../../shared/role-access.js'
import {
  IconLayoutDashboard, IconBell, IconBook, IconServer,
  IconUsers, IconClipboardList, IconClock, IconShield, IconSchool,
  IconMicroscope, IconStethoscope, IconBan,
  IconBuilding, IconFileText, IconTool, IconBriefcase, IconSitemap,
  IconCar, IconBed, IconId, IconBrandWhatsapp,
  IconBuildingCommunity, IconCircleCheck, IconAlertTriangle, IconClipboard,
  IconChartBar, IconArrowsUpDown, IconUsersGroup, IconHistory, IconShieldLock,
  IconSettings, IconPackage, IconTruckDelivery, IconTools,
  IconBox, IconTestPipe, IconBuildingWarehouse, IconArrowsExchange, IconChevronDown, IconX,
} from '@tabler/icons-react'
import '../../styles/layout/sidebar.css'

const NAV = [
  {
    key: 'centro-control',
    label: 'Centro de Control',
    items: [
      { to: '/app', label: 'Panel de control', icon: IconLayoutDashboard, exact: true },
      { to: '/app/alertas', label: 'Alertas', icon: IconBell, badge: true },
      { to: '/app/reclutamiento', label: 'Gestión de trabajadores', icon: IconClipboardList },
      { to: '/app/operaciones', label: 'Centro Operativo', icon: IconServer },
    ],
  },
  {
    key: 'capital-humano',
    label: 'Capital Humano',
    items: [
      { to: '/app/trabajadores', label: 'Personas', icon: IconUsers },
      { to: '/app/turnos', label: 'Turnos y asistencia', icon: IconClock },
      { to: '/app/epp', label: 'Protección personal / EPP', icon: IconShield, badge: true },
      { to: '/app/cursos', label: 'Formación y certificaciones', icon: IconSchool },
      { to: '/app/examenes', label: 'Exámenes y aptitudes', icon: IconMicroscope },
      { to: '/app/salud', label: 'Salud ocupacional', icon: IconStethoscope },
      { to: '/app/bloqueados', label: 'No habilitados', icon: IconBan },
    ],
  },
  {
    key: 'gestion-operacional',
    label: 'Gestión Operacional',
    items: [
      { to: '/app/llamados', label: 'Comunicaciones y convocatorias', icon: IconBrandWhatsapp },
      { to: '/app/vehiculos', label: 'Flota y equipos móviles', icon: IconCar },
      { to: '/app/hoteleria', label: 'Alojamientos y estadías', icon: IconBed },
      { to: '/app/credenciales', label: 'Credenciales de acceso', icon: IconId },
    ],
  },
  {
    key: 'terceros',
    label: 'Terceros',
    items: [
      { to: '/app/subcontratos', label: 'Terceros y subcontratos', icon: IconSitemap },
      { to: '/app/convenios', label: 'Convenios y contratos de terceros', icon: IconFileText },
      { to: '/app/personas-empresas-colaboradoras', label: 'Personas de empresas colaboradoras', icon: IconUsers },
      { to: '/app/habilitaciones-empresas-colaboradoras', label: 'Habilitaciones y cumplimiento', icon: IconCircleCheck },
      { to: '/app/evaluacion-desempeno', label: 'Evaluación de desempeño', icon: IconChartBar },
    ],
  },
  {
    key: 'relacion-comercial',
    label: 'Relación Comercial',
    items: [
      { to: '/app/clientes', label: 'Clientes', icon: IconBuilding },
      { to: '/app/contratos', label: 'Contratos y firmas', icon: IconFileText, badge: true },
      { to: '/app/servicios', label: 'Órdenes de servicio', icon: IconTool },
    ],
  },
  {
    key: 'cumplimiento-calidad',
    label: 'Cumplimiento y calidad',
    items: [
      { to: '/app/acreditacion-empresa', label: 'Documentación de la empresa', icon: IconBuildingCommunity },
      { to: '/app/habilitacion-cliente', label: 'Habilitación del cliente', icon: IconCircleCheck },
      { to: '/app/incidentes', label: 'Incidentes y no conformidades', icon: IconAlertTriangle },
      { to: '/app/auditoria', label: 'Auditoría', icon: IconClipboard },
    ],
  },
  {
    key: 'proyectos-negocios',
    label: 'Gestión de Proyectos y Negocios',
    items: [
      { to: '/app/libro-obra', label: 'Libro de obra', icon: IconBook, badge: true },
      { to: '/app/oportunidades', label: 'Prospectos y oportunidades', icon: IconBriefcase },
    ],
  },
  {
    key: 'activos-inventario',
    label: 'Activos, Equipos e Inventario',
    items: [
      { to: '/app/activos-inventario', label: 'Inventario y existencias', icon: IconPackage },
      { to: '/app/maquinaria', label: 'Maquinaria', icon: IconTruckDelivery },
      { to: '/app/equipos-instrumentos', label: 'Equipos e instrumentos', icon: IconTool },
      { to: '/app/herramientas', label: 'Herramientas', icon: IconTools },
      { to: '/app/epp-inventario', label: 'Inventario de equipos de protección personal', icon: IconShield },
      { to: '/app/materiales', label: 'Materiales y ferretería', icon: IconBox },
      { to: '/app/insumos', label: 'Insumos y consumibles', icon: IconTestPipe },
      { to: '/app/bodegas', label: 'Bodegas', icon: IconBuildingWarehouse },
      { to: '/app/movimientos-inventario', label: 'Movimientos de inventario', icon: IconArrowsExchange },
      { to: '/app/mantenimiento', label: 'Mantenimiento', icon: IconTools },
      { to: '/app/asignaciones-prestamos', label: 'Asignaciones y préstamos', icon: IconClipboardList },
    ],
  },
  {
    key: 'reportes-datos',
    label: 'Reportes e información',
    items: [
      { to: '/app/reportes', label: 'Reportes', icon: IconChartBar },
      { to: '/app/transferencia', label: 'Importar y exportar', icon: IconArrowsUpDown },
    ],
  },
  {
    key: 'gestion-administracion',
    label: 'Gestión y Administración',
    items: [
      { to: '/app/configuracion', label: 'Configuración de la empresa', icon: IconSettings },
      { to: '/app/usuarios', label: 'Usuarios y permisos', icon: IconUsersGroup },
      { to: '/app/bitacora', label: 'Bitácora de cambios', icon: IconHistory },
      { to: '/app/privacidad', label: 'Privacidad y datos', icon: IconShieldLock },
      { to: '/app/mi-plan', label: 'Mi plan Nexo Klar', icon: IconPackage },
    ],
  },
]

const NEXO_ADMIN_NAV = {
  key: 'administracion-nexo-klar',
  label: 'Administración Nexo Klar',
  items: [
    { to: '/app/administracion-clientes', label: 'Administración de clientes', icon: IconBuildingCommunity },
    { to: '/app/administracion-planes', label: 'Planes y suscripciones', icon: IconPackage, badge: true },
  ],
}

// Titles use stable navigation labels rather than record names or tenant data.
export function portalTitleForPath(pathname) {
  const path = pathname.replace(/\/+$/, '') || '/'
  const special = {
    '/app/trabajadores/nuevo': 'Nueva persona',
    '/app/clientes/nuevo': 'Nuevo cliente',
    '/app/contratos/nuevo': 'Nuevo contrato',
    '/app/servicios/nuevo': 'Nueva orden de servicio',
    '/app/llamados/nuevo': 'Nueva convocatoria',
  }
  if (special[path]) return special[path]
  const items = [...NAV, NEXO_ADMIN_NAV].flatMap(group => group.items)
  const exact = items.find(item => item.to === path)
  if (exact) return exact.label
  const detail = path.match(/^\/app\/(trabajadores|clientes|contratos|servicios)\/[^/]+$/)
  if (detail) return {
    trabajadores: 'Ficha de persona', clientes: 'Ficha de cliente',
    contratos: 'Ficha de contrato', servicios: 'Orden de servicio',
  }[detail[1]]
  return null
}

function NavItem({ to, icon: Icon, label, badge, exact, badgeCount }) {
  return (
    <NavLink
      to={to === '/app/administracion-planes' && badgeCount > 0 ? `${to}?vista=solicitudes` : to}
      end={exact}
      aria-label={to === '/app/administracion-planes' && badgeCount > 0 ? `${label}, ${badgeCount} ${badgeCount === 1 ? 'solicitud nueva' : 'solicitudes nuevas'}` : undefined}
      className={({ isActive }) => `nk-side-link ${isActive ? 'active' : ''}`}
    >
      <Icon size={15} strokeWidth={1.7} />
      <span className="nk-side-link-label">{label}</span>
      {badge && badgeCount > 0 && (
        <span className="nk-side-badge">{badgeCount}</span>
      )}
    </NavLink>
  )
}

function routeMatchesItem(pathname, item) {
  if (item.exact) return pathname === item.to
  return pathname === item.to || pathname.startsWith(`${item.to}/`)
}

function NavGroup({ group, badges, defaultOpen = true, pathname }) {
  const active = group.items.some(item => routeMatchesItem(pathname, item))
  const [open, setOpen] = useState(defaultOpen || active)

  useEffect(() => {
    if (active) setOpen(true)
  }, [active])

  return (
    <section className="nk-side-group">
      <button
        className="nk-side-group-title"
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
      >
        <span>{group.label}</span>
        {group.key === 'administracion-nexo-klar' && badges['/app/administracion-planes'] > 0 && <span className="nk-side-badge" aria-label={`${badges['/app/administracion-planes']} solicitudes nuevas de planes`}>{badges['/app/administracion-planes']}</span>}
        <IconChevronDown size={12} strokeWidth={2} />
      </button>

      {open && (
        <div className="nk-side-group-items">
          {group.items.map(item => (
            <NavItem
              key={item.to}
              {...item}
              badgeCount={badges[item.to] || 0}
            />
          ))}
        </div>
      )}
    </section>
  )
}

export default function Sidebar({ mobileOpen = false, onClose = () => {} }) {
  const { pathname } = useLocation()
  const navRef = useRef(null)
  const { session } = useAuth()
  const { summary, administration, newRequestCount } = useSubscription()
  const { loading, isEnabled } = useModuleAccess()
  const isNexoAdmin = session?.user?.role === 'domian_admin'

  useEffect(() => {
    const nav = navRef.current
    if (!nav) return undefined

    const frame = window.requestAnimationFrame(() => {
      const activeLink = nav.querySelector('.nk-side-link.active')
      if (!activeLink) return

      const navRect = nav.getBoundingClientRect()
      const linkRect = activeLink.getBoundingClientRect()
      const fullyVisible = linkRect.top >= navRect.top && linkRect.bottom <= navRect.bottom
      if (fullyVisible) return

      const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
      activeLink.scrollIntoView({
        block: 'nearest',
        inline: 'nearest',
        behavior: reduceMotion ? 'auto' : 'smooth',
      })
    })

    return () => window.cancelAnimationFrame(frame)
  }, [pathname, loading])

  const badges = {
    '/app/alertas': session?.state?.alertCount || 0,
    '/app/libro-obra': session?.state?.workBookCount || 0,
    '/app/contratos': session?.state?.pendingSignatures || 0,
    '/app/epp': session?.state?.eppPending || 0,
    '/app/administracion-planes': newRequestCount || 0,
  }

  return (
    <aside id="nk-primary-sidebar" className={`nk-sidebar ${mobileOpen ? 'nk-sidebar-mobile-open' : ''}`} aria-label="Menú principal">
      <div className="nk-sidebar-brand">
        <NavLink className="nk-sidebar-brand-link" to="/app" aria-label="Ir al Panel de control">
          <img src={publicAsset('/brand/NK-color-horizontal.svg')} alt="Nexo Klar" />
        </NavLink>
        {mobileOpen && <button className="nk-sidebar-mobile-close" type="button" onClick={onClose} aria-label="Cerrar menú"><IconX size={22} /></button>}
      </div>

      <nav ref={navRef} className="nk-sidebar-nav" aria-label="Navegación principal" onClick={event => { if (event.target.closest('a')) onClose() }}>
        {!loading && NAV.map(group => {
          const items = group.items.filter(item => {
            if (item.to === '/app/mi-plan') return true
            if ((summary?.managed || requiresExplicitModuleGrant(session?.user?.role, moduleForPath(item.to))) && ['/app/libro-obra', '/app/oportunidades'].includes(item.to)) {
              const service = summary?.separateServices?.[item.to === '/app/libro-obra' ? 'libroObra' : 'oportunidades']
              if (!service?.enabled || (service.endsAt && (!Number.isFinite(Date.parse(service.endsAt)) || Date.parse(service.endsAt) <= Date.now())) || (requiresExplicitModuleGrant(session?.user?.role, moduleForPath(item.to)) && service.hasContractReference !== true)) return false
            }
            return isEnabled(moduleForPath(item.to))
          })
          return items.length ? <NavGroup
            key={group.key}
            group={{ ...group, items }}
            badges={badges}
            pathname={pathname}
            defaultOpen={['centro-control', 'capital-humano', 'relacion-comercial'].includes(group.key)}
          /> : null
        })}

        {(isNexoAdmin || administration?.capabilities?.includes('read')) && (
          <NavGroup
            group={{ ...NEXO_ADMIN_NAV, items: NEXO_ADMIN_NAV.items.filter(item => isNexoAdmin || item.to === '/app/administracion-planes') }}
            badges={badges}
            pathname={pathname}
            defaultOpen
          />
        )}
      </nav>

    </aside>
  )
}
