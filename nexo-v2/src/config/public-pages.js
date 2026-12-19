// Public commercial offers remain hidden until the commercial committee approves publication.
export const PUBLIC_PLANS_APPROVED = false
export const PUBLIC_PLANS_VISIBLE = PUBLIC_PLANS_APPROVED || (import.meta.env?.DEV === true && import.meta.env?.VITE_PREVIEW_COMMERCIAL_PLANS === 'true')

export const PUBLIC_PAGES = {
  inicio: { path: '/', title: 'Control operacional y cumplimiento', description: 'Nexo Klar conecta personas, contratos, documentos y recursos para controlar la operación y el cumplimiento.' },
  solucion: { path: '/plataforma', title: 'Plataforma', description: 'Conecta la oportunidad, el contrato y la ejecución del servicio con información operacional trazable.' },
  resultados: { path: '/beneficios', title: 'Beneficios', description: 'Anticipa vencimientos, reduce búsquedas y toma decisiones con información conectada.' },
  producto: { path: '/producto', title: 'Producto', description: 'Conoce el panel y los módulos de Nexo Klar para gestionar personas, documentos y servicios.' },
  capacidades: { path: '/soluciones', title: 'Soluciones', description: 'Gestiona personas, cumplimiento y recursos desde módulos relacionados entre sí.' },
  industrias: { path: '/industrias', title: 'Industrias', description: 'Control operacional para empresas de minería, energía, construcción y servicios.' },
  implementacion: { path: '/implementacion', title: 'Implementación y privacidad', description: 'Configura tu empresa, prioriza la carga de información y conoce cómo se protege tu espacio privado.' },
  proposito: { path: '/proposito', title: 'Propósito', description: 'Información confiable, conectada y accesible para tomar mejores decisiones.' },
  contacto: { path: '/contacto', title: 'Contacto', description: 'Escribe a contacto@nexoklar.com para conversar con el equipo de Nexo Klar.' },
  planes: { path: '/planes', title: 'Planes y precios', description: 'Compara los cinco planes de Nexo Klar por cantidad de trabajadores. Conoce la prueba de Semilla y amplía Roble con Ramas.' },
  'registro-empresa': { path: '/crear-empresa', title: 'Crear empresa', description: 'Registra tu empresa y su administrador con una invitación de Nexo Klar.' },
}
export function publicPageKey(pathname) {
  const normalized = pathname.replace(/\/$/, '') || '/'
  return Object.keys(PUBLIC_PAGES).find(key => PUBLIC_PAGES[key].path === normalized)
}

/** Only published, indexable routes belong in the generated sitemap. */
export function publicSitemapPages(plansApproved = PUBLIC_PLANS_APPROVED) {
  return Object.values(PUBLIC_PAGES).filter(page =>
    page.path !== '/crear-empresa' && (plansApproved || page.path !== '/planes')
  )
}
