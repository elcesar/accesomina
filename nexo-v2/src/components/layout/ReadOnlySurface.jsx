import { useEffect, useRef } from 'react'

/**
 * A fieldset[disabled] around an entire page also disables searches, tabs,
 * sorting and record navigation. Restrict editing controls instead, while
 * leaving ordinary consultation interactive. Server authorization remains the
 * source of truth for every write.
 */
const MUTATION_ACTION = /(?:^|\b)(?:guardar|guardando|crear|creando|nuevo|nueva|agregar|añadir|eliminar|borrar|quitar|editar|modificar|registrar|importar|exportar|subir|cargar archivo|adjuntar|asignar|desasignar|aprobar|rechazar|activar|desactivar|restablecer|enviar|programar|confirmar cambios)(?:\b|$)/i

function isConsultationField(element) {
  // Explicit editing markers take precedence over broad consultation heuristics.
  if (element.closest('[data-readonly-edit]')) return false
  if (element.matches('[data-readonly-consultation]')) return true
  if (element.matches('input[type="search"]')) return true
  if (element.closest('[class*="filter"], [class*="search"], [role="search"]')) return true
  const name = [element.getAttribute('aria-label'), element.getAttribute('placeholder'), element.labels && Array.from(element.labels).map(label => label.textContent).join(' ')].filter(Boolean).join(' ')
  return /buscar|filtrar|filtro|ordenar|especialidad|disponibilidad|cliente vinculado/i.test(name) && !element.closest('form')
}

function restrictWritingControls(root) {
  for (const field of root.querySelectorAll('input, select, textarea, [contenteditable="true"]')) {
    if (isConsultationField(field)) continue
    if (field.matches('[contenteditable]')) field.setAttribute('contenteditable', 'false')
    else if (!field.disabled) field.disabled = true
  }
  for (const button of root.querySelectorAll('button')) {
    const name = [button.textContent, button.getAttribute('aria-label'), button.getAttribute('title')].filter(Boolean).join(' ').trim()
    if ((button.matches('[data-readonly-mutation]') || (button.type === 'submit' && button.closest('form')) || MUTATION_ACTION.test(name)) && !button.disabled) button.disabled = true
  }
}

export default function ReadOnlySurface({ children }) {
  const ref = useRef(null)
  useEffect(() => {
    const root = ref.current
    if (!root) return undefined
    const update = () => restrictWritingControls(root)
    update()
    const observer = new MutationObserver(update)
    observer.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ['disabled'] })
    return () => observer.disconnect()
  }, [])
  return <div ref={ref} className="nk-read-only-surface" aria-describedby="nk-read-only-notice" onSubmitCapture={event => { event.preventDefault(); event.stopPropagation() }}>{children}</div>
}
