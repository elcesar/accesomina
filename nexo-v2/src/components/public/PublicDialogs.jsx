import { useEffect, useId, useRef } from 'react'
import { IconX } from '@tabler/icons-react'

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',')

function Dialog({ title, eyebrow, children, onClose }) {
  const dialogRef = useRef(null)
  const titleId = useId()

  useEffect(() => {
    const previouslyFocused = document.activeElement
    const dialog = dialogRef.current
    if (!dialog) return undefined

    const focusable = [...dialog.querySelectorAll(FOCUSABLE_SELECTOR)]
    const firstFocusable = focusable[0] || dialog
    firstFocusable.focus()

    const onKeyDown = event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        onClose()
        return
      }

      if (event.key !== 'Tab') return

      const currentFocusable = [...dialog.querySelectorAll(FOCUSABLE_SELECTOR)]
      if (!currentFocusable.length) {
        event.preventDefault()
        dialog.focus()
        return
      }

      const first = currentFocusable[0]
      const last = currentFocusable[currentFocusable.length - 1]

      if (event.shiftKey && document.activeElement === first) {
        event.preventDefault()
        last.focus()
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault()
        first.focus()
      }
    }

    document.addEventListener('keydown', onKeyDown)

    return () => {
      document.removeEventListener('keydown', onKeyDown)
      if (previouslyFocused instanceof HTMLElement) previouslyFocused.focus()
    }
  }, [onClose])

  return (
    <div className="nk-dialog-backdrop" role="presentation" onMouseDown={onClose}>
      <section
        ref={dialogRef}
        className="nk-dialog nk-public-dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        onMouseDown={event => event.stopPropagation()}
      >
        <header>
          <div>
            <p className="nk-eyebrow">{eyebrow}</p>
            <h2 id={titleId}>{title}</h2>
          </div>
          <button className="nk-icon-button" type="button" onClick={onClose} aria-label="Cerrar diálogo">
            <IconX size={18} />
          </button>
        </header>
        {children}
      </section>
    </div>
  )
}

export function InformationDialog({ kind, onClose }) {
  const content = kind === 'faq'
    ? {
        eyebrow: 'Preguntas frecuentes',
        title: 'Lo esencial antes de implementar.',
        blocks: [
          ['¿Para qué empresas sirve Nexo Klar?', 'Para empresas de servicios que necesitan relacionar personas, contratos, órdenes de servicio, documentos y recursos en una misma operación.'],
          ['¿Podemos cargar información histórica?', 'Sí. La carga puede ser gradual, individual o masiva, priorizando los procesos y datos que cada empresa necesita controlar.'],
          ['¿Las empresas comparten información?', 'No. Cada empresa trabaja en un espacio privado con sus propios usuarios, permisos, configuraciones y datos.'],
          ['¿Qué acompañamiento recibe el equipo?', 'La puesta en marcha considera configuración inicial, carga priorizada y acompañamiento según el alcance contratado.'],
        ],
      }
    : {
        eyebrow: 'Información comercial',
        title: 'Términos y privacidad.',
        blocks: [
          ['Espacios privados por empresa', 'Nexo Klar opera con usuarios, permisos, configuraciones y datos separados por empresa.'],
          ['Condiciones de servicio', 'El alcance, responsabilidades y tratamiento de datos se formalizan en la propuesta y documentación contractual vigente para cada cliente.'],
        ],
      }

  return (
    <Dialog {...content} onClose={onClose}>
      <div className="nk-info-list">
        {content.blocks.map(([heading, text]) => (
          <article key={heading}>
            <b>{heading}</b>
            <p>{text}</p>
          </article>
        ))}
      </div>
    </Dialog>
  )
}
