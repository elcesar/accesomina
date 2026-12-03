export default function ContactSection({ openDemo, openCompanyRegistration }) {
  return (
    <section id="contacto" className="nk-public-section nk-final-cta">
      <div className="nk-contact-layout">
        <div className="nk-contact-intro">
          <p className="nk-eyebrow">Conversemos</p>
        <h1>Conecta tu operación sobre una sola base de información.</h1>
        <p className="nk-lead">
          Cuéntanos cómo administras hoy personas, documentos, recursos y cumplimiento. Revisaremos contigo qué módulos necesita tu empresa para comenzar.
        </p>
        <p className="nk-lead">Correo comercial: <a href="mailto:contacto@nexoklar.com">contacto@nexoklar.com</a></p>
        <p>Solicita una demostración para coordinar una conversación con nuestro equipo.</p>
        <div className="nk-actions">
          <button className="nk-button nk-button-primary" type="button" onClick={openDemo}>
            Solicitar demostración
          </button>
          <button className="nk-button nk-button-secondary" type="button" onClick={openCompanyRegistration}>
            Crear empresa
          </button>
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
