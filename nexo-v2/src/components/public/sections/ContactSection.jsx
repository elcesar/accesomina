import { useLocation } from 'react-router-dom'
import { pricingContact } from '../../../config/commercial-pricing.js'

export default function ContactSection() {
  const selection = pricingContact(useLocation().search)
  const subject = selection ? `Consulta comercial Nexo Klar · ${selection.plan}` : ''
  const additions = selection?.ramas.length ? ` con ${selection.ramas.join(', ')}` : ''
  const body = selection ? `Hola, me gustaría cotizar ${selection.plan}${additions}.\n\nEmpresa:\nCantidad de trabajadores:\n` : ''
  const email = selection ? `mailto:contacto@nexoklar.com?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}` : 'mailto:contacto@nexoklar.com'
  return (
    <section id="contacto" className="nk-public-section nk-final-cta">
      <div className="nk-contact-layout">
        <div className="nk-contact-intro">
          <p className="nk-eyebrow">Conversemos</p>
          <h1>Conecta tu operación sobre una sola base de información.</h1>
          <p className="nk-lead">
            Cuéntanos cómo administras hoy personas, documentos, recursos y cumplimiento. Revisaremos contigo qué módulos necesita tu empresa para comenzar.
          </p>
          {selection && <p className="nk-lead"><strong>Tu consulta:</strong> {selection.plan}{additions}</p>}
          <p className="nk-lead">Correo comercial: <a href="mailto:contacto@nexoklar.com">contacto@nexoklar.com</a></p>
          <p className="nk-lead">Teléfono comercial: <a className="nk-contact-phone-link" href="tel:+56976490489">+56 9 7649 0489</a></p>
          <p>Escríbenos desde tu aplicación de correo para conversar con nuestro equipo. Si no se abre, puedes copiar la dirección de contacto.</p>
          <div className="nk-actions">
            <a className="nk-button nk-button-primary" href={email}>
              Escribir a contacto@nexoklar.com
            </a>
            <a className="nk-button nk-button-secondary" href="https://wa.me/56976490489" target="_blank" rel="noopener noreferrer" aria-label="Contactar por WhatsApp al +56 9 7649 0489">
              Contactar por WhatsApp
            </a>
          </div>
        </div>
        <aside className="nk-contact-topics" aria-labelledby="contact-topics-title">
          <h2 id="contact-topics-title">¿Qué podemos revisar contigo?</h2>
          <ul>
            <li>Personas, documentos y cumplimiento.</li>
            <li>Clientes, contratos y órdenes de servicio.</li>
            <li>Recursos, alertas y seguimiento de tu operación.</li>
          </ul>
        </aside>
      </div>
    </section>
  )
}
