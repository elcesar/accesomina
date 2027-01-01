import { useState } from 'react'
import { Link } from 'react-router-dom'
import { IconArrowDown, IconArrowRight, IconCalendarCheck, IconChecklist, IconGitBranch, IconUsers } from '@tabler/icons-react'
import { formatWorkers, plans, ramaName, ramas, robleEstimate } from '../../../config/commercial-pricing.js'
import '../../../styles/commercial-plans.css'

const benefits = [
  { icon: IconUsers, title: 'Tu equipo, en una sola vista', text: 'Personas, turnos, EPP y formación. Encuentra el historial de cada trabajador en su ficha.' },
  { icon: IconCalendarCheck, title: 'Vencimientos a la vista', text: 'Revisa documentos, exámenes y alertas antes de que un pendiente complique la asignación de personal.' },
  { icon: IconChecklist, title: 'Del contrato a la orden de servicio', text: 'Conecta información de clientes, terceros y recursos con lo que está pasando en terreno.' },
]
const questions = [
  ['¿Los planes traen módulos distintos?', 'No. Los cinco comparten los módulos principales. Elige el plan por la cantidad de trabajadores que necesitas gestionar.'],
  ['¿Qué pasa al terminar los seis meses de Semilla?', 'Si no hay pago confirmado, el uso queda no habilitado y tu información se conserva. Para continuar por 2 UF netas al mes más IVA, Nexo Klar confirma el pago y activa tu plan. No hay cobro automático.'],
  ['¿Puedo agregar una Rama a otro plan?', 'No. Las Ramas amplían únicamente la capacidad de Roble. Puedes combinar distintos tramos con una unidad de cada uno, según la cotización.'],
  ['¿Libro de Obra y Gestor de Oportunidades están incluidos?', 'No. Se cotizan por separado y no agregan cupos de trabajadores.'],
  ['¿Cómo se muestran los precios?', 'En UF netas por mes. Se agrega IVA. Solicitar una cotización no genera un cobro.'],
]

