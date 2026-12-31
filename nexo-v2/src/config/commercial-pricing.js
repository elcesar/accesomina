// Comercial · Cuadro de trabajo para la presentación; no habilita ventas.
export const plans = [
  { name: 'Semilla', workers: 15, uf: 2, trialMonths: 6, message: 'Empieza con tu equipo y deja de llevar la operación en planillas dispersas.' },
  { name: 'Brote', workers: 60, uf: 6, message: 'Ordena personas, documentos y turnos a medida que crece tu equipo.' },
  { name: 'Hualle', workers: 180, uf: 10, message: 'Coordina más equipos y servicios desde una sola plataforma.' },
  { name: 'Pellin', workers: 360, uf: 18, message: 'Mantén el control de varios frentes de trabajo y subcontratos.' },
  { name: 'Roble', workers: 720, uf: 30, message: 'Gestiona una operación de mayor escala y agrega cupos con Ramas.' },
]
export const ramas = [
  { workers: 100, uf: 4 }, { workers: 200, uf: 7 }, { workers: 400, uf: 12 },
  { workers: 800, uf: 20 }, { workers: 1600, uf: 32 },
]
export const formatWorkers = value => new Intl.NumberFormat('es-CL', { useGrouping: 'always' }).format(value)
export const ramaName = workers => `Rama ${formatWorkers(workers)}`
export function robleEstimate(selection) {
  const additions = ramas.filter(rama => selection.includes(rama.workers))
  const roble = plans.at(-1)
  return additions.reduce((total, rama) => ({ workers: total.workers + rama.workers, uf: total.uf + rama.uf }), { workers: roble.workers, uf: roble.uf })
}
export function pricingContact(search) {
  const params = new URLSearchParams(search)
  const plan = plans.find(item => item.name === params.get('plan'))
  if (!plan) return null
  const selection = plan.name === 'Roble' ? ramas.filter(item => params.getAll('rama').includes(String(item.workers))) : []
  return { plan: plan.name, ramas: selection.map(item => ramaName(item.workers)) }
}
