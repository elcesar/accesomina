// MESA-03 · Acuerdo de socios del 05-10-2026. Escala única para Personas.
export const WORKER_PERFORMANCE_RATINGS = Object.freeze([
  { value: '', label: 'Sin evaluación' },
  { value: 'insuficiente', label: 'Insuficiente' },
  { value: 'suficiente', label: 'Suficiente' },
  { value: 'cumple', label: 'Cumple' },
  { value: 'destacado', label: 'Destacado' },
  { value: 'excepcional', label: 'Excepcional' },
]);
const ALLOWED = new Set(WORKER_PERFORMANCE_RATINGS.map(option => option.value));
export const isCanonicalWorkerRating = value => typeof value === 'string' && ALLOWED.has(value);
// Los históricos pueden permanecer sin cambios, pero jamás crearse o copiarse a otro registro.
export const isPermittedWorkerRating = (value, previousValue) =>
  value === undefined || isCanonicalWorkerRating(value) ||
  (previousValue !== undefined && value === previousValue);