export default function CommercialPlansSection() {
  const [selection, setSelection] = useState([])
  const estimate = robleEstimate(selection)
  const contact = (plan, selected = []) => {
    const params = new URLSearchParams({ plan })
    selected.forEach(workers => params.append('rama', String(workers)))
    return `/contacto?${params}`
  }
  return <section className="nk-commercial-pricing" aria-labelledby="commercial-pricing-title">
    <header className="nk-cp-hero">
      <div className="nk-cp-wrap nk-cp-hero-layout">
        <div>
          <p className="nk-eyebrow nk-cp-kicker"><span /> Nexo Klar / Planes y precios</p>
          <h1 id="commercial-pricing-title">Ordena tu operación.<br /><em>Crece sin cambiar<br className="nk-cp-break" /> de plataforma.</em></h1>
          <p className="nk-cp-lead">Conecta personas, documentos y órdenes de servicio en un solo lugar. Elige tu plan por el tamaño de tu equipo, no por la cantidad de módulos.</p>
          <div className="nk-cp-actions">
            <a className="nk-cp-button nk-cp-button-accent" href="#elige-tu-plan">Comparar planes <IconArrowDown size={18} aria-hidden="true" /></a>
            <Link className="nk-cp-button nk-cp-button-on-dark" to="/contacto">Hablar con el equipo <IconArrowRight size={18} aria-hidden="true" /></Link>
          </div>
        </div>
        <aside className="nk-cp-hero-card" aria-label="Prueba Semilla">
          <p className="nk-cp-kicker">01 / PLAN SEMILLA</p>
          <strong>6 meses<br />gratis</strong>
          <p>Para empresas de hasta <b>15 trabajadores</b>. Empieza con los módulos principales, sin cobro automático.</p>
          <Link to={contact('Semilla')}>Consultar por la prueba <IconArrowRight size={18} aria-hidden="true" /></Link>
        </aside>
      </div>
    </header>

    <div className="nk-cp-wrap">
      <section className="nk-cp-section" id="elige-tu-plan" aria-labelledby="cp-plans-title">
        <div className="nk-cp-section-heading">
          <div><p className="nk-cp-kicker">01 / ELIGE TU CAPACIDAD</p><h2 id="cp-plans-title">Cinco planes. Los mismos módulos principales.</h2></div>
          <p>Precios en UF netas por mes.<br /> Se agrega IVA.</p>
        </div>
        <div className="nk-cp-plan-grid">
          {plans.map((plan, index) => <article className={plan.trialMonths ? 'nk-cp-plan nk-cp-plan-trial' : 'nk-cp-plan'} key={plan.name}>
            <p className="nk-cp-plan-index">{String(index + 1).padStart(2, '0')} / PLAN</p>
            <h3>{plan.name}</h3>
            <p className="nk-cp-seat"><IconUsers size={18} aria-hidden="true" /> Hasta {formatWorkers(plan.workers)} trabajadores</p>
            <p className="nk-cp-price">{plan.uf} <span>UF / mes</span></p>
            <p className="nk-cp-qualifier">{plan.trialMonths ? '6 meses gratis; luego 2 UF/mes' : '+ IVA'}</p>
            <p className="nk-cp-card-copy">{plan.message}</p>
            <Link className="nk-cp-button nk-cp-button-outline" to={contact(plan.name)}>{plan.trialMonths ? 'Consultar por Semilla' : `Cotizar ${plan.name}`} <IconArrowRight size={15} aria-hidden="true" /></Link>
          </article>)}
        </div>
        <p className="nk-cp-note">Semilla no cobra automáticamente: al terminar la prueba, el uso queda no habilitado hasta confirmar el pago. Tu información se conserva.</p>
      </section>

      <section className="nk-cp-benefits" aria-labelledby="cp-benefits-title">
        <h2 id="cp-benefits-title">Lo que puedes gestionar desde el primer plan</h2>
        <div>{benefits.map(({ icon: Icon, title, text }) => <article key={title}><Icon size={27} aria-hidden="true" /><h3>{title}</h3><p>{text}</p></article>)}</div>
      </section>

      <section className="nk-cp-section nk-cp-ramas" aria-labelledby="cp-ramas-title">
        <div>
          <p className="nk-cp-kicker"><IconGitBranch size={18} aria-hidden="true" /> 02 / SOLO PARA ROBLE</p>
          <h2 id="cp-ramas-title">Cuando tu equipo crece, agrega una Rama.</h2>
          <p>Roble parte con 720 trabajadores por 30 UF al mes. Selecciona los tramos que necesitas y revisa el total antes de cotizar.</p>
          <div className="nk-cp-total" role="status" aria-live="polite">
            <span>ROBLE + RAMAS</span>
            <strong>{formatWorkers(estimate.workers)} <small>trabajadores</small></strong>
            <b>{estimate.uf} UF netas/mes + IVA</b>
          </div>
          <Link className="nk-cp-button nk-cp-button-solid" to={contact('Roble', selection)}>Cotizar esta capacidad <IconArrowRight size={18} aria-hidden="true" /></Link>
        </div>
        <fieldset className="nk-cp-options">
          <legend>Ramas de capacidad adicional</legend>
          {ramas.map(rama => <label key={rama.workers}>
            <input type="checkbox" checked={selection.includes(rama.workers)} onChange={event => setSelection(current => event.target.checked ? [...current, rama.workers] : current.filter(workers => workers !== rama.workers))} />
            <span><b>{ramaName(rama.workers)}</b><small>+{formatWorkers(rama.workers)} trabajadores</small></span>
            <strong>{rama.uf} UF<small> / mes</small></strong>
          </label>)}
          <p className="nk-cp-note">Una unidad de cada tramo. Estimación mensual neta, sujeta a cotización.</p>
        </fieldset>
      </section>

      <section className="nk-cp-section nk-cp-faq" aria-labelledby="cp-faq-title">
        <div><p className="nk-cp-kicker">03 / ANTES DE ELEGIR</p><h2 id="cp-faq-title">Preguntas frecuentes</h2></div>
        <div>{questions.map(([title, text]) => <details key={title}><summary>{title}</summary><p>{text}</p></details>)}</div>
      </section>

      <section className="nk-cp-final" aria-labelledby="cp-contact-title">
        <div><h2 id="cp-contact-title">Cuéntanos cómo opera tu equipo.</h2><p>Revisemos juntos qué capacidad necesitas y cómo partir.</p></div>
        <Link className="nk-cp-button nk-cp-button-accent" to="/contacto">Conversar con Nexo Klar <IconArrowRight size={18} aria-hidden="true" /></Link>
      </section>
    </div>
  </section>
}
