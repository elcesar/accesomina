export default function ContactSection() {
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
          <p>Escríbenos desde tu aplicación de correo para conversar con nuestro equipo. Si no se abre, puedes copiar la dirección de contacto.</p>
          <div className="nk-actions">
            <a className="nk-button nk-button-primary" href="mailto:contacto@nexoklar.com">
              Escribir a contacto@nexoklar.com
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
